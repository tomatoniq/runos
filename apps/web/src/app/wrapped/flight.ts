import type { pacing } from "./pacing";
import { decodeLine, type Scene, type World } from "./world3d";

/**
 * Where the camera goes on a long run through a city: in close among its tall buildings and landmarks, looking past the
 * runner at them, and back out wide where there's little to see. It works from the buildings on the map, so any city will do.
 */

export type Shot = { target: [number, number, number]; yaw: number; pitch: number; radius: number }; // radius: km in view each way

const N = 320; // places along the run, evenly in time
const CLOSE_KM = 0.8;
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
  const sights = (scene.buildings ?? []).map(([outline, metres]) => {
    const [lat, lng] = decodeLine(outline)[0];
    const [x, , z] = world.place(lat, lng);
    return { x, z, worth: (metres / 100) ** 2 };
  });
  for (const n of scene.names)
    if (n.kind === "landmark") {
      const [x, , z] = world.place(n.lat, n.lng);
      sights.push({ x, z, worth: 25 * ((n.tall ?? 50) / 100) ** 2 });
    }
  if (sights.length < 30) return null;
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
  const turned = eased(yaw, second * 0.8);
  const [mx, mz] = [eased(near.map((n) => n.x), second), eased(near.map((n) => n.z), second)];
  const wide = Math.min(3.2, Math.max(1.5, world.reach * 0.5));
  const shots = runner.map((_, i): Shot => {
    const k = close[i];
    const [x, z] = [mix(px[i], mx[i], 0.3 * k), mix(pz[i], mz[i], 0.3 * k)];
    return { target: [x, world.height(x, z) + 0.05 * k, z], yaw: turned[i], pitch: mix(0.66, 0.42, k), radius: Math.exp(mix(Math.log(wide), Math.log(CLOSE_KM), k)) };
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
