"use client";

import { useLayoutEffect, useRef } from "react";
import styles from "./wrapped.module.css";

/** Where the front page's year was, and how large. */
export type Placed = { left: number; top: number; width: number; height: number; size: number };

const SHRINK_AT_MS = 1150;

/**
 * The first heading: large in the middle, its year flying in from the front page, and then the whole of it shrinking
 * into the title's place (the story's own title appears there as it arrives).
 */
export default function Opening({ year, from }: { year: number; from: Placed | null }) {
  const heading = useRef<HTMLParagraphElement>(null);
  const number = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = heading.current;
    const digits = number.current;
    if (!el || !digits) return;
    const size = parseFloat(getComputedStyle(el).fontSize);
    const move = "cubic-bezier(0.6, 0, 0.2, 1)";
    const played = [...el.querySelectorAll("[data-word]")].map((word) =>
      word.animate([{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "none" }], { duration: 350, delay: from ? 250 : 60, easing: "ease-out", fill: "both" }),
    );
    if (from) {
      const to = digits.getBoundingClientRect();
      const dx = from.left + from.width / 2 - (to.left + to.width / 2);
      const dy = from.top + from.height / 2 - (to.top + to.height / 2);
      played.push(digits.animate([{ transform: `translate(${dx}px, ${dy}px) scale(${from.size / size})` }, { transform: "none" }], { duration: 600, easing: move, fill: "both" }));
    } else played.push(digits.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, fill: "both" }));
    const title = el.parentElement?.querySelector<HTMLElement>(":scope > p[data-title]");
    if (title) {
      const [a, b] = [el.getBoundingClientRect(), title.getBoundingClientRect()];
      const k = parseFloat(getComputedStyle(title).fontSize) / size;
      played.push(
        el.animate([{ transform: "none", opacity: 1 }, { transform: `translate(${b.left - a.left}px, ${b.top - a.top}px) scale(${k})`, opacity: 0 }], { duration: 450, delay: SHRINK_AT_MS, easing: move, fill: "forwards" }),
      );
    }
    return () => played.forEach((p) => p.cancel());
  }, [from]);
  return (
    <p ref={heading} className={styles.opening} aria-hidden>
      <span data-word>How</span>{" "}
      <span ref={number}>{year}</span>{" "}
      <span data-word>stacked</span>{" "}
      <span data-word>up</span>
    </p>
  );
}
