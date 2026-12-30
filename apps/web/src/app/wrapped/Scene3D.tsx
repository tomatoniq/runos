"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Shot as Left } from "./frame";
import { fmtDate, fmtDuration, fmtNumber, fmtPace, OFFICIAL_M } from "./format";
import { usePrefersReducedMotion, type OnLeft } from "./fx";
import { groupSplits, OPENING_MS, Splits, whereAt } from "./Replay";
import { blend, CITY_MS, filmTime, flight, landing, lasting, LEAVE_MS, leaving, RUN_MS, settingOff, type Shot } from "./flight";
import { pacing } from "./pacing";
import { Spot, spotName } from "./Spot";
import { useTheme } from "./themes";
import type { Recording, RunItem, Wrapped } from "./types";
import { deg, Icon as WeatherIcon } from "./Weather";
import { TALLER, World, type Colours, type RGB, type Scene, type View } from "./world3d";
import styles from "./wrapped.module.css";

const ARRIVE_MS = 2200; // the ground rises and the camera comes in
/** How long a trail's takes, whichever it is. */
export const TRAIL_FILM_MS = ARRIVE_MS + RUN_MS.trail + LEAVE_MS;
/** How long one through a town or city takes, start to finish, going by its course alone. */
export function scene3dMs(course: (readonly (number | null)[])[]) {
  const [lats, lngs] = [0, 1].map((k) => course.map((p) => p[k]!));
  const [south, north, west, east] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  const narrow = Math.cos((((south + north) / 2) * Math.PI) / 180);
  const reach = Math.max(...course.map((p) => Math.hypot(p[0]! - (south + north) / 2, (p[1]! - (west + east) / 2) * narrow))) * 111.195;
  const { city, run, leave } = lasting(course, reach, false);
  return (city ? CITY_MS.arrive : ARRIVE_MS) + run + leave;
}

// How each kind is filmed: how steeply it's looked down on, how close (of standing back far enough to see it all),
// how far the camera swings round, and how much of the way it follows the runner rather than the middle.
const SHOTS = {
  trail: { yaw: 0.45, pitch: 0.5, close: 0.46, swing: 2.6, follow: 0.82 },
  town: { yaw: 0.35, pitch: 0.72, close: 0.6, swing: -1.5, follow: 0.75 },
  city: { yaw: 0.35, pitch: 0.62, close: 0.34, swing: -1.5, follow: 0.92 }, // a long way across: closer in, or there's nothing to see
};
const MOST_NAMES = { trail: 7, town: 7 };

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

// Scenes already fetched, or on their way, by address.
const kept = new Map<string, Promise<Scene | null>>();
/** What a run went through, fetched once. The first time ever, the server puts it together, which takes a while. */
export function getScene(url: string): Promise<Scene | null> {
  const already = kept.get(url);
  if (already) return already;
  const ask = async (): Promise<Scene | null> => {
    // The server says while it's still putting one together.
    for (const from = Date.now(); Date.now() - from < 150_000; await new Promise((r) => setTimeout(r, 1500))) {
      const r = await fetch(url, { credentials: "include" });
      if (!r.ok) return null;
      const body = (await r.json()) as Scene | { building: true };
      if (!("building" in body)) return body;
    }
    return null;
  };
  const request = ask()
    .catch(() => null)
    .then((scene) => {
      if (!scene) kept.delete(url); // so that it's tried again next time
      return scene;
    });
  kept.set(url, request);
  return request;
}

