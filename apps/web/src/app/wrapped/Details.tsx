import { MONTHS_LONG, WEEKDAYS, fmtDate, fmtDuration, fmtNumber, fmtPace, fmtTimeOfDay } from "./format";
import { Spot, spotName } from "./Spot";
import type { RunItem, Wrapped } from "./types";
import styles from "./wrapped.module.css";

/**
 * What a tap on some data opens. Elements say what they stand for with one attribute:
 *   data-run   a run's id (or its start, "YYYY-MM-DDTHH:MM")
 *   data-set   some of the year's runs: weekday:0, hour:13, km:10-15, month:8 or dates:2026-07-13_2026-07-19
 *   data-info  a title, then "label|value" lines
 */
export type Picked = { kind: "run" | "set" | "info"; key: string; x: number; y: number; el: Element | null };

const DATA = "[data-run], [data-set], [data-info]";
const NEAR_PX = 14; // small bars are hard to hit with a finger

/** The data at a point, or the closest within reach. */
export function pickAt(target: Element, x: number, y: number): Picked | null {
  let el = target.closest(DATA);
  if (!el) {
    let nearest = NEAR_PX;
    for (const candidate of target.closest("section")?.querySelectorAll(DATA) ?? []) {
      const r = candidate.getBoundingClientRect();
      const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
      if (d < nearest) [el, nearest] = [candidate, d];
    }
  }
  for (const kind of ["run", "set", "info"] as const) {
    const key = el?.getAttribute(`data-${kind}`);
    if (key) return { kind, key, x, y, el };
  }
  return null;
}

const findRun = (data: Wrapped, key: string) => data.runs.find((r) => r.id === key) ?? data.runs.find((r) => r.date.slice(0, 16) === key.slice(0, 16));

export function runsIn(data: Wrapped, set: string): { title: string; runs: RunItem[] } {
  const [by, value] = set.split(":");
  const where = (test: (r: RunItem) => boolean) => data.runs.filter(test);
  if (by === "weekday") {
    return { title: `${WEEKDAYS[+value]}s`, runs: where((r) => (new Date(`${r.date.slice(0, 10)}T00:00:00Z`).getUTCDay() + 6) % 7 === +value) };
  }
  if (by === "hour") {
    const clock = (h: number) => `${String(h % 24).padStart(2, "0")}:00`;
    return { title: `Started ${clock(+value)}–${clock(+value + 1)}`, runs: where((r) => +r.date.slice(11, 13) === +value) };
  }
  if (by === "month") return { title: MONTHS_LONG[+value - 1], runs: where((r) => r.month === +value) };
  if (by === "km") {
    const [min, max] = value.split("-").map(Number);
    return { title: max ? `${min}–${max} km` : `${min} km and over`, runs: where((r) => r.km >= min && (!max || r.km < max)) };
  }
  const [from, to] = value.split("_");
  return { title: `${fmtDate(from, false)} – ${fmtDate(to, false)}`, runs: where((r) => r.date.slice(0, 10) >= from && r.date.slice(0, 10) <= to) };
}

