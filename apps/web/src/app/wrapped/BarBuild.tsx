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
  raceTitle,
} from "./format";
import { pixel, useTheme } from "./themes";
import PaceLegend from "./PaceLegend";
import Scale from "./Scale";
import { YearCard, YearLines, useYearRace, type YearRacePhase } from "./YearRace";
import type { Race, RunItem, Wrapped } from "./types";
import styles from "./wrapped.module.css";

const FIRST_DELAY = 400;
// The ending: the wave and big total, then the result against last year.
// The celebration's own steps are timed in the stylesheet (.chartCheer, .cheer) to fit CHEER_MS.
const CHEER_MS = 3200;
// The opening: the heading, large, settling into place (see Opening), then the two years on the start
// line, their race, and a look at the result.
const OPENING_READY_MS = 1700;
const OPENING_RACE_MS = 5200;
const RESULT_MS = 2000;
const CLEAR_MS = 700; // and their lines fading away, before the runs
// 15 runs a second, or 5 while a race's card is up. Just under, as each waits for the next frame.
const FLOW_STEP_MS = 61;
const CARD_STEP_MS = 195;

/**
 * This year against last year comes first, then every run stacks up by month, and they end up on show. Races don't stop
 * the runs from dropping: each gets a card over the chart, pointing at its block.
 */
