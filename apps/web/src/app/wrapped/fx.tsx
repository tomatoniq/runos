"use client";

import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { onePixel, useTheme } from "./themes";
import styles from "./wrapped.module.css";

const MOTION_KEY = "treximos-play-animations";
const REDUCED = "(prefers-reduced-motion: reduce)";
const listeners = new Set<() => void>();
let playAnyway: boolean | null = null; // read from storage once

const systemReduced = () => window.matchMedia(REDUCED).matches;
function animationsForced() {
  if (playAnyway === null) {
    try {
      playAnyway = localStorage.getItem(MOTION_KEY) === "on";
    } catch {
      playAnyway = false;
    }
  }
  return playAnyway;
}
function subscribe(onChange: () => void) {
  const query = window.matchMedia(REDUCED);
  query.addEventListener("change", onChange);
  listeners.add(onChange);
  return () => {
    query.removeEventListener("change", onChange);
    listeners.delete(onChange);
  };
}

/** Whether to skip animations: the device asks for less motion, and nobody chose to play them anyway. */
export function usePrefersReducedMotion() {
  const still = useContext(StillContext);
  return useSyncExternalStore(subscribe, () => systemReduced() && !animationsForced(), () => false) || still;
}

/** Set round a picture of a slide: it's drawn as it looks once finished. */
export const StillContext = createContext(false);

/** For devices with animations turned off: whether they are, and the choice to play these anyway. */
export function useMotionChoice() {
  const off = useSyncExternalStore(subscribe, systemReduced, () => false);
  const forced = useSyncExternalStore(subscribe, animationsForced, () => false);
  const setForced = (on: boolean) => {
    playAnyway = on;
    try {
      if (on) localStorage.setItem(MOTION_KEY, "on");
      else localStorage.removeItem(MOTION_KEY);
    } catch {
      // Private browsing: it still holds until the page is closed.
    }
    listeners.forEach((tell) => tell());
  };
  return { off, forced, setForced };
}

/** Told how many ms of animation are left, whenever that's known better than before. */
export type OnLeft = (ms: number) => void;

/** A bar that fills steadily to reach the end when the time left runs out. */
export function useTimeBar() {
  const ref = useRef<HTMLElement>(null);
  const state = useRef<{ from: number; at: number; ms: number; run: Animation | null }>({ from: 0, at: 0, ms: 0, run: null });
  const [bar] = useState(() => ({
    reset() {
      state.current.run?.cancel();
      state.current = { from: 0, at: performance.now(), ms: Infinity, run: null };
    },
    left(ms: number) {
      const now = performance.now();
      const s = state.current;
      const reached = s.from + (1 - s.from) * (s.ms > 0 ? Math.min(1, (now - s.at) / s.ms) : 1);
      s.run?.cancel();
      const run = ref.current?.animate([{ transform: `scaleX(${reached})` }, { transform: "scaleX(1)" }], { duration: Math.max(150, ms), fill: "forwards" }) ?? null;
      state.current = { from: reached, at: now, ms: Math.max(150, ms), run };
    },
  }));
  return { ref, ...bar };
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
  const counted = useCountUp(value, duration, delay);
  const current = useTheme().plain ? value : counted;
  const text = format
    ? format(current)
    : current.toLocaleString("en-AU", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  return <span className={styles.num}>{text}</span>;
}

/** The nearest whole number of screen pixels. */
const whole = (v: number) => Math.round(v / onePixel()) * onePixel();

/** Moves an element by the part of a screen pixel that puts its left and top (or bottom) edges on whole ones. */
function seat(el: HTMLElement, edges: Element = el, from: "top" | "bottom" = "top") {
  el.style.left = el.style.top = "0px";
  const box = edges.getBoundingClientRect();
  el.style.left = `${whole(box.left) - box.left}px`;
  el.style.top = `${whole(box[from]) - box[from]}px`;
}

const columnOf = (chart: HTMLElement) => chart.querySelector(`.${styles.cell}`) ?? chart;

/** Puts a chart's columns on whole screen pixels. */
export const alignToPixels = (chart: HTMLElement) => seat(chart, columnOf(chart), "bottom");

/** The same for every chart on a slide that has been shrunk by `scale`. */
function alignShrunk(slide: HTMLElement, charts: HTMLElement[], scale: number) {
  // Browsers round where something starts before they shrink it, so that has to be a whole pixel too.
  const transform = slide.style.transform;
  slide.style.transform = "none";
  seat(slide);
  for (const chart of charts) {
    chart.style.translate = "";
    seat(chart);
  }
  slide.style.transform = transform;
  for (const chart of charts) {
    const { left, bottom } = columnOf(chart).getBoundingClientRect();
    chart.style.translate = `${(whole(left) - left) / scale}px ${(whole(bottom) - bottom) / scale}px`;
  }
}

/** Where column `i` of `n` goes (see .cell): its edges land on whole pixels, so the gaps between columns are all alike. */
export const cellAt = (i: number, n: number) => ({ "--at": `${(i / n) * 100}%`, "--end": `${((i + 1) / n) * 100}%` });

/** The plot of a chart, drawn at true screen size even where its slide has been shrunk, as browsers round to whole pixels before shrinking. */
export function Plot({ children }: { children: React.ReactNode }) {
  return (
    <div className={styles.plot} data-align>
      {children}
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
    // Shrunk to `s`, it's laid out that much wider, so that it still fills the slide from side to side.
    const layOut = (s: number) => {
      i.style.width = `${100 / s}%`;
      i.style.setProperty("--shrink", String(s));
    };
    // Heights and widths before the shrinking, which offsetHeight and scrollWidth ignore.
    // A chart's box reaches past its last column by the space between columns, which is up to 12px and empty.
    const fits = (s: number) => {
      layOut(s);
      return i.offsetHeight * s <= o.clientHeight + 0.5 && i.scrollWidth <= i.clientWidth + 13;
    };
    const measure = () => {
      // The biggest that fits. Step by step, as being wider can change how things wrap.
      let s = 1;
      while (s > 0.5 && !fits(s)) s = Math.round((s - 0.04) * 100) / 100;
      for (const more of [0.03, 0.02, 0.01])
        if (s < 1 && s + more < 1 && fits(s + more)) {
          s += more;
          break;
        }
      layOut(s);
      setScale(s);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(o);
    observer.observe(i);
    return () => observer.disconnect();
  }, []);

  // Charts marked data-align: again once the slide has finished arriving, and whenever sizes change.
  useLayoutEffect(() => {
    const i = inner.current;
    if (!i) return;
    const align = () => {
      const charts = [...i.querySelectorAll<HTMLElement>("[data-align]")];
      if (!charts.length) return;
      if (scale < 1) return alignShrunk(i, charts, scale);
      for (const chart of charts) {
        chart.style.translate = "";
        alignToPixels(chart);
      }
    };
    align();
    const timer = window.setTimeout(align, 700);
    const observer = new ResizeObserver(align);
    observer.observe(i);
    window.addEventListener("resize", align);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      window.removeEventListener("resize", align);
    };
  }, [scale]);

  return (
    <div ref={outer} className={styles.fit}>
      <div ref={inner} className={styles.fitInner} data-shrunk={scale < 1 ? "" : undefined} style={scale < 1 ? { transform: `scale(${scale})` } : undefined}>
        {children}
      </div>
    </div>
  );
}
