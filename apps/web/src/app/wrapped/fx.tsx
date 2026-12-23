"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "./themes";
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

/** A one-shot confetti burst. Change `burstKey` to fire again. */
export function Confetti({ burstKey, count = 70 }: { burstKey: string | number; count?: number }) {
  const reduced = usePrefersReducedMotion();
  const colors = useTheme().confetti;
  const pieces = useMemo(() => {
    const palette = colors ?? ["#ffffff"];
    // Seeded per burst so re-renders don't reshuffle mid-flight.
    let seed = String(burstKey).split("").reduce((a, c) => a + c.charCodeAt(0), 7);
    const rand = () => {
      seed = (seed * 9301 + 49297) % 233280;
      return seed / 233280;
    };
    return Array.from({ length: count }, (_, i) => ({
      id: i,
      x: (rand() - 0.5) * 120,
      y: -(30 + rand() * 70),
      r: (rand() - 0.5) * 1440,
      delay: rand() * 160,
      color: palette[i % palette.length],
      w: 5 + rand() * 7,
      round: rand() > 0.7,
    }));
  }, [burstKey, count, colors]);

  if (reduced || !colors) return null;
  return (
    <div className={styles.confetti} aria-hidden key={burstKey}>
      {pieces.map((p) => (
        <i
          key={p.id}
          style={
            {
              "--x": `${p.x}cqw`,
              "--y": `${p.y}cqh`,
              "--r": `${p.r}deg`,
              "--c": p.color,
              "--w": `${p.w}px`,
              animationDelay: `${p.delay}ms`,
              borderRadius: p.round ? "50%" : "2px",
            } as React.CSSProperties
          }
        />
      ))}
    </div>
  );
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
