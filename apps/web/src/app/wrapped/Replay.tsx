"use client";

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { fmtDate, fmtDuration, fmtPace } from "./format";
import { usePrefersReducedMotion, type OnLeft } from "./fx";
import { Spot, spotName } from "./Spot";
import { useTheme } from "./themes";
import type { Shot } from "./frame";
import type { Race, Recording, RunItem, Wrapped } from "./types";
import { deg, Icon as WeatherIcon } from "./Weather";
import styles from "./wrapped.module.css";

const WAIT_MS = 400; // the course on its own first
const OPENING_MS = 1700; // with an opening line: that alone, then the name and the course arrive
export const REPLAY_MS = 12000; // start to finish, however long the race was
const PACE_OVER_M = 300; // the pace shown is over the last stretch, or it would jitter
const PAD = 18;

/** Where the runner was `m` metres in: [x, y, seconds, heart rate]. */
export function whereAt(points: Recording["points"], m: number) {
  let i = 1;
  while (i < points.length - 1 && points[i][2] < m) i++;
  const [a, b] = [points[i - 1], points[i]];
  const t = b[2] > a[2] ? Math.min(1, Math.max(0, (m - a[2]) / (b[2] - a[2]))) : 1;
  return { index: i, t, seconds: a[3] + (b[3] - a[3]) * t, heart: b[4] ?? a[4] };
}

/**
 * How far the run had got at each moment, from its start, and how long it took: a replay keeps to the clock, so that
 * the line goes as fast as the runner did, and stops where they stopped.
 */
export function pacing(points: Recording["points"]) {
  // The seconds come as whole ones, which up close makes an even pace look uneven: evened out by no more than was rounded off.
  let at = points.map((p) => p[3]);
  for (let pass = 0; pass < 4; pass++) at = at.map((s, i) => (i && i < at.length - 1 ? Math.min(points[i][3] + 0.5, Math.max(points[i][3] - 0.5, (at[i - 1] + s + at[i + 1]) / 3)) : s));
  const seconds = at[at.length - 1];
  const metres = (clock: number) => {
    if (clock >= seconds) return points[points.length - 1][2];
    let [low, high] = [0, at.length - 1];
    while (high - low > 1) {
      const mid = (low + high) >> 1;
      if (at[mid] <= clock) low = mid;
      else high = mid;
    }
    const t = at[high] > at[low] ? Math.max(0, (clock - at[low]) / (at[high] - at[low])) : 1;
    return points[low][2] + (points[high][2] - points[low][2]) * t;
  };
  return { seconds, metres };
}

const splitKm = (km: number) => (km > 60 ? 10 : km > 20 ? 5 : km > 10.5 ? 2 : 1);

/** About ten bars at most, so that each has room for its pace on a phone. */
export function groupSplits(best: Pick<Recording, "km" | "splits">) {
  const size = splitKm(best.km) * 1000;
  const groups: { to: number; seconds: number; metres: number }[] = [];
  let from = 0;
  for (const split of best.splits) {
    const metres = split.to_m - from;
    from = split.to_m;
    const open = groups[groups.length - 1];
    if (open && open.metres + metres <= size + 1) {
      open.to = split.to_m;
      open.seconds += split.s;
      open.metres += metres;
    } else groups.push({ to: split.to_m, seconds: split.s, metres });
  }
  // Too short to stand alone: the few hundred metres after the last full one.
  const tail = groups[groups.length - 1];
  if (groups.length > 1 && tail.metres < size * 0.15) {
    const last = groups[groups.length - 2];
    Object.assign(last, { to: tail.to, seconds: last.seconds + tail.seconds, metres: last.metres + tail.metres });
    groups.pop();
  }
  return groups.map((g) => ({ ...g, pace: g.seconds / (g.metres / 1000) }));
}

/**
 * Heart rate as a line over the pace bars: [across, up] from 0 to 1 for each point. Bars are all as wide, so a short last
 * one is stretched like its bar. Smoothed, and never over less than 45 beats, or a steady run would look wild.
 */
function heartLine(points: Recording["points"], splits: { to: number }[]): [number, number, number][] {
  const beats = points.map((p) => p[4]).filter((h): h is number => !!h);
  if (beats.length < points.length / 2) return [];
  const sorted = [...beats].sort((a, b) => a - b);
  const high = sorted[sorted.length - 1];
  const low = Math.min(high - 45, Math.max(high - 75, sorted[Math.floor(sorted.length * 0.02)]));
  const reach = Math.max(2, Math.round(points.length / 80));
  const line: [number, number, number][] = [];
  let bar = 0;
  for (let i = 0; i < points.length; i++) {
    const near = points.slice(Math.max(0, i - reach), i + reach + 1).map((p) => p[4]).filter((h): h is number => !!h);
    if (!near.length) continue;
    const m = points[i][2];
    while (bar < splits.length - 1 && m > splits[bar].to) bar++;
    const from = bar ? splits[bar - 1].to : 0;
    const across = (bar + Math.min(1, (m - from) / (splits[bar].to - from))) / splits.length;
    const beat = near.reduce((a, b) => a + b, 0) / near.length;
    line.push([across, Math.min(1, Math.max(0, (beat - low) / (high - low))), m]);
  }
  return line;
}

