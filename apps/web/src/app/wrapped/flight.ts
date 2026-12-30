import type { pacing } from "./pacing";
import { KNOWN } from "./structures3d";
import { decodeLine, endAt, type Scene, type World } from "./world3d";

/**
 * Where the camera goes on a long run through a city: in close among its tall buildings and landmarks, looking past the
 * runner at them, and back out wide where there's little to see. It works from the buildings on the map, so any city will do.
 */

export type Shot = { target: [number, number, number]; yaw: number; pitch: number; radius: number }; // radius: km in view each way

const N = 320; // places along the run, evenly in time
const CLOSE_KM = 0.8;
const TURN = 0.45; // radians a second
const NEAR_KM = 0.9; // what counts as beside the runner
const smooth = (t: number) => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Part of the way from one shot to another, turning the short way round, and nearing evenly in proportion. */
export function blend(a: Shot, b: Shot, t: number): Shot {
  const turn = Math.atan2(Math.sin(b.yaw - a.yaw), Math.cos(b.yaw - a.yaw));
  return { target: [0, 1, 2].map((axis) => mix(a.target[axis], b.target[axis], t)) as Shot["target"], yaw: a.yaw + turn * t, pitch: mix(a.pitch, b.pitch, t), radius: Math.exp(mix(Math.log(a.radius), Math.log(b.radius), t)) };
}

/** Each value averaged with those round it, less the further off they are. `spread` is in places. */
function eased(values: number[], spread: number): number[] {
  const far = Math.ceil(spread * 2.5);
  return values.map((_, i) => {
    let [sum, all] = [0, 0];
    for (let k = -far; k <= far; k++) {
      const w = Math.exp(-((k / spread) ** 2) / 2);
      sum += w * values[Math.min(values.length - 1, Math.max(0, i + k))];
      all += w;
    }
    return sum / all;
  });
}

