"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { fmtDuration, raceTitle } from "./format";
import type { Race, Recording } from "./types";
import styles from "./wrapped.module.css";

const HOLD_MS = 450; // the large card, before it moves
const MOVE_MS = 800;
const GOLD_MS = 400; // the landed row keeps its gold edge this long
const FADE_MS = 1800; // and then it eases back to match the others
export const LANDING_MS = HOLD_MS + MOVE_MS;

/** The best race, having just played, draws down into its own card on the race list. */
export default function Landing({ recording, race, title }: { recording: Recording; race: Race; title: string }) {
  const card = useRef<HTMLDivElement>(null);
  const large = useRef<HTMLDivElement>(null);
  const [landed, setLanded] = useState(false);

  useLayoutEffect(() => {
    const el = card.current;
    const story = el?.offsetParent as HTMLElement | null;
    const row = story?.querySelector<HTMLElement>(`section li[data-run="${CSS.escape(race.id)}"]`);
    if (!el || !story || !row) {
      setLanded(true);
      return;
    }
    row.style.visibility = "hidden";
    const played: Animation[] = [];
    let list: HTMLOListElement | null = null;
    let fade: number | undefined;
    const timer = window.setTimeout(() => {
      row.style.animation = "none";
      row.style.opacity = "1";
      row.classList.add(styles.raceLit);
      const [all, to] = [story.getBoundingClientRect(), row.getBoundingClientRect()];
      // A copy of the row, at its own size, comes up as the large card fades: what's left is the row itself.
      list = document.createElement("ol");
      list.className = row.parentElement!.className;
      const copy = row.cloneNode(true) as HTMLElement;
      copy.removeAttribute("data-run");
      copy.removeAttribute("data-watch");
      copy.style.visibility = "visible";
      list.appendChild(copy);
      Object.assign(list.style, { position: "absolute", left: "0", top: "0", margin: "0", display: "block", width: `${row.offsetWidth}px`, transformOrigin: "0 0", transform: `scale(${to.width / row.offsetWidth})`, opacity: "0" });
      el.appendChild(list);
      const timing = { duration: MOVE_MS, easing: "cubic-bezier(0.6, 0, 0.2, 1)", fill: "forwards" as const };
      const move = el.animate(
        [
          { left: `${el.offsetLeft}px`, top: `${el.offsetTop}px`, width: `${el.offsetWidth}px`, height: `${el.offsetHeight}px` },
          { left: `${to.left - all.left}px`, top: `${to.top - all.top}px`, width: `${to.width}px`, height: `${to.height}px`, borderColor: "transparent" },
        ],
        timing,
      );
      played.push(move, large.current!.animate([{ opacity: 1 }, { opacity: 0, offset: 0.55 }, { opacity: 0 }], timing), list.animate([{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], timing));
      move.onfinish = () => {
        row.style.visibility = "";
        setLanded(true);
        fade = window.setTimeout(() => {
          row.style.transition = `border-color ${FADE_MS}ms ease, box-shadow ${FADE_MS}ms ease`;
          row.classList.remove(styles.raceLit);
        }, GOLD_MS);
      };
    }, HOLD_MS);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(fade);
      row.classList.remove(styles.raceLit);
      played.forEach((p) => p.cancel());
      list?.remove();
      row.style.visibility = "";
    };
  }, [race.id]);

  // The course as it was just drawn, in any size.
  const course = useMemo(() => {
    const k = Math.cos((recording.points[0][0] * Math.PI) / 180);
    const xy = recording.points.map(([lat, lng]) => [lng * k * 100000, -lat * 100000]);
    const [xs, ys] = [xy.map((p) => p[0]), xy.map((p) => p[1])];
    const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
    const [wide, high] = [Math.max(...xs) - x0, Math.max(...ys) - y0];
    const pad = Math.max(wide, high) * 0.06;
    return {
      box: `${-pad} ${-pad} ${wide + 2 * pad} ${high + 2 * pad}`,
      line: xy.map(([x, y], i) => `${i ? "L" : "M"}${(x - x0).toFixed(1)},${(y - y0).toFixed(1)}`).join(""),
    };
  }, [recording]);

  if (landed) return null;
  return (
    <div ref={card} className={styles.landing} aria-hidden>
      <div ref={large} className={styles.landingLarge}>
        <span>{title}</span>
        <strong>{raceTitle(race.name)}</strong>
        <svg viewBox={course.box} preserveAspectRatio="xMidYMid meet">
          <path d={course.line} />
        </svg>
        <p>
          <b>{fmtDuration(race.time_s)}</b> {race.category}
        </p>
      </div>
    </div>
  );
}
