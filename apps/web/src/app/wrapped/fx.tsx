"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import styles from "./wrapped.module.css";

export function usePrefersReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(query.matches);
    const onChange = () => setReduced(query.matches);
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, []);
  return reduced;
}

/** Animate from 0 to `target` (ease-out), starting after `delay` ms. */
export function useCountUp(target: number, duration = 1600, delay = 0) {
  const reduced = usePrefersReducedMotion();
  const [value, setValue] = useState(0);
  useEffect(() => {
    if (reduced) {
      setValue(target);
      return;
    }
    let frame = 0;
    let start: number | null = null;
    const timer = window.setTimeout(() => {
      const tick = (now: number) => {
        start ??= now;
        const t = Math.min(1, (now - start) / duration);
        setValue(target * (1 - Math.pow(1 - t, 4)));
        if (t < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    }, delay);
    return () => {
      window.clearTimeout(timer);
      cancelAnimationFrame(frame);
    };
  }, [target, duration, delay, reduced]);
  return value;
}

export function CountUp({
  value,
  digits = 0,
  duration,
  delay,
  format,
}: {
  value: number;
  digits?: number;
  duration?: number;
  delay?: number;
  format?: (v: number) => string;
}) {
  const current = useCountUp(value, duration, delay);
  const text = format
    ? format(current)
    : current.toLocaleString("en-AU", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return <span className={styles.num}>{text}</span>;
}

/** Shrinks its content (never grows it) so it always fits the slide without scrolling. */
export function Fit({ children }: { children: React.ReactNode }) {
  const outer = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  useLayoutEffect(() => {
    const o = outer.current;
    const i = inner.current;
    if (!o || !i) return;
    const measure = () => {
      // offsetHeight/scrollWidth ignore our own transform, so this is the natural size.
      const s = Math.min(
        1,
        o.clientHeight / Math.max(1, i.offsetHeight),
        o.clientWidth / Math.max(1, i.scrollWidth),
      );
      setScale((prev) => (Math.abs(prev - s) > 0.005 ? s : prev));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(o);
    observer.observe(i);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={outer} className={styles.fit}>
      <div ref={inner} className={styles.fitInner} style={scale < 1 ? { transform: `scale(${scale})` } : undefined}>
        {children}
      </div>
    </div>
  );
}
