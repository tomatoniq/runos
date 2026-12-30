/** Reads a watch's own recording (a .fit file): what was done, and its readings along the way. */
export type Readings = Record<"time" | "distance" | "lat" | "lng" | "altitude" | "heartrate" | "speed" | "watts", (number | null)[]>;
export type Done = {
  start: string;
  offset_s: number;
  kind: string;
  name: string | null;
  metres: number;
  moving_s: number;
  elapsed_s: number;
  climb_m: number | null;
  calories: number | null;
  hr_avg: number | null;
  hr_max: number | null;
  watts_avg: number | null;
  readings: Readings | null;
};

const EPOCH = 631_065_600; // their clock starts at the end of 1989
const DEGREES = 180 / 2 ** 31;
const EVERY_S = 3; // readings kept this far apart
const MOST = 11_000;
// How each kind of number is written: bytes, how to read it, and what stands for none.
const KINDS: Record<number, [number, (d: DataView, p: number, le: boolean) => number, number]> = {
  0x00: [1, (d, p) => d.getUint8(p), 0xff],
  0x01: [1, (d, p) => d.getInt8(p), 0x7f],
  0x02: [1, (d, p) => d.getUint8(p), 0xff],
  0x83: [2, (d, p, le) => d.getInt16(p, le), 0x7fff],
  0x84: [2, (d, p, le) => d.getUint16(p, le), 0xffff],
  0x85: [4, (d, p, le) => d.getInt32(p, le), 0x7fffffff],
  0x86: [4, (d, p, le) => d.getUint32(p, le), 0xffffffff],
  0x88: [4, (d, p, le) => d.getFloat32(p, le), NaN],
  0x8b: [2, (d, p, le) => d.getUint16(p, le), 0],
  0x8c: [4, (d, p, le) => d.getUint32(p, le), 0],
};
const [SESSION, RECORD, ACTIVITY, DESCRIBED] = [18, 20, 34, 206];
const WANTED = new Set([SESSION, RECORD, ACTIVITY]);

type Row = Record<number, number>;
type Layout = { what: number; le: boolean; fields: [number, number, number, number][]; long: number };
const POWER = 7;

const RUNS: Record<number, string> = { 1: "Run", 45: "VirtualRun", 3: "TrailRun" }; // by kind of running: treadmill is a Run without a route
const OTHERS: Record<number, string> = { 2: "Ride", 4: "Workout", 5: "Swim", 10: "Workout", 11: "Walk", 12: "NordicSki", 13: "AlpineSki", 15: "Rowing", 17: "Hike" };

function kindOf(sport: number, sub: number) {
  if (sport === 1) return RUNS[sub] ?? "Run";
  if (sport === 2) return sub === 6 || sub === 58 ? "VirtualRide" : "Ride";
  if (sport === 10) return sub === 20 ? "WeightTraining" : sub === 43 ? "Yoga" : "Workout";
  return OTHERS[sport] ?? "Workout";
}

