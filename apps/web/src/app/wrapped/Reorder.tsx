"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { themeStyle, useTheme } from "./themes";
import { arrange, saveArrangement, savedArrangement } from "./videoSlides";
import styles from "./wrapped.module.css";

const PRESS_MS = 220; // a finger held this long picks a slide up; sooner, it's a tap or a scroll
const SLOP = 8; // how far a finger or mouse may wander and still be a tap
const EDGE = 80; // near the top or bottom, a dragged slide scrolls the rest

const clock = (s: number) => (s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}`);

type Drag = { id: string; pointer: number; grabX: number; grabY: number; x: number; y: number };

/** The video's slides, as they'll look: drag to change the order, tap to leave one out. */
export default function Reorder<T extends string>({
  year,
  slides,
  name,
  time,
  preview,
  onClose,
}: {
  year: number;
  slides: T[];
  name: (id: T) => string;
  /** How long it's up for in the video, in ms, given the slide that plays before it. */
  time: (id: T, before?: T) => number;
  /** A slide as it looks once finished. */
  preview: (id: T) => React.ReactNode;
  onClose: () => void;
}) {
  const theme = useTheme();
  const [order, setOrder] = useState<T[]>(() => arrange(slides, savedArrangement(year)));
  const [off, setOff] = useState<string[]>(() => savedArrangement(year)?.off.filter((id) => (slides as string[]).includes(id)) ?? []);
  const [changed, setChanged] = useState(() => !!savedArrangement(year));
  const [lifted, setLifted] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLUListElement>(null);
  const tiles = useRef(new Map<string, HTMLLIElement>());
  const drag = useRef<Drag | null>(null);
  const press = useRef<{ id: T; x: number; y: number; timer: number; pointer: number } | null>(null);
  const spots = useRef(new Map<string, [number, number]>());

  useEffect(() => {
    if (changed) saveArrangement(year, { order, off });
  }, [changed, year, order, off]);

  // The slides are drawn at the size the video plays at here (upright on a wide screen: see .video), then shrunk to fit a tile.
  const [screen, setScreen] = useState<[number, number]>([360, 740]);
  const [tile, setTile] = useState(100);
  useLayoutEffect(() => {
    const measure = () => {
      const [w, h] = [window.innerWidth, window.innerHeight];
      setScreen(w / h >= 3 / 4 ? [Math.round((h * 9) / 16), h] : [w, h]);
      const first = grid.current?.querySelector("li");
      if (first) setTile(first.clientWidth);
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  // One at a time: they're whole slides, and all at once would hold up a phone.
  const [drawn, setDrawn] = useState(1);
  useEffect(() => {
    if (drawn >= slides.length) return;
    const timer = window.setTimeout(() => setDrawn((n) => n + 1), 90);
    return () => window.clearTimeout(timer);
  }, [drawn, slides.length]);
  const pictures = useMemo(() => new Map(slides.map((id) => [id, preview(id)])), [slides, preview]);

  /** Keeps the lifted slide under the pointer, wherever its place in the grid has moved to. */
  const follow = useCallback(() => {
    const d = drag.current;
    const el = d && tiles.current.get(d.id);
    const box = grid.current?.getBoundingClientRect();
    if (!d || !el || !box) return;
    el.style.transform = `translate(${d.x - box.left - d.grabX - el.offsetLeft}px, ${d.y - box.top - d.grabY - el.offsetTop}px) scale(1.05)`;
  }, []);

  // The others slide over to their new places.
  useLayoutEffect(() => {
    for (const [id, el] of tiles.current) {
      const now: [number, number] = [el.offsetLeft, el.offsetTop];
      const was = spots.current.get(id);
      spots.current.set(id, now);
      if (was && id !== drag.current?.id && (was[0] !== now[0] || was[1] !== now[1]))
        el.animate([{ transform: `translate(${was[0] - now[0]}px, ${was[1] - now[1]}px)` }, { transform: "none" }], { duration: 180, easing: "ease-out" });
    }
    follow();
  }, [order, follow]);

  const moveTo = useCallback((id: string, to: number) => {
    setOrder((list) => {
      const from = list.findIndex((other) => other === id);
      if (from < 0 || from === to || to < 0 || to >= list.length) return list;
      const next = [...list];
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    });
    setChanged(true);
  }, []);

  /** Moves the lifted slide to the place it's being held over. */
  const settle = useCallback(() => {
    const d = drag.current;
    const box = grid.current?.getBoundingClientRect();
    if (!d || !box) return;
    const [x, y] = [d.x - box.left, d.y - box.top];
    for (const [id, el] of tiles.current) {
      if (id === d.id || x < el.offsetLeft || x > el.offsetLeft + el.offsetWidth || y < el.offsetTop || y > el.offsetTop + el.offsetHeight) continue;
      moveTo(d.id, Number(el.dataset.place));
      return;
    }
  }, [moveTo]);

  const lift = useCallback(
    (id: string, pointer: number, x: number, y: number) => {
      const el = tiles.current.get(id);
      if (!el) return;
      const box = el.getBoundingClientRect();
      drag.current = { id, pointer, grabX: x - box.left, grabY: y - box.top, x, y };
      setLifted(id);
      follow();
      navigator.vibrate?.(12);
    },
    [follow],
  );

  const drop = useCallback(() => {
    window.clearTimeout(press.current?.timer);
    press.current = null;
    const d = drag.current;
    drag.current = null;
    setLifted(null);
    const el = d && tiles.current.get(d.id);
    if (!el) return;
    const from = el.style.transform;
    el.style.transform = "";
    el.animate([{ transform: from }, { transform: "none" }], { duration: 180, easing: "ease-out" });
  }, []);

  const toggle = useCallback(
    (id: T) => {
      setOff((list) => {
        if (list.includes(id)) return list.filter((other) => other !== id);
        return list.length + 1 < slides.length ? [...list, id] : list; // something has to play
      });
      setChanged(true);
    },
    [slides.length],
  );

  // Followed on the window, so that a drag carries on outside the tile it began on.
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const p = press.current;
      const d = drag.current;
      if (d) {
        if (e.pointerId !== d.pointer) return;
        d.x = e.clientX;
        d.y = e.clientY;
        follow();
        settle();
      } else if (p && e.pointerId === p.pointer && Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP) {
        window.clearTimeout(p.timer);
        press.current = null; // a finger is scrolling; a mouse is dragging
        if (e.pointerType === "mouse") {
          lift(p.id, p.pointer, p.x, p.y);
          onMove(e);
        }
      }
    };
    const onUp = (e: PointerEvent) => {
      const p = press.current;
      if (drag.current) {
        if (e.pointerId === drag.current.pointer) drop();
      } else if (p && e.pointerId === p.pointer) {
        window.clearTimeout(p.timer);
        press.current = null;
        if (e.type === "pointerup") toggle(p.id);
      }
    };
    // A finger that has picked a slide up mustn't scroll the page as well.
    const onTouchMove = (e: TouchEvent) => drag.current && e.cancelable && e.preventDefault();
    const box = scroller.current;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    box?.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      box?.removeEventListener("touchmove", onTouchMove);
    };
  }, [follow, settle, lift, drop, toggle]);
  useEffect(() => () => window.clearTimeout(press.current?.timer), []);

  useEffect(() => {
    if (!lifted) return;
    let frame = requestAnimationFrame(function scroll() {
      const d = drag.current;
      const box = scroller.current;
      if (d && box) {
        const { top, bottom } = box.getBoundingClientRect();
        const by = d.y < top + EDGE ? (d.y - top - EDGE) / 8 : d.y > bottom - EDGE ? (d.y - bottom + EDGE) / 8 : 0;
        const before = box.scrollTop;
        if (by) box.scrollTop += Math.max(-12, Math.min(12, by));
        if (box.scrollTop !== before) {
          follow();
          settle();
        }
      }
      frame = requestAnimationFrame(scroll);
    });
    return () => cancelAnimationFrame(frame);
  }, [lifted, follow, settle]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !drag.current && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Times in whole seconds, so that they add up to the total shown.
  const on = order.filter((id) => !off.includes(id));
  const seconds = new Map(order.map((id, i) => [id, Math.round(time(id, order.slice(0, i).filter((other) => !off.includes(other)).at(-1)) / 1000)]));
  const total = on.reduce((sum, id) => sum + seconds.get(id)!, 0);
  return (
    // No data-skin on the whole: the slides in here each have their own, and one inside another would mix their rules.
    <div className={`${styles.story} ${styles.reorder}`} style={themeStyle(theme)}>
      <header className={styles.reorderHead} data-skin={theme.key}>
        <h1>Reorder slides</h1>
        <p>
          <span className={styles.byTouch}>Hold and drag to move a slide. Tap one to leave it out of your video.</span>
          <span className={styles.byMouse}>Drag to move a slide. Click one to leave it out of your video.</span>
        </p>
      </header>
      <div ref={scroller} className={styles.reorderScroll}>
        <ul ref={grid} className={styles.reorderGrid} style={{ "--shape": `${screen[0]} / ${screen[1]}` } as React.CSSProperties}>
          {slides.map((id, i) => {
            const place = order.indexOf(id);
            const left = off.includes(id);
            // Placed by "order", so that the slide being dragged is never taken off the page on its way.
            return (
              <li
                key={id}
                ref={(el) => {
                  if (el) tiles.current.set(id, el);
                  else tiles.current.delete(id);
                }}
                data-place={place}
                className={`${styles.reorderTile} ${left ? styles.reorderOff : ""} ${lifted === id ? styles.reorderLifted : ""}`}
                style={{ order: place }}
                role="button"
                tabIndex={0}
                aria-pressed={!left}
                aria-label={`${name(id)}, slide ${place + 1} of ${slides.length}${left ? ", left out" : ""}. Arrow keys move it.`}
                onContextMenu={(e) => e.preventDefault()}
                onPointerDown={(e) => {
                  if (!e.isPrimary || e.button !== 0) return;
                  const { pointerId: pointer, clientX: x, clientY: y } = e;
                  window.clearTimeout(press.current?.timer);
                  const timer =
                    e.pointerType === "mouse"
                      ? 0
                      : window.setTimeout(() => {
                          press.current = null;
                          lift(id, pointer, x, y);
                        }, PRESS_MS);
                  press.current = { id, x, y, timer, pointer };
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") toggle(id);
                  else if (e.key === "ArrowLeft" || e.key === "ArrowUp") moveTo(id, place - 1);
                  else if (e.key === "ArrowRight" || e.key === "ArrowDown") moveTo(id, place + 1);
                  else return;
                  e.preventDefault();
                }}
              >
                <div className={styles.reorderPicture} inert>
                  {i < drawn && (
                    <div className={styles.reorderScreen} style={{ width: screen[0], height: screen[1], transform: `scale(${tile / screen[0]})` }}>
                      {pictures.get(id)}
                    </div>
                  )}
                </div>
                <span>
                  <b>{left ? "–" : on.indexOf(id) + 1}</b> {name(id)}
                  <small>{clock(seconds.get(id)!)}</small>
                </span>
              </li>
            );
          })}
        </ul>
      </div>
      <footer className={styles.reorderFoot} data-skin={theme.key}>
        <small aria-live="polite">
          <b>{clock(total)}</b> in total
          <br />
          {on.length === slides.length ? `All ${slides.length} slides` : `${on.length} of ${slides.length} slides`}
        </small>
        {changed && (
          <button
            className={styles.ghostBtn}
            onClick={() => {
              setOrder(slides);
              setOff([]);
              setChanged(false);
              saveArrangement(year, null);
            }}
          >
            Reset
          </button>
        )}
        <button className={styles.ghostBtn} onClick={onClose}>
          Done
        </button>
        <a className={styles.cta} href={`/wrapped?year=${year}&video=1`}>
          Play video
        </a>
      </footer>
    </div>
  );
}
