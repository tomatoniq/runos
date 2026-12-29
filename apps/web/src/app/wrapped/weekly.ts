import type { RunItem, Wrapped } from "./types";

const DAY = 86_400_000;
export const WEEK = 7 * DAY;

export const dayOf = (date: string) => Date.parse(`${date.slice(0, 10)}T00:00:00Z`);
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
