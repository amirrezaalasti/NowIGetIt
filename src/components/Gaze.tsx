"use client";

import { useEffect } from "react";

/** The mascot's eyes follow the pointer, wherever on the site it is drawn. */
export function Gaze() {
  useEffect(() => {
    if (!matchMedia("(prefers-reduced-motion: no-preference) and (pointer: fine)").matches) return;
    let frame = 0;
    const look = (e: PointerEvent) => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        for (const el of document.querySelectorAll<SVGElement>(".brand-mark--animated")) {
          const box = el.getBoundingClientRect();
          const [x, y] = [e.clientX - box.left - box.width * 0.55, e.clientY - box.top - box.height * 0.45];
          const far = Math.hypot(x, y) || 1;
          const reach = Math.min(1, far / box.width);
          // The pupils rest up and to the right, so they have further to go the other way.
          el.style.setProperty("--gaze-x", `${((x / far) * 3.6 * reach - 1.6).toFixed(2)}px`);
          el.style.setProperty("--gaze-y", `${((y / far) * 3.6 * reach + 1.4).toFixed(2)}px`);
        }
      });
    };
    addEventListener("pointermove", look, { passive: true });
    return () => {
      removeEventListener("pointermove", look);
      cancelAnimationFrame(frame);
    };
  }, []);
  return null;
}