/** Pace for each stretch, rising as it's finished (the taller, the faster), with heart rate over it. */
export function Splits({ points, splits, km, metres }: { points: Recording["points"]; splits: ReturnType<typeof groupSplits>; km: number; metres: number }) {
  const hearts = useMemo(() => heartLine(points, splits), [points, splits]);
  const paces = splits.map((s) => s.pace);
  const [quick, slow] = [Math.min(...paces), Math.max(...paces)];
  return (
    <>
      <div className={styles.bestSplits}>
        {hearts.length > 0 && (
          <svg className={styles.bestHeart} viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden>
            {[styles.heartEdge, styles.heartTrace].map((name) => (
              <polyline key={name} className={name} points={hearts.filter(([, , m]) => m <= metres).map(([x, y]) => `${(x * 1000).toFixed(1)},${(94 - y * 88).toFixed(1)}`).join(" ")} />
            ))}
          </svg>
        )}
        {splits.map((s) => {
          const done = s.to <= metres + 1;
          const share = slow > quick ? 0.45 + 0.55 * ((slow - s.pace) / (slow - quick)) : 1;
          return (
            <div key={s.to} className={done ? styles.splitDone : ""}>
              <i style={{ "--share": share } as React.CSSProperties} />
              <b>{fmtPace(s.pace)}</b>
              <span>{Number((s.to / 1000).toFixed(1))}</span>
            </div>
          );
        })}
      </div>
      <p className={styles.bestNote}>
        Pace for every {splitKm(km) === 1 ? "kilometre" : `${splitKm(km)} km`}.
      </p>
    </>
  );
}

