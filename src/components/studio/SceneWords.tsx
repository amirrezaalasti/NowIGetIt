"use client";

import { useRef, useState } from "react";
import type { EditOp } from "@/studio/edit";
import { LAYOUTS, type Block, type Scene } from "@/studio/spec";
import type { SceneTime } from "@/studio/timeline";
import { Button, FIELD, Icon, Label, Spinner } from "./ui";

type Path = Array<string | number>;
type Field = { path: Path; name: string; value: string | number; long: boolean };

/** Everything in a block that a viewer reads, whatever kind of block it is. */
const READ: Record<string, string> = { text: "Text", title: "Title", label: "Label", detail: "Detail", note: "Note", when: "When", credit: "Credit", alt: "Description", tex: "Formula", code: "Code", xLabel: "Across", yLabel: "Up", picture: "Picture", value: "Value", suffix: "Unit", unit: "Unit" };
const NAMES: Record<Block["type"], string> = { text: "Text", list: "List", cards: "Cards", equation: "Formula", plot: "Graph", chart: "Chart", flow: "Diagram", code: "Code", table: "Table", stat: "Big number", timeline: "Timeline", image: "Picture", scene2d: "Drawing", scene3d: "3D model", custom: "Custom drawing" };

export function fieldsOf(block: Block): Field[] {
  const out: Field[] = [];
  const walk = (value: unknown, path: Path) => {
    if (Array.isArray(value)) value.forEach((v, i) => walk(v, [...path, i]));
    else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) walk(v, [...path, k]);
    else {
      const key = String(path[path.length - 1]);
      const cell = block.type === "table" && (path[0] === "columns" || path[0] === "rows");
      if ((typeof value !== "string" && typeof value !== "number") || !(cell || Object.hasOwn(READ, key))) return;
      if (path.includes("steps") || (block.type === "custom" && key === "code")) return;
      const at = path.find((p) => typeof p === "number");
      out.push({ path, value, long: key === "code" || (key === "text" && String(value).length > 60), name: cell ? (path[0] === "columns" ? `Column ${Number(path[1]) + 1}` : `Row ${Number(path[1]) + 1}, ${Number(path[2]) + 1}`) : `${READ[key]}${at === undefined ? "" : ` ${Number(at) + 1}`}` });
    }
  };
  walk(block, []);
  return out;
}

export function withValue(block: Block, path: Path, value: string | number): Block {
  const next = structuredClone(block) as unknown as Record<string | number, unknown>;
  let at = next;
  for (const key of path.slice(0, -1)) at = at[key] as Record<string | number, unknown>;
  at[path[path.length - 1]] = value;
  return next as unknown as Block;
}

/** Saves when you leave the box, and takes the new text if the video changes elsewhere. */
function Text({ value, onSave, label, long = false, max, disabled, onFocus, small = false }: { value: string; onSave: (v: string) => void; label: string; long?: boolean; max: number; disabled?: boolean; onFocus?: () => void; small?: boolean }) {
  const [draft, setDraft] = useState(value);
  const [from, setFrom] = useState(value);
  if (from !== value) {
    setFrom(value);
    setDraft(value);
  }
  const save = () => draft !== value && onSave(draft);
  const shared = { value: draft, maxLength: max, disabled, "aria-label": label, onFocus, onBlur: save, className: `${FIELD} ${small ? "!py-1.5" : ""} disabled:opacity-60` };
  return long ? (
    <textarea {...shared} rows={2} onChange={(e) => setDraft(e.target.value)} className={`${shared.className} field-sizing-content min-h-10 resize-none leading-relaxed`} />
  ) : (
    <input {...shared} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()} />
  );
}

