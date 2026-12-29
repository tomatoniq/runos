"use client";

import { useEffect, useRef, useState } from "react";
import type { YearRoutes } from "./types";
import { useTheme } from "./themes";
import styles from "./wrapped.module.css";

/**
 * Loads the maps' data for every year, one at a time, starting with the one on screen.
 * `years` and `url` must keep their identity: a new list means the data changed, and loads it all again.
 */
export function useRoutes(years: number[], current: number | undefined, url: (year: number) => string) {
  const [loaded, setLoaded] = useState<Record<number, YearRoutes | null>>({});
  const currentRef = useRef(current);
  useEffect(() => {
    currentRef.current = current;
  }, [current]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoaded({});
      const left = new Set(years);
      while (left.size && !cancelled) {
        const year = currentRef.current !== undefined && left.has(currentRef.current) ? currentRef.current : [...left][0];
        left.delete(year);
        const body: YearRoutes | null = await fetch(url(year), { credentials: "include" })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null);
        if (!cancelled) setLoaded((before) => ({ ...before, [year]: body }));
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [years, url]);

  return { loaded, done: Object.keys(loaded).length };
}

/** A thin bar along the bottom while the maps load, which fades once they all have. */
export function RoutesBar({ done, total }: { done: number; total: number }) {
  const { key, flat } = useTheme();
  const finished = done >= total;
  // Creep towards the next step, so it keeps moving while a year loads.
  const [target, setTarget] = useState(0);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setTarget(finished ? 1 : (done + 0.85) / total));
    return () => cancelAnimationFrame(frame);
  }, [done, total, finished]);
  return (
    <div
      className={`${styles.routesBar} ${finished ? styles.routesBarDone : ""}`}
      data-skin={key}
      data-flat={flat ? "" : undefined}
      role="progressbar"
      aria-label="Loading maps"
      aria-valuenow={Math.round((done / total) * 100)}
      aria-hidden={finished}
    >
      <span style={{ transform: `scaleX(${target})` }} />
    </div>
  );
}
