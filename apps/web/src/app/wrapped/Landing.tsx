"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { frameAround, type Shot } from "./frame";
import type { Race } from "./types";
import styles from "./wrapped.module.css";

const HOLD_MS = 150; // as it was, before it moves
const MOVE_MS = 850;
const GOLD_MS = 400; // the landed row keeps its gold edge this long
const FADE_MS = 1800; // and then it eases back to match the others
export const LANDING_MS = HOLD_MS + MOVE_MS;

/** The best race's screen, just as it was left, draws down into its own card on the race list. */
export default function Landing({ shot, race, title }: { shot: React.RefObject<Shot | null>; race: Race; title: string }) {
  const card = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const [landed, setLanded] = useState(false);

  useLayoutEffect(() => {
    const el = card.current;
    const inside = scene.current;
    const story = el?.offsetParent as HTMLElement | null;
    const row = story?.querySelector<HTMLElement>(`section li[data-run="${CSS.escape(race.id)}"]`);
    const heading = story?.querySelector<HTMLElement>(":scope > p[data-title]");
    const seen = shot.current;
    if (!el || !inside || !story || !row || !heading || !seen) {
      setLanded(true);
      return;
    }
    // Lay the screen out again where it was: the title, and the replay under it.
    const all = story.getBoundingClientRect();
    const spot = heading.getBoundingClientRect();
    const frame = frameAround(all, spot, seen.at);
    Object.assign(el.style, { left: `${frame.left}px`, top: `${frame.top}px`, width: `${frame.width}px`, height: `${frame.height}px` });
    Object.assign(inside.style, { width: `${frame.width}px`, height: `${frame.height}px` });
    const name = heading.cloneNode(false) as HTMLElement;
    name.removeAttribute("data-title");
    name.textContent = title;
    name.className = `${heading.className} ${styles.still}`;
    Object.assign(name.style, { left: `${spot.left - all.left - frame.left - 2}px`, top: `${spot.top - all.top - frame.top - 2}px` }); // 2: the frame itself
    const replay = seen.copy;
    replay.classList.add(styles.still);
    Object.assign(replay.style, { position: "absolute", margin: "0", left: `${seen.at.left - all.left - frame.left - 2}px`, top: `${seen.at.top - all.top - frame.top - 2}px`, width: `${seen.at.width}px`, height: `${seen.at.height}px` });
    inside.replaceChildren(name, replay);

    row.style.visibility = "hidden";
    const played: Animation[] = [];
    let list: HTMLOListElement | null = null;
    let fade: number | undefined;
    const timer = window.setTimeout(() => {
      row.style.animation = "none";
      row.style.opacity = "1";
      row.classList.add(styles.raceLit);
      const to = row.getBoundingClientRect();
      // A copy of the row, at its own size, comes up as the screen fades: what's left is the row itself.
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
          { left: `${frame.left}px`, top: `${frame.top}px`, width: `${frame.width}px`, height: `${frame.height}px` },
          { left: `${to.left - all.left}px`, top: `${to.top - all.top}px`, width: `${to.width}px`, height: `${to.height}px`, borderColor: "transparent" },
        ],
        timing,
      );
      played.push(
        move,
        inside.animate([{ transform: "none", opacity: 1 }, { opacity: 0, offset: 0.65 }, { transform: `scale(${to.width / frame.width})`, opacity: 0 }], timing),
        list.animate([{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1 }], timing),
      );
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
  }, [race.id, shot, title]);

  if (landed) return null;
  return (
    <div ref={card} className={styles.landing} aria-hidden>
      <div ref={scene} className={styles.landingScene} />
    </div>
  );
}
