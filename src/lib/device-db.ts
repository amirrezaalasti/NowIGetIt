/** The browser's own database: everything a visitor makes stays here, on their device. */

export type FileRow = {
  video: string;
  /** voice/…, pictures/<name>, poster or audio */
  name: string;
  /** Plain bytes: Safari's private windows cannot store a Blob. */
  bytes?: ArrayBuffer;
  type?: string;
  /** Only in rows from the first version. */
  blob?: Blob;
  at: number;
  seconds?: number;
  text?: string;
  voice?: string;
};

const STORES = { videos: "id", files: ["video", "name"], sources: "id", learn: "id" } as const;
type Store = keyof typeof STORES;

let opened: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opened ??= new Promise<IDBDatabase>((done, fail) => {
    const ask = indexedDB.open("nowigetit", 1);
    ask.onupgradeneeded = () => {
      for (const [name, keyPath] of Object.entries(STORES)) ask.result.createObjectStore(name, { keyPath: keyPath as string | string[] });
    };
    ask.onsuccess = () => {
      // A newer version of the site in another tab must not wait for this one.
      ask.result.onversionchange = () => (ask.result.close(), (opened = null));
      ask.result.onclose = () => (opened = null);
      done(ask.result);
    };
    ask.onerror = () => fail(ask.error);
  }).catch((e) => {
    opened = null;
    throw new Error("This browser does not let the site keep files, so videos cannot be saved here. Private windows sometimes do this.", { cause: e });
  });
  return opened;
}

const readable = (e: unknown) => (e instanceof DOMException && e.name === "QuotaExceededError" ? new Error("This device has no room left for the video. Delete a video you no longer need, or free some space.") : e);

/** All of it happens, or none. `work` must not wait for anything but the database. */
export async function within<T>(stores: Store[], mode: IDBTransactionMode, work: (store: (name: Store) => IDBObjectStore, give: (value: T) => void, stop: (why: unknown) => void) => void): Promise<T> {
  const db = await open();
  return new Promise<T>((done, fail) => {
    const t = db.transaction(stores, mode);
    let value: T;
    let why: unknown;
    const stop = (e: unknown) => {
      why = e;
      t.abort();
    };
    t.oncomplete = () => done(value);
    t.onabort = () => fail(readable(why ?? t.error));
    try {
      work((name) => t.objectStore(name), (v) => (value = v), stop);
    } catch (e) {
      stop(e);
    }
  });
}

export const all = <T>(store: Store) => within<T[]>([store], "readonly", (s, give) => (s(store).getAll().onsuccess = (e) => give((e.target as IDBRequest<T[]>).result)));
export const one = <T>(store: Store, key: IDBValidKey) => within<T | undefined>([store], "readonly", (s, give) => (s(store).get(key).onsuccess = (e) => give((e.target as IDBRequest<T | undefined>).result)));
export const put = (store: Store, value: unknown) => within<void>([store], "readwrite", (s) => void s(store).put(value));
export const drop = (store: Store, key: IDBValidKey | IDBKeyRange) => within<void>([store], "readwrite", (s) => void s(store).delete(key));

/** What to store of a file, and the file made from it again. */
export const packed = async (file: Blob): Promise<Pick<FileRow, "bytes" | "type">> => ({ bytes: await file.arrayBuffer(), type: file.type });
export const unpacked = (row: Pick<FileRow, "bytes" | "type" | "blob">): Blob => row.blob ?? new Blob([row.bytes!], { type: row.type });

/** Every file of one video. */
export const filesOf = (video: string) => IDBKeyRange.bound([video], [video, []]);

/** Asks the browser not to clear this away when space runs low. */
export const keep = () => void navigator.storage?.persist?.().catch(() => false);
