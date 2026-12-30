"use client";

import { Fragment, useLayoutEffect, useRef } from "react";
import styles from "./wrapped.module.css";

/** Where the front page's year was, and how large. */
export type Placed = { left: number; top: number; width: number; height: number; size: number };

const MOVE_MS = 450;

/** Where `word` sits in the title, if it's there. */
function inTitle(title: HTMLElement, word: string): DOMRect | null {
  const text = title.firstChild;
  const at = text?.textContent?.indexOf(word) ?? -1;
  if (!text || at < 0) return null;
  const range = document.createRange();
  range.setStart(text, at);
  range.setEnd(text, at + word.length);
  return range.getBoundingClientRect();
}

/**
 * A heading said large in the middle of the slide, after which each word moves to its place in the title (the story's own
 * title appears there as they arrive). `flying` names a word that starts where the front page had it, at that size.
 */
export default function Opening({ text, holdMs, flying, from }: { text: string; holdMs: number; flying?: string; from?: Placed | null }) {
  const heading = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const el = heading.current;
    if (!el) return;
    const words = [...el.querySelectorAll<HTMLElement>("[data-word]")];
    const title = el.parentElement?.querySelector<HTMLElement>(":scope > p[data-title]");
    const size = parseFloat(getComputedStyle(el).fontSize);
    const easing = "cubic-bezier(0.6, 0, 0.2, 1)";
    const centre = (r: DOMRect | Placed) => [r.left + r.width / 2, r.top + r.height / 2];
    // Measured before anything moves.
    const places = words.map((word) => ({ now: word.getBoundingClientRect(), then: title ? inTitle(title, word.textContent ?? "") : null }));
    const played = words.flatMap((word, i) => {
      const { now, then } = places[i];
      const [x, y] = centre(now);
      const all: Animation[] = [];
      if (from && word.textContent === flying) {
        const [fx, fy] = centre(from);
        all.push(word.animate([{ transform: `translate(${fx - x}px, ${fy - y}px) scale(${from.size / size})` }, { transform: "none" }], { duration: 600, easing, fill: "both" }));
      } else {
        all.push(word.animate([{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "none" }], { duration: 300, delay: from ? 250 : 60, easing: "ease-out", fill: "both" }));
      }
      if (then) {
        const [tx, ty] = centre(then);
        const end = `translate(${tx - x}px, ${ty - y}px) scale(${then.width / now.width})`;
        all.push(
          word.animate([{ transform: "none", opacity: 1 }, { opacity: 1, offset: 0.7 }, { transform: end, opacity: 0 }], { duration: MOVE_MS, delay: holdMs, easing, fill: "forwards" }),
        );
      } else all.push(word.animate([{ opacity: 1 }, { opacity: 0 }], { duration: MOVE_MS, delay: holdMs, fill: "forwards" }));
      return all;
    });
    return () => played.forEach((p) => p.cancel());
  }, [text, holdMs, flying, from]);
  return (
    <p ref={heading} className={styles.opening} aria-hidden>
      {text.split(" ").map((word, i) => (
        <Fragment key={i}>
          <span data-word>{word}</span>{" "}
        </Fragment>
      ))}
    </p>
  );
}
