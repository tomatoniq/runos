import { rampColor } from "./themes";

export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const MONTHS_LONG = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const WEEKDAYS_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Parse a naive local "YYYY-MM-DD[THH:MM]" without any timezone shifting. */
function parts(value: string) {
  const [d, t = "00:00"] = value.split("T");
  const [y, m, day] = d.split("-").map(Number);
  const [hh, mm] = t.split(":").map(Number);
  return { y, m, day, hh, mm, dow: new Date(Date.UTC(y, m - 1, day)).getUTCDay() };
}

export function fmtDate(value: string, withDay = true) {
  const p = parts(value);
  const base = `${p.day} ${MONTHS[p.m - 1]}`;
  return withDay ? `${WEEKDAYS_SHORT[p.dow]} ${base}` : base;
}

export function fmtDateYear(value: string) {
  const p = parts(value);
  return `${MONTHS[p.m - 1]} ${p.y}`;
}

export function fmtTimeOfDay(value: string) {
  const p = parts(value);
  return `${String(p.hh).padStart(2, "0")}:${String(p.mm).padStart(2, "0")}`;
}

export function fmtPace(seconds: number | null | undefined) {
  if (!seconds || !isFinite(seconds)) return "–";
  const total = Math.round(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function fmtDuration(seconds: number) {
  const s = Math.round(Math.abs(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = h ? String(m).padStart(2, "0") : String(m);
  return `${h ? `${h}:` : ""}${mm}:${String(sec).padStart(2, "0")}`;
}

export function fmtNumber(value: number, digits = 0) {
  return value.toLocaleString("en-AU", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function pct(now: number, before: number) {
  if (!before) return null;
  return Math.round(((now - before) / before) * 100);
}

const ACTIVITY_LABELS: Record<string, string> = {
  WeightTraining: "Strength",
  VirtualRide: "Indoor ride",
  Ride: "Ride",
  Walk: "Walks",
  Hike: "Hikes",
  Yoga: "Yoga",
  Swim: "Swims",
  Workout: "Workouts",
  RockClimbing: "Climbing",
  Kayaking: "Kayaking",
};

export function activityLabel(type: string) {
  return ACTIVITY_LABELS[type] ?? type.replace(/([a-z])([A-Z])/g, "$1 $2");
}

/** Colour a run by pace using the theme's scale: slowest = dark, fastest = light. */
export function paceColor(pace: number | null, fastest: number, slowest: number, scale: [string, string]) {
  const t = !pace || slowest <= fastest ? 0.5 : Math.min(1, Math.max(0, (slowest - pace) / (slowest - fastest)));
  return rampColor(scale, t);
}

/** The paces at the fast and slow ends of the colour scale, leaving out the odd extreme. */
export function paceRange(runs: { pace_s: number | null; type: string }[]): [number, number] {
  const paces = runs.filter((r) => r.pace_s && r.type !== "VirtualRun").map((r) => r.pace_s as number).sort((a, b) => a - b);
  const at = (p: number) => paces[Math.min(paces.length - 1, Math.floor(p * (paces.length - 1)))] ?? 0;
  return [at(0.05), at(0.95)];
}

/**
 * A race's name without its year, for places where the year is already said: "2026 Sydney Marathon" is "Sydney Marathon".
 * Details and replays give the name in full.
 */
export function raceTitle(name: string): string {
  const short = name
    .replace(/\b(19|20)\d{2}\b/g, "")
    .replace(/\(\s*\)|\[\s*\]/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s\-–—|:,·/]+|[\s\-–—|:,·/]+$/g, "");
  return short || name;
}

export const OFFICIAL_M: Record<string, number> = { "5K": 5000, "10K": 10000, "Half Marathon": 21097.5, Marathon: 42195 };

/** A race's VDOT, which scores any distance up to the marathon on one scale (as in best_race.py). */
export function vdot(category: string, seconds: number): number | null {
  const metres = OFFICIAL_M[category];
  if (!metres || !seconds) return null;
  const minutes = seconds / 60;
  const speed = metres / minutes;
  const oxygen = -4.6 + 0.182258 * speed + 0.000104 * speed ** 2;
  return oxygen / (0.8 + 0.1894393 * Math.exp(-0.012778 * minutes) + 0.2989558 * Math.exp(-0.1932605 * minutes));
}
