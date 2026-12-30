"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Spot, spotName } from "./Spot";
import { usePrefersReducedMotion, type OnLeft, alignToPixels, cellAt } from "./fx";
import {
  MONTHS,
  fmtDate,
  fmtDuration,
  fmtNumber,
  fmtPace,
  paceColor,
  paceRange,
} from "./format";
import { pixel, useTheme } from "./themes";
import PaceLegend from "./PaceLegend";
import Scale from "./Scale";
import { RACE_MS, YearCard, YearLines, useYearRace, type YearRacePhase } from "./YearRace";
import type { Race, RunItem, Wrapped } from "./types";
import styles from "./wrapped.module.css";

const FIRST_DELAY = 900;
// Every run drops at the same steady cadence, aiming for ~18s of dropping in total.
const TARGET_DROP_MS = 18000;
const MIN_STEP = 70;
const MAX_STEP = 450;
// The ending: the wave and big total, then both years on the start line, then the race.
// The celebration's own steps are timed in the stylesheet (.chartCheer, .cheer) to fit CHEER_MS.
const CHEER_MS = 4100;
const READY_MS = 1400;
// Flowing: the two years on the start line and their race, 6 seconds in all, then a look at the result.
const OPENING_READY_MS = 800;
const OPENING_RACE_MS = 5200;
const RESULT_MS = 2000;
const CLEAR_MS = 700; // and their lines fading away, before the runs
const LAND_MS = 100; // a beat between a race landing and its pause starting
// Flowing: 15 runs a second, or 5 while a race's card is up. Just under, as each waits for the next frame.
const FLOW_STEP_MS = 61;
const CARD_STEP_MS = 195;
const HOLD_MS = 2000; // pause on each race (tap to carry on sooner)

/**
 * `flowing`: this year against last year comes first, then the runs, which end up on show. Races don't stop the runs from
 * dropping: each gets a card over the chart instead, pointing at its block.
 */
