"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * Plays the movement inside it when it is scrolled to. Everything is in place
 * until this code runs, and it only holds back what is still below the screen,
 * so nothing can stay hidden.
 */
export function Reveal({ children, className = "", as: Tag = "div", at = 0.2 }: { children: ReactNode; className?: string; as?: "div" | "ul" | "li" | "section"; at?: number }) {
  const box = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = box.current!;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || el.getBoundingClientRect().top < innerHeight) return;
    el.dataset.reveal = "wait";
    const watch = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        el.dataset.reveal = "go";
        watch.disconnect();
      },
      { threshold: at },
    );
    watch.observe(el);
    return () => {
      watch.disconnect();
      delete el.dataset.reveal;
    };
  }, [at]);
  return (
    <Tag ref={box as never} className={className}>
      {children}
    </Tag>
  );
}