function colours(el: HTMLElement, kind: Scene["kind"], light: boolean, race: boolean): Colours {
  const probe = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const css = getComputedStyle(el);
  const rgb = (name: string): RGB => {
    probe.fillStyle = css.getPropertyValue(name).trim() || "#888";
    probe.fillRect(0, 0, 1, 1);
    const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
    return [r / 255, g / 255, b / 255];
  };
  const [ground, ink] = [rgb("--bg"), rgb("--ink")];
  const grey = (t: number) => ground.map((v, i) => mix(v, ink[i], t)) as RGB;
  const town = kind === "town";
  return {
    ground,
    ink,
    low: light ? grey(town ? 0.12 : 0.42) : town ? grey(0.03) : (ground.map((v) => v * 0.62) as RGB),
    high: light ? grey(0.04) : grey(town ? 0.16 : 0.5),
    // Yellow is for races and other runs are blue, so for those the water steps back.
    water: light ? [0.36, 0.62, 0.86] : race ? [0.29, 0.6, 0.93] : [0.22, 0.38, 0.5],
    road: light ? grey(0.3) : grey(0.46),
    building: light ? grey(0.1) : grey(town ? 0.74 : 0.6),
    green: light ? [0.68, 0.76, 0.65] : [0.165, 0.245, 0.175],
    snow: light ? [1, 1, 1] : [0.93, 0.95, 0.97],
    trace: race ? rgb("--gold") : light ? [0.12, 0.4, 0.71] : [0.33, 0.66, 1],
  };
}

type Playing = {
  data: Wrapped;
  run: RunItem;
  onLeft?: OnLeft;
  /** Once it has played to the end. */
  onDone?: () => void;
  /** How it looked as it was left, for whatever comes next to carry on from. */
  onLeave?: (left: Left) => void;
};

/** A run played through the country it crossed: a trail's mountains, or a town's streets. */
export default function Scene3D({ url, opening, otherwise, ...playing }: Playing & { url: string; /** A heading is said first (see Opening), and everything here waits for it. */ opening?: boolean; /** What to show if it can't be drawn. */ otherwise?: React.ReactNode }) {
  const [scene, setScene] = useState<Scene | null | undefined>();
  const [broken, setBroken] = useState(false);
  const [since] = useState(() => performance.now());
  useEffect(() => {
    let cancelled = false;
    getScene(url).then((found) => !cancelled && setScene(found));
    return () => {
      cancelled = true;
    };
  }, [url]);
  // A run nobody has looked at in 3D before has its map put together first.
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 2500);
    return () => window.clearTimeout(timer);
  }, []);
  if (otherwise && (scene === null || broken)) return otherwise;
  if (broken) return <p className={styles.sceneWait}>Your browser can&apos;t draw this in 3D.</p>;
  if (!scene)
    return (
      <p className={`${styles.sceneWait} ${opening ? styles.sceneWaitOpens : ""}`}>
        {scene === null ? "Couldn't load this map. Please try again in a minute." : slow ? "Building your map. The first time takes up to a minute…" : "Drawing the map…"}
      </p>
    );
  return <Film {...playing} scene={scene} since={opening ? since : null} onBroken={() => setBroken(true)} />;
}