export default function BarBuild({ data, onDone, onLeft, onRuns }: { data: Wrapped; onDone: () => void; onLeft: OnLeft; /** Told whether it has got to the runs. */ onRuns?: (on: boolean) => void }) {
  const runs = data.runs;
  const theme = useTheme();
  const reduced = usePrefersReducedMotion();
  const [count, setCount] = useState(0);
  const [settled, setSettled] = useState(0); // runs that have touched down
  const [skipped, setSkipped] = useState(false);
  const [chartH, setChartH] = useState(360);
  const [chartW, setChartW] = useState(360);
  const chartRef = useRef<HTMLDivElement>(null);
  const [cards, setCards] = useState<RaceCard[]>([]); // the races' cards that are up
  const slowed = cards.some((c) => !c.leaving);
  const done = count >= runs.length;
  const hasRace = data.previous_days.length > 0;
  // The two years' race, before anything drops.
  const [opening, setOpening] = useState<YearRacePhase | "clearing" | "over">(hasRace && !reduced ? "ready" : "over");
  const opened = opening === "over";
  const toRuns = opened || opening === "clearing";
  useEffect(() => onRuns?.(toRuns && hasRace), [toRuns, hasRace, onRuns]);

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

  // The drop loop: the next run at a steady pace, slower while a race's card is up.
  useEffect(() => {
    if (!opened) return;
    if (done) {
      if (skipped) onDone(); // free to move on; otherwise the celebration comes first
      return;
    }
    const timer = window.setTimeout(() => setCount((c) => c + 1), count === 0 ? FIRST_DELAY : slowed ? CARD_STEP_MS : FLOW_STEP_MS);
    return () => window.clearTimeout(timer);
  }, [count, done, skipped, opened, slowed, onDone]);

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
  const finished = settled >= runs.length;
  // One card per run: it appears as that run lands and stays until the next one lands.
  const latest = landed[landed.length - 1];

  // A card for each race as it lands.
  const carded = useRef(0); // runs already looked at
  useEffect(() => {
    if (skipped) {
      setCards([]);
      return;
    }
    const fresh = runs.slice(carded.current, settled).filter((run) => racesById.has(run.id));
    carded.current = Math.max(carded.current, settled);
    for (const run of fresh) {
      const block = stacked.get(run.id);
      if (!block) continue;
      // Each column's height as it will be while the card is up: its total sits just above.
      const tops = Array<number>(12).fill(0);
      for (const r of runs.slice(0, runs.indexOf(run) + 1 + Math.ceil(CARD_HOLD_MS / CARD_STEP_MS))) {
        const b = stacked.get(r.id);
        if (b) tops[r.month - 1] = b.from + b.height;
      }
      setCards((shown) => [...shown, placeCard(run, block, shown, tops, chartW, chartH)]);
      // Its time is up: the runs speed up again, unless another card is still showing, and it goes just after.
      window.setTimeout(() => {
        setCards((shown) => shown.map((c) => (c.id === run.id ? { ...c, leaving: true } : c)));
        window.setTimeout(() => setCards((shown) => shown.filter((c) => c.id !== run.id)), CARD_LINGER_MS + CARD_FADE_MS);
      }, CARD_HOLD_MS - CARD_LINGER_MS);
    }
  }, [skipped, settled, runs, racesById, stacked, chartW, chartH]);

  // The ending: a celebration, then the result against last year.
  const [ending, setEnding] = useState<YearRacePhase>("wait");
  const endRace = useCallback(() => setOpening("end"), []);
  const racePhase: YearRacePhase = opening === "ready" || opening === "run" ? opening : "end";
  const yearRace = useYearRace(data, racePhase, endRace, OPENING_RACE_MS);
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
    if (ending !== "cheer") return;
    const timer = window.setTimeout(() => setEnding("end"), CHEER_MS);
    return () => window.clearTimeout(timer);
  }, [finished, ending, reduced]);
  const racing = !opened;
  useEffect(() => {
    if (ending === "end") onDone();
  }, [ending, onDone]);

  // The time left, worked out afresh at each stage and now and then between them.
  const stretch = Math.floor(count / 10);
  useEffect(() => {
    // What's left of the opening, as each part of it starts.
    const first = { ready: OPENING_READY_MS + OPENING_RACE_MS + RESULT_MS + CLEAR_MS, run: OPENING_RACE_MS + RESULT_MS + CLEAR_MS, end: RESULT_MS + CLEAR_MS, clearing: CLEAR_MS, over: 0, wait: 0, cheer: 0 }[opening];
    if (ending === "end") onLeft(0);
    else if (ending === "cheer") onLeft(CHEER_MS);
    else if (skipped) onLeft(1100 + CHEER_MS);
    else {
      const races = runs.slice(stretch * 10).filter((r) => r.is_race).length;
      onLeft(first + (stretch ? 0 : FIRST_DELAY) + (runs.length - stretch * 10) * FLOW_STEP_MS + races * CARD_HOLD_MS * (1 - FLOW_STEP_MS / CARD_STEP_MS) + 800 + CHEER_MS);
    }
  }, [stretch, ending, opening, skipped, runs, onLeft]);

  function skip() {
    if (finished) {
      setEnding("end");
      return;
    }
    setOpening("over");
    setSkipped(true);
    setCount(runs.length);
  }

  function onClick(e: React.MouseEvent) {
    if (ending === "end" || (skipped && done)) return;
    if (!racing && (e.target as Element).closest("[data-run], [data-set]")) return; // its details
    e.stopPropagation();
    if (!opened) setOpening("over");
    else if (finished) setEnding("end");
  }

  return (
    // During the opening there's no total yet: the comparison moves up and the chart is taller. Both ease back once it has gone.
    <div className={`${styles.build} ${!opened ? styles.buildOpening : ""} ${opening === "ready" ? styles.buildArriving : ""}`} onClick={onClick}>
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
        {!opened ? (
          <div className={opening === "clearing" ? styles.clearing : undefined}>
            <YearCard key={racePhase === "end" ? "result" : "live"} race={yearRace} data={data} phase={racePhase} />
          </div>
        ) : latest && !finished && !skipped ? (
          // Same key for every run: only the text changes. Fading each one in left them all
          // half see-through, as the next lands before the fade is over.
          <div key="run" className={`${styles.ticker} ${styles.tickerBare}`} data-ticker>
            <span className={styles.tickerTag}>
              {fmtDate(latest.date, false)}
              {latest.indoor ? " · indoor" : latest.lat != null && <> · <Spot at={latest} name={spotName(latest, data.places)} /></>}
            </span>
            <strong className={styles.tickerName}>
              {latest.is_race ? raceTitle(latest.name) : latest.name}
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
            hasRace && <YearCard key={racePhase === "end" ? "result" : "live"} race={yearRace} data={data} phase={racePhase} />
          )
        ) : skipped || latest || !theme.plain ? null : (
          <div className={`${styles.ticker} ${styles.tickerBare}`}>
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
        {racing ? <Scale key="years" top={yearRace.top} inside style={{ height: chartH - 34 }} /> : <Scale key="months" top={maxKm} style={{ height: maxKm * pxPerKm }} />}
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
                    } ${cards.some((c) => c.id === run.id) ? styles.blockFocus : ""}`}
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
              <RaceSummary race={racesById.get(c.id)!} where={spotName(racesById.get(c.id)!, data.places)} number={data.races.findIndex((r) => r.id === c.id) + 1} />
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

/** How long all of it takes, start to finish. */
export function buildMs(data: Wrapped) {
  const onScreen = (ms: number) => Math.ceil((ms * 60) / 1000) * (1000 / 60); // each drop waits for the next frame
  const [step, slow] = [onScreen(FLOW_STEP_MS), onScreen(CARD_STEP_MS)];
  const races = data.runs.filter((r) => r.is_race).length;
  const opening = data.previous_days.length ? OPENING_READY_MS + OPENING_RACE_MS + RESULT_MS + CLEAR_MS : 0;
  return opening + FIRST_DELAY + data.runs.length * step + races * (CARD_HOLD_MS - CARD_LINGER_MS) * (1 - step / slow) + 800 + CHEER_MS;
}

type Point = [number, number];
type RaceCard = { id: string; leaving?: boolean; left: number; top: number; width: number; block: Point; edge: Point };
const CARD_H = 84;
const TOTAL_H = 18; // the total above a column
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
 * over the months already done. It would rather not cover the top of any column (`tops`, from the chart's foot) or the
 * total above it; after that, as level with its race as it can be, clear of the other cards and their lines. In pixels
 * from the chart's top left.
 */
function placeCard(run: RunItem, block: { from: number; height: number }, others: RaceCard[], tops: number[], W: number, H: number): RaceCard {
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
  // Where each column under the card starts, with its total: the card should be wholly above or wholly below that.
  const heads = tops.flatMap((h, m) => (h && m * column < left + width && (m + 1) * column - gap > left ? [[H - h - TOTAL_H, H - h + 6]] : []));
  let best = { cost: Infinity, top: 4 };
  for (let top = 4; top <= Math.max(4, H - CARD_H - 4); top += 4) {
    const middle: Point = [near, top + CARD_H / 2];
    let cost = Math.abs(middle[1] - y);
    for (const [from, to] of heads) if (top < to && top + CARD_H > from) cost += 600;
    // One that's already fading doesn't count: the new card may take its place.
    for (const o of others.filter((c) => !c.leaving)) {
      if (Math.abs(o.top - top) < CARD_H + 8 && o.left < left + width && left < o.left + o.width) cost += 10000;
      if (crossing(at, middle, o.block, o.edge)) cost += 1000;
    }
    if (cost < best.cost) best = { cost, top };
  }
  return { id: run.id, left, top: best.top, width, block: at, edge: [near, best.top + CARD_H / 2] };
}

/** What a race's card says. Full details are on the Races slide. */
function RaceSummary({ race, where, number }: { race: Race; where: string | null; number: number }) {
  const { plain } = useTheme();
  return (
    <>
      <span className={`${styles.tickerTag} ${styles.raceTickerTop}`}>
        Race {number} · {race.category === "Half Marathon" ? "Half" : race.category}
        {race.first_time ? (
          <span className={styles.pb}>{plain ? "First" : "Debut"}</span>
        ) : race.is_pb ? (
          <span className={`${styles.pb} ${styles.pbGood}`}>PB</span>
        ) : null}
      </span>
      <strong className={styles.tickerName}>
        {raceTitle(race.name)}
      </strong>
      <span className={styles.raceTickerLine}>
        <span className={styles.raceTime}>{fmtDuration(race.time_s)}</span>
        <Spot at={race} name={where} />
      </span>
    </>
  );
}