function Rows({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className={styles.infoRows}>
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function RunDetails({ data, run, onRun, onWatch }: { data: Wrapped; run: RunItem; onRun: (id: string) => void; onWatch?: (id: string) => void }) {
  const race = data.races.find((r) => r.id === run.id);
  const at = data.runs.indexOf(run);
  const place = spotName(run, data.places);
  const rows: [string, React.ReactNode][] = [["Distance", `${run.km.toFixed(2)} km`]];
  if (race) rows.push(["Race time", fmtDuration(race.time_s)]);
  else rows.push(["Moving time", fmtDuration(run.moving_s)]);
  rows.push(["Pace", `${fmtPace(race ? race.time_s / race.km : run.pace_s)} /km`]);
  if (run.hr_avg) rows.push(["Avg heart rate", `${Math.round(run.hr_avg)} bpm`]);
  if (race?.hr_max) rows.push(["Max heart rate", `${Math.round(race.hr_max)} bpm`]);
  rows.push(["Climbed", `${fmtNumber(run.elevation_m)} m`]);
  if (race?.previous_best) rows.push(["Previous best", `${fmtDuration(race.previous_best.time_s)} (${race.previous_best.date.slice(0, 4)})`]);
  return (
    <>
      <strong className={styles.infoTitle}>{run.name}</strong>
      <span className={styles.infoSub}>
        {fmtDate(run.date)}
        {!data.hidden?.includes("times") && `, ${fmtTimeOfDay(run.date)}`}
        {run.indoor ? " · indoor" : place && <> · <Spot at={run} name={place} /></>}
      </span>
      <Rows rows={rows} />
      {onWatch && (
        <button className={styles.infoWatch} onClick={() => onWatch(run.id)}>
          Watch this {race ? "race" : "run"}
        </button>
      )}
      <span className={styles.infoSteps}>
        <button disabled={at <= 0} onClick={() => onRun(data.runs[at - 1].id)}>‹ Earlier run</button>
        <button disabled={at >= data.runs.length - 1} onClick={() => onRun(data.runs[at + 1].id)}>Later run ›</button>
      </span>
    </>
  );
}

function SetDetails({ data, set, onRun }: { data: Wrapped; set: string; onRun: (id: string) => void }) {
  const { title, runs } = runsIn(data, set);
  const km = runs.reduce((sum, r) => sum + r.km, 0);
  const paced = runs.filter((r) => r.pace_s);
  const pacedKm = paced.reduce((sum, r) => sum + r.km, 0);
  const longest = [...runs].sort((a, b) => b.km - a.km).slice(0, 4);
  return (
    <>
      <strong className={styles.infoTitle}>{title}</strong>
      <Rows
        rows={[
          ["Runs", runs.length],
          ["Distance", `${fmtNumber(km, 1)} km`],
          ...(runs.length ? ([["Average run", `${fmtNumber(km / runs.length, 1)} km`]] as [string, string][]) : []),
          ...(pacedKm ? ([["Average pace", `${fmtPace(paced.reduce((sum, r) => sum + r.pace_s! * r.km, 0) / pacedKm)} /km`]] as [string, string][]) : []),
        ]}
      />
      {longest.length > 0 && (
        <span className={styles.infoList}>
          <span>Longest</span>
          {longest.map((r) => (
            <button key={r.id} onClick={() => onRun(r.id)}>
              <span>{fmtDate(r.date, false)} · {r.name}</span>
              <b>{r.km.toFixed(1)} km</b>
            </button>
          ))}
        </span>
      )}
    </>
  );
}

export default function Details({ data, picked, onRun, onWatch, onClose }: { data: Wrapped; picked: Picked; onRun: (id: string) => void; onWatch?: (run: RunItem) => ((id: string) => void) | undefined; onClose: () => void }) {
  const run = picked.kind === "run" ? findRun(data, picked.key) : undefined;
  if (picked.kind === "run" && !run) return null;
  const [title, ...lines] = picked.key.split("\n");
  // Beside the click on a wide screen; on a phone it sits along the bottom instead.
  const beside: Record<string, string> = picked.x > window.innerWidth / 2 ? { "--right": `${window.innerWidth - picked.x + 16}px` } : { "--left": `${picked.x + 16}px` };
  return (
    <div
      className={styles.info}
      role="dialog"
      aria-label="Details"
      style={{ ...beside, "--y": `${picked.y}px` } as React.CSSProperties}
      onClick={(e) => e.stopPropagation()}
    >
      <button className={styles.infoClose} aria-label="Close" onClick={onClose}>×</button>
      {run ? (
        <RunDetails data={data} run={run} onRun={onRun} onWatch={onWatch?.(run)} />
      ) : picked.kind === "set" ? (
        <SetDetails data={data} set={picked.key} onRun={onRun} />
      ) : (
        <>
          <strong className={styles.infoTitle}>{title}</strong>
          <Rows rows={lines.map((l) => l.split("|") as [string, string])} />
        </>
      )}
    </div>
  );
}

/** The value of a data-info attribute. */
export const info = (title: string, rows: ([string, string | number] | null | false | undefined)[]) =>
  [title, ...rows.filter((r): r is [string, string | number] => !!r).map(([label, value]) => `${label}|${value}`)].join("\n");