/** The camera at each moment of the run (0 to 1), and where it opens. Null without tall buildings to look at. */
export function flight(world: World, scene: Scene, clock: ReturnType<typeof pacing>, at: (metres: number) => [number, number, number], runMs: number): { shot: (t: number) => Shot; opening: Shot | null } | null {
  // A tower counts for as much as many houses do.
  const sights = (scene.buildings ?? []).map(([outline, metres, up = 0, roof]) => {
    const [lat, lng] = decodeLine(outline)[0];
    const [x, , z] = world.place(lat, lng);
    return { x, z, worth: (metres / 100) ** 2 - (roof === undefined ? 0 : (up / 100) ** 2) }; // one surveyed in steps adds up to one
  });
  for (const n of scene.names)
    if (n.kind === "landmark") {
      const [x, , z] = world.place(n.lat, n.lng);
      sights.push({ x, z, worth: 25 * ((n.tall ?? 50) / 100) ** 2 });
    }
  const [south, west, north, east] = scene.bounds;
  for (const { lat, lng, tall } of KNOWN)
    if (tall && lat > south && lat < north && lng > west && lng < east) {
      const [x, , z] = world.place(lat, lng);
      sights.push({ x, z, worth: 25 * (tall / 100) ** 2 });
    }
  if (sights.length < 30) return null;
  const closer = KNOWN.flatMap(({ lat, lng, close }) => {
    if (!close) return [];
    const [x, , z] = world.place(lat, lng);
    return [{ x, z, view: close[0], within: close[1] }];
  });
  /** How much there is to see from here, and the middle of it. */
  const round = (x: number, z: number, reach: number) => {
    let [all, sx, sz] = [1e-6, x * 1e-6, z * 1e-6];
    for (const s of sights) {
      const d = ((s.x - x) ** 2 + (s.z - z) ** 2) / (reach * reach);
      if (d > 9) continue;
      const w = s.worth * Math.exp(-d);
      all += w;
      sx += s.x * w;
      sz += s.z * w;
    }
    return { all, x: sx / all, z: sz / all };
  };
  const runner = Array.from({ length: N }, (_, i) => at(clock.metres((i / (N - 1)) * clock.seconds)));
  const near = runner.map(([x, , z]) => round(x, z, NEAR_KM));
  // The city's heart: where there's the most round any one building.
  const tall = [...sights].sort((a, b) => b.worth - a.worth).slice(0, 60).map((s) => round(s.x, s.z, NEAR_KM));
  const heart = tall.reduce((a, b) => (b.all > a.all ? b : a));
  // Close is for the best of this run: against the most there is beside it, not against other cities.
  const most = [...near].map((n) => n.all).sort((a, b) => a - b)[Math.floor(N * 0.93)];
  const second = N / (runMs / 1000); // places in one
  const close = eased(near.map((n) => smooth(1 + Math.log(n.all / most) / Math.log(9))), second * 1.1);
  // Closer again by a few places: how much, and to what.
  const passing = runner.map(([x, , z]) => {
    const each = closer.map((c) => ({ view: c.view, much: Math.exp(-(((c.x - x) ** 2 + (c.z - z) ** 2) / c.within ** 2)) }));
    const all = each.reduce((sum, c) => sum + c.much, 0);
    return { much: Math.min(1, all), view: all > 1e-6 ? Math.exp(each.reduce((sum, c) => sum + Math.log(c.view) * c.much, 0) / all) : CLOSE_KM };
  });
  const much = eased(passing.map((b) => b.much), second * 0.9);
  const view = eased(passing.map((b) => b.view), second * 0.9);
  const [px, pz] = [0, 2].map((axis) => eased(runner.map((p) => p[axis]), second * 0.8));
  // From beyond the runner, looking back over them at what's beside them, or at the city in the distance.
  const facing = runner.map(([x, , z], i) => {
    const way = (to: { x: number; z: number }) => {
      const [dx, dz] = [x - to.x, z - to.z];
      const long = Math.hypot(dx, dz) || 1;
      const sure = Math.min(1, long / 0.6);
      return [(dx / long) * sure, (dz / long) * sure];
    };
    const [a, b] = [way(near[i]), way(heart)];
    return [mix(b[0], a[0], close[i] * 0.6), mix(b[1], a[1], close[i] * 0.6)];
  });
  const [fx, fz] = [0, 1].map((axis) => eased(facing.map((f) => f[axis]), second * 1.7));
  const yaw: number[] = [];
  fx.forEach((x, i) => {
    const angle = Math.atan2(x, fz[i]) + 0.35 * Math.sin((i / N) * Math.PI * 4);
    const last = yaw[i - 1] ?? angle;
    yaw.push(last + Math.atan2(Math.sin(angle - last), Math.cos(angle - last)));
  });
  // Where the sights change sides it would spin round. So it takes longer over it, until it's never quicker than is easy to follow.
  let turned = yaw;
  for (let over = 0.8; over < 7; over += 0.4) {
    turned = eased(yaw, second * over);
    if (turned.every((v, i) => !i || Math.abs(v - turned[i - 1]) * second < TURN)) break;
  }
  const [mx, mz] = [eased(near.map((n) => n.x), second), eased(near.map((n) => n.z), second)];
  const wide = Math.min(3.2, Math.max(1.5, world.reach * 0.5));
  const shots = runner.map((_, i): Shot => {
    const k = close[i];
    const [x, z] = [mix(px[i], mx[i], 0.3 * k), mix(pz[i], mz[i], 0.3 * k)];
    const radius = Math.exp(mix(mix(Math.log(wide), Math.log(CLOSE_KM), k), Math.log(view[i]), much[i]));
    return { target: [x, world.height(x, z) + 0.05 * k, z], yaw: turned[i], pitch: mix(mix(0.66, 0.42, k), 0.34, much[i]), radius };
  });
  const shot = (t: number): Shot => {
    const i = Math.min(N - 1.001, Math.max(0, t) * (N - 1));
    const [a, b, k] = [shots[Math.floor(i)], shots[Math.floor(i) + 1], i % 1];
    return { target: [0, 1, 2].map((axis) => mix(a.target[axis], b.target[axis], k)) as Shot["target"], yaw: mix(a.yaw, b.yaw, k), pitch: mix(a.pitch, b.pitch, k), radius: mix(a.radius, b.radius, k) };
  };
  // Starting beside the city, it opens on the skyline.
  const [sx, , sz] = runner[0];
  const beside = Math.hypot(sx - heart.x, sz - heart.z) < 2.5;
  return { shot, opening: beside ? { target: [heart.x, world.height(heart.x, heart.z) + 0.09, heart.z], yaw: shots[0].yaw - 1, pitch: 0.24, radius: CLOSE_KM * 0.85 } : null };
}

