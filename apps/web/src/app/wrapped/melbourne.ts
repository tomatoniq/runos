import type { Bridge, Kit, Solid, Vec } from "./structures3d";

/**
 * What the run goes past in the middle of Melbourne, from its outline on the map, the city's survey, published
 * dimensions and photographs. Everything here is in metres, and drawn in km.
 */

const M = 0.001;
type Place = (east: number, north: number) => [number, number];

/** Building squared up to an axis: `bearing` is the way it runs, in degrees from north. A place on it is metres along that and to the right, and up. */
function axes(place: Place, ground: number, bearing: number) {
  const [sin, cos] = [Math.sin((bearing * Math.PI) / 180), Math.cos((bearing * Math.PI) / 180)];
  const flat = (a: number, b: number) => place(a * sin + b * cos, a * cos - b * sin);
  const spot = (a: number, b: number, up: number): Vec => {
    const [x, z] = flat(a, b);
    return [x, ground + up * M, z];
  };
  /** Which way something faces that faces this much along and across. */
  const facing = (a: number, b: number, up = 0): Vec => [a * sin + b * cos, up, -(a * cos - b * sin)];
  /** Its middle, its size along and across, and from what height to what, drawn in to `top` of its size. */
  const block = (into: Solid, a: number, b: number, long: number, wide: number, low: number, high: number, top = 1) => {
    const corner = (i: number, k: number): [number, number] => [a + [-1, 1, 1, -1][i] * (long / 2) * k, b + [-1, -1, 1, 1][i] * (wide / 2) * k];
    for (let i = 0; i < 4; i++) {
      const [p, q, r, s] = [corner(i, 1), corner((i + 1) % 4, 1), corner((i + 1) % 4, top), corner(i, top)];
      into.quad(spot(...p, low), spot(...q, low), spot(...r, high), spot(...s, high), ground, facing((p[0] + q[0]) / 2 - a, (p[1] + q[1]) / 2 - b));
    }
    into.quad(...([0, 1, 2, 3].map((i) => spot(...corner(i, top), high)) as [Vec, Vec, Vec, Vec]), ground, [0, 1, 0]);
  };
  return { flat, spot, facing, block };
}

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
// From above: its lawn, which the sheet opens on to, with a path round it and a wall across the top.
const LAWN: [number, number][] = [[-36, -20], [-53, -40], [-75, -68], [-70, -88], [-48, -104], [-21, -115], [8, -119], [37, -113], [68, -92], [62, -68], [47, -47], [31, -27]];
const PEGS: [number, number][] = [[-56, -41], [47, -50]]; // where the cable along its front comes down
export function musicBowl({ shell, stone, glass, field }: Kit, place: Place, ground: number, land: (x: number, z: number) => number) {
  const lying = ([east, north]: [number, number], up: number): Vec => {
    const [x, z] = place(east, north);
    return [x, land(x, z) + up * M, z];
  };
  const part = (a: [number, number], b: [number, number], t: number): [number, number] => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const heart: [number, number] = [-3, -66];
  LAWN.forEach((a, i) => {
    const b = LAWN[(i + 1) % LAWN.length];
    const rings = 5;
    for (let k = 0; k < rings; k++) {
      const [p, q, r, s] = [part(heart, a, k / rings), part(heart, b, k / rings), part(heart, b, (k + 1) / rings), part(heart, a, (k + 1) / rings)];
      field.quad(lying(p, 0.5), lying(q, 0.5), lying(r, 0.5), lying(s, 0.5), ground, [0, 1, 0]);
    }
    if (i < LAWN.length - 1) stone.quad(lying(a, 0.7), lying(b, 0.7), lying(part(heart, b, 1.06), 0.7), lying(part(heart, a, 1.06), 0.7), ground, [0, 1, 0]);
  });
  stone.beam(lying([-40, -81], 1), lying([25, -88], 1), 1.4 * M, 1.6 * M, ground);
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
  PEGS.forEach((peg, i) => {
    const [x, z] = place(...peg);
    const y = land(x, z);
    shell.beam(sheet(i, 0), [x, y + 1.4 * M, z], 0.8 * M, 0.7 * M, ground);
    stone.block([x, z], [1, 0], [5 * M, 5 * M, y - 2 * M], [3.6 * M, 3.6 * M, y + 2 * M], y);
  });
}

/**
 * The Shrine of Remembrance, 1934: a square granite hall under a stepped pyramid, with a portico of eight Doric columns
 * towards the city and another behind, on a grass mound with steps up all four sides. From its middle: metres along its
 * axis (towards the city) and to the right of that, and up from the foot of the mound.
 */
