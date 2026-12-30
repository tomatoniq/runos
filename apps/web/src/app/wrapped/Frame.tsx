"use client";

import { useLayoutEffect, useRef } from "react";
import { frameAround } from "./frame";
import styles from "./wrapped.module.css";

/** The yellow frame round the best race, once it has been run. */
export default function Frame() {
  const frame = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = frame.current;
    const story = el?.offsetParent as HTMLElement | null;
    const title = story?.querySelector(":scope > p[data-title]");
    const replay = story?.querySelector("section [data-best]");
    if (!el || !story || !title || !replay) return;
    const measure = () => {
      const at = frameAround(story.getBoundingClientRect(), title.getBoundingClientRect(), replay.getBoundingClientRect());
      Object.assign(el.style, { left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px`, height: `${at.height}px` });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(story);
    return () => observer.disconnect();
  }, []);
  return <div ref={frame} className={styles.bestFrame} aria-hidden />;
}
