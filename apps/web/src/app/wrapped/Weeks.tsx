import { MONTHS, fmtDate, fmtNumber, fmtPace, paceColor, paceRange } from "./format";
import PaceLegend from "./PaceLegend";
import { niceStep } from "./Scale";
import { useTheme } from "./themes";
import type { RunItem, Wrapped } from "./types";
import { cellAt, Plot } from "./fx";
import styles from "./wrapped.module.css";

const DAY = 86_400_000;
const WEEK = 7 * DAY;
const DROP_MS = 1500; // from the first run of the year landing to the last

const dayOf = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
const iso = (day: number) => new Date(day).toISOString().slice(0, 10);
const mondayOf = (day: number) => day - ((new Date(day).getUTCDay() + 6) % 7) * DAY;

/** Every Monday-to-Sunday week of the year so far. */
export function weekByWeek(data: Wrapped) {
  const first = Date.UTC(data.year, 0, 1);
  const known = [...data.runs.map((r) => dayOf(r.date)), ...(data.as_of ? [dayOf(data.as_of)] : [])];
  const last = Math.min(Date.UTC(data.year, 11, 31), Math.max(first, ...known));

  const byWeek = new Map<number, RunItem[]>();
  for (const run of data.runs) {
    const week = mondayOf(dayOf(run.date));
    byWeek.set(week, [...(byWeek.get(week) ?? []), run]);
  }
  const weeks: { start: string; km: number; runs: RunItem[] }[] = [];
  for (let week = mondayOf(first); week <= last; week += WEEK) {
    const inWeek = byWeek.get(week) ?? [];
    weeks.push({ start: iso(week), km: inWeek.reduce((sum, r) => sum + r.km, 0), runs: inWeek });
  }
  return weeks;
}

/** Kilometres each week, every run its own block, with the average week as a line behind them. */
export default function Weeks({ data }: { data: Wrapped }) {
  const theme = useTheme();
  const [fast, slow] = paceRange(data.runs);
  const order = new Map(data.runs.map((r, i) => [r.id, i]));
  const wait = (i: number) => 300 + (i * DROP_MS) / data.runs.length;
  const weeks = weekByWeek(data);
  const most = Math.max(1, ...weeks.map((w) => w.km));
  const best = weeks.findIndex((w) => w.km === most);
  const step = niceStep(most);
  const lines = Array.from({ length: Math.floor(most / step) }, (_, i) => (i + 1) * step);
  const n = weeks.length;
  const lineAt = `${DROP_MS + 1000}ms`; // once the last run has landed
  const start = dayOf(weeks[0].start);
  const usual = data.highlights.weeks;
  const lastOfBest = weeks[best].runs.at(-1);
  const bestAt = lastOfBest ? wait(order.get(lastOfBest.id)!) + 100 : 0;

  return (
    <div className={styles.rhythm}>
      <div className={styles.panel}>
        <span className={styles.statLabel}>Kilometres each week</span>
        <div className={styles.weekChart}>
          {lines.map((km) => (
            <span key={km} className={styles.weekGrid} style={{ bottom: `${(km / most) * 100}%` }}>
              <i>{km}</i>
            </span>
          ))}
          {/* Before the bars, so that the blocks stand in front of it. */}
          {usual && <span className={`${styles.weekAverage} ${styles.reveal}`} style={{ bottom: `${(usual.average_km / most) * 100}%`, "--d": lineAt } as React.CSSProperties} />}
          <div className={styles.weekBars}><Plot>
            {weeks.map((w, at) => (
              <div key={w.start} className={`${styles.weekStack} ${styles.cell}`} style={{ ...cellAt(at, n), "--total": `${(w.km / most) * 100}%` } as React.CSSProperties}>
                {w.runs.map((run, i) => (
                  <div
                    key={run.id}
                    data-run={run.id}
                    className={`${styles.block} ${styles.weekBlock} ${run.is_race ? styles.blockRace : ""} ${run.indoor ? styles.blockIndoor : ""}`}
                    title={`${fmtDate(run.date)} · ${run.name} · ${run.km.toFixed(1)} km @ ${fmtPace(run.pace_s)}/km${run.indoor ? " · indoor" : ""}`}
                    style={
                      {
                        "--from": `${(w.runs.slice(0, i).reduce((sum, r) => sum + r.km, 0) / most) * 100}%`,
                        "--to": `${(w.runs.slice(0, i + 1).reduce((sum, r) => sum + r.km, 0) / most) * 100}%`,
                        backgroundColor: run.is_race ? undefined : paceColor(run.pace_s, fast, slow, theme.pace),
                        "--wait": `${wait(order.get(run.id)!)}ms`,
                      } as React.CSSProperties
                    }
                  >
                    {run.is_race && run.km / most > 0.06 && <span className={`${styles.blockR} ${styles.weekR}`}>R</span>}
                  </div>
                ))}
              </div>
            ))}
          </Plot></div>
          <b
            className={`${styles.weekBest} ${styles.reveal}`}
            style={{ left: `${((best + 0.5) / n) * 100}%`, bottom: "100%", "--d": `${bestAt}ms` } as React.CSSProperties}
          >
            {fmtNumber(most)}
          </b>
        </div>
        <div className={styles.weekMonths} aria-hidden>
          {MONTHS.map((month, m) => {
            const at = (Date.UTC(data.year, m, 15) - start) / (n * WEEK);
            return at < 1 && <span key={month} style={{ left: `${at * 100}%` }}>{month[0]}</span>;
          })}
        </div>
        <div className={styles.weekKey}>
          <PaceLegend />
          {usual && (
            <span>
              <i className={styles.weekKeyLine} /> Average week
            </span>
          )}
        </div>
      </div>
      {usual && (
        <div className={styles.weekStats}>
          <div className={styles.wxCard}>
            <span className={styles.statLabel}>Average week</span>
            <strong>{fmtNumber(usual.average_km, 1)} km</strong>
          </div>
          <div className={styles.wxCard}>
            <span className={styles.statLabel}>Runs a week</span>
            <strong>{fmtNumber(usual.average_runs, 1)}</strong>
          </div>
        </div>
      )}
    </div>
  );
}