export const SHRINE = { lat: -37.83054, lng: 144.973446 };
const AXIS = -20.1; // which way it faces, in degrees from north
const TO_CENOTAPH = [98, -35] as const;
/** The same, east and north of the Shrine. */
export const CENOTAPH = ((a) => [TO_CENOTAPH[0] * Math.sin(a) + TO_CENOTAPH[1] * Math.cos(a), TO_CENOTAPH[0] * Math.cos(a) - TO_CENOTAPH[1] * Math.sin(a)])((AXIS * Math.PI) / 180);
export function shrine({ shell, stone, glass, field }: Kit, place: Place, ground: number, land: (x: number, z: number) => number) {
  const { flat, spot, facing, block } = axes(place, ground, AXIS);
  /** On the land itself, however it lies. */
  const lying = (a: number, b: number, up: number): Vec => {
    const [x, z] = flat(a, b);
    return [x, land(x, z) + up * M, z];
  };
  /** Paving or grass that follows the land. */
  const strip = (into: Solid, [a0, a1]: [number, number], [b0, b1]: [number, number], up: number) => {
    const [n, m] = [Math.ceil(Math.abs(a1 - a0) / 11), Math.ceil(Math.abs(b1 - b0) / 11)];
    const at = (i: number, j: number) => lying(a0 + ((a1 - a0) * i) / n, b0 + ((b1 - b0) * j) / m, up);
    for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) into.quad(at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1), ground, [0, 1, 0]);
  };

  // The mound, and the terrace on top of it.
  const FLOOR = 8;
  const sides = 48;
  const round = (r: number, k: number): [number, number] => [Math.cos((k / sides) * 2 * Math.PI) * r, Math.sin((k / sides) * 2 * Math.PI) * r];
  // Its slope: how high it is at each distance out. The steps cut it into quarters.
  const SLOPE: [number, number][] = [[27, 6.8], [34, 6.5], [44, 5.6], [54, 4.2], [62, 2.4], [70, -0.6]];
  const slope = (out: number) => {
    const k = Math.max(1, SLOPE.findIndex(([d]) => d >= out));
    const [[d0, h0], [d1, h1]] = [SLOPE[k - 1], SLOPE[k]];
    return h0 + (h1 - h0) * Math.min(1, Math.max(0, (out - d0) / (d1 - d0)));
  };
  const APART = 11.9; // from the middle of the steps to the outside of their walls
  const on = (quarter: number, ring: number, t: number): Vec => {
    const [d, h] = SLOPE[ring];
    const edge = Math.asin(APART / d);
    const angle = (quarter * Math.PI) / 2 + edge + (Math.PI / 2 - 2 * edge) * t;
    const [a, b] = [Math.cos(angle) * d, Math.sin(angle) * d];
    return ring === SLOPE.length - 1 ? lying(a, b, h) : spot(a, b, h);
  };
  for (let quarter = 0; quarter < 4; quarter++)
    for (let ring = 0; ring + 1 < SLOPE.length; ring++)
      for (let k = 0; k < 12; k++) field.quad(on(quarter, ring, k / 12), on(quarter, ring, (k + 1) / 12), on(quarter, ring + 1, (k + 1) / 12), on(quarter, ring + 1, k / 12), ground, [0, 1, 0]);
  for (let k = 0; k < sides; k++) {
    const [a, b] = [round(28, k), round(28, k + 1)];
    stone.quad(spot(...a, 5), spot(...b, 5), spot(...b, FLOOR), spot(...a, FLOOR), ground, facing(a[0], a[1]));
    stone.triangle(spot(0, 0, FLOOR), spot(...a, FLOOR), spot(...b, FLOOR), ground, [0, 1, 0]);
    // Its parapet, open where the steps come up.
    const mid = Math.min(Math.abs((a[0] + b[0]) / 2), Math.abs((a[1] + b[1]) / 2));
    if (mid > 11) shell.beam(spot(...a, FLOOR + 0.6), spot(...b, FLOOR + 0.6), 0.8 * M, 1.2 * M, ground);
  }

  // Steps up from all four sides, in two flights with a landing between them, and walls either side.
  for (let side = 0; side < 4; side++) {
    const [cos, sin] = [[1, 0], [0, 1], [-1, 0], [0, -1]][side];
    const turned = (out: number, across: number): [number, number] => [cos * out - sin * across, sin * out + cos * across];
    const face = (out: number, across: number, up = 0) => facing(...turned(out, across), up);
    const tread = (from: number, to: number, low: number, high: number) => {
      const n = 10;
      for (let k = 0; k < n; k++) {
        const [p, q] = [from + ((to - from) * k) / n, from + ((to - from) * (k + 1)) / n];
        const [was, now] = [low + ((high - low) * k) / n, low + ((high - low) * (k + 1)) / n];
        shell.quad(spot(...turned(p, -10), was), spot(...turned(p, 10), was), spot(...turned(p, 10), now), spot(...turned(p, -10), now), ground, face(1, 0));
        stone.quad(spot(...turned(p, -10), now), spot(...turned(p, 10), now), spot(...turned(q, 10), now), spot(...turned(q, -10), now), ground, [0, 1, 0]);
      }
    };
    tread(64, 56, -0.5, 4);
    stone.quad(spot(...turned(56, -10), 4), spot(...turned(56, 10), 4), spot(...turned(35, 10), 4), spot(...turned(35, -10), 4), ground, [0, 1, 0]);
    tread(35, 26, 4, FLOOR);
    for (const across of [-11, 11]) {
      const wall = (from: number, to: number, [f, t]: [number, number]) => {
        const [i, o] = [across - 1, across + 1];
        for (const edge of [i, o]) shell.quad(spot(...turned(from, edge), -1), spot(...turned(to, edge), -1), spot(...turned(to, edge), t), spot(...turned(from, edge), f), ground, face(0, edge - across));
        shell.quad(spot(...turned(from, i), f), spot(...turned(to, i), t), spot(...turned(to, o), t), spot(...turned(from, o), f), ground, [0, 1, 0]);
        shell.quad(spot(...turned(from, i), -1), spot(...turned(from, o), -1), spot(...turned(from, o), f), spot(...turned(from, i), f), ground, face(1, 0));
      };
      wall(64, 56, [1.6, 5.2]);
      wall(56, 35, [5.2, 5.2]);
      wall(35, 27, [5.6, 9.2]);
      // A pedestal and urn at the top and the bottom of them.
      for (const [out, up] of [[27, 10.4], [63, 2.6]] as const) {
        block(stone, ...turned(out, across), 3, 3, up - 3, up);
        const urn = flat(...turned(out, across));
        drum(shell, urn, [0.5 * M, 1.1 * M], [ground + up * M, ground + (up + 1.5) * M], 8, ground);
      }
    }
  }

  // Four courtyards cut into the mound between them, each a star of eight points.
  for (const [a, b] of [[38, 38], [38, -38], [-38, 38], [-38, -38]]) {
    const star = Array.from({ length: 16 }, (_, k): [number, number] => {
      const r = k % 2 ? 10.2 : 13.4;
      return [a + Math.cos((k / 16) * 2 * Math.PI + Math.PI / 4) * r, b + Math.sin((k / 16) * 2 * Math.PI + Math.PI / 4) * r];
    });
    // Dark within, and a low wall round the edge.
    const over = ([p, q]: [number, number], up: number) => spot(p, q, Math.max(0.6, slope(Math.hypot(p, q))) + up);
    star.forEach((p, k) => {
      const q = star[(k + 1) % 16];
      const inner = [0.5, 1].map((t) => [p, q].map(([x, y]): [number, number] => [a + (x - a) * t, b + (y - b) * t]));
      glass.triangle(over([a, b], 0.35), over(inner[0][0], 0.35), over(inner[0][1], 0.35), ground, [0, 1, 0]);
      glass.quad(over(inner[0][0], 0.35), over(inner[0][1], 0.35), over(inner[1][1], 0.35), over(inner[1][0], 0.35), ground, [0, 1, 0]);
      shell.beam(over(p, 0.4), over(q, 0.4), 0.7 * M, 1.7 * M, ground);
    });
  }
  // The poppy over the one the schools come in by.
  for (let petal = 0; petal < 6; petal++) {
    const angle = (petal / 6) * 2 * Math.PI;
    const [ca, cb] = [-38 + Math.cos(angle) * 4.6, 38 + Math.sin(angle) * 4.6];
    const lift = slope(Math.hypot(ca, cb)) + 1.6;
    const edge = (k: number): [number, number] => {
      const [u, v] = [Math.cos((k / 12) * 2 * Math.PI) * 3.1, Math.sin((k / 12) * 2 * Math.PI) * 2.1];
      return [ca + u * Math.cos(angle) - v * Math.sin(angle), cb + u * Math.sin(angle) + v * Math.cos(angle)];
    };
    for (let k = 0; k < 12; k++) shell.triangle(spot(ca, cb, lift), spot(...edge(k), lift + 0.5), spot(...edge(k + 1), lift + 0.5), ground, [0, 1, 0]);
  }

  // The hall: its plinth, its walls with a cornice, and the corners that carry the sculptures.
  block(stone, 0, 0, 39, 24, FLOOR, 8.5);
  block(stone, 0, 0, 30, 29.5, FLOOR, 9.1);
  block(shell, 0, 0, 27, 24.6, 9, 18.4);
  block(shell, 0, 0, 28, 25.8, 18.4, 19.2);
  block(shell, 0, 0, 24.6, 23.4, 19.2, 20.5);
  block(shell, 0, 0, 22, 21.4, 20.5, 21.6);
  for (const a of [-1, 1])
    for (const b of [-1, 1]) {
      block(shell, a * 11.8, b * 12.1, 4.6, 3.8, 9, 13.4);
      block(stone, a * 11.8, b * 12.3, 3.4, 2.8, 13.4, 17.2, 0.45); // the groups themselves, no more than their outline
      block(shell, a * 11.8, b * 11.2, 3.2, 3, 19.2, 20.9);
    }
  // Joints between the courses of stone, along both sides.
  for (const b of [-1, 1]) for (let up = 10.4; up < 18; up += 1.5) stone.beam(spot(-9.3, b * 12.32, up), spot(9.3, b * 12.32, up), 0.12 * M, 0.16 * M, ground);

  for (const end of [-1, 1]) {
    block(shell, end * 16.4, 0, 5.8, 21.8, 8.5, 9.2);
    glass.quad(spot(end * 13.6, -9.4, 9.2), spot(end * 13.6, 9.4, 9.2), spot(end * 13.6, 9.4, 17), spot(end * 13.6, -9.4, 17), ground, facing(end, 0)); // the shade behind the columns
    const column = (a: number, b: number) => {
      const at = flat(a, b);
      drum(shell, at, [0.82 * M, 0.66 * M], [ground + 9.2 * M, ground + 16.3 * M], 12, ground, false);
      block(shell, a, b, 1.9, 1.9, 16.3, 17);
    };
    for (let k = 0; k < 8; k++) column(end * 18.1, -9.45 + k * 2.7);
    for (const b of [-9.45, 9.45]) column(end * 15.3, b);
    block(shell, end * 16.3, 0, 5.6, 21, 17, 18.1);
    block(stone, end * 16.3, 0, 5.4, 20.8, 18.1, 18.9); // the frieze, in shadow
    block(shell, end * 16.3, 0, 6.2, 22, 18.9, 19.4);
    // The pediment, its sculptures set back under the edge.
    const [out, back] = [end * 19.2, end * 12];
    stone.triangle(spot(end * 18.7, -10.2, 19.4), spot(end * 18.7, 10.2, 19.4), spot(end * 18.7, 0, 22.6), ground, facing(end, 0));
    for (const b of [-1, 1]) {
      shell.quad(spot(out, b * 11.2, 19.5), spot(back, b * 11.2, 19.5), spot(back, 0, 23.3), spot(out, 0, 23.3), ground, [facing(0, b)[0], 1.5, facing(0, b)[2]]);
      shell.beam(spot(out, b * 11, 19.7), spot(out, 0, 23), 0.7 * M, 0.7 * M, ground);
      shell.beam(spot(end * 18.8, b * 5.6, 19.7), spot(end * 18.8, b * 3.4, 20.9), 0.4 * M, 0.7 * M, ground);
    }
    for (const [b, up] of [[0, 21.8], [-2, 21.1], [2, 21.1], [-7.4, 20.1], [7.4, 20.1]] as const) shell.beam(spot(end * 18.8, b, 19.4), spot(end * 18.8, b, up), 0.7 * M, 0.5 * M, ground);
  }

  // The attic, and the pyramid in steps to its finial.
  block(shell, 0, 0, 19.4, 19.4, 21.6, 25.2);
  block(shell, 0, 0, 20.2, 20.2, 25.2, 25.9);
  const steps = 13;
  for (let k = 0; k < steps; k++) {
    const wide = 16.2 - ((16.2 - 2.6) * k) / (steps - 1);
    block(stone, 0, 0, wide, wide, 25.9 + (k * 11) / steps, 25.9 + ((k + 1) * 11) / steps, 0.97);
  }
  const top = flat(0, 0);
  drum(shell, top, [1 * M, 0.7 * M], [ground + 36.9 * M, ground + 38 * M], 8, ground);
  drum(shell, top, [0.35 * M, 1.3 * M], [ground + 38 * M, ground + 39.6 * M], 8, ground);

  // The forecourt towards the city, and the avenue of cypresses the other way.
  strip(stone, [62, 188], [-10.5, 10.5], 0.5);
  strip(stone, [87, 110], [-50, -10.5], 0.5);
  strip(stone, [87, 110], [10.5, 50], 0.5);
  for (const b of [-1, 1]) strip(stone, [-68, -300], [b * 15, b * 19], 0.5);
  strip(field, [-73, -300], [-14, 14], 0.3);
  const cypress = (a: number, b: number, tall: number) => {
    const at = flat(a, b);
    const y = land(...at);
    drum(field, at, [1.6 * M, 2.7 * M], [y - 0.5 * M, y + tall * 0.25 * M], 7, y, false);
    drum(field, at, [2.7 * M, 0], [y + tall * 0.25 * M, y + tall * M], 7, y, false);
  };
  for (let a = -84; a > -298; a -= 15) for (const b of [-24, 24]) cypress(a, b, 13 + ((a * 7) % 5));
  for (let a = 122; a < 186; a += 15) for (const b of [-27, 27]) cypress(a, b, 12 + ((a * 3) % 4));

  // The Cenotaph and the Eternal Flame.
  const [cx, cz] = flat(...TO_CENOTAPH);
  const y = land(cx, cz);
  const dir: [number, number] = [facing(1, 0)[0], facing(1, 0)[2]];
  stone.block([cx, cz], dir, [11 * M, 13 * M, y - M], [11 * M, 13 * M, y + 0.9 * M], y);
  shell.block([cx, cz], dir, [3.5 * M, 4.2 * M, y + 0.9 * M], [3.4 * M, 4.1 * M, y + 13.4 * M], y);
  for (const [i, j] of [[-1, -1], [-1, 1], [1, -1], [1, 1], [0, 1.1], [0, -1.1]]) {
    const at = flat(98 + i * 1.4, -35 + j * 0.9);
    stone.beam([at[0], y + 13.4 * M, at[1]], [at[0], y + 16 * M, at[1]], 0.8 * M, 0.8 * M, y);
  }
  stone.block([cx, cz], dir, [3.2 * M, 4.4 * M, y + 16 * M], [2.6 * M, 3.6 * M, y + 17.3 * M], y);
  const flame = flat(98, -25);
  drum(stone, flame, [0.9 * M, 0.7 * M], [y, y + 0.9 * M], 10, y);
  drum(stone, flame, [0.8 * M, 2.3 * M], [y + 0.9 * M, y + 1.7 * M], 12, y);
  drum(shell, flame, [0.9 * M, 0], [y + 1.7 * M, y + 4.2 * M], 7, y, false);
}

