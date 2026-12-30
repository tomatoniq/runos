import type { Bridge, Kit, Solid, Vec } from "./structures3d";

/**
 * What the run goes past in the middle of Melbourne, from its outline on the map, the city's survey, published
 * dimensions and photographs. Everything here is in metres, and drawn in km.
 */

const M = 0.001;
type Place = (east: number, north: number) => [number, number];

/** A round thing standing up, from one radius to another. */
function drum(into: Solid, [x, z]: [number, number], [r0, r1]: [number, number], [y0, y1]: [number, number], sides: number, foot: number, lid = true) {
  const spot = (k: number, r: number, y: number): Vec => [x + Math.cos((k / sides) * 2 * Math.PI) * r, y, z + Math.sin((k / sides) * 2 * Math.PI) * r];
  const face = (k: number): Vec => [Math.cos((k / sides) * 2 * Math.PI), (r0 - r1) / Math.max(1e-6, y1 - y0), Math.sin((k / sides) * 2 * Math.PI)];
  for (let k = 0; k < sides; k++) {
    const [a, b, c, d] = [spot(k, r0, y0), spot(k + 1, r0, y0), spot(k + 1, r1, y1), spot(k, r1, y1)];
    into.curved([[a, face(k)], [b, face(k + 1)], [c, face(k + 1)], [a, face(k)], [c, face(k + 1)], [d, face(k)]], foot);
    if (lid && r1 > 0) into.triangle([x, y1, z], d, c, foot, [0, 1, 0]);
  }
}

// How far along Princes Bridge each support is, from Flinders Street: three spans of 33 m between them.
const SUPPORTS = [0, 33, 66, 99];
/**
 * Princes Bridge, 1888: three flat iron arches on bluestone piers, with granite half columns up to a cast iron
 * balustrade and a pair of lamps on each. `past` is how much of it is the road at either end (km).
 */
