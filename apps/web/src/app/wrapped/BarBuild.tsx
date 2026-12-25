"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Spot, spotName } from "./Spot";
import { usePrefersReducedMotion } from "./fx";
import { countryAt } from "./geo";
import {
  MONTHS,
  fmtDate,
  fmtDuration,
  fmtNumber,
  fmtPace,
  paceColor,
} from "./format";
import { useTheme } from "./themes";
import { YearCard, YearLines, useYearRace } from "./YearRace";
import type { Race, RunItem, Wrapped } from "./types";
import styles from "./wrapped.module.css";

const FIRST_DELAY = 900;
// Every run drops at the same steady cadence, aiming for ~18s of dropping in total.
const TARGET_DROP_MS = 18000;
const MIN_STEP = 70;
const MAX_STEP = 450;
const ADMIRE_MS = 4000; // the finished chart and result, before the race against last year
const LAND_MS = 100; // a beat between a race landing and its pause starting
const HOLD_MS = 2800; // pause on each race (tap to carry on sooner)

function percentile(values: number[], p: number) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(p * (sorted.length - 1)))];
}

export default function BarBuild({ data, onDone }: { data: Wrapped; onDone: () => void }) {
  const runs = data.runs;
  const theme = useTheme();
  const reduced = usePrefersReducedMotion();
  const [count, setCount] = useState(0);
  const [settled, setSettled] = useState(0); // runs that have touched down
  const [skipped, setSkipped] = useState(false);
  const [holding, setHolding] = useState<Race | null>(null);
  const [chartH, setChartH] = useState(360);
  const [chartW, setChartW] = useState(360);
  const chartRef = useRef<HTMLDivElement>(null);
  const held = useRef(new Set<string>());
  const done = count >= runs.length;
  const step = Math.min(MAX_STEP, Math.max(MIN_STEP, TARGET_DROP_MS / Math.max(1, runs.length)));

  const racesById = useMemo(() => new Map(data.races.map((r) => [r.id, r])), [data.races]);

  // Scale bars to the busiest month so the final chart fills the height.
  const maxKm = Math.max(1, ...data.months.map((m) => m.km));
  // Leave room for the chart's top padding and the month total label above each bar.
  const pxPerKm = Math.max(0.1, (chartH - 56) / maxKm);

  const [fast, slow] = useMemo(() => {
    const paces = runs.filter((r) => r.pace_s && r.type !== "VirtualRun").map((r) => r.pace_s as number);
    return [percentile(paces, 0.05), percentile(paces, 0.95)];
  }, [runs]);

  useLayoutEffect(() => {
    const el = chartRef.current;
    if (!el) return;
    const measure = () => {
      setChartH(el.clientHeight || 360);
      setChartW(el.clientWidth || 360);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (reduced) {
      setSkipped(true);
      setCount(runs.length);
    }
  }, [reduced, runs.length]);

  // A yes/no, so that each landing doesn't restart the timer for the next drop.
  const allDown = settled >= count;

  // The drop loop. Order matters: an open race card pauses everything, a race that
  // just landed opens its card, otherwise the next run drops at a steady pace.
  useEffect(() => {
    let timer: number | undefined;
    const last = runs[count - 1];
    if (holding) {
      timer = window.setTimeout(() => setHolding(null), HOLD_MS);
    } else if (last?.is_race && !skipped && !held.current.has(last.id) && racesById.has(last.id)) {
      if (!allDown) return; // still falling: this runs again when it lands
      timer = window.setTimeout(() => {
        held.current.add(last.id);
        setHolding(racesById.get(last.id) ?? null);
      }, LAND_MS);
    } else if (done) {
      if (skipped) onDone(); // free to move on; otherwise the race against last year comes first
    } else {
      timer = window.setTimeout(() => setCount((c) => c + 1), count === 0 ? FIRST_DELAY : step);
    }
    return () => window.clearTimeout(timer);
  }, [count, allDown, done, holding, skipped, runs, racesById, step, onDone]);

  // Told by the blocks' own animations rather than a timer, so text can't get ahead on a slow device.
  const runIndex = useMemo(() => new Map(runs.map((r, i) => [r.id, i])), [runs]);
  function onLanded(e: React.AnimationEvent<HTMLDivElement>) {
    const index = runIndex.get((e.target as HTMLElement).dataset.run ?? "");
    if (index === undefined || !e.animationName.includes("drop")) return;
    if (!skipped) {
      setSettled((s) => Math.max(s, index + 1));
      return;
    }
    // Skipping drops everything at once, in no particular order: wait for the last one.
    const stillFalling = e.currentTarget
      .getAnimations({ subtree: true })
      .some((a) => a instanceof CSSAnimation && a.animationName.includes("drop") && a.playState === "running");
    if (!stillFalling) setSettled(runs.length);
  }

  const falling = useMemo(() => runs.slice(0, count), [runs, count]);
  const columns = useMemo(() => {
    const cols: RunItem[][] = Array.from({ length: 12 }, () => []);
    for (const run of falling) cols[run.month - 1].push(run);
    return cols;
  }, [falling]);
  const newest = falling[falling.length - 1];
  // Text follows the runs that have landed, not the ones still in the air.
  const landed = useMemo(() => runs.slice(0, settled), [runs, settled]);
  const monthKm = useMemo(() => {
    const km = Array<number>(12).fill(0);
    for (const run of landed) km[run.month - 1] += run.km;
    return km;
  }, [landed]);
  const blockHeight = (run: RunItem) => Math.max(2, run.km * pxPerKm - 1);
  // Falling runs already take up their space, so hold each total down on top of what has landed.
  const airborne = Array<number>(12).fill(0);
  if (!skipped) for (const run of falling.slice(settled)) airborne[run.month - 1] += blockHeight(run) + 1;
  const totalKm = monthKm.reduce((a, b) => a + b, 0);
  const busiest = data.highlights.busiest_month;
  const lastRun = runs[runs.length - 1];
  const racePending = !skipped && lastRun?.is_race && racesById.has(lastRun.id) && !held.current.has(lastRun.id);
  const finished = settled >= runs.length && !holding && !racePending;
  // One card per run: it appears as that run lands and stays until the next one lands. A race's
  // card leaves when its pause ends instead, so it isn't still up while the next runs fall.
  const latest = landed[landed.length - 1];
  const shownRace = latest?.is_race ? (racesById.get(latest.id) ?? null) : null;
  const raceLeaving = !!shownRace && !holding && held.current.has(shownRace.id);

  // The ending: result, then this year against last year, day by day.
  const [ending, setEnding] = useState<"wait" | "run" | "end">("wait");
  const hasRace = data.previous_days.length > 0;
  const endRace = useCallback(() => setEnding("end"), []);
  const yearRace = useYearRace(data, ending, endRace);
  useEffect(() => {
    if (!finished || ending !== "wait") return;
    const timer = window.setTimeout(() => setEnding(hasRace && !reduced ? "run" : "end"), hasRace && !reduced ? ADMIRE_MS : 0);
    return () => window.clearTimeout(timer);
  }, [finished, ending, hasRace, reduced]);
  useEffect(() => {
    if (ending === "end") onDone();
  }, [ending, onDone]);

  function skip() {
    if (finished) {
      setEnding("end");
      return;
    }
    setHolding(null);
    setSkipped(true);
    setCount(runs.length);
  }

  function onClick(e: React.MouseEvent) {
    if (ending === "end" || (skipped && done)) return; // let the story advance
    e.stopPropagation();
    if (holding) setHolding(null);
    else if (finished) setEnding("end");
  }

  return (
    <div className={styles.build} onClick={onClick}>
      <header className={styles.buildHead}>
        <div className={styles.buildTotal}>
          <span className={styles.num}>{fmtNumber(totalKm)}</span>
          <small>km</small>
          <span className={styles.buildCount}>
            {finished ? `in ${runs.length} runs` : `${settled} / ${runs.length} runs`}
          </span>
        </div>
      </header>

      <div className={styles.tickerWrap} aria-live="polite">
        {shownRace && !finished && !skipped ? (
          // Same key throughout, so it pops once.
          <RaceTicker
            key={`race-${shownRace.id}`}
            race={shownRace}
            where={spotName(shownRace, data.places)}
            number={data.races.findIndex((r) => r.id === shownRace.id) + 1}
            total={data.races.length}
            paused={holding?.id === shownRace.id}
            leaving={raceLeaving}
          />
        ) : latest && !latest.is_race && !finished && !skipped ? (
          // Same key for every run: only the text changes. Fading each one in left them all
          // half see-through, as the next lands before the fade is over.
          <div key="run" className={styles.ticker}>
            <span className={styles.tickerTag}>
              {fmtDate(latest.date, false)}
              {latest.indoor ? " · indoor" : latest.lat != null && <> · <Spot at={latest} name={spotName(latest, data.places)} /></>}
            </span>
            <strong className={styles.tickerName}>
              {latest.name}
            </strong>
            <span className={styles.tickerStats}>
              <b>{latest.km.toFixed(1)}</b> km
              <i>·</i>
              <b>{fmtPace(latest.pace_s)}</b> /km
            </span>
          </div>
        ) : finished ? (
          // Nothing about last year until the race against it starts.
          hasRace && ending !== "wait" && <YearCard key={ending === "run" ? "live" : "result"} race={yearRace} data={data} live={ending === "run"} />
        ) : skipped || latest ? null : (
          <div className={styles.ticker}>
            <span className={styles.tickerTag}>Get ready</span>
            <strong className={styles.tickerName}>{runs.length} runs incoming</strong>
          </div>
        )}
      </div>

      <div
        className={`${styles.chart} ${hasRace && ending !== "wait" ? styles.chartRacing : ""}`}
        onAnimationEnd={onLanded}
        ref={chartRef}
        style={{ "--chart-h": `${chartH}px` } as React.CSSProperties}
      >
        {columns.map((col, i) => {
          const isBusiest = finished && busiest?.month === i + 1;
          const hit = newest && newest.month === i + 1 && !done;
          return (
            <div
              key={i}
              className={`${styles.col} ${isBusiest ? styles.colBest : ""}`}
            >
              <span
                className={`${styles.colTotal} ${monthKm[i] ? styles.colTotalOn : ""}`}
                style={airborne[i] ? { transform: `translateY(${airborne[i]}px)` } : undefined}
              >
                {monthKm[i] ? Math.round(monthKm[i]) : ""}
              </span>
              <div className={styles.stack}>
                {hit && <span key={count} className={`${styles.impact} ${newest?.is_race ? styles.impactRace : ""}`} />}
                {col.map((run, j) => (
                  <div
                    key={run.id}
                    data-run={run.id}
                    className={`${styles.block} ${run.is_race ? styles.blockRace : ""} ${run.indoor ? styles.blockIndoor : ""} ${
                      skipped ? styles.blockQuick : ""
                    } ${holding?.id === run.id ? styles.blockFocus : ""}`}
                    style={
                      {
                        height: `${blockHeight(run)}px`,
                        background: run.is_race ? undefined : paceColor(run.pace_s, fast, slow, theme.pace),
                        "--wait": skipped ? `${(j * 37 + i * 53) % 520}ms` : undefined,
                      } as React.CSSProperties
                    }
                    title={`${fmtDate(run.date)} · ${run.name} · ${run.km.toFixed(1)} km @ ${fmtPace(run.pace_s)}/km${run.indoor ? " · indoor" : ""}`}
                  >
                    {run.is_race && run.km * pxPerKm > 16 && <span className={styles.blockR}>R</span>}
                  </div>
                ))}
              </div>
              <span className={styles.colLabel}>
                {MONTHS[i].slice(0, 1)}
                <span className={styles.colLabelRest}>{MONTHS[i].slice(1)}</span>
              </span>
            </div>
          );
        })}
        {hasRace && ending !== "wait" && <YearLines race={yearRace} year={data.year} width={chartW} height={chartH} />}
      </div>

      <footer className={styles.buildFoot}>
        <div className={styles.legend}>
          <span>Slower</span>
          <span className={styles.legendBar} />
          <span>Faster</span>
          <span className={styles.legendRace}><b>R</b> Race</span>
          <span className={styles.legendIndoor}>
            <i /> Indoor
          </span>
        </div>
        {/* Hidden rather than removed when done: losing its row would resize the whole chart. */}
        <button
          style={ending === "end" || (skipped && done) ? { visibility: "hidden" } : undefined}
          className={`${styles.ghostBtn} ${styles.noVideo}`} onClick={(e) => { e.stopPropagation(); skip(); }}>
          Skip to the end »
        </button>
      </footer>

    </div>
  );
}

/** " · Sydney 2026" for the previous best (country if the place has no name). */
function bestWhere(race: Race) {
  const best = race.previous_best;
  if (!best) return "";
  const where = best.place ?? countryAt(best.lat, best.lng)?.name;
  return ` · ${[where, best.date.slice(0, 4)].filter(Boolean).join(" ")}`;
}

/** The run card, in race colours, while the chart pauses on a race. Full details are on the Races slide. */
function RaceTicker({ race, where, number, total, paused, leaving }: { race: Race; where: string | null; number: number; total: number; paused: boolean; leaving: boolean }) {
  return (
    <div
      className={`${styles.ticker} ${styles.tickerRace} ${styles.tickerRaceBig} ${leaving ? styles.tickerLeaving : ""}`}
      style={{ "--hold": `${HOLD_MS}ms` } as React.CSSProperties}
    >
      <span className={styles.tickerTag}>
        Race {number} of {total} · {race.category}
      </span>
      <strong className={styles.tickerName}>
        {race.name}
      </strong>
      <span className={styles.raceTickerLine}>
        <span className={styles.raceTime}>{fmtDuration(race.time_s)}</span>
        <Spot at={race} name={where} />
      </span>
      {race.first_time ? (
        <span className={styles.raceTickerLine}>
          <span className={styles.pb}>Debut</span>
          <span className={styles.raceNote}>First {race.category.toLowerCase()} on record</span>
        </span>
      ) : race.is_pb && race.previous_best_s ? (
        <>
          <span className={styles.raceTickerLine}>
            <span className={`${styles.pb} ${styles.pbGood}`}>Personal best</span>
          </span>
          <span className={styles.raceTickerLine}>
            <b className={styles.raceSaved}>−{fmtDuration(race.previous_best_s - race.time_s)}</b>
            <span className={styles.raceNote}>prev best {fmtDuration(race.previous_best_s)}{bestWhere(race)}</span>
          </span>
        </>
      ) : race.previous_best_s ? (
        <span className={styles.raceTickerLine}>
          <span className={`${styles.raceDelta} ${styles.slower}`}>▲ {fmtDuration(race.time_s - race.previous_best_s)} off best</span>
          <span className={styles.raceNote}>best {fmtDuration(race.previous_best_s)}{bestWhere(race)}</span>
        </span>
      ) : null}
      {paused && (
        <span className={styles.holdBarMini}>
          <span />
        </span>
      )}
    </div>
  );
}