function Film({ data, run, scene: recorded, since, onLeft, onDone, onLeave, onBroken }: Playing & { scene: Scene; /** When its heading began, if it has one. */ since: number | null; onBroken: () => void }) {
  // What's left of the heading, if the map was here before that was over.
  const [late] = useState(() => (since === null ? 0 : performance.now() - since));
  const wait = since === null ? 0 : Math.max(0, OPENING_MS - late);
  const root = useRef<HTMLDivElement>(null);
  const said = useRef({ onLeft, onDone, onLeave, onBroken });
  useLayoutEffect(() => {
    said.current = { onLeft, onDone, onLeave, onBroken };
  });
  const theme = useTheme();
  const reduced = usePrefersReducedMotion();
  const race = useMemo(() => data.races.find((r) => r.id === run.id), [data.races, run.id]);
  // A watch never measures a course exactly: a race counts up to its official distance, as in its replay.
  const scene = useMemo(() => {
    const official = race && OFFICIAL_M[race.category];
    const by = official ? official / recorded.points[recorded.points.length - 1][2] : 1;
    return by === 1 ? recorded : { ...recorded, points: recorded.points.map(([a, b, m, ...rest]) => [a, b, m * by, ...rest] as Scene["points"][number]) };
  }, [recorded, race]);
  const trail = scene.kind === "trail";
  const length = scene.points[scene.points.length - 1][2];
  const [{ metres, clock }, setShown] = useState({ metres: 0, clock: 0 }); // the clock runs on while the runner stands still
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  // Turned and zoomed by hand, on top of what the camera is doing.
  const hand = useRef({ yaw: 0, pitch: 0, zoom: 1, held: false, moved: false });

  const names = useMemo(() => {
    // The ones the course goes near come first; among mountains, the highest of those.
    const near = (lat: number, lng: number) => {
      const k = Math.cos((lat * Math.PI) / 180);
      return scene.points.reduce((least, p, i) => (i % 6 ? least : Math.min(least, Math.hypot(p[0] - lat, (p[1] - lng) * k) * 111.2)), Infinity);
    };
    const list = scene.names.map((n) => ({ ...n, name: n.name.replace(/^Mount /, "Mt "), away: near(n.lat, n.lng) }));
    if (!trail) {
      // What there is to see, then the streets, then a few beaches. Not its suburbs: those are only names.
      const order = ["landmark", "bridge", "street", "beach"];
      return list.filter((n) => order.includes(n.kind) && n.away < (n.kind === "landmark" ? 3 : 0.5)).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
    }
    const highest = Math.max(...list.map((n) => (n.kind === "peak" ? (n.ele ?? 0) : 0)));
    // Villages before most peaks, but the roof of it all before anything.
    const worth = (n: (typeof list)[number]) => (n.kind === "place" ? 2.4 : n.ele === highest ? 9 : (n.ele ?? 0) / 1000) - n.away * 0.35;
    return list.filter((n) => n.away < 3).sort((a, b) => worth(b) - worth(a)).slice(0, 18);
  }, [scene, trail]);

  useLayoutEffect(() => {
    const [el, box, over, whole] = [canvas.current, wrap.current, layer.current, root.current];
    if (!el || !box || !over) return;
    let world: World;
    try {
      world = new World(el, scene, colours(box, scene.kind, !!theme.pro, !!race), !!race);
    } catch {
      said.current.onBroken();
      said.current.onLeft?.(0);
      return;
    }
    const shot = SHOTS[scene.kind === "town" && world.reach > 2.5 ? "city" : scene.kind];
    const { finale } = world;
    const { city, run: runMs, near: nearMs, leave: leaveMs } = lasting(scene.points, world.reach, trail);
    const start = city ? settingOff(scene.points[0], length) : null;
    // By the clock, as in a replay, from start to finish.
    const timed = scene.points.map((p) => [p[0], p[1], p[2], p[3], p[5]] as Recording["points"][number]);
    const clock = pacing(timed);
    const track = world.track;
    const at = (m: number) => {
      const i = Math.min(scene.points.length - 1.001, (Math.max(0, m) / length) * (scene.points.length - 1)); // they're evenly spaced
      const [a, t] = [Math.floor(i), i % 1];
      return [0, 1, 2].map((k) => mix(track[a][k], track[a + 1][k], t)) as [number, number, number];
    };
    const film = city ? flight(world, scene, clock, at, runMs) : null;
    const land = landing(world, clock, (m) => whereAt(timed, m).seconds, at, length, runMs, nearMs, leaveMs);
    const away = film && start ? leaving(start, film.shot, at) : null;
    const opening = away && film?.opening ? { ...film.opening, yaw: away(film.shot(0), 0).yaw - 0.75 } : film?.opening;
    const arriveMs = film?.opening ? CITY_MS.arrive : ARRIVE_MS;
    // What the camera follows: the runner, averaged over a stretch, so that it doesn't jerk round every corner.
    const lead = (m: number) => {
      const sum = [0, 0, 0];
      for (let k = -6; k <= 6; k++) at(Math.min(length, m + (k / 6) * length * 0.06)).forEach((v, i) => (sum[i] += v / 13));
      return sum as [number, number, number];
    };
    const marks = [...over.children] as HTMLElement[];
    const spots = names.map((n) => {
      const [x, y, z] = world.place(n.lat, n.lng);
      return [x, y + ((n.tall ?? 0) / 1000) * world.up, z] as [number, number, number];
    });
    const [dot, pin] = marks.splice(names.length, 2);
    let sizes: [number, number][] = [];
    const measure = () => {
      world.resize(box.clientWidth, box.clientHeight, Math.min(2, window.devicePixelRatio || 1));
      sizes = marks.map((m) => [m.offsetWidth, m.offsetHeight]);
    };

    let began = performance.now();
    let idle = 0; // a slow turn once it's over
    let shown = -1;
    const draw = (now: number) => {
      const t = reduced ? Infinity : Math.max(0, now - began);
      const arrive = ease(Math.min(1, t / arriveMs));
      const ran = Math.max(0, t - arriveMs);
      const gone = Math.min(1, ran / runMs);
      const seconds = gone * clock.seconds;
      const m = clock.metres(seconds);
      const p = m / length;
      const leave = finale ? 0 : ease(Math.min(1, Math.max(0, (ran - runMs) / leaveMs)));
      const runner = at(m);
      const rise = reduced ? 1 : Math.max(0.02, film?.opening ? ease(Math.min(1, t / 1800)) : arrive);
      const all = world.reach * (trail ? 1.04 : 1.14);
      let from: Shot;
      if (film) {
        const usual = film.shot(filmTime(ran, runMs));
        const now = away ? away(usual, t - arriveMs) : usual;
        const over: Shot = { target: world.centre, yaw: now.yaw, pitch: 0.82, radius: all };
        from = blend(blend(opening ?? { ...over, yaw: now.yaw - 0.7, pitch: 1.15 }, now, arrive), over, leave);
      } else {
        const inClose = arrive * (1 - leave);
        const eyeOn = lead(m);
        from = {
          target: world.centre.map((v, k) => mix(v, eyeOn[k], shot.follow * inClose)) as Shot["target"],
          yaw: shot.yaw - 0.7 * (1 - arrive) + shot.swing * p,
          pitch: mix(mix(1.15, shot.pitch, arrive), 0.82, leave),
          radius: all * mix(1, shot.close, inClose),
        };
      }
      if (land) from = land(from, ran - runMs);
      const by = hand.current;
      const view: View = {
        yaw: from.yaw + (finale?.turn ? (finale.turn / 2) * (1 - Math.cos((idle / finale.turn) * Math.PI)) : idle) + by.yaw,
        pitch: Math.min(1.5, Math.max(Math.min(0.16, from.pitch), from.pitch + by.pitch)),
        distance: world.standOff(from.radius) * by.zoom,
        target: [from.target[0], from.target[1] * rise, from.target[2]],
        metres: m,
        rise,
      };
      world.draw(view);
      // Names, nearest the front of the list first, wherever there's room and no hill in the way.
      const here = world.project(runner, rise, world.lift);
      const taken: [number, number, number, number][] = [[here.x - 11, here.y - 11, here.x + 11, here.y + 11]]; // clear of the runner
      const [w, h] = [box.clientWidth, box.clientHeight];
      let up = 0;
      marks.forEach((mark, i) => {
        const q = world.project(spots[i], rise, world.lift * 1.5);
        const [wide, high] = sizes[i];
        const lie: [number, number, number, number] = [q.x - wide / 2 - 4, q.y - high - 12, q.x + wide / 2 + 4, q.y + 2];
        const clear = !q.hidden && up < MOST_NAMES[scene.kind] && arrive > 0.8 && lie[0] > 0 && lie[2] < w && lie[1] > 0 && lie[3] < h && taken.every((o) => lie[2] < o[0] || lie[0] > o[2] || lie[3] < o[1] || lie[1] > o[3]);
        if (clear) {
          taken.push(lie);
          up++;
        }
        mark.style.opacity = clear ? "1" : "0";
        if (!q.hidden || clear) mark.style.transform = `translate(${q.x}px, ${q.y}px)`;
      });
      // Smaller once it's home, so as not to cover the finish.
      const home = finale || race ? ease(Math.min(1, Math.max(0, (ran - runMs) / 1200))) : 0;
      dot.style.transform = `translate(${here.x}px, ${here.y}px) scale(${1 - 0.5 * home})`;
      dot.style.opacity = arrive < 0.5 ? "0" : here.hidden ? "0.55" : "1";
      const first = world.project(at(0), rise, world.lift);
      pin.style.transform = `translate(${first.x}px, ${first.y}px)`;
      pin.style.opacity = arrive < 0.5 || p === 0 ? "0" : first.hidden ? "0.25" : "0.9";
      if (seconds !== shown) {
        shown = seconds;
        setShown({ metres: m, clock: seconds / clock.seconds });
      }
      return t;
    };

    let frame = 0;
    let last = performance.now();
    let done = false;
    const loop = (now: number) => {
      const t = draw(now);
      if (t > arriveMs + runMs + leaveMs) {
        if (!done) said.current.onDone?.();
        done = true;
        if (!hand.current.held) idle += Math.min(50, now - last) * 0.00006;
      }
      last = now;
      frame = requestAnimationFrame(loop);
    };
    measure();
    const observer = new ResizeObserver(() => {
      measure();
      draw(performance.now());
    });
    observer.observe(box);
    if (reduced) {
      said.current.onLeft?.(0);
      said.current.onDone?.();
      draw(0);
      document.fonts?.ready.then(measure);
    } else {
      began = performance.now() + wait;
      said.current.onLeft?.(wait + arriveMs + runMs + leaveMs);
      frame = requestAnimationFrame(loop);
    }
    // By hand: one finger turns it, two bring it closer. With animations off, that's the only movement there is.
    const fingers = new Map<number, [number, number]>();
    const spread = () => {
      const [a, b] = [...fingers.values()];
      return Math.hypot(a[0] - b[0], a[1] - b[1]);
    };
    const onDown = (e: PointerEvent) => {
      fingers.set(e.pointerId, [e.clientX, e.clientY]);
      hand.current.held = true;
      if (fingers.size === 1) hand.current.moved = false;
    };
    const onMove = (e: PointerEvent) => {
      const was = fingers.get(e.pointerId);
      if (!was) return;
      const by = hand.current;
      if (!by.moved && Math.hypot(e.clientX - was[0], e.clientY - was[1]) < 6 && fingers.size === 1) return;
      if (!by.moved) {
        by.moved = true;
        el.setPointerCapture(e.pointerId);
      }
      const apart = fingers.size === 2 ? spread() : 0;
      fingers.set(e.pointerId, [e.clientX, e.clientY]);
      if (fingers.size === 2) by.zoom = Math.min(1.6, Math.max(0.25, (by.zoom * apart) / Math.max(20, spread())));
      else {
        by.yaw -= (e.clientX - was[0]) * 0.008;
        by.pitch = Math.min(0.8, Math.max(-0.5, by.pitch + (e.clientY - was[1]) * 0.005));
      }
      if (reduced) draw(0);
    };
    const onUp = (e: PointerEvent) => {
      fingers.delete(e.pointerId);
      hand.current.held = fingers.size > 0;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      hand.current.zoom = Math.min(1.6, Math.max(0.25, hand.current.zoom * Math.exp(e.deltaY * 0.0012)));
      if (reduced) draw(0);
    };
    el.addEventListener("pointerdown", onDown);
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
    el.addEventListener("pointercancel", onUp);
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      for (const [name, f] of [["pointerdown", onDown], ["pointermove", onMove], ["pointerup", onUp], ["pointercancel", onUp], ["wheel", onWheel]] as const) el.removeEventListener(name, f as EventListener);
      // Taken as it goes, while it's still on the page. What's on a canvas isn't copied with it, and is only there just after it's drawn.
      if (said.current.onLeave && whole) {
        draw(performance.now());
        const picture = document.createElement("canvas");
        [picture.width, picture.height] = [el.width, el.height];
        picture.getContext("2d")?.drawImage(el, 0, 0);
        const copy = whole.cloneNode(true) as HTMLElement;
        copy.querySelector("canvas")?.replaceWith(picture);
        said.current.onLeave({ copy, at: whole.getBoundingClientRect() });
      }
      world.dispose();
    };
  }, [scene, names, length, trail, reduced, theme, race, wait]);

  // The numbers as they were at each point, as in a replay.
  const points = useMemo(() => scene.points.map((p) => [p[0], p[1], p[2], p[3], p[5]] as Recording["points"][number]), [scene]);
  const km = length / 1000;
  const over = metres >= length;
  const now = whereAt(points, metres);
  const window_m = trail ? 1000 : 300;
  const ran = metres - Math.max(0, metres - window_m);
  const seconds = race?.time_s ?? points[points.length - 1][3];
  const pace = over ? seconds / km : ran > window_m / 5 ? ((now.seconds - whereAt(points, metres - ran).seconds) / ran) * 1000 : null;
  const [a, b] = [scene.points[now.index - 1], scene.points[now.index]];
  const high = a[4] !== null && b[4] !== null ? mix(a[4], b[4], now.t) : null;
  const climbed = mix(a[6], b[6], now.t);
  const heart = over ? run.hr_avg : now.heart;
  const splits = useMemo(() => {
    const list: Recording["splits"] = [];
    for (let to = 1000, was = 0; was < length - 1; to += 1000) {
      const end = Math.min(to, length);
      list.push({ to_m: end, s: whereAt(points, end).seconds - whereAt(points, was).seconds, hr: null });
      was = end;
    }
    return groupSplits({ km, splits: list });
  }, [points, length, km]);
  const where = spotName(run, data.places);
  const stats: [string, string, string][] = [
    ["Distance", km >= 100 ? (metres / 1000).toFixed(1) : (metres / 1000).toFixed(2), "km"],
    [over ? "Avg pace" : "Pace", pace ? fmtPace(pace) : "–", "/km"],
    ...(trail && high !== null ? ([[over ? "Climbed" : "Height", fmtNumber(over ? climbed : high), "m"]] as [string, string, string][]) : []),
    ...(run.hr_avg ? ([[over ? "Avg HR" : "Heart rate", heart ? String(Math.round(heart)) : "–", "bpm"]] as [string, string, string][]) : []),
  ];

  return (
    <div ref={root} data-best className={`${styles.best} ${styles.scene} ${since !== null ? styles.bestOpens : ""}`} style={{ "--trace": race ? "var(--gold)" : theme.pro ? "#1f66b5" : "#4a93e6", "--late": `${Math.round(late)}ms` } as React.CSSProperties}>
      <header className={styles.bestHead}>
        <h2 className={styles.h2}>{run.name}</h2>
        <p>
          {fmtDate(run.date, false)}
          {where && " · "}
          <Spot at={run} name={where} />
          {race?.start_temp_c != null && (
            <span className={styles.raceWeather}>
              {" · "}
              {race.weather && <WeatherIcon kind={race.weather} />}
              {deg(race.start_temp_c)}
            </span>
          )}
        </p>
      </header>
      <div
        ref={wrap}
        className={styles.sceneMap}
        onClickCapture={(e) => {
          if (hand.current.moved) e.stopPropagation(); // the end of a turn isn't a tap
        }}
      >
        <canvas ref={canvas} role="img" aria-label={`${run.name} in 3D, over ${trail ? "the mountains" : "the streets"} it was run through`} />
        <div ref={layer} className={styles.sceneNames} aria-hidden>
          {names.map((n, i) => (
            <span key={i} data-kind={n.kind}>
              {n.name}
              {n.ele && n.kind === "peak" ? <small> {fmtNumber(n.ele)} m</small> : null}
            </span>
          ))}
          <i className={styles.sceneRunner} />
          <i className={styles.sceneStart} />
        </div>
        <small className={styles.sceneCredit}>{trail ? `Heights ×${TALLER} · NASA SRTM · ` : ""}© OpenStreetMap contributors{scene.survey && ` · ${scene.survey}`}</small>
      </div>
      <div className={styles.bestClock} data-run={run.id}>
        <strong className={styles.num}>{fmtDuration(over ? seconds : Math.floor(clock * seconds))}</strong>
        {race && <span>{trail ? `${Math.round(km)} km` : race.category === "Half Marathon" ? "Half" : race.category}</span>}
        {trail && !over && <span className={styles.sceneClimb}>↑ {fmtNumber(climbed)} m</span>}
        {!trail && over && race && (race.first_time || race.is_pb) && (
          <span className={styles.bestResult}>
            {race.first_time ? (
              <span className={styles.pb}>{theme.plain ? "First" : "Debut"}</span>
            ) : (
              <>
                {race.previous_best_s && <b className={styles.raceSaved}>−{fmtDuration(race.previous_best_s - race.time_s)}</b>}
                <span className={`${styles.pb} ${styles.pbGood}`}>PB</span>
              </>
            )}
          </span>
        )}
      </div>
      <dl className={styles.bestStats}>
        {stats.map(([label, value, unit]) => (
          <div key={unit}>
            <dt>
              {unit === "bpm" && <i className={styles.heartKey} aria-hidden />}
              {label}
            </dt>
            <dd>
              {value}
              <small>{unit}</small>
            </dd>
          </div>
        ))}
      </dl>
      {trail ? <Profile scene={scene} splits={splits} metres={metres} /> : <Splits points={points} splits={splits} km={km} metres={metres} />}
    </div>
  );
}