export function princesBridge({ shell, stone, glass }: Kit, bridge: Bridge, past: number, foot: number) {
  const at = (s: number, side: number, up: number): Vec => {
    const p = bridge.along(past + s * M);
    return [p.x - p.dz * side * M, bridge.deck(past + s * M) + up * M, p.z + p.dx * side * M];
  };
  const [from, to] = [-past / M + 2, bridge.length / M - past / M - 2];
  const { dx, dz } = bridge.along(past + 50 * M);
  const out = (side: number): Vec => [-dz * side, 0, dx * side];
  const last = SUPPORTS[SUPPORTS.length - 1];

  SUPPORTS.slice(0, -1).forEach((start, i) => {
    const [a, b] = [start + 2.6, SUPPORTS[i + 1] - 2.6];
    const n = 16;
    const under = (t: number) => -6.3 + 4.7 * (1 - (2 * t - 1) ** 2);
    for (let k = 0; k < n; k++) {
      const [t, u] = [k / n, (k + 1) / n];
      const [s, e] = [a + (b - a) * t, a + (b - a) * u];
      glass.quad(at(s, -15, under(t)), at(e, -15, under(u)), at(e, 15, under(u)), at(s, 15, under(t)), foot, [0, -1, 0]);
      for (const side of [-1, 1]) {
        shell.quad(at(s, side * 15.4, under(t)), at(e, side * 15.4, under(u)), at(e, side * 15.4, under(u) + 0.95), at(s, side * 15.4, under(t) + 0.95), foot, out(side));
        shell.quad(at(s, side * 14.8, under(t)), at(e, side * 14.8, under(u)), at(e, side * 15.4, under(u)), at(s, side * 15.4, under(t)), foot, [0, -1, 0]);
        glass.quad(at(s, side * 15.1, under(t) + 0.95), at(e, side * 15.1, under(u) + 0.95), at(e, side * 15.1, -0.5), at(s, side * 15.1, -0.5), foot, out(side));
        // The struts from the arch up to the road, and a boss in each corner.
        if (k % 2 && under(t) < -2.6) shell.beam(at(s, side * 15.25, under(t) + 0.9), at(s, side * 15.25, -0.6), 0.28 * M, 0.28 * M, foot);
      }
    }
    for (const side of [-1, 1])
      for (const s of [a + 2.4, b - 2.4]) {
        const round = (k: number) => at(s + Math.cos((k / 10) * 2 * Math.PI) * 1.15, side * 15.5, -2.4 + Math.sin((k / 10) * 2 * Math.PI) * 1.15);
        for (let k = 0; k < 10; k++) shell.triangle(at(s, side * 15.5, -2.4), round(k), round(k + 1), foot, out(side));
      }
  });

  for (const side of [-1, 1]) {
    // A cornice, and the balustrade over it.
    for (let s = 0; s < last; s += 11) shell.beam(at(s, side * 15.6, -0.3), at(s + 11, side * 15.6, -0.3), 0.9 * M, 0.7 * M, foot);
    for (let s = 0; s < last; s += 1.65) shell.beam(at(s, side * 15.5, 0), at(s, side * 15.5, 1.3), 0.3 * M, 0.3 * M, foot);
    for (let s = 0; s < last; s += 11) {
      shell.beam(at(s, side * 15.5, 1.35), at(s + 11, side * 15.5, 1.35), 0.55 * M, 0.3 * M, foot);
      stone.quad(at(s, side * 15.4, 0.1), at(s + 11, side * 15.4, 0.1), at(s + 11, side * 15.4, 1.2), at(s, side * 15.4, 1.2), foot, out(side));
    }
    // Stone walls along the road up to it.
    for (const [s, e] of [[from, 0], [last, to]]) {
      stone.quad(at(s, side * 15.5, -9), at(e, side * 15.5, -9), at(e, side * 15.5, 1.1), at(s, side * 15.5, 1.1), foot, out(side));
      shell.beam(at(s, side * 15.4, 1.2), at(e, side * 15.4, 1.2), 0.7 * M, 0.3 * M, foot);
    }
    // Kerbs, and a tram line each way down the middle.
    for (let s = from; s < to - 1; s += 12) {
      const e = Math.min(to, s + 12);
      shell.beam(at(s, side * 9.6, 0.1), at(e, side * 9.6, 0.1), 0.35 * M, 0.2 * M, foot);
      for (const rail of [1.1, 2.6]) glass.beam(at(s, side * rail, 0.08), at(e, side * rail, 0.08), 0.24 * M, 0.1 * M, foot);
    }
  }

  SUPPORTS.forEach((s, i) => {
    const river = i > 0 && i < SUPPORTS.length - 1;
    const [x, , z] = at(s, 0, 0);
    const deck = bridge.deck(past + s * M);
    const y = (up: number) => deck + up * M;
    stone.block([x, z], [dx, dz], [33 * M, (river ? 5.8 : 7) * M, y(-15)], [32 * M, (river ? 5.2 : 6) * M, y(-5.6)], foot);
    stone.block([x, z], [dx, dz], [30.4 * M, 5.2 * M, y(-5.6)], [30.4 * M, 5.2 * M, y(-0.6)], foot);
    for (const side of [-1, 1]) {
      const [px, , pz] = at(s, side * 16.2, 0);
      const spot: [number, number] = [px, pz];
      if (river) drum(stone, spot, [3.3 * M, 2.9 * M], [y(-15), y(-5.6)], 14, foot); // rounded, to part the water
      drum(stone, spot, [2.2 * M, 2.1 * M], [y(-5.6), y(0.6)], 14, foot);
      drum(shell, spot, [2.5 * M, 2.8 * M], [y(0.6), y(1.5)], 14, foot);
      stone.block(spot, [dx, dz], [2.6 * M, 3.2 * M, y(1.5)], [2.1 * M, 2.5 * M, y(3.6)], foot);
      // The lamps, a little larger than life.
      const lamp = (along: number, up: number): Vec => [px + dx * along * M, y(up), pz + dz * along * M];
      stone.beam(lamp(0, 3.6), lamp(0, 7), 0.5 * M, 0.5 * M, foot);
      stone.beam(lamp(-1.4, 7), lamp(1.4, 7), 0.5 * M, 0.45 * M, foot);
      for (const way of [-1.25, 1.25]) {
        const [gx, , gz] = lamp(way, 0);
        drum(shell, [gx, gz], [0.4 * M, 0.7 * M], [y(7.2), y(8)], 8, foot, false);
        drum(shell, [gx, gz], [0.7 * M, 0.45 * M], [y(8), y(8.9)], 8, foot);
        drum(stone, [gx, gz], [0.5 * M, 0], [y(8.9), y(9.7)], 8, foot, false);
      }
    }
  });
}

