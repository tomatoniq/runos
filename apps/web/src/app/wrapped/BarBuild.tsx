"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Flag } from "./Flag";
import { Confetti, usePrefersReducedMotion } from "./fx";
import { countryAt } from "./geo";
import {
  MONTHS,
  MONTHS_LONG,
  fmtDate,
  fmtDuration,
  fmtNumber,
  fmtPace,
  paceColor,
} from "./format";
import { useTheme } from "./themes";
import type { Race, RunItem, Wrapped } from "./types";
import styles from "./wrapped.module.css";

const FIRST_DELAY = 900;
// Every run drops at the same steady cadence, aiming for ~18s of dropping in total.
const TARGET_DROP_MS = 18000;
const MIN_STEP = 70;
const MAX_STEP = 450;
const LAND_MS = 750; // let a race block land before opening its card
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
  const [skipped, setSkipped] = useState(false);
  const [holding, setHolding] = useState<Race | null>(null);
  const [chartH, setChartH] = useState(360);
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
    const measure = () => setChartH(el.clientHeight || 360);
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

  // The drop loop. Order matters: an open race card pauses everything, a race that
  // just landed opens its card, otherwise the next run drops at a steady pace.
  useEffect(() => {
    let timer: number | undefined;
    const last = runs[count - 1];
    if (holding) {
      timer = window.setTimeout(() => setHolding(null), HOLD_MS);
    } else if (last?.is_race && !skipped && !held.current.has(last.id) && racesById.has(last.id)) {
      timer = window.setTimeout(() => {
        held.current.add(last.id);
        setHolding(racesById.get(last.id) ?? null);
      }, LAND_MS);
    } else if (done) {
      onDone();
    } else {
      timer = window.setTimeout(() => setCount((c) => c + 1), count === 0 ? FIRST_DELAY : step);
    }
    return () => window.clearTimeout(timer);
  }, [count, done, holding, skipped, runs, racesById, step, onDone]);

  const landed = useMemo(() => runs.slice(0, count), [runs, count]);
  const columns = useMemo(() => {
    const cols: RunItem[][] = Array.from({ length: 12 }, () => []);
    for (const run of landed) cols[run.month - 1].push(run);
    return cols;
  }, [landed]);
  const monthKm = columns.map((col) => col.reduce((sum, r) => sum + r.km, 0));
  const totalKm = monthKm.reduce((a, b) => a + b, 0);
  const current = landed[landed.length - 1];
  const busiest = data.highlights.busiest_month;
  const finished = done && !holding;
  // The race card shows as soon as a race lands, and stays through its pause.
  const shownRace = holding ?? (current?.is_race && !finished ? (racesById.get(current.id) ?? null) : null);

  function skip() {
    setHolding(null);
    setSkipped(true);
    setCount(runs.length);
  }

  function onClick(e: React.MouseEvent) {
    if (finished) return; // let the story advance
    e.stopPropagation();
    if (holding) setHolding(null);
  }

  return (
    <div className={styles.build} onClick={onClick}>
      <header className={styles.buildHead}>
        <p className={styles.kicker}>{data.year}, one run at a time</p>
        <div className={styles.buildTotal}>
          <span className={styles.num}>{fmtNumber(totalKm)}</span>
          <small>km</small>
          <span className={styles.buildCount}>
            {count} / {runs.length} runs
          </span>
        </div>
      </header>

      <div className={styles.tickerWrap} aria-live="polite">
        {shownRace && !skipped ? (
          // One card from the moment the race lands until the pause ends (same key, so it pops once).
          <RaceTicker
            key={`race-${shownRace.id}`}
            race={shownRace}
            number={data.races.findIndex((r) => r.id === shownRace.id) + 1}
            total={data.races.length}
            paused={holding?.id === shownRace.id}
          />
        ) : current && !finished && !skipped ? (
          <div key={current.id} className={`${styles.ticker} ${current.is_race ? styles.tickerRace : ""}`}>
            <span className={styles.tickerTag}>
              {current.is_race ? "★ Race day" : fmtDate(current.date)}
              {current.indoor && " · indoor"}
            </span>
            <strong className={styles.tickerName}>
              <Flag country={countryAt(current.lat, current.lng)} />
              {current.name}
            </strong>
            <span className={styles.tickerStats}>
              <b>{current.km.toFixed(1)}</b> km
              <i>·</i>
              <b>{fmtPace(current.pace_s)}</b> /km
              {current.is_race && <><i>·</i>{fmtDate(current.date)}</>}
            </span>
          </div>
        ) : finished ? (
          <div className={`${styles.ticker} ${styles.tickerDone}`}>
            <span className={styles.tickerTag}>Busiest month</span>
            <strong className={styles.tickerName}>
              {busiest ? `${MONTHS_LONG[busiest.month - 1]}: ${fmtNumber(busiest.km, 1)} km` : "–"}
            </strong>
            <span className={styles.tickerStats}>
              {busiest?.runs} runs<span className={styles.noVideo}> · tap to continue →</span>
            </span>
          </div>
        ) : (
          <div className={styles.ticker}>
            <span className={styles.tickerTag}>Get ready</span>
            <strong className={styles.tickerName}>{runs.length} runs incoming</strong>
          </div>
        )}
      </div>

      <div
        className={styles.chart}
        ref={chartRef}
        style={{ "--chart-h": `${chartH}px` } as React.CSSProperties}
      >
        {columns.map((col, i) => {
          const isBusiest = finished && busiest?.month === i + 1;
          const hit = current && current.month === i + 1 && !done;
          return (
            <div
              key={i}
              className={`${styles.col} ${isBusiest ? styles.colBest : ""}`}
            >
              <span className={`${styles.colTotal} ${monthKm[i] ? styles.colTotalOn : ""}`}>
                {isBusiest && <span className={styles.crown}>♛</span>}
                {monthKm[i] ? Math.round(monthKm[i]) : ""}
              </span>
              <div className={styles.stack}>
                {hit && <span key={count} className={`${styles.impact} ${current?.is_race ? styles.impactRace : ""}`} />}
                {col.map((run, j) => (
                  <div
                    key={run.id}
                    className={`${styles.block} ${run.is_race ? styles.blockRace : ""} ${run.indoor ? styles.blockIndoor : ""} ${
                      skipped ? styles.blockQuick : ""
                    } ${holding?.id === run.id ? styles.blockFocus : ""}`}
                    style={
                      {
                        height: `${Math.max(2, run.km * pxPerKm - 1)}px`,
                        background: run.is_race ? undefined : paceColor(run.pace_s, fast, slow, theme.pace),
                        animationDelay: skipped ? `${(j * 37 + i * 53) % 520}ms` : undefined,
                      } as React.CSSProperties
                    }
                    title={`${fmtDate(run.date)} · ${run.name} · ${run.km.toFixed(1)} km @ ${fmtPace(run.pace_s)}/km${run.indoor ? " · indoor" : ""}`}
                  >
                    {run.is_race && run.km * pxPerKm > 16 && <span className={styles.blockStar}>★</span>}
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
      </div>

      <footer className={styles.buildFoot}>
        <div className={styles.legend}>
          <span>slower</span>
          <span className={styles.legendBar} />
          <span>faster</span>
          <span className={styles.legendRace}>★ race</span>
          <span className={styles.legendIndoor}>
            <i /> indoor
          </span>
        </div>
        {!finished && (
          <button className={`${styles.ghostBtn} ${styles.noVideo}`} onClick={(e) => { e.stopPropagation(); skip(); }}>
            Skip to the end »
          </button>
        )}
      </footer>

      {shownRace && shownRace.is_pb && !skipped && <Confetti burstKey={shownRace.id} count={50} />}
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
function RaceTicker({ race, number, total, paused }: { race: Race; number: number; total: number; paused: boolean }) {
  return (
    <div className={`${styles.ticker} ${styles.tickerRace} ${styles.tickerRaceBig}`}>
      <span className={styles.tickerTag}>
        ★ Race {number} of {total} · {race.category}
      </span>
      <strong className={styles.tickerName}>
        <Flag country={countryAt(race.lat, race.lng)} />
        {race.name}
      </strong>
      <span className={styles.raceTime}>{fmtDuration(race.time_s)}</span>
      {race.first_time ? (
        <span className={styles.raceTickerLine}>
          <span className={styles.pb}>Debut</span>
          <span className={styles.raceNote}>First {race.category.toLowerCase()} on record</span>
        </span>
      ) : race.is_pb && race.previous_best_s ? (
        <span className={styles.raceTickerLine}>
          <span className={styles.pb}>Personal best</span>
          <span className={`${styles.raceDelta} ${styles.faster}`}>▼ {fmtDuration(race.previous_best_s - race.time_s)} faster</span>
          <span className={styles.raceNote}>prev best {fmtDuration(race.previous_best_s)}{bestWhere(race)}</span>
        </span>
      ) : race.previous_best_s ? (
        <span className={styles.raceTickerLine}>
          <span className={`${styles.raceDelta} ${styles.slower}`}>▲ {fmtDuration(race.time_s - race.previous_best_s)} off best</span>
          <span className={styles.raceNote}>best {fmtDuration(race.previous_best_s)}{bestWhere(race)}</span>
        </span>
      ) : null}
      {paused && (
        <span className={styles.holdBarMini} style={{ "--hold": `${HOLD_MS}ms` } as React.CSSProperties}>
          <span />
        </span>
      )}
    </div>
  );
}
