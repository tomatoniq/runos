"use client";

import { useEffect, useMemo, useState } from "react";
import { fmtNumber } from "./format";
import type { Wrapped } from "./types";
import styles from "./wrapped.module.css";

const DAYS_IN = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Runs still falling, the celebration, both years on the start line, the race, the result. */
export type YearRacePhase = "wait" | "cheer" | "ready" | "run" | "end";

type Point = [number, number]; // months into the year (0-12), km so far

/** Where a date sits on the chart's month axis. By month and day, so leap years line up. */
function monthsIn(date: string) {
  const [, m, d] = date.slice(0, 10).split("-").map(Number);
  return m - 1 + Math.min(1, d / DAYS_IN[m - 1]);
}

function running(days: [string, number][], until: number): Point[] {
  const points: Point[] = [[0, 0]];
  let km = 0;
  for (const [date, more] of days) points.push([monthsIn(date), (km += more)]);
  points.push([until, km]);
  return points;
}

/** The line up to month `t`, and the distance reached by then. */
function upTo(points: Point[], t: number): { line: Point[]; km: number } {
  const line: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i];
    if (x <= t) {
      line.push(points[i]);
      continue;
    }
    // Flat until the day of the next run, like the real total.
    const last = line[line.length - 1] ?? points[0];
    line.push([t, last[1]]);
    return { line, km: last[1] };
  }
  return { line, km: line[line.length - 1][1] };
}

export type YearRaceState = { months: number; now: number; before: number; over: boolean };

/** This year and last year, and how far through January-December the race has got. */
export function useYearRace(data: Wrapped, phase: YearRacePhase, onEnd: () => void, raceMs: number) {
  const lines = useMemo(() => {
    // A year still in progress stops at its latest day; last year carries on to December.
    const until = data.as_of?.startsWith(String(data.year)) ? monthsIn(data.as_of) : 12;
    return {
      now: running(data.runs.map((r) => [r.date, r.km]), until),
      before: running(data.previous_days, 12),
    };
  }, [data]);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (phase !== "run") return;
    let frame = 0;
    let start: number | null = null;
    const tick = (time: number) => {
      start ??= time;
      const p = Math.min(1, (time - start) / raceMs);
      setProgress(p);
      if (p < 1) frame = requestAnimationFrame(tick);
      else onEnd();
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [phase, onEnd, raceMs]);

  const months = phase === "end" ? 12 : phase === "run" ? progress * 12 : 0;
  const now = upTo(lines.now, months);
  const before = upTo(lines.before, months);
  const top = Math.max(1, lines.now[lines.now.length - 1][1], lines.before[lines.before.length - 1][1]);
  return { months, now, before, top, over: phase === "end" };
}

type Race = ReturnType<typeof useYearRace>;

export function YearLines({ race, phase, year, width, height }: { race: Race; phase: YearRacePhase; year: number; width: number; height: number }) {
  const room = 34; // above the finish, for its label
  const px = ([m, km]: Point): Point => [(m / 12) * width, height - (km / race.top) * (height - room)];
  const path = (line: Point[]) => line.map((p, i) => `${i ? "L" : "M"}${px(p).map((v) => v.toFixed(1)).join(",")}`).join("");
  const heads = [
    { key: "before", year: year - 1, at: px(race.before.line[race.before.line.length - 1]), className: styles.lineBefore },
    { key: "now", year, at: px(race.now.line[race.now.line.length - 1]), className: styles.lineNow },
  ];
  const higher = race.now.km >= race.before.km ? "now" : "before";
  const pulse = (key: string) => (phase === "ready" ? styles.dotReady : phase === "end" && key === "now" ? styles.dotFinish : "");
  return (
    <svg className={styles.yearLines} width={width} height={height} role="img" aria-label={`Distance through the year, ${year} against ${year - 1}`}>
      <path d={path(race.before.line)} className={styles.lineBefore} />
      <path d={path(race.now.line)} className={styles.lineNow} />
      {heads.map((h) => (
        <g key={h.key} className={`${h.className} ${pulse(h.key)}`} transform={`translate(${h.at[0].toFixed(1)},${h.at[1].toFixed(1)})`}>
          <circle r={5} />
          {/* The leader's label goes above its line, the other well below its rising line. */}
          {h.key !== higher && h.at[1] > height - 34 ? (
            // Too low to go below without covering the month letters.
            <text x={12} y={4}>{h.year}</text>
          ) : (
            <text y={h.key === higher ? -12 : h.at[0] > width - 24 ? 46 : 30} textAnchor={h.at[0] > width - 24 ? "end" : h.at[0] < 24 ? "start" : "middle"}>
              {h.year}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}

const amount = (km: number) => `${fmtNumber(Math.abs(km))} km`;

/** The card above the chart: the result, or the live gap while the race is on. */
export function YearCard({ race, data, phase }: { race: Race; data: Wrapped; phase: YearRacePhase }) {
  const live = phase !== "end";
  const last = data.year - 1;
  const total = data.totals.km - (data.previous_year?.km ?? 0);
  const gap = race.now.km - race.before.km;
  const result = `${amount(total)} ${total >= 0 ? "more" : "less"}`;
  // Green and grey, like their lines, which carry the years.
  const score = (now: number, before: number) => (
    <span className={`${styles.tickerStats} ${styles.yearScore}`}>
      <b className={styles.scoreNow}>{fmtNumber(now)}</b> vs <b className={styles.scoreBefore}>{fmtNumber(before)}</b> km
    </span>
  );
  const finalScore = score(data.totals.km, data.previous_year?.km ?? 0);
  // Green for more than by this time last year, red for less.
  const lead = !live ? total : phase === "ready" || Math.abs(gap) < 0.5 ? 0 : gap;
  const tone = lead > 0 ? styles.ahead : lead < 0 ? styles.behind : "";
  if (!live)
    return (
      <div className={`${styles.ticker} ${styles.tickerDone} ${styles.tickerBare}`} data-year-card>
        <strong className={`${styles.tickerName} ${styles.num} ${styles.resultPop} ${tone}`}>
          {total === 0 ? `Level with ${last}` : `${result} than ${last}`}
        </strong>
      </div>
    );
  return (
    <div className={`${styles.ticker} ${styles.tickerDone} ${styles.tickerBare}`} data-year-card>
      {/* The hidden result, the longest text it will show, keeps the card one size throughout. */}
      <span className={styles.tickerTag}>Compared with {last}</span>
      <span className={styles.sized}>
        <strong className={`${styles.tickerName} ${styles.num} ${tone}`}>
          {phase === "ready" ? "From 1 January" : Math.abs(gap) < 0.5 ? "Level" : `${amount(gap)} ${gap > 0 ? "ahead" : "behind"}`}
        </strong>
        <strong className={`${styles.tickerName} ${styles.num}`} aria-hidden>
          {result}
        </strong>
      </span>
      <span className={styles.sized}>
        {score(race.now.km, race.before.km)}
        <span aria-hidden>{finalScore}</span>
      </span>
    </div>
  );
}