/** The climbs from the side, filling as they're run, with heart rate over them and the pace of each stretch beneath. */
function Profile({ scene, splits, metres }: { scene: Scene; splits: ReturnType<typeof groupSplits>; metres: number }) {
  const length = scene.points[scene.points.length - 1][2];
  const { hill, beats, low, high } = useMemo(() => {
    const some = scene.points.filter((_, i) => i % 3 === 0 || i === scene.points.length - 1);
    const ends = (v: number[]) => [Math.min(...v), Math.max(...v)];
    const [low, high] = ends(some.map((p) => p[4] ?? 0));
    const y = (h: number) => 96 - ((h - low) / Math.max(1, high - low)) * 72;
    const ridge = some.map((p) => `${((p[2] / length) * 1000).toFixed(1)},${y(p[4] ?? low).toFixed(1)}`);
    // Averaged over a couple of kilometres, or a day's worth of beats is a red band.
    const smooth = some.map((p, i) => {
      const near = some.slice(Math.max(0, i - 6), i + 7).flatMap((q) => q[5] ?? []);
      return near.length ? ([p[2], near.reduce((s, v) => s + v, 0) / near.length] as const) : null;
    });
    const known = smooth.filter((s) => s !== null);
    const [calm, hard] = known.length ? ends(known.map((s) => s[1])) : [0, 1];
    const beat = (v: number) => 62 - ((v - calm) / Math.max(30, hard - calm)) * 56;
    return { hill: ridge.join(" "), beats: known.map(([m, v]) => `${((m / length) * 1000).toFixed(1)},${beat(v).toFixed(1)}`).join(" "), low, high };
  }, [scene, length]);
  const done = (metres / length) * 100;
  return (
    <>
      <div className={styles.profile}>
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-label={`Heights from ${Math.round(low)} to ${Math.round(high)} metres`} role="img">
          <polygon points={`0,100 ${hill} 1000,100`} className={styles.profileAhead} />
        </svg>
        <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden style={{ clipPath: `inset(-4px ${100 - done}% -4px 0)` }}>
          <polygon points={`0,100 ${hill} 1000,100`} className={styles.profileRun} />
          <polyline points={beats} className={styles.heartEdge} />
          <polyline points={beats} className={styles.heartTrace} />
        </svg>
        <small>{fmtNumber(high)} m</small>
        <small>{fmtNumber(low)} m</small>
      </div>
      <div className={styles.profileSplits}>
        {splits.map((s, i) => (
          <span key={s.to} className={s.to <= metres + 1 ? styles.splitDone : ""} style={{ flexGrow: s.to - (splits[i - 1]?.to ?? 0) }}>
            {/* The last few kilometres are too narrow for figures of their own. */}
            {s.to - (splits[i - 1]?.to ?? 0) > length * 0.06 && (
              <>
                <b>{fmtPace(s.pace)}</b>
                {Math.round(s.to / 1000)}
              </>
            )}
          </span>
        ))}
      </div>
      <p className={styles.bestNote}>Height and heart rate. Pace for every {splits.length > 1 ? Math.round(splits[0].to / 1000) : 1} km, stops included.</p>
    </>
  );
}
