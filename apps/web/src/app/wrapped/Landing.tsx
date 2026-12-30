"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { frameAround, type Shot } from "./frame";
import { onePixel } from "./themes";
import type { Race } from "./types";
import styles from "./wrapped.module.css";

const HOLD_MS = 600; // as it was, while its gold edge fades in (.landing in the stylesheet), before it moves
const MOVE_MS = 850;
const GOLD_MS = 400; // the landed row keeps its gold edge this long
const FADE_MS = 1800; // and then it eases back to match the others
export const LANDING_MS = HOLD_MS + MOVE_MS;

/** `over` laid on `under`, as one solid colour. Both as the browser gives them: rgb() or rgba(). */
function solid(over: string, under: string) {
  const [r, g, b, a = 1] = (over.match(/[\d.]+/g) ?? []).map(Number);
  const below = (under.match(/[\d.]+/g) ?? []).map(Number);
  return `rgb(${[r, g, b].map((v, i) => Math.round(v * a + below[i] * (1 - a))).join(" ")})`;
}

/**
 * The best race's card, just as it was left, draws down into its own card on the race list.
 *
 * There's one card all the way: its box shrinks from the replay's to the row's while the replay fades out of it and the
 * row's words fade in. It's laid out where it will land and carried there by a transform, so it glides between pixels,
 * and what's left at the end is exactly the row that takes over.
 */
export default function Landing({ shot, race }: { shot: React.RefObject<Shot | null>; race: Race }) {
  const card = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const scene = useRef<HTMLDivElement>(null);
  const [landed, setLanded] = useState(false);

  useLayoutEffect(() => {
    const [el, edge, inside] = [card.current, box.current, scene.current];
    const story = el?.offsetParent as HTMLElement | null;
    const row = story?.querySelector<HTMLElement>(`section li[data-run="${CSS.escape(race.id)}"]`);
    const seen = shot.current;
    if (!el || !edge || !inside || !story || !row || !seen) {
      setLanded(true);
      return;
    }
    // Lay the replay out again where it was.
    const all = story.getBoundingClientRect();
    const frame = frameAround(all, seen.at);
    const size = { width: `${frame.width}px`, height: `${frame.height}px` };
    Object.assign(el.style, { left: `${frame.left}px`, top: `${frame.top}px` });
    Object.assign(edge.style, size);
    Object.assign(inside.style, size);
    const replay = seen.copy;
    replay.classList.add(styles.still);
    Object.assign(replay.style, { position: "absolute", margin: "0", left: `${seen.at.left - all.left - frame.left - 1}px`, top: `${seen.at.top - all.top - frame.top - 1}px`, width: `${seen.at.width}px`, height: `${seen.at.height}px` }); // 1: the box's edge
    inside.replaceChildren(replay);

    row.style.visibility = "hidden";
    const played: Animation[] = [];
    let list: HTMLOListElement | null = null;
    let fade: number | undefined;
    const timer = window.setTimeout(() => {
      row.style.animation = "none";
      row.style.opacity = "1";
      row.classList.add(styles.raceLit);
      const look = getComputedStyle(row);
      const lies = row.getBoundingClientRect();
      const shrunk = lies.width / row.offsetWidth; // a long list is drawn smaller to fit
      // Onto a whole pixel while nobody can see it: in between two, its text would be rounded differently from the card's.
      const px = onePixel();
      row.style.left = `${(Math.round(lies.left / px) * px - lies.left) / shrunk}px`;
      row.style.top = `${(Math.round(lies.top / px) * px - lies.top) / shrunk}px`;
      const to = row.getBoundingClientRect();
      const [left, top] = [to.left - all.left, to.top - all.top];
      Object.assign(el.style, { left: `${left}px`, top: `${top}px` });

      // The row's words, without its box: the box is this card's.
      list = document.createElement("ol");
      list.className = row.parentElement!.className;
      const copy = row.cloneNode(true) as HTMLElement;
      copy.removeAttribute("data-run");
      copy.removeAttribute("data-watch");
      Object.assign(copy.style, { left: "0", top: "0", visibility: "visible", background: "none", borderColor: "transparent", boxShadow: "none" });
      list.appendChild(copy);
      // Its yellow tab belongs to the box, so that it's as tall as the box all the way down.
      const tab = document.createElement("i");
      const flag = copy.querySelector<HTMLElement>(`.${styles.raceCat}`);
      const real = row.querySelector<HTMLElement>(`.${styles.raceCat}`);
      if (flag && real) {
        Object.assign(tab.style, { position: "absolute", left: "0", top: "0", bottom: "0", width: `${real.getBoundingClientRect().width}px`, background: getComputedStyle(real).backgroundColor, opacity: "0" });
        flag.style.background = "none";
        edge.appendChild(tab);
      }
      Object.assign(list.style, { position: "absolute", left: "0", top: "0", margin: "0", display: "block", width: `${row.offsetWidth}px`, transformOrigin: "0 0", transform: `scale(${shrunk})`, opacity: "0" });
      el.appendChild(list);

      const timing = { duration: MOVE_MS, easing: "cubic-bezier(0.6, 0, 0.2, 1)", fill: "both" as const };
      const ground = getComputedStyle(story).backgroundColor;
      const move = el.animate([{ transform: `translate(${frame.left - left}px, ${frame.top - top}px)` }, { transform: "translate(0, 0)" }], timing);
      played.push(
        move,
        edge.animate(
          [
            { ...size, backgroundColor: ground, borderRadius: getComputedStyle(edge).borderTopLeftRadius },
            { width: `${to.width}px`, height: `${to.height}px`, backgroundColor: solid(look.backgroundColor, ground), borderRadius: `${parseFloat(look.borderTopLeftRadius) * shrunk}px` },
          ],
          timing,
        ),
        inside.animate([{ transform: "none", opacity: 1 }, { opacity: 0, offset: 0.6 }, { transform: `scale(${to.width / frame.width})`, opacity: 0 }], timing),
        ...[list, tab].map((part) => part.animate([{ opacity: 0 }, { opacity: 0, offset: 0.5 }, { opacity: 1, offset: 0.95 }, { opacity: 1 }], timing)),
      );
      move.onfinish = () => {
        row.style.visibility = "";
        setLanded(true);
        fade = window.setTimeout(() => {
          row.style.transition = `border-color ${FADE_MS}ms ease`;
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
  }, [race.id, shot]);

  if (landed) return null;
  return (
    <div ref={card} className={styles.landing} aria-hidden>
      <div ref={box} className={styles.landingBox}>
        <div ref={scene} className={styles.landingScene} />
      </div>
    </div>
  );
}