export function SceneWords({ scene, time, now, locked, recorded, onEdit, onSeek, onAsk, onPicture }: { scene: Scene; time?: SceneTime; now: number; locked: boolean; recorded: Set<string>; onEdit: (ops: EditOp[]) => void; onSeek: (t: number) => void; onAsk: (text: string) => void; onPicture: (file: File) => Promise<void> }) {
  const file = useRef<HTMLInputElement>(null);
  const [adding, setAdding] = useState(false);
  const local = time ? now - time.start : 0;
  return (
    <div className="flex flex-col gap-6">
      <div>
        <Label>Scene title</Label>
        <div className="mt-1.5">
          <Text label="Scene title" value={scene.title} max={80} disabled={locked} onSave={(title) => onEdit([{ op: "set_scene", scene: scene.id, title }])} />
        </div>
      </div>

      <div>
        <Label>What is said</Label>
        <ol className="mt-1.5 flex flex-col gap-2">
          {scene.beats.map((beat, i) => {
            const b = time?.beats[i];
            const on = Boolean(b && local >= b.start - 0.4 && local < b.end - 0.4);
            return (
              <li key={beat.id} className="flex items-start gap-2">
                <button
                  type="button"
                  onClick={() => time && b && onSeek(time.start + b.start)}
                  aria-label={`Go to line ${i + 1}`}
                  className={`mt-1.5 grid h-7 w-7 shrink-0 place-items-center rounded-full text-[13px] tabular-nums transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] ${on ? "bg-[var(--accent)] font-semibold text-[var(--on-accent)]" : "bg-[var(--surface-strong)] text-[var(--ink-muted)] hover:text-[var(--ink)]"}`}
                >
                  {i + 1}
                </button>
                <div className="min-w-0 flex-1">
                  <Text long label={`Line ${i + 1}`} value={beat.say} max={600} disabled={locked} onSave={(say) => onEdit([{ op: "say", scene: scene.id, beat: beat.id, say }])} />
                  {recorded.size && beat.say.trim() && !recorded.has(`${scene.id}/${beat.id}`) ? <p className="mt-1 text-[13px] text-[var(--accent-hot)]">Changed since the voice was recorded.</p> : null}
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      <div>
        <Label>What is shown</Label>
        {scene.blocks.length ? (
          <ul className="mt-1.5 flex flex-col gap-2">
            {scene.blocks.map((block) => {
              const fields = fieldsOf(block);
              return (
                <li key={block.id} className="rounded-xl border border-[var(--line)] bg-[var(--surface)]">
                  <details>
                    <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] [&::-webkit-details-marker]:hidden">
                      <span className="font-semibold text-[var(--ink)]">{NAMES[block.type]}</span>
                      <span className="min-w-0 flex-1 truncate text-[var(--ink-muted)]">
                        {fields
                          .filter((f) => typeof f.value === "string" && !["picture", "code"].includes(String(f.path.at(-1))))
                          .slice(0, 5)
                          .map((f) => String(f.value).replace(/[*$`]/g, ""))
                          .join(", ")}
                      </span>
                      <Icon name="down" className="h-4 w-4 text-[var(--ink-muted)]" />
                    </summary>
                    <div className="flex flex-col gap-2 border-t border-[var(--line)] p-3">
                      {fields.map((f) => (
                        <label key={f.path.join(".")} className="grid grid-cols-[5.5rem_1fr] items-center gap-2 text-[13px] text-[var(--ink-muted)]">
                          {f.name}
                          <Text
                            small
                            long={f.long}
                            label={f.name}
                            value={String(f.value)}
                            max={600}
                            disabled={locked}
                            onSave={(v) => onEdit([{ op: "put_block", scene: scene.id, block: withValue(block, f.path, typeof f.value === "number" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : v) }])}
                          />
                        </label>
                      ))}
                      {fields.some((f) => /\*\*/.test(String(f.value))) ? <p className="text-[13px] text-[var(--ink-muted)]">Words between ** and ** are shown in the main colour.</p> : null}
                      <div className="flex flex-wrap gap-2 pt-1">
                        <Button small disabled={locked} onClick={() => onAsk(`In the ${NAMES[block.type].toLowerCase()} "${block.id}", `)}>
                          Ask for a change
                        </Button>
                        <Button small look="quiet" disabled={locked} onClick={() => onEdit([{ op: "remove_block", scene: scene.id, block: block.id }])}>
                          <Icon name="bin" /> Remove
                        </Button>
                      </div>
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-1.5 text-sm text-[var(--ink-muted)]">Only the title. Ask for a picture, or add your own.</p>
        )}
        <input
          ref={file}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="sr-only"
          tabIndex={-1}
          aria-label="Picture file"
          onChange={(e) => {
            const picked = e.target.files?.[0];
            e.target.value = "";
            if (!picked) return;
            setAdding(true);
            void onPicture(picked).finally(() => setAdding(false));
          }}
        />
        <Button small className="mt-2" disabled={locked || adding} onClick={() => file.current?.click()}>
          {adding ? <Spinner /> : <Icon name="picture" />} Add my picture
        </Button>
      </div>
    </div>
  );
}

/** Puts an uploaded picture into the emptiest part of the scene. */
export function pictureOps(scene: Scene, asset: string, name: string): EditOp[] {
  const id = [asset, ...Array.from({ length: 20 }, (_, i) => `${asset.slice(0, 36)}-${i + 2}`)].find((x) => !scene.blocks.some((b) => b.id === x))!;
  const block = { id, type: "image" as const, asset, alt: name.length >= 3 ? name.slice(0, 200) : "A picture", motion: "none" as const };
  const regions: readonly string[] = LAYOUTS[scene.layout];
  const free = regions.find((r) => !scene.blocks.some((b) => (b.region ?? regions[0]) === r));
  if (free) return [{ op: "put_block", scene: scene.id, block: { ...block, ...(regions.length > 1 ? { region: free } : {}) } }];
  if (regions.length === 1) return [{ op: "put_scene", scene: { ...scene, layout: "split", blocks: [...scene.blocks.map((b) => ({ ...b, region: "left" })), { ...block, region: "right" }] } }];
  return [{ op: "put_block", scene: scene.id, block: { ...block, region: regions[regions.length - 1] } }];
}
