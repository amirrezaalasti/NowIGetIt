import { pictureCode } from "../pictures";

const files = new Map<string, Promise<string>>();
let copies = 0;

/** A drawing from the built-in set, inlined so it is there before the frame is captured. */
export function picture(emoji: string): { el: SVGSVGElement; ready: Promise<void> } {
  const el = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  el.setAttribute("viewBox", "0 0 32 32");
  el.classList.add("picture");
  const code = pictureCode(emoji);
  if (!code) return { el, ready: Promise.resolve() };
  let file = files.get(code);
  if (!file) {
    file = fetch(new URL(`pictures/${code}.svg`, document.baseURI)).then((r) => (r.ok ? r.text() : ""));
    files.set(code, file);
  }
  const ready = file
    .then((text) => {
      copies += 1;
      // Ids inside a drawing must stay unique when it appears twice.
      const own = text.replace(/\bid="([^"]+)"/g, `id="$1-${copies}"`).replace(/url\(#([^)]+)\)/g, `url(#$1-${copies})`).replace(/href="#([^"]+)"/g, `href="#$1-${copies}"`);
      const drawn = new DOMParser().parseFromString(own, "image/svg+xml").documentElement;
      el.replaceChildren(...[...drawn.childNodes].map((n) => document.importNode(n, true)));
    })
    .catch(() => undefined);
  return { el, ready };
}