/** Hamer Hall, from its middle: a stone drum with slits for windows, over a wide brim, on a terrace by the river. */
export const HAMER = { lat: -37.820134, lng: 144.967981 };
const TERRACE: [number, number][] = [[3, -35], [13, -33], [20, -29], [25, -25], [29, -19], [33, -12], [35, -4], [35, 5], [33, 12], [29, 20], [22, 27], [15, 31], [4, 34], [-8, 34], [-24, 31], [-44, 27], [-51, 23], [-56, 15], [-56, 9], [-53, 4], [-47, -2], [-32, -17], [-21, -28], [-13, -33], [-5, -35]];
export function hamerHall({ shell, stone, glass }: Kit, place: Place, ground: number) {
  const centre = place(0, 0);
  const y = (up: number) => ground + up * M;
  const spot = (east: number, north: number, up: number): Vec => {
    const [x, z] = place(east, north);
    return [x, y(up), z];
  };
  TERRACE.forEach((a, i) => {
    const b = TERRACE[(i + 1) % TERRACE.length];
    stone.quad(spot(...a, -4), spot(...b, -4), spot(...b, 5.8), spot(...a, 5.8), ground, [a[0] + b[0], 0, -a[1] - b[1]]);
    stone.triangle(spot(0, 0, 5.8), spot(...a, 5.8), spot(...b, 5.8), ground, [0, 1, 0]);
    shell.beam(spot(...a, 6.5), spot(...b, 6.5), 0.4 * M, 0.4 * M, ground);
  });
  const sides = 48;
  const round = (r: number, angle: number, up: number) => spot(Math.cos(angle) * r, Math.sin(angle) * r, up);
  drum(glass, centre, [27.4 * M, 27.4 * M], [y(5.8), y(9)], sides, ground, false);
  for (let k = 0; k < 28; k++) {
    const angle = (k / 28) * 2 * Math.PI;
    shell.beam(round(29.6, angle, 5.8), round(29.6, angle, 9), 0.9 * M, 0.9 * M, ground);
  }
  drum(shell, centre, [31.2 * M, 31.6 * M], [y(9), y(10.7)], sides, ground);
  drum(stone, centre, [25.6 * M, 25.6 * M], [y(10.7), y(18.8)], sides, ground, false);
  // The parapet, and the roof sunk behind it.
  drum(shell, centre, [25.9 * M, 25.9 * M], [y(18.2), y(19)], sides, ground, false);
  drum(stone, centre, [25.2 * M, 6 * M], [y(18.1), y(19.6)], sides, ground);
  // Slits in three rows, no two rows alike.
  const rows: [number, number, number, number][] = [[12.2, 13, 26, 0.62], [14.4, 15.1, 19, 0.45], [16.4, 17.2, 26, 0.7]];
  for (const [low, high, count, wide] of rows)
    for (let k = 0; k < count; k++) {
      if ((k * 7 + count) % 5 === 0) continue;
      const [a, b] = [k / count, (k + wide) / count].map((t) => t * 2 * Math.PI);
      const mid = (a + b) / 2;
      for (const [p, q] of [[a, mid], [mid, b]]) glass.quad(round(25.8, p, low), round(25.8, q, low), round(25.8, q, high), round(25.8, p, high), ground, [Math.cos(mid), 0, -Math.sin(mid)]);
    }
}