/** Null for anything that isn't an activity: watches keep their settings and sleep the same way. */
export function readFit(buffer: ArrayBuffer): Done | null {
  const d = new DataView(buffer);
  if (d.byteLength < 14 || d.getUint32(8, false) !== 0x2e464954) return null; // ".FIT"
  let p = d.getUint8(0);
  const end = Math.min(d.byteLength, p + d.getUint32(4, true));
  const layouts: Layout[] = [];
  const rows: Record<number, Row[]> = { [SESSION]: [], [RECORD]: [], [ACTIVITY]: [] };
  let clock = 0;
  // Things added by apps and sensors, which say what they are first. Running power often comes this way.
  const power = new Map<string, number>(); // whose and which field, to how the number is written
  while (p < end) {
    const head = d.getUint8(p++);
    if (!(head & 0x80) && head & 0x40) {
      const le = d.getUint8(p + 1) === 0;
      const what = d.getUint16(p + 2, le);
      const n = d.getUint8(p + 4);
      p += 5;
      const layout: Layout = { what, le, fields: [], long: 0 };
      for (let i = 0; i < n; i++, p += 3) {
        const size = d.getUint8(p + 1);
        layout.fields.push([d.getUint8(p), layout.long, d.getUint8(p + 2), size]);
        layout.long += size;
      }
      if (head & 0x20) {
        const own = d.getUint8(p++);
        for (let i = 0; i < own; i++, p += 3) {
          const type = power.get(`${d.getUint8(p + 2)}/${d.getUint8(p)}`);
          if (type !== undefined && what === RECORD && !layout.fields.some(([f]) => f === POWER)) layout.fields.push([POWER, layout.long, type, d.getUint8(p + 1)]);
          layout.long += d.getUint8(p + 1);
        }
      }
      layouts[head & 15] = layout;
      continue;
    }
    const layout = layouts[head & 0x80 ? (head >> 5) & 3 : head & 15];
    if (!layout) return null;
    if (p + layout.long > end) break; // cut short: what came before still counts
    const row: Row = {};
    if (layout.what === DESCRIBED) {
      const field = (n: number) => layout.fields.find(([f]) => f === n);
      const byte = (n: number) => (field(n) ? d.getUint8(p + field(n)![1]) : 0xff);
      const named = field(3);
      const name = named ? new TextDecoder().decode(new Uint8Array(buffer, p + named[1], named[3])).split("\0")[0] : "";
      if (/^(running )?power$/i.test(name.trim())) power.set(`${byte(0)}/${byte(1)}`, byte(2));
    }
    for (const [field, from, type] of layout.fields) {
      if (!WANTED.has(layout.what) && field !== 253) continue;
      const kind = KINDS[type];
      if (!kind || p + from + kind[0] > d.byteLength) continue;
      const value = kind[1](d, p + from, layout.le);
      if (value !== kind[2] && !Number.isNaN(value)) row[field] = value;
    }
    if (head & 0x80) {
      const low = head & 31;
      clock += (low - (clock & 31) + 32) & 31;
      row[253] = clock;
    } else if (row[253]) clock = row[253];
    if (WANTED.has(layout.what)) rows[layout.what].push(row);
    p += layout.long;
  }
  const s = rows[SESSION][0];
  if (!s || s[2] === undefined) return null;
  const all = rows[SESSION];
  const sum = (field: number, by: number) => all.reduce((n, r) => n + (r[field] ?? 0) / by, 0);
  const kind = all.length > 1 ? "Workout" : kindOf(s[5] ?? 0, s[6] ?? 0);
  const moving = Math.round(sum(8, 1000));
  if (moving < 60) return null;
  const local = rows[ACTIVITY][0];
  const offset = local?.[5] && local[253] ? Math.round((local[5] - local[253]) / 900) * 900 : null;
  const start = s[2] + EPOCH;
  const run = kind.endsWith("Run");
  const read = run ? readings(rows[RECORD], s[2]) : null;
  const fits = (v: number | undefined, low: number, high: number) => (v !== undefined && v >= low && v <= high ? v : null);
  return {
    start: new Date(start * 1000).toISOString(),
    offset_s: offset !== null && Math.abs(offset) <= 54_000 ? offset : -new Date(start * 1000).getTimezoneOffset() * 60,
    kind,
    name: null,
    metres: Math.round(sum(9, 100) * 10) / 10,
    moving_s: moving,
    elapsed_s: Math.max(moving, Math.round(sum(7, 1000))),
    climb_m: fits(s[22], 0, 60_000),
    calories: fits(s[11], 0, 60_000),
    hr_avg: fits(s[16], 20, 260),
    hr_max: fits(s[17], 20, 260),
    watts_avg: fits(s[20], 0, 2500) ?? average(read?.watts),
    readings: read,
  };
}

function average(values: (number | null)[] | undefined) {
  const some = (values ?? []).filter((v): v is number => !!v);
  return some.length > 60 ? Math.round(some.reduce((a, b) => a + b, 0) / some.length) : null;
}

function readings(rows: Row[], start: number): Readings | null {
  const good = rows.filter((r) => r[253] >= start && r[253] - start < 700_000);
  if (good.length < 20) return null;
  const long = good[good.length - 1][253] - start;
  const every = Math.max(EVERY_S, Math.ceil(long / MOST));
  const out: Readings = { time: [], distance: [], lat: [], lng: [], altitude: [], heartrate: [], speed: [], watts: [] };
  const to = (v: number | undefined, by: number, places: number) => (v === undefined ? null : Number((v / by).toFixed(places)));
  let last = -Infinity;
  good.forEach((r, i) => {
    const t = r[253] - start;
    if (t - last < every && i !== good.length - 1) return;
    last = t;
    const placed = r[0] !== undefined && r[1] !== undefined;
    const high = r[78] ?? r[2];
    out.time.push(t);
    out.distance.push(to(r[5], 100, 1));
    out.lat.push(placed ? Number((r[0] * DEGREES).toFixed(5)) : null);
    out.lng.push(placed ? Number((r[1] * DEGREES).toFixed(5)) : null);
    out.altitude.push(high === undefined ? null : Number((high / 5 - 500).toFixed(1)));
    out.heartrate.push(r[3] ?? null);
    out.speed.push(to(r[73] ?? r[6], 1000, 2));
    out.watts.push(r[POWER] !== undefined && r[POWER] <= 2500 ? Math.round(r[POWER]) : null);
  });
  return out;
}