/** Gentler still: it neither starts nor stops all at once, and nor does its speed. */
const gentle = (t: number) => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * k * (k * (6 * k - 15) + 10);
};

/** The film's own clock (0 to 1): it gathers pace as the runner sets off, and runs down over the finish, rather than starting and stopping dead. */
export function filmTime(ran: number, runMs: number): number {
  const [from, over] = [3000, 2500];
  if (ran < from) {
    const t = Math.max(0, ran) / from;
    return (from * t * t * (2 - t)) / runMs;
  }
  const x = Math.min(2 * over, Math.max(0, ran - (runMs - over)));
  return Math.min(1, (Math.min(ran, runMs - over) + x - (x * x) / (4 * over)) / runMs);
}

/** A start worth a closer look: along the streets behind the runner, and then out. How far it goes that way (metres), and how long it takes. */
type Start = { lat: number; lng: number; until: number; early: number; ms: number; msPerKm: number };
const STARTS: Start[] = [
  // The Melbourne Marathon's, by Birrarung Marr: down Flinders Street, with the city ahead.
  { lat: -37.81858, lng: 144.97562, until: 1100, early: 2200, ms: 6500, msPerKm: 1066 },
];
const START_KM = 0.35; // from it, to be starting there
const CLOSER = 0.7; // than a run would otherwise be seen from

export function settingOff([lat, lng]: readonly (number | null)[], length: number): (Start & { runMs: number }) | null {
  const start = STARTS.find((s) => Math.hypot(s.lat - lat!, (s.lng - lng!) * Math.cos((s.lat * Math.PI) / 180)) * 111.195 < START_KM && length > s.until * 2);
  return start ? { ...start, runMs: Math.max(CITY_MS.run, (start.msPerKm * length) / 1000) } : null;
}

export const CITY_KM = 3; // a run reaching this far across a city is filmed as one, which takes longer
export const CITY_MS = { arrive: 4200, run: 28_000, near: 2300 };
export const RUN_MS = { trail: 26_000, town: 15_000 };
const NEAR_MS = 900; // or, finishing at a landmark, in to that, from this long before the end
export const LEAVE_MS = 2400; // back out to see all of it

/** How long a run through a town or a city is filmed for: the run itself, going in to where it ends, and settling there. `reach` is how far it gets from its middle (km). */
export function lasting(points: (readonly (number | null)[])[], reach: number, trail: boolean): { city: boolean; run: number; near: number; leave: number } {
  const [first, last] = [points[0], points[points.length - 1]];
  const city = !trail && reach > CITY_KM;
  if (!city) return { city, run: RUN_MS[trail ? "trail" : "town"], near: NEAR_MS, leave: LEAVE_MS };
  const end = endAt(last[0]!, last[1]!);
  return { city, run: end?.runMs ?? settingOff(first, last[2]!)?.runMs ?? CITY_MS.run, near: end?.nearMs ?? CITY_MS.near, leave: end?.settleMs ?? LEAVE_MS };
}