export default function BarBuild({ data, onDone, onLeft, flowing = false, onRuns }: { data: Wrapped; onDone: () => void; onLeft: OnLeft; flowing?: boolean; /** Told whether it has got to the runs. */ onRuns?: (on: boolean) => void }) {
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
  const [cards, setCards] = useState<RaceCard[]>([]); // flowing: the races' cards that are up
  const slowed = cards.some((c) => !c.leaving);
  const done = count >= runs.length;
  const hasRace = data.previous_days.length > 0;
  // Flowing: the two years' race, before anything drops.
  const [opening, setOpening] = useState<YearRacePhase | "clearing" | "over">(flowing && hasRace && !reduced ? "ready" : "over");
  const opened = opening === "over";
  const toRuns = opened || opening === "clearing";
  useEffect(() => onRuns?.(toRuns && hasRace), [toRuns, hasRace, onRuns]);
  const step = flowing ? FLOW_STEP_MS : Math.min(MAX_STEP, Math.max(MIN_STEP, TARGET_DROP_MS / Math.max(1, runs.length)));

  const racesById = useMemo(() => new Map(data.races.map((r) => [r.id, r])), [data.races]);

  // Scale bars to the busiest month so the final chart fills the height.
  const maxKm = Math.max(1, ...data.months.map((m) => m.km));
  // Leave room for the chart's top padding and the month total label above each bar.
  const pxPerKm = Math.max(0.1, (chartH - 56) / maxKm);

  const [fast, slow] = useMemo(() => paceRange(runs), [runs]);

  useLayoutEffect(() => {
    const el = chartRef.current;
    if (!el) return;
    const measure = () => {
      alignToPixels(el);
      setChartH(el.clientHeight || 360);
      setChartW(el.clientWidth || 360);
    };
    measure();
    const settled = window.setTimeout(measure, 700); // once the slide has finished arriving
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      window.clearTimeout(settled);
      observer.disconnect();
    };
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
    if (!opened) return;
    let timer: number | undefined;
    const last = runs[count - 1];
    if (holding) {
      timer = window.setTimeout(() => setHolding(null), HOLD_MS);
    } else if (!flowing && last?.is_race && !skipped && !held.current.has(last.id) && racesById.has(last.id)) {
      if (!allDown) return; // still falling: this runs again when it lands
      timer = window.setTimeout(() => {
        held.current.add(last.id);
        setHolding(racesById.get(last.id) ?? null);
      }, LAND_MS);
    } else if (done) {
      if (skipped) onDone(); // free to move on; otherwise the race against last year comes first
    } else {
      timer = window.setTimeout(() => setCount((c) => c + 1), count === 0 ? FIRST_DELAY : slowed ? CARD_STEP_MS : step);
    }
    return () => window.clearTimeout(timer);
  }, [count, allDown, done, holding, skipped, flowing, opened, slowed, runs, racesById, step, onDone]);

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
  // Both ends of a block sit on whole pixels, so the gaps between them are all the same. Worked out in the
  // browser's own units (1/64px), or a tall stack's rounding would add up to a pixel.
  const px = pixel();
  const stacked = useMemo(() => {
    const unit = (v: number) => Math.round(v * 64) / 64;
    const gap = Math.floor(px * 64 + 0.001) / 64;
    const km = Array<number>(12).fill(0);
    const edge = Array<number>(12).fill(0);
    return new Map(
      runs.map((run) => {
        const m = run.month - 1;
        km[m] += run.km;
        const top = Math.max(edge[m] + gap + gap, unit(Math.round((km[m] * pxPerKm) / px) * px));
        const height = top - edge[m] - gap;
        const from = edge[m];
        edge[m] = top;
        return [run.id, { from, height }];
      }),
    );
  }, [runs, pxPerKm, px]);
  const blockHeight = (run: RunItem) => stacked.get(run.id)?.height ?? 2;
  // Falling runs already take up their space, so hold each total down on top of what has landed.
  const airborne = Array<number>(12).fill(0);
  if (!skipped) for (const run of falling.slice(settled)) airborne[run.month - 1] += blockHeight(run) + px;
  const totalKm = monthKm.reduce((a, b) => a + b, 0);
  const busiest = data.highlights.busiest_month;
  const lastRun = runs[runs.length - 1];
  const racePending = !flowing && !skipped && lastRun?.is_race && racesById.has(lastRun.id) && !held.current.has(lastRun.id);
  const finished = settled >= runs.length && !holding && !racePending;
  // One card per run: it appears as that run lands and stays until the next one lands. A race's
  // card leaves when its pause ends instead, so it isn't still up while the next runs fall.
  const latest = landed[landed.length - 1];
  const shownRace = !flowing && latest?.is_race ? (racesById.get(latest.id) ?? null) : null;
  const raceLeaving = !!shownRace && !holding && held.current.has(shownRace.id);

  // Flowing: a card for each race as it lands, for as long as the pause would be.
  const carded = useRef(0); // runs already looked at
  useEffect(() => {
    if (!flowing) return;
    if (skipped) {
      setCards([]);
      return;
    }
    const fresh = runs.slice(carded.current, settled).filter((run) => racesById.has(run.id));
    carded.current = Math.max(carded.current, settled);
    for (const run of fresh) {
      const block = stacked.get(run.id);
      if (!block) continue;
      setCards((shown) => [...shown, placeCard(run, block, shown, chartW, chartH)]);
      // Its time is up: the runs speed up again, unless another card is still showing, and it goes just after.
      window.setTimeout(() => {
        setCards((shown) => shown.map((c) => (c.id === run.id ? { ...c, leaving: true } : c)));
        window.setTimeout(() => setCards((shown) => shown.filter((c) => c.id !== run.id)), CARD_LINGER_MS + CARD_FADE_MS);
      }, CARD_HOLD_MS - CARD_LINGER_MS);
    }
  }, [flowing, skipped, settled, runs, racesById, stacked, chartW, chartH]);

  // The ending: a celebration, then this year against last year, day by day.
  const [ending, setEnding] = useState<YearRacePhase>("wait");
  const endRace = useCallback(() => (flowing ? setOpening("end") : setEnding("end")), [flowing]);
  const racePhase: YearRacePhase = !flowing ? ending : opening === "ready" || opening === "run" ? opening : "end";
  const yearRace = useYearRace(data, racePhase, endRace, flowing ? OPENING_RACE_MS : undefined);
  useEffect(() => {
    const [wait, next] = opening === "ready" ? ([OPENING_READY_MS, "run"] as const) : opening === "end" ? ([RESULT_MS, "clearing"] as const) : opening === "clearing" ? ([CLEAR_MS, "over"] as const) : [0, null];
    if (!next) return;
    const timer = window.setTimeout(() => setOpening(next), wait);
    return () => window.clearTimeout(timer);
  }, [opening]);
  useEffect(() => {
    if (!finished) return;
    if (ending === "wait") {
      setEnding(reduced ? "end" : "cheer");
      return;
    }
    if (ending !== "cheer" && ending !== "ready") return;
    const cheering = ending === "cheer";
    const timer = window.setTimeout(
      () => setEnding(flowing || !hasRace ? "end" : cheering ? "ready" : "run"),
      cheering ? CHEER_MS : READY_MS,
    );
    return () => window.clearTimeout(timer);
  }, [finished, ending, hasRace, flowing, reduced]);
  const racing = flowing ? !opened : hasRace && (ending === "ready" || ending === "run" || ending === "end");
  useEffect(() => {
    if (ending === "end") onDone();
  }, [ending, onDone]);

  // The time left, worked out afresh at each race and stage and now and then between them.
  const stretch = Math.floor(count / 10);
  const paused = holding !== null;
  useEffect(() => {
    const race = hasRace ? RACE_MS : 0;
    const ready = hasRace && !flowing ? READY_MS + race : 0;
    // Flowing: what's left of the opening, as each part of it starts.
    const first = { ready: OPENING_READY_MS + OPENING_RACE_MS + RESULT_MS + CLEAR_MS, run: OPENING_RACE_MS + RESULT_MS + CLEAR_MS, end: RESULT_MS + CLEAR_MS, clearing: CLEAR_MS, over: 0, wait: 0, cheer: 0 }[opening];
    if (ending === "end") onLeft(0);
    else if (ending === "run") onLeft(race);
    else if (ending === "ready") onLeft(ready);
    else if (ending === "cheer") onLeft(CHEER_MS + ready);
    else if (skipped) onLeft(1100 + CHEER_MS + ready);
    else {
      const races = runs.slice(stretch * 10).filter((r) => r.is_race && !held.current.has(r.id)).length;
      onLeft(first + (stretch ? 0 : FIRST_DELAY) + (runs.length - stretch * 10) * step + races * (flowing ? CARD_HOLD_MS * (1 - step / CARD_STEP_MS) : HOLD_MS + LAND_MS + 500) + (paused ? HOLD_MS : 0) + 800 + CHEER_MS + ready);
    }
  }, [stretch, paused, ending, opening, skipped, hasRace, flowing, runs, step, onLeft]);

  function skip() {
    if (finished) {
      setEnding("end");
      return;
    }
    setHolding(null);
    setOpening("over");
    setSkipped(true);
    setCount(runs.length);
  }

  function onClick(e: React.MouseEvent) {
    if (ending === "end" || (skipped && done)) return;
    if (!holding && !racing && (e.target as Element).closest("[data-run], [data-set]")) return; // its details
    e.stopPropagation();
    if (!opened) setOpening("over");
    else if (holding) setHolding(null);
    else if (finished) setEnding(!flowing && hasRace && ending !== "run" ? "run" : "end");
  }

  return (
    <div className={styles.build} onClick={onClick}>
      <header className={styles.buildHead}>
        <div className={`${styles.buildTotal} ${ending === "cheer" ? styles.totalAway : opened ? "" : styles.totalWaiting}`}>
          <span className={styles.num}>{fmtNumber(totalKm)}</span>
          <small>km</small>
          <span className={styles.buildCount}>
            {finished ? `in ${runs.length} runs` : `${settled} / ${runs.length} runs`}
          </span>
        </div>
      </header>

      <div className={styles.tickerWrap} aria-live="polite">
        {flowing && !opened ? (
          <div className={opening === "clearing" ? styles.clearing : undefined}>
            <YearCard key={racePhase === "end" ? "result" : "live"} race={yearRace} data={data} phase={racePhase} bare={flowing} />
          </div>
        ) : shownRace && !finished && !skipped ? (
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
        ) : latest && (flowing || !latest.is_race) && !finished && !skipped ? (
          // Same key for every run: only the text changes. Fading each one in left them all
          // half see-through, as the next lands before the fade is over.
          <div key="run" className={`${styles.ticker} ${flowing ? styles.tickerBare : ""}`} data-ticker>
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
          ending === "cheer" ? (
            <div className={styles.cheer} aria-hidden>
              <span><b className={styles.num}>{fmtNumber(totalKm)}</b> km</span>
              <span>in {runs.length} runs</span>
            </div>
          ) : (
            (racing || (flowing && hasRace)) && <YearCard key={racePhase === "end" ? "result" : "live"} race={yearRace} data={data} phase={racePhase} bare={flowing} />
          )
        ) : skipped || latest || !theme.plain ? null : (
          <div className={`${styles.ticker} ${flowing ? styles.tickerBare : ""}`}>
            <span className={styles.tickerTag}>Distance by month</span>
            <strong className={styles.tickerName}>{runs.length} runs</strong>
          </div>
        )}
      </div>

      <div
        className={`${styles.chart} ${ending === "cheer" ? styles.chartCheer : ""} ${racing ? styles.chartRacing : ""} ${opening === "clearing" ? styles.chartClearing : ""}`}
        onAnimationEnd={onLanded}
        ref={chartRef}
        style={{ "--chart-h": `${chartH}px` } as React.CSSProperties}
      >
        {/* The months' scale, then the running total's once the two years are racing. */}
        {racing ? <Scale key="years" top={yearRace.top} style={{ height: chartH - 34 }} /> : <Scale key="months" top={maxKm} style={{ height: maxKm * pxPerKm }} />}
        {columns.map((col, i) => {
          const isBusiest = finished && busiest?.month === i + 1;
          const hit = newest && newest.month === i + 1 && !skipped;
          return (
            <div
              key={i}
              className={`${styles.col} ${styles.cell} ${isBusiest ? styles.colBest : ""}`}
              style={{ "--month": i, ...cellAt(i, 12) } as React.CSSProperties}
            >
              <span
                data-set={monthKm[i] ? `month:${i + 1}` : undefined}
                className={`${styles.colTotal} ${monthKm[i] ? styles.colTotalOn : ""}`}
                style={airborne[i] ? { transform: `translateY(${airborne[i]}px)` } : undefined}
              >
                {monthKm[i] ? Math.round(monthKm[i]) : ""}
              </span>
              <div className={styles.stack}>
                {hit && <span key={count} className={`${styles.impact} ${newest?.is_race ? styles.impactRace : ""} ${done ? styles.impactLast : ""}`} />}
                {col.map((run, j) => (
                  <div
                    key={run.id}
                    data-run={run.id}
                    className={`${styles.block} ${run.is_race ? styles.blockRace : ""} ${run.indoor ? styles.blockIndoor : ""} ${
                      skipped ? styles.blockQuick : run.id === lastRun.id ? styles.blockLast : ""
                    } ${holding?.id === run.id || cards.some((c) => c.id === run.id) ? styles.blockFocus : ""}`}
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
              <span className={styles.colLabel} data-set={monthKm[i] ? `month:${i + 1}` : undefined}>
                {MONTHS[i].slice(0, 1)}
                <span className={styles.colLabelRest}>{MONTHS[i].slice(1)}</span>
              </span>
            </div>
          );
        })}
        {cards.map((c) => (
          <div key={c.id} className={`${styles.raceFloat} ${c.leaving ? styles.raceFloatOut : ""}`} style={{ "--linger": `${CARD_LINGER_MS}ms`, "--fade": `${CARD_FADE_MS}ms` } as React.CSSProperties}>
            <svg aria-hidden>
              <line x1={c.block[0]} y1={c.block[1]} x2={c.edge[0]} y2={c.edge[1]} />
              <circle cx={c.block[0]} cy={c.block[1]} r={3.5} />
            </svg>
            <div style={{ left: c.left, top: c.top, width: c.width, height: CARD_H }}>
              <RaceSummary race={racesById.get(c.id)!} where={spotName(racesById.get(c.id)!, data.places)} number={data.races.findIndex((r) => r.id === c.id) + 1} total={data.races.length} short />
            </div>
          </div>
        ))}
        {racing && <YearLines phase={racePhase} race={yearRace} year={data.year} width={chartW} height={chartH} />}
      </div>

      <footer className={styles.buildFoot}>
        <PaceLegend />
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

type Point = [number, number];
type RaceCard = { id: string; leaving?: boolean; left: number; top: number; width: number; block: Point; edge: Point };
const CARD_H = 84;
const CARD_HOLD_MS = 2000;
const CARD_LINGER_MS = 300; // still up as the runs speed up again
const CARD_FADE_MS = 500;

/** Whether two lines cross. */
function crossing(a: Point, b: Point, c: Point, d: Point) {
  const side = (p: Point, q: Point, r: Point) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
}

/**
 * Where a race's card goes: on the far right until July, where no runs have dropped yet, and from July on the far left,
 * over the months already done. As level with its race as it can be, clear of the other cards and their lines. In pixels from the chart's top left.
 */
function placeCard(run: RunItem, block: { from: number; height: number }, others: RaceCard[], W: number, H: number): RaceCard {
  const column = W / 12;
  const gap = Math.min(12, Math.max(3, W / 100)); // about the space between columns
  const [x0, x1] = [(run.month - 1) * column, run.month * column - gap];
  const onRight = run.month < 7;
  const room = (onRight ? W - gap - x1 : x0) - 12; // without covering its own block
  const width = Math.round(Math.max(150, Math.min(236, W * 0.58, room)));
  const left = onRight ? W - gap - width : 0;
  const y = H - block.from - block.height / 2;
  const near = onRight ? left : left + width;
  const at: Point = [onRight ? x1 : x0, y];
  // Rows down the chart; the best is free, has a line that crosses no other, and is nearest the race's height.
  const rows = Math.max(1, Math.floor((H - 4) / (CARD_H + 8)));
  let best = { cost: Infinity, top: 4 };
  for (let row = 0; row < rows; row++) {
    const top = 4 + row * (CARD_H + 8);
    const middle: Point = [near, top + CARD_H / 2];
    let cost = Math.abs(middle[1] - y);
    for (const o of others) {
      if (o.top === top && o.left < left + width && left < o.left + o.width) cost += 10000;
      if (crossing(at, middle, o.block, o.edge)) cost += 1000;
    }
    if (cost < best.cost) best = { cost, top };
  }
  return { id: run.id, left, top: best.top, width, block: at, edge: [near, best.top + CARD_H / 2] };
}

/** What a race's card says. Full details are on the Races slide. */
function RaceSummary({ race, where, number, total, short }: { race: Race; where: string | null; number: number; total: number; short?: boolean }) {
  const { plain } = useTheme();
  return (
    <>
      <span className={`${styles.tickerTag} ${styles.raceTickerTop}`}>
        Race {number}
        {!short && ` of ${total}`} · {short && race.category === "Half Marathon" ? "Half" : race.category}
        {race.first_time ? (
          <span className={styles.pb}>{plain ? "First" : "Debut"}</span>
        ) : race.is_pb ? (
          <span className={`${styles.pb} ${styles.pbGood}`}>PB</span>
        ) : null}
      </span>
      <strong className={styles.tickerName}>
        {race.name}
      </strong>
      <span className={styles.raceTickerLine}>
        <span className={styles.raceTime}>{fmtDuration(race.time_s)}</span>
        <Spot at={race} name={where} />
      </span>
    </>
  );
}

/** The run card, in race colours, while the chart pauses on a race. Full details are on the Races slide. */
function RaceTicker({ race, where, number, total, paused, leaving }: { race: Race; where: string | null; number: number; total: number; paused: boolean; leaving: boolean }) {
  return (
    <div
      className={`${styles.ticker} ${styles.tickerRace} ${styles.tickerRaceBig} ${leaving ? styles.tickerLeaving : ""}`}
      style={{ "--hold": `${HOLD_MS}ms` } as React.CSSProperties}
    >
      <RaceSummary race={race} where={where} number={number} total={total} />
      {paused && (
        <span className={styles.holdBarMini}>
          <span />
        </span>
      )}
    </div>
  );
}