/**
 * St Patrick's Cathedral, 1858 to 1939: a bluestone church in the shape of a cross, with sandstone spires, the middle one
 * 105 m high. From under that one: metres along it (towards the altar) and to the right.
 */
export const ST_PATRICKS = { lat: -37.810092, lng: 144.976416 };
export function stPatricks({ shell, stone, glass, field }: Kit, place: Place, ground: number) {
  const { flat, spot, facing, block } = axes(place, ground, 46.6);
  const y = (up: number) => ground + up * M;
  const [EAVES, RIDGE, AISLE, LEAN] = [20.5, 28.4, 11.5, 15];
  const NAVE = 6.6; // half its width, and with the aisles
  const WIDE = 12.7;

  /** A pointed window in a wall: its middle, which way the wall faces, how wide, and from what height to what. */
  const lancet = (a: number, b: number, [fa, fb]: [number, number], wide: number, low: number, high: number, frame = 0.35) => {
    const shape = (w: number, l: number, h: number, out: number) => {
      const spring = h - w * 0.95;
      const edge: [number, number][] = [[-w / 2, l], [w / 2, l], [w / 2, spring], [w * 0.36, h - w * 0.42], [0, h], [-w * 0.36, h - w * 0.42], [-w / 2, spring]];
      return edge.map(([across, up]) => spot(a + fa * out - fb * across, b + fb * out + fa * across, up));
    };
    for (const [into, ring] of [[shell, shape(wide + frame * 2, low - frame, high + frame, 0.12)], [glass, shape(wide, low, high, 0.22)]] as const)
      for (let k = 1; k + 1 < ring.length; k++) into.triangle(ring[0], ring[k], ring[k + 1], ground, facing(fa, fb));
  };
  /** A pinnacle or spire of eight sides. */
  const spire = (into: Solid, a: number, b: number, wide: number, low: number, high: number, sides = 8) => drum(into, flat(a, b), [wide * M, 0], [y(low), y(high)], sides, ground, false);
  /** A roof with a ridge along or across, and the gables at its ends. */
  const roof = (from: [number, number], to: [number, number], half: number, low: number, high: number) => {
    const [da, db] = [Math.sign(to[0] - from[0]), Math.sign(to[1] - from[1])];
    for (const side of [-1, 1]) {
      const [oa, ob] = [-db * side * half, da * side * half];
      field.quad(spot(from[0] + oa, from[1] + ob, low), spot(to[0] + oa, to[1] + ob, low), spot(...to, high), spot(...from, high), ground, facing(-db * side, da * side, 0.8));
    }
    for (const [end, way] of [[from, -1], [to, 1]] as const) field.triangle(spot(end[0] - db * half, end[1] + da * half, low), spot(end[0] + db * half, end[1] - da * half, low), spot(...end, high), ground, facing(da * way, db * way));
  };

  block(stone, -6, 0, 103, 29, -3, 0.6);
  // Nave, transepts and chancel, and the round end.
  block(field, -21.2, 0, 55, NAVE * 2, 0, EAVES);
  roof([-48.7, 0], [21.5, 0], NAVE, EAVES, RIDGE);
  block(field, 0, 0, 12.4, 51.6, 0, EAVES);
  roof([0, -25.8], [0, 25.8], 6.2, EAVES, RIDGE);
  block(field, 14, 0, 15, NAVE * 2, 0, EAVES);
  const END = 21.5;
  const round = (r: number, k: number, of: number): [number, number] => [END + Math.sin((k / of) * Math.PI) * r, -Math.cos((k / of) * Math.PI) * r];
  for (let k = 0; k < 7; k++) {
    const [p, q] = [round(NAVE, k, 7), round(NAVE, k + 1, 7)];
    const mid: [number, number] = [(p[0] + q[0]) / 2 - END, (p[1] + q[1]) / 2];
    field.quad(spot(...p, 0), spot(...q, 0), spot(...q, EAVES), spot(...p, EAVES), ground, facing(...mid));
    field.triangle(spot(...p, EAVES), spot(...q, EAVES), spot(END, 0, RIDGE), ground, facing(...mid, 5));
    const long = Math.hypot(...mid);
    lancet(END + mid[0], mid[1], [mid[0] / long, mid[1] / long], 1.3, 15.6, 19.6, 0.25);
    spire(shell, ...p, 0.55, EAVES, EAVES + 4.4, 5);
  }

  // Aisles down both sides, with buttresses that fly up to the nave.
  const lean = (from: number, to: number, side: number) => {
    block(field, (from + to) / 2, (side * (WIDE + NAVE)) / 2, to - from, WIDE - NAVE, 0, AISLE);
    field.quad(spot(from, side * WIDE, AISLE), spot(to, side * WIDE, AISLE), spot(to, side * NAVE, LEAN), spot(from, side * NAVE, LEAN), ground, facing(0, side, 1.6));
    shell.beam(spot(from, side * WIDE, AISLE + 0.2), spot(to, side * WIDE, AISLE + 0.2), 0.5 * M, 0.6 * M, ground);
    shell.beam(spot(from, side * NAVE, EAVES + 0.1), spot(to, side * NAVE, EAVES + 0.1), 0.5 * M, 0.5 * M, ground);
  };
  for (const side of [-1, 1]) {
    lean(-48.7, -12.6, side);
    lean(12.4, END, side);
    const bays = 6;
    for (let k = 0; k <= bays; k++) {
      const a = -48 + (k * 35) / bays;
      block(field, a, side * (WIDE + 0.7), 1, 1.8, 0, 12.6, 0.9);
      spire(shell, a, side * (WIDE + 0.7), 0.65, 12.6, 16.4, 5);
      field.beam(spot(a, side * (WIDE + 0.3), 12), spot(a, side * NAVE, 18.4), 0.6 * M, 0.9 * M, ground);
      if (k === bays) continue;
      const mid = a + 35 / bays / 2;
      lancet(mid, side * WIDE, [0, side], 2.1, 3.4, 9.6);
      for (const off of [-0.95, 0.95]) lancet(mid + off, side * NAVE, [0, side], 1.1, 15.9, 19.6, 0.22);
    }
    for (const a of [16.8]) lancet(a, side * WIDE, [0, side], 2, 3.4, 9.4);

    // The transept: aisles of its own, a great window under a rose, and turrets at its corners.
    for (const way of [-1, 1]) {
      block(field, way * 9.4, side * 16.2, 6.4, 19, 0, AISLE);
      field.quad(spot(way * 12.6, side * 6.7, AISLE), spot(way * 12.6, side * 25.7, AISLE), spot(way * 6.2, side * 25.7, LEAN), spot(way * 6.2, side * 6.7, LEAN), ground, facing(way, 0, 1.6));
      field.triangle(spot(way * 12.6, side * 25.7, AISLE), spot(way * 6.2, side * 25.7, AISLE), spot(way * 6.2, side * 25.7, LEAN), ground, facing(0, side));
      lancet(way * 9.5, side * 25.7, [0, side], 1.9, 3.4, 9.4);
      for (const b of [16, 21.6]) lancet(way * 12.6, side * b, [way, 0], 1.7, 3.4, 9.2);
      for (const b of [10.5, 15.5, 20.5]) lancet(way * 6.2, side * b, [way, 0], 1.4, 16, 19.6, 0.25);
      const turret = flat(way * 7, side * 26.2);
      drum(field, turret, [1.75 * M, 1.5 * M], [y(0), y(28.5)], 8, ground, false);
      drum(shell, turret, [1.85 * M, 1.85 * M], [y(27.6), y(28.6)], 8, ground);
      spire(field, way * 7, side * 26.2, 1.4, 28.6, 37.5);
      block(field, way * 13, side * 26.1, 1.3, 1.3, 0, 13);
      spire(field, way * 13, side * 26.1, 0.8, 13, 18, 5);
    }
    lancet(0, side * 25.85, [0, side], 6, 6.6, 18.6, 0.7);
    for (const b of [-1.5, 0, 1.5]) shell.beam(spot(b, side * 26.2, 6.8), spot(b, side * 26.2, 16.2), 0.24 * M, 0.2 * M, ground);
    for (const [into, wide, out] of [[shell, 2.4, 0.15], [glass, 1.9, 0.28]] as const)
      for (let k = 0; k < 12; k++) into.triangle(spot(0, side * (25.85 + out), 22.6), ...([k, k + 1].map((q) => spot(Math.cos((q / 6) * Math.PI) * wide, side * (25.85 + out), 22.6 + Math.sin((q / 6) * Math.PI) * wide)) as [Vec, Vec]), ground, facing(0, side));
    for (const way of [-1, 1]) shell.beam(spot(way * 6.4, side * 26, EAVES + 0.2), spot(0, side * 26, RIDGE + 0.4), 0.6 * M, 0.6 * M, ground);
    lancet(0, side * 26.1, [0, side], 2.6, 0.6, 5.2, 0.8);
  }

  // Round the altar: a walk, and seven chapels opening off it.
  for (let k = 0; k < 14; k++) {
    const [p, q, r, s] = [round(WIDE, k, 14), round(WIDE, k + 1, 14), round(NAVE, k + 1, 14), round(NAVE, k, 14)];
    const mid: [number, number] = [(p[0] + q[0]) / 2 - END, (p[1] + q[1]) / 2];
    field.quad(spot(...p, 0), spot(...q, 0), spot(...q, 9.5), spot(...p, 9.5), ground, facing(...mid));
    field.quad(spot(...p, 9.5), spot(...q, 9.5), spot(...r, 13), spot(...s, 13), ground, facing(...mid, 20));
  }
  for (let k = 0; k < 7; k++) {
    const angle = ((k - 3) / 3) * 1.42;
    const [far, wide, tall] = k === 3 ? [16.4, 4.2, 9.8] : [15, 3.4, 8.6];
    const [a, b] = [END + Math.cos(angle) * far, Math.sin(angle) * far];
    const at = flat(a, b);
    drum(field, at, [wide * M, wide * M], [y(0), y(tall)], 8, ground, false);
    drum(shell, at, [(wide + 0.15) * M, (wide + 0.15) * M], [y(tall - 0.5), y(tall)], 8, ground, false);
    drum(field, at, [wide * M, 0], [y(tall), y(tall + 6.4)], 8, ground, false);
    spire(shell, a, b, 0.3, tall + 6, tall + 8, 4);
    for (const turn of [-0.8, 0, 0.8]) lancet(a + Math.cos(angle + turn) * wide * 0.95, b + Math.sin(angle + turn) * wide * 0.95, [Math.cos(angle + turn), Math.sin(angle + turn)], 1.2, 3, tall - 1.4, 0.25);
    for (const turn of [-1.2, -0.4, 0.4, 1.2]) spire(shell, a + Math.cos(angle + turn) * (wide + 0.3), b + Math.sin(angle + turn) * (wide + 0.3), 0.4, tall, tall + 3, 4);
  }

  // The front: a gable with the west window and door, between two towers with spires 62 m high.
  block(field, -50.6, 0, 4, 11, 0, EAVES);
  roof([-52.6, 0], [-48.6, 0], 5.5, EAVES, RIDGE);
  lancet(-52.6, 0, [-1, 0], 5.6, 8.6, 20.4, 0.7);
  lancet(-52.7, 0, [-1, 0], 3, 0.6, 6.2, 0.9);
  for (const b of [-1.4, 0, 1.4]) shell.beam(spot(-52.95, b, 8.8), spot(-52.95, b, 18), 0.24 * M, 0.2 * M, ground);
  for (const side of [-1, 1]) {
    const [a, b] = [-52.3, side * 9.05];
    block(field, a, b, 7.4, 7.4, 0, 33.4, 0.95);
    for (const up of [11.5, 22.6, 33.4]) block(shell, a, b, 7.7 - up * 0.012, 7.7 - up * 0.012, up - 0.35, up + 0.35);
    for (const [fa, fb] of [[-1, 0], [1, 0], [0, side]] as [number, number][]) {
      for (const off of [-1.2, 1.2]) lancet(a + fa * 3.55 - fb * off, b + fb * 3.55 + fa * off, [fa, fb], 1.2, 24.2, 31.6, 0.28);
      if (fa < 1) lancet(a + fa * 3.66, b + fb * 3.66, [fa, fb], 1.5, 13.4, 19.6, 0.3);
    }
    for (const i of [-1, 1])
      for (const j of [-1, 1]) {
        block(field, a + i * 3.7, b + j * 3.7, 1.5, 1.5, 0, 26);
        block(field, a + i * 3.4, b + j * 3.4, 1.2, 1.2, 26, 34.6);
        spire(stone, a + i * 3.4, b + j * 3.4, 0.8, 34.6, 40, 6);
      }
    spire(stone, a, b, 3.2, 33.7, 61.2);
    for (const [fa, fb] of [[-1, 0], [1, 0], [0, 1], [0, -1]]) spire(stone, a + fa * 2.6, b + fb * 2.6, 0.9, 35, 41.5, 4);
    shell.beam(spot(a, b, 60.6), spot(a, b, 62.6), 0.3 * M, 0.3 * M, ground);
  }

  // The great tower and its spire.
  block(field, 0, 0, 11.6, 11.6, EAVES, 34.6);
  block(stone, 0, 0, 11.4, 11.4, 34.6, 42.6);
  for (const up of [34.6, 42.8]) block(shell, 0, 0, 12, 12, up - 0.4, up + 0.4);
  for (const [fa, fb] of [[-1, 0], [1, 0], [0, 1], [0, -1]] as [number, number][]) for (const off of [-3.6, -1.2, 1.2, 3.6]) lancet(fa * 5.7 - fb * off, fb * 5.7 + fa * off, [fa, fb], 1.1, 36, 41.4, 0.25);
  for (const i of [-1, 1])
    for (const j of [-1, 1]) {
      block(field, i * 5.7, j * 5.7, 1.6, 1.6, EAVES, 42.6);
      block(stone, i * 5.3, j * 5.3, 1.6, 1.6, 42.6, 47);
      spire(stone, i * 5.3, j * 5.3, 1.1, 47, 54, 6);
    }
  const middle = flat(0, 0);
  drum(stone, middle, [5.1 * M, 4.5 * M], [y(43), y(59)], 8, ground);
  for (let k = 0; k < 8; k++) {
    const [face, edge] = [((k + 0.5) / 8) * 2 * Math.PI, (k / 8) * 2 * Math.PI];
    lancet(Math.cos(face) * 4.55, Math.sin(face) * 4.55, [Math.cos(face), Math.sin(face)], 1.5, 45.5, 56, 0.3);
    const [ca, cb] = [Math.cos(edge) * 5.1, Math.sin(edge) * 5.1];
    block(stone, ca, cb, 0.9, 0.9, 43, 58);
    spire(shell, ca, cb, 0.7, 58, 64.5, 5);
  }
  spire(stone, 0, 0, 4.3, 59, 103);
  drum(shell, middle, [2.32 * M, 2.2 * M], [y(80.2), y(81.6)], 8, ground, false);
  for (const [fa, fb] of [[-1, 0], [1, 0], [0, 1], [0, -1]]) spire(stone, fa * 3.2, fb * 3.2, 1.1, 62, 71, 4);
  shell.beam(spot(0, 0, 102), spot(0, 0, 105.4), 0.35 * M, 0.35 * M, ground);
  shell.beam(spot(-0.9, 0, 104.2), spot(0.9, 0, 104.2), 0.3 * M, 0.3 * M, ground);
}