/** Where the camera is as it sets out, given where it would otherwise be and how long the runner has been going (or is still to wait). */
export function leaving(world: World, start: Start & { runMs: number }, film: (t: number) => Shot, at: (metres: number) => [number, number, number], length: number): (from: Shot, ran: number) => Shot {
  const usual = film(0);
  // Which way the run is going, taking the corners wide.
  const N_TURNS = 60;
  const turns = Array.from({ length: N_TURNS }, (_, i) => {
    const m = (i / (N_TURNS - 1)) * start.until;
    let [x, z] = [0, 0];
    for (let k = -12; k <= 12; k++) {
      const [a, b] = [at(Math.max(0, m + k * 45)), at(Math.max(60, m + k * 45 + 60))];
      const w = Math.exp(-((k / 6) ** 2) / 2);
      x += (b[0] - a[0]) * w;
      z += (b[2] - a[2]) * w;
    }
    return Math.atan2(-x, -z);
  });
  for (let i = 1; i < turns.length; i++) turns[i] = turns[i - 1] + Math.atan2(Math.sin(turns[i] - turns[i - 1]), Math.cos(turns[i] - turns[i - 1]));
  const spread = eased(turns, 9);
  const yawAt = (m: number) => {
    const i = Math.min(N_TURNS - 1.001, (m / start.until) * (N_TURNS - 1));
    return mix(spread[Math.floor(i)], spread[Math.floor(i) + 1], i % 1);
  };
  const along = (ran: number) => start.until * smooth((ran + start.early) / (start.ms + start.early));
  // Round to its usual side whichever way is shorter to begin with, and then no changing its mind.
  const [mine, usually] = [yawAt(along(start.ms / 2)), film(start.ms / start.runMs).yaw];
  const laps = mine + Math.atan2(Math.sin(usually - mine), Math.cos(usually - mine)) - usually;
  const whole = start.ms * 1.9;
  return (from, ran) => {
    if (ran > whole) return from;
    const m = along(ran);
    let [x, z] = [0, 0];
    for (let k = -8; k <= 8; k++) {
      const p = at(Math.min(length, Math.max(0, m + k * 15)));
      x += p[0] / 17;
      z += p[2] / 17;
    }
    const chase: Shot = { target: [x, world.height(x, z) + 0.05, z], yaw: yawAt(m), pitch: usual.pitch, radius: usual.radius * CLOSER };
    // Out first, then on after the runner, who's a long way ahead by now, and round to where it would be in its own time.
    const [out, on, round] = [gentle((ran - 900) / start.ms), gentle((ran - 1500) / start.ms), gentle((ran - 900) / (whole - 900))];
    if (!out) return chase;
    return { ...blend(chase, from, out), target: blend(chase, from, on).target, yaw: mix(chase.yaw, from.yaw + laps, round) };
  };
}

/**
 * How a run ending at a landmark is filmed from there on: `from` is where the camera would otherwise be, and `after`
 * the milliseconds since the finish, or until it.
 */
export function landing(world: World, clock: ReturnType<typeof pacing>, passed: (metres: number) => number, at: (metres: number) => [number, number, number], length: number, runMs: number, nearMs: number, leaveMs: number): ((from: Shot, after: number) => Shot) | null {
  const { finale } = world;
  if (!finale) return null;
  const last: Shot = { target: [finale.at[0], finale.at[1] + finale.up, finale.at[2]], yaw: finale.yaw, pitch: finale.pitch, radius: finale.km };
  const part = (t: number) => Math.min(1, Math.max(0, t));
  const { approach } = finale;
  if (!approach) return (from, after) => blend(from, last, gentle((after + nearMs) / (nearMs + leaveMs)));
  const starts = (passed(length - approach.metres) / clock.seconds - 1) * runMs; // when the runner gets to the last stretch
  const along = (metres: number): Shot["target"] => {
    const sum = [0, 0];
    for (let k = -4; k <= 4; k++) {
      const p = at(Math.min(length, metres + k * 45));
      sum[0] += p[0] / 9;
      sum[1] += p[2] / 9;
    }
    return [sum[0], world.height(sum[0], sum[1]) + 0.03, sum[1]];
  };
  return (from, after) => {
    const near = gentle((after - starts + 4600) / 5000);
    if (!near) return from;
    // Round to the top of it as the runner gets there, and then down it at a pace that can be watched.
    const t = part((after - starts + 900) / (approach.lateMs - starts + 900));
    const behind = length - approach.metres * (1 - smooth(t));
    const chase: Shot = { target: along(behind), yaw: approach.yaw, pitch: approach.pitch, radius: approach.km };
    return blend(from, blend(chase, last, gentle(t)), near);
  };
}
