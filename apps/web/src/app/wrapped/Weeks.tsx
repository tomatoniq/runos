import { MONTHS, fmtDate, fmtNumber, fmtPace, paceColor, paceRange } from "./format";
import PaceLegend from "./PaceLegend";
import { useTheme } from "./themes";
import type { RunItem, Wrapped } from "./types";
import styles from "./wrapped.module.css";

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const SPAN = 4; // weeks in the moving average
const BAR_STEP_MS = 32;
const DROP_MS = 5000; // all the runs dropping in, one after another

const dayOf = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
const iso = (day: number) => new Date(day).toISOString().slice(0, 10);
const mondayOf = (day: number) => day - ((new Date(day).getUTCDay() + 6) % 7) * DAY;

/** Every Monday-to-Sunday week of the year so far, with the average of it and the three before. */
export function weekByWeek(data: Wrapped) {
  const first = Date.UTC(data.year, 0, 1);
  const known = [...data.runs.map((r) => dayOf(r.date)), ...(data.as_of ? [dayOf(data.as_of)] : [])];
  const last = Math.min(Date.UTC(data.year, 11, 31), Math.max(first, ...known));

  const inYear = new Map<number, number>();
  const all = new Map<number, number>(); // also counts last year's runs, for the first weeks' averages
  const add = (map: Map<number, number>, day: number, km: number) => map.set(mondayOf(day), (map.get(mondayOf(day)) ?? 0) + km);
  for (const run of data.runs) {
    add(inYear, dayOf(run.date), run.km);
    add(all, dayOf(run.date), run.km);
  }
  for (const [date, km] of data.previous_days) add(all, dayOf(date), km);
  const byWeek = new Map<number, RunItem[]>();
  for (const run of data.runs) {
    const week = mondayOf(dayOf(run.date));
    byWeek.set(week, [...(byWeek.get(week) ?? []), run]);
  }
  const records = Math.min(...all.keys()); // no averages reaching back before the first run

  const weeks: { start: string; km: number; average: number | null; runs: RunItem[] }[] = [];
  for (let week = mondayOf(first); week <= last; week += WEEK) {
    // An unfinished week would drag the line down, so it stops at the last full one.
    const full = week + 6 * DAY <= last && week - (SPAN - 1) * WEEK >= records;
    let sum = 0;
    for (let i = 0; i < SPAN; i++) sum += all.get(week - i * WEEK) ?? 0;
    weeks.push({ start: iso(week), km: inYear.get(week) ?? 0, average: full ? sum / SPAN : null, runs: byWeek.get(week) ?? [] });
  }
  return weeks;
}

/** Kilometres each week: whole weeks with their average, or (`split`) every run as its own block. */
export default function Weeks({ data, split = false }: { data: Wrapped; split?: boolean }) {
  const theme = useTheme();
  const [fast, slow] = paceRange(data.runs);
  const order = new Map(data.runs.map((r, i) => [r.id, i]));
  const wait = (i: number) => 300 + (i * DROP_MS) / data.runs.length;
  const weeks = weekByWeek(data);
  const most = Math.max(1, ...weeks.map((w) => w.km));
  const top = split ? most : Math.max(most, ...weeks.map((w) => w.average ?? 0));
  const best = weeks.findIndex((w) => w.km === most);
  const step = [5, 10, 20, 25, 50, 100, 200].find((s) => top / s <= 4.5) ?? 500;
  const lines = Array.from({ length: Math.floor(top / step) }, (_, i) => (i + 1) * step);
  const n = weeks.length;
  const path = weeks
    .map((w, i) => (w.average === null ? null : `${i + 0.5},${top - w.average}`))
    .filter(Boolean)
    .join(" L");
  const lineAt = `${n * BAR_STEP_MS + 700}ms`; // once the last week has landed
  const start = dayOf(weeks[0].start);
  const usual = data.highlights.weeks;
  const lastOfBest = weeks[best].runs.at(-1);
  const bestAt = split && lastOfBest ? wait(order.get(lastOfBest.id)!) + 100 : 600 + best * BAR_STEP_MS;

  return (
    <div className={styles.rhythm}>
      {usual && (
        <h2 className={`${styles.h2} ${styles.rise}`} style={{ "--d": "100ms" } as React.CSSProperties}>
          {split ? `${fmtNumber(usual.average_runs, 1)} runs a week` : `${fmtNumber(usual.average_km)} km a week`}
        </h2>
      )}
      <div className={styles.panel}>
        <span className={styles.statLabel}>Kilometres each week</span>
        <div className={styles.weekChart}>
          {lines.map((km) => (
            <span key={km} className={styles.weekGrid} style={{ bottom: `${(km / top) * 100}%` }}>
              <i>{km}</i>
            </span>
          ))}
          <div className={styles.weekBars}>
            {weeks.map((w, i) => split ? (
              <div key={w.start} className={styles.weekStack}>
                {w.runs.map((run) => (
                  <div
                    key={run.id}
                    className={`${styles.block} ${styles.weekBlock} ${run.is_race ? styles.blockRace : ""} ${run.indoor ? styles.blockIndoor : ""}`}
                    title={`${fmtDate(run.date)} · ${run.name} · ${run.km.toFixed(1)} km @ ${fmtPace(run.pace_s)}/km${run.indoor ? " · indoor" : ""}`}
                    style={
                      {
                        height: `${(run.km / top) * 100}%`,
                        background: run.is_race ? undefined : paceColor(run.pace_s, fast, slow, theme.pace),
                        "--wait": `${wait(order.get(run.id)!)}ms`,
                      } as React.CSSProperties
                    }
                  >
                    {run.is_race && run.km / top > 0.06 && <span className={`${styles.blockR} ${styles.weekR}`}>R</span>}
                  </div>
                ))}
              </div>
            ) : (
              <span
                key={w.start}
                className={`${styles.weekFill} ${i === best ? styles.dayFav : ""}`}
                title={`Week of ${fmtDate(w.start, false)}: ${fmtNumber(w.km)} km`}
                style={{ "--share": w.km / top, "--d": `${200 + i * BAR_STEP_MS}ms` } as React.CSSProperties}
              />
            ))}
          </div>
          <b
            className={`${styles.weekBest} ${styles.reveal}`}
            style={{ left: `${((best + 0.5) / n) * 100}%`, bottom: `${(most / top) * 100}%`, "--d": `${bestAt}ms` } as React.CSSProperties}
          >
            {fmtNumber(most)}
          </b>
          {!split && path && (
            <svg className={styles.weekLine} viewBox={`0 0 ${n} ${top}`} preserveAspectRatio="none" style={{ "--d": lineAt } as React.CSSProperties} role="img" aria-label="4-week average">
              <path d={`M${path}`} />
            </svg>
          )}
        </div>
        <div className={styles.weekMonths} aria-hidden>
          {MONTHS.map((month, m) => {
            const at = (Date.UTC(data.year, m, 15) - start) / (n * WEEK);
            return at < 1 && <span key={month} style={{ left: `${at * 100}%` }}>{month[0]}</span>;
          })}
        </div>
        {split ? <div className={styles.weekKey}><PaceLegend /></div> : <div className={styles.weekKey}>
          <span><i className={styles.weekKeyBar} /> Each week</span>
          {path && (
            <span className={styles.reveal} style={{ "--d": lineAt } as React.CSSProperties}>
              <i className={styles.weekKeyLine} /> 4-week average
            </span>
          )}
        </div>}
      </div>
    </div>
  );
}