/** A run played again along its route, with its numbers as they were at each point. */
export default function Replay({ data, best, run, opening, onLeft, onLeave }: { data: Wrapped; best: Recording; run: RunItem; /** A heading is said first (see Opening), and everything here waits for it. */ opening?: boolean; onLeft?: OnLeft; /** It's going: here's how it looked. */ onLeave?: (shot: Shot) => void }) {
  const race: Race | undefined = data.races.find((r) => r.id === run.id);
  const seconds = race?.time_s ?? run.moving_s;
  const theme = useTheme();
  const { plain } = theme;
  const reduced = usePrefersReducedMotion();
  const [progress, setProgress] = useState(0);
  const mapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<[number, number]>([320, 240]);
  const over = progress >= 1;
  const root = useRef<HTMLDivElement>(null);
  // Taken as it goes, while it's still on the page.
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !onLeave) return;
    return () => onLeave({ copy: el.cloneNode(true) as HTMLElement, at: el.getBoundingClientRect() });
  }, [onLeave]);

  useLayoutEffect(() => {
    const el = mapRef.current;
    if (!el) return;
    const measure = () => setSize([el.clientWidth, el.clientHeight]);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (reduced) {
      setProgress(1);
      onLeft?.(0);
      return;
    }
    const lead = (opening ? OPENING_MS : 0) + WAIT_MS;
    onLeft?.(lead + REPLAY_MS + 600);
    let frame = 0;
    const start = performance.now() + lead;
    const tick = (now: number) => {
      const p = Math.min(1, Math.max(0, (now - start) / REPLAY_MS));
      setProgress(p);
      if (p < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [reduced, opening, onLeft]);

  // The course, as large as it goes.
  const at = useMemo(() => {
    const k = Math.cos((best.points[0][0] * Math.PI) / 180);
    const xy = best.points.map(([lat, lng]) => [lng * k, -lat]);
    const [xs, ys] = [xy.map((p) => p[0]), xy.map((p) => p[1])];
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const scale = Math.min((size[0] - 2 * PAD) / Math.max(1e-6, x1 - x0), (size[1] - 2 * PAD) / Math.max(1e-6, y1 - y0));
    return xy.map(([x, y]) => [size[0] / 2 + (x - (x0 + x1) / 2) * scale, size[1] / 2 + (y - (y0 + y1) / 2) * scale]);
  }, [best.points, size]);
  const splits = useMemo(() => groupSplits(best), [best]);
  const hearts = useMemo(() => heartLine(best.points, splits), [best, splits]);

  const clock = useMemo(() => pacing(best.points), [best.points]);
  const metres = over ? best.km * 1000 : Math.min(best.km * 1000, clock.metres(progress * clock.seconds));
  const now = whereAt(best.points, metres);
  const before = whereAt(best.points, Math.max(0, metres - PACE_OVER_M));
  const [ax, ay] = at[now.index - 1];
  const [bx, by] = at[now.index];
  const runner = [ax + (bx - ax) * now.t, ay + (by - ay) * now.t];
  const path = (pts: number[][]) => pts.map((p, i) => `${i ? "L" : "M"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join("");
  const ran = metres - Math.max(0, metres - PACE_OVER_M);
  const pace = over ? seconds / best.km : ran > 60 ? ((now.seconds - before.seconds) / ran) * 1000 : null;
  const heart = over ? run.hr_avg : now.heart;
  const where = spotName(run, data.places);

  const stats: [string, string, string][] = [
    ["Distance", (metres / 1000).toFixed(2), "km"],
    [over ? "Average pace" : "Pace", pace ? fmtPace(pace) : "–", "/km"],
    ...(run.hr_avg ? ([[over ? "Average HR" : "Heart rate", heart ? String(Math.round(heart)) : "–", "bpm"]] as [string, string, string][]) : []),
  ];

  return (
    // Yellow is for races; other runs are the blue of the route maps.
    <div ref={root} data-best className={`${styles.best} ${opening ? styles.bestOpens : ""}`} style={{ "--trace": race ? "var(--gold)" : theme.pro ? "#1f66b5" : "#4a93e6" } as React.CSSProperties}>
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

      <div className={styles.bestMap} ref={mapRef}>
        <svg width={size[0]} height={size[1]} role="img" aria-label={`The route of ${run.name}`}>
          <path d={path(at)} className={styles.bestCourse} />
          <path d={path([...at.slice(0, now.index), runner])} className={styles.bestRan} />
          {best.splits.map((s) => {
            const p = whereAt(best.points, s.to_m);
            const [[cx, cy], [dx, dy]] = [at[p.index - 1], at[p.index]];
            return s.to_m <= metres + 1 && <circle key={s.to_m} cx={cx + (dx - cx) * p.t} cy={cy + (dy - cy) * p.t} r={2.5} className={styles.bestKm} />;
          })}
          <circle cx={runner[0]} cy={runner[1]} r={7} className={styles.bestRunner} />
        </svg>
      </div>

      <div className={styles.bestClock} data-run={run.id}>
        <strong className={styles.num}>{fmtDuration(over ? seconds : Math.floor(progress * seconds))}</strong>
        {race && <span>{race.category === "Half Marathon" ? "Half" : race.category}</span>}
        {over && race && (race.first_time || race.is_pb) && (
          <span className={styles.bestResult}>
            {race.first_time ? (
              <span className={styles.pb}>{plain ? "First" : "Debut"}</span>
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
          <div key={unit || label}>
            <dt>
              {unit === "bpm" && hearts.length > 0 && <i className={styles.heartKey} aria-hidden />}
              {label}
            </dt>
            <dd>
              {value}
              {unit && <small>{unit}</small>}
            </dd>
          </div>
        ))}
      </dl>

      <Splits points={best.points} splits={splits} km={best.km} metres={metres} />
    </div>
  );
}

// Recordings already fetched, or on their way, by address.
const kept = new Map<string, Recording | null>();
const coming = new Map<string, Promise<Recording | null>>();

/** A run's recording, fetched once; null when there's none. A failure isn't kept, so it's tried again next time. */
export function getRecording(url: string): Promise<Recording | null> {
  if (kept.has(url)) return Promise.resolve(kept.get(url)!);
  const already = coming.get(url);
  if (already) return already;
  const request = fetch(url, { credentials: "include" })
    .then(async (response) => {
      const found = response.ok ? ((await response.json()) as Recording) : null;
      if (response.ok || response.status === 404) kept.set(url, found);
      return found;
    })
    .catch(() => null)
    .finally(() => coming.delete(url));
  coming.set(url, request);
  return request;
}

/** The replay of any run, over the slide it was chosen on. */
export function ReplayPanel({ data, run, url, in3d, onClose }: { data: Wrapped; run: RunItem; url: string; /** The same run in 3D, if it can be shown that way. */ in3d?: React.ReactNode; onClose: () => void }) {
  const [solid, setSolid] = useState(false);
  // The best race comes with the year, and the others are usually here by now.
  const [recording, setRecording] = useState<Recording | null | undefined>(() => (data.best_race?.id === run.id ? data.best_race : kept.get(url)));
  const [plays, setPlays] = useState(0);
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panel.current?.focus({ preventScroll: true }); // so that Tab starts in here
    if (recording) return;
    let cancelled = false;
    getRecording(url).then((found) => !cancelled && setRecording(found));
    return () => {
      cancelled = true;
    };
  }, [url, recording]);
  const stop = (e: React.SyntheticEvent) => e.stopPropagation(); // taps in here aren't for the story
  return (
    <div ref={panel} tabIndex={-1} className={styles.replay} role="dialog" aria-label={`Replay of ${run.name}`} onClick={stop} onPointerDown={stop} onPointerUp={stop}>
      {solid ? (
        <Fragment key={plays}>{in3d}</Fragment>
      ) : recording ? (
        <Replay key={plays} data={data} best={recording} run={run} />
      ) : (
        <p className={styles.replayWait}>{recording === null ? "There's no recording of this one to play." : "Getting the recording…"}</p>
      )}
      <div className={styles.replayButtons}>
        {in3d && (solid || recording) && (
          <button className={styles.ghostBtn} style={{ marginRight: "auto" }} onClick={() => setSolid(!solid)}>
            {solid ? "Flat map" : "See in 3D"}
          </button>
        )}
        {(solid || recording) && (
          <button className={styles.ghostBtn} onClick={() => setPlays((n) => n + 1)}>
            Play again
          </button>
        )}
        <button className={styles.ghostBtn} onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}