/** The Sidney Myer Music Bowl, 1959: a white sheet on cables, held up at the front by two masts and pegged to the ground behind. */
export const BOWL = { lat: -37.823396, lng: 144.974667 };
const FRONT: [number, number][] = [[-44, -23], [-35, -18], [-26, -15], [-15, -12.5], [0, -11], [12, -13.5], [21, -18], [31, -23.5], [40, -32]];
const BEHIND: [number, number][] = [[-44, -23], [-30, -7], [-18, 12], [-6, 31], [5, 30.5], [16, 29], [24, 8], [32, -13], [40, -32]];
const MASTS = [0.27, 0.73]; // of the way along the front
export function musicBowl({ shell, stone, glass, field }: Kit, place: Place, ground: number) {
  const spot = ([east, north]: [number, number], up: number): Vec => {
    const [x, z] = place(east, north);
    return [x, ground + up * M, z];
  };
  const along = (line: [number, number][], t: number): [number, number] => {
    const i = Math.min(line.length - 1.001, t * (line.length - 1));
    const [a, b, k] = [line[Math.floor(i)], line[Math.floor(i) + 1], i % 1];
    return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
  };
  // Cables hang between where they're held: from the ground up to each mast, and across from one to the other.
  const front = (u: number) => {
    const t = Math.min(u, 1 - u);
    return t < MASTS[0] ? 0.8 + 20.8 * (t / MASTS[0]) ** 1.55 : 16.4 + 5.2 * (Math.abs(u - 0.5) / (0.5 - MASTS[0])) ** 2;
  };
  const back = (u: number) => 0.8 + 3.4 * Math.sin(Math.PI * u);
  const sheet = (u: number, v: number, under = 0): Vec => {
    const [a, b] = [along(FRONT, u), along(BEHIND, u)];
    return spot([a[0] + (b[0] - a[0]) * v, a[1] + (b[1] - a[1]) * v], back(u) + (front(u) - back(u)) * (1 - v) ** 1.7 - under);
  };
  const [n, m] = [44, 14];
  const facing = (u: number, v: number): Vec => {
    const [a, b, c, d] = [sheet(Math.max(0, u - 0.01), v), sheet(Math.min(1, u + 0.01), v), sheet(u, Math.max(0, v - 0.01)), sheet(u, Math.min(1, v + 0.01))];
    const [p, q] = [b.map((k, i) => k - a[i]), d.map((k, i) => k - c[i])];
    const f: Vec = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
    const long = Math.hypot(...f) * (f[1] < 0 ? -1 : 1) || 1;
    return f.every((k) => Math.abs(k) < 1e-12) ? [0, 1, 0] : [f[0] / long, f[1] / long, f[2] / long];
  };
  for (let i = 0; i < n; i++)
    for (let j = 0; j < m; j++) {
      const corner = (k: number, l: number): [Vec, Vec] => [sheet(k / n, l / m), facing(k / n, l / m)];
      const [a, b, c, d] = [corner(i, j), corner(i + 1, j), corner(i + 1, j + 1), corner(i, j + 1)];
      shell.curved([a, b, c, a, c, d], ground);
      glass.quad(sheet(i / n, j / m, 0.5), sheet((i + 1) / n, j / m, 0.5), sheet((i + 1) / n, (j + 1) / m, 0.5), sheet(i / n, (j + 1) / m, 0.5), ground, [0, -1, 0]);
    }
  for (let i = 0; i < n; i++) {
    shell.beam(sheet(i / n, 0), sheet((i + 1) / n, 0), 0.9 * M, 0.7 * M, ground);
    if (i % 4 === 0 && i) for (let j = 0; j < m; j++) stone.beam(sheet(i / n, j / m, -0.12), sheet(i / n, (j + 1) / m, -0.12), 0.25 * M, 0.2 * M, ground);
  }
  for (const u of MASTS) {
    const at = along(FRONT, u);
    stone.beam(spot(at, -4), spot(at, 22.4), 1.3 * M, 1.3 * M, ground);
  }
  // The stage, the seats round it, and where the cables are pegged.
  const [sx, sz] = place(0, 17);
  const [fx, fz] = place(0, 18);
  const dir: [number, number] = [(fx - sx) / M, (fz - sz) / M];
  glass.block([sx, sz], dir, [27.4 * M, 19.5 * M, ground - 3 * M], [27.4 * M, 19.5 * M, ground + 1.6 * M], ground);
  for (let row = 0; row < 7; row++)
    for (let k = 0; k < 10; k++) {
      const [a, b] = [k, k + 1].map((q) => Math.PI * (1.2 + (q / 10) * 0.6));
      const r = 15 + row * 3.6;
      stone.beam(spot([Math.cos(a) * r, 17 + Math.sin(a) * r], 0.7 + row * 0.25), spot([Math.cos(b) * r, 17 + Math.sin(b) * r], 0.7 + row * 0.25), 1.6 * M, 0.7 * M, ground);
    }
  for (const end of [FRONT[0], FRONT[FRONT.length - 1]]) {
    const [x, z] = place(...end);
    field.block([x, z], [1, 0], [4 * M, 4 * M, ground - 4 * M], [3 * M, 3 * M, ground + 1.8 * M], ground);
  }
}
