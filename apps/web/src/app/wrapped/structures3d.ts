/**
 * Bridges, and a couple of landmarks no map has the shape of, as triangles for world3d.
 * Distances are in km: x east, y up, z south. `up` is how much heights are stretched.
 */

export type Vec = [number, number, number];

/** Collects triangles, each corner as place, facing and height over the ground (so that it can rise with the rest). */
export class Solid {
  readonly out: number[] = [];

  triangle(a: Vec, b: Vec, c: Vec, foot: number, outward?: Vec) {
    const [u, v] = [b.map((n, i) => n - a[i]), c.map((n, i) => n - a[i])];
    let n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const long = Math.hypot(...n) || 1;
    const flip = outward && n[0] * outward[0] + n[1] * outward[1] + n[2] * outward[2] < 0 ? -1 : 1;
    n = n.map((k) => (k / long) * flip);
    for (const p of [a, b, c]) this.out.push(...p, n[0], n[1], n[2], p[1] - foot);
  }

  quad(a: Vec, b: Vec, c: Vec, d: Vec, foot: number, outward?: Vec) {
    this.triangle(a, b, c, foot, outward);
    this.triangle(a, c, d, foot, outward);
  }

  /** A bar from one place to another, this wide across the ground and this deep. */
  beam(a: Vec, b: Vec, wide: number, deep: number, foot: number) {
    const [dx, dz] = [b[0] - a[0], b[2] - a[2]];
    const flat = Math.hypot(dx, dz);
    const upright = flat < Math.abs(b[1] - a[1]) * 0.05;
    // Across it, and through it: a post is as deep along the ground as a girder is up and down.
    const side: Vec = flat < 1e-9 ? [wide / 2, 0, 0] : [(-dz / flat) * (wide / 2), 0, (dx / flat) * (wide / 2)];
    const through: Vec = upright ? (flat < 1e-9 ? [0, 0, deep / 2] : [(dx / flat) * (deep / 2), 0, (dz / flat) * (deep / 2)]) : [0, deep / 2, 0];
    const corner = (p: Vec, s: number, t: number): Vec => [p[0] + side[0] * s + through[0] * t, p[1] + through[1] * t, p[2] + side[2] * s + through[2] * t];
    const minus = (v: Vec): Vec => [-v[0], -v[1], -v[2]];
    this.quad(corner(a, -1, 1), corner(b, -1, 1), corner(b, 1, 1), corner(a, 1, 1), foot, through);
    this.quad(corner(a, -1, -1), corner(b, -1, -1), corner(b, 1, -1), corner(a, 1, -1), foot, minus(through));
    this.quad(corner(a, 1, -1), corner(b, 1, -1), corner(b, 1, 1), corner(a, 1, 1), foot, side);
    this.quad(corner(a, -1, -1), corner(b, -1, -1), corner(b, -1, 1), corner(a, -1, 1), foot, minus(side));
    if (upright) this.quad(corner(b, -1, -1), corner(b, 1, -1), corner(b, 1, 1), corner(b, -1, 1), foot, [0, b[1] - a[1], 0]);
  }
}

const smooth = (t: number) => {
  const k = Math.min(1, Math.max(0, t));
  return k * k * (3 - 2 * k);
};

/** A bridge: its line over the ground, and how high its deck is along it. */
export class Bridge {
  readonly length: number;
  private at: number[] = [0];

  constructor(
    readonly line: [number, number][], // x, z
    readonly wide: number,
    private ends: [number, number], // ground height at each
    readonly clear: number, // how far the deck is above that, between its ramps
    private ramp: number,
  ) {
    for (let i = 1; i < line.length; i++) this.at.push(this.at[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
    this.length = this.at[this.at.length - 1];
  }

  /** x, z and the way it runs, this far along. */
  along(s: number): { x: number; z: number; dx: number; dz: number } {
    let i = 1;
    while (i < this.at.length - 1 && this.at[i] < s) i++;
    const [a, b] = [this.line[i - 1], this.line[i]];
    const long = this.at[i] - this.at[i - 1] || 1e-9;
    const t = Math.min(1, Math.max(0, (s - this.at[i - 1]) / long));
    return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t, dx: (b[0] - a[0]) / long, dz: (b[1] - a[1]) / long };
  }

  deck(s: number) {
    const t = Math.min(1, Math.max(0, s / this.length));
    return this.ends[0] + (this.ends[1] - this.ends[0]) * t + this.clear * smooth(Math.min(s, this.length - s) / this.ramp);
  }

  /** The nearest place on it: how far along, and how far off to the side. */
  nearest(x: number, z: number): { s: number; off: number; away: number } {
    let best = { s: 0, off: 0, away: Infinity };
    for (let i = 1; i < this.line.length; i++) {
      const [a, b] = [this.line[i - 1], this.line[i]];
      const [dx, dz] = [b[0] - a[0], b[1] - a[1]];
      const long = Math.hypot(dx, dz) || 1e-9;
      const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / (long * long)));
      const away = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
      if (away < best.away) best = { s: this.at[i - 1] + t * long, off: ((x - a[0]) * -dz + (z - a[1]) * dx) / long, away };
    }
    return best;
  }

  /** Its deck, and legs down to `ground` wherever it's high enough to need them, except between `open`. */
  build(into: Solid, ground: (x: number, z: number) => number, thick: number, legs: number, open?: [number, number]) {
    const steps = Math.max(2, Math.ceil(this.length / Math.max(0.012, this.length / 60)));
    const rows = Array.from({ length: steps + 1 }, (_, i) => {
      const s = (i / steps) * this.length;
      const { x, z, dx, dz } = this.along(s);
      const y = this.deck(s);
      const [ox, oz] = [(-dz * this.wide) / 2, (dx * this.wide) / 2];
      return { foot: ground(x, z), left: [x - ox, y, z - oz] as Vec, right: [x + ox, y, z + oz] as Vec, side: [ox, 0, oz] as Vec };
    });
    const down = (p: Vec): Vec => [p[0], p[1] - thick, p[2]];
    for (let i = 0; i < steps; i++) {
      const [a, b] = [rows[i], rows[i + 1]];
      into.quad(a.left, b.left, b.right, a.right, a.foot, [0, 1, 0]);
      into.quad(a.right, b.right, down(b.right), down(a.right), a.foot, a.side);
      into.quad(a.left, b.left, down(b.left), down(a.left), a.foot, [-a.side[0], 0, -a.side[2]]);
    }
    const count = Math.floor(this.length / legs);
    for (let i = 1; i <= count; i++) {
      const s = (i / (count + 1)) * this.length;
      if (open && s > open[0] && s < open[1]) continue;
      const { x, z } = this.along(s);
      const foot = ground(x, z);
      const top = this.deck(s) - thick;
      if (top - foot > thick * 1.5) into.beam([x, foot, z], [x, top, z], Math.min(this.wide * 0.5, thick * 2.2), thick, foot);
    }
  }
}

/** Two towers with cables down to the deck, or an arch over it, for bridges known to be built that way. */
export function dress(into: Solid, bridge: Bridge, how: string, up: number, thin: number, foot: number) {
  const { length, wide } = bridge;
  const at = (s: number, side: number, y: number): Vec => {
    const { x, z, dx, dz } = bridge.along(s);
    return [x - dz * wide * 0.5 * side, y, z + dx * wide * 0.5 * side];
  };
  if (how === "arch") {
    const tall = Math.min(0.06, length * 0.18) * up;
    for (const side of [-1, 1])
      for (let i = 0; i < 16; i++) {
        const [a, b] = [i / 16, (i + 1) / 16].map((t) => at(length * (0.1 + 0.8 * t), side, bridge.deck(length * (0.1 + 0.8 * t)) + tall * 4 * t * (1 - t)));
        into.beam(a, b, thin, thin, foot);
        if (i && i % 2 === 0) into.beam([a[0], bridge.deck(length * (0.1 + (0.8 * i) / 16)), a[2]], a, thin * 0.4, thin * 0.4, foot);
      }
    return;
  }
  const tall = Math.min(0.12, length * 0.2) * up;
  for (const tower of [0.25, 0.75])
    for (const side of [-1, 1]) {
      const top = at(length * tower, side, bridge.deck(length * tower) + tall);
      into.beam([top[0], foot, top[2]], top, thin * 1.6, thin * 1.6, foot);
      for (let k = 1; k <= 5; k++) for (const way of [-1, 1]) into.beam(top, at(length * (tower + way * 0.05 * k), side, bridge.deck(length * (tower + way * 0.05 * k))), thin * 0.35, thin * 0.35, foot);
    }
}

// Sydney Harbour Bridge: metres above the water and along from the middle of its arch.
export const HARBOUR = { lat: -33.85222, lng: 151.21056, half: 251.5, deck: 52, wide: 49 };

/** The arch of the Harbour Bridge and its four pylons, over a deck already built. `middle` is how far along that is. */
export function harbourBridge(into: Solid, bridge: Bridge, middle: number, up: number, thin: number, water: number) {
  const y = (metres: number) => water + (metres / 1000) * up;
  const half = HARBOUR.half / 1000;
  const across = bridge.wide * 0.5;
  const at = (t: number, side: number, metres: number): Vec => {
    const { x, z, dx, dz } = bridge.along(middle + t * half);
    return [x - dz * across * side, y(metres), z + dx * across * side];
  };
  const low = (t: number) => 8 + 110 * (1 - t * t);
  const high = (t: number) => 66 + 68 * (1 - t * t);
  const panels = 14;
  for (let i = 0; i < panels; i++) {
    const [a, b] = [(i / panels) * 2 - 1, ((i + 1) / panels) * 2 - 1];
    for (const side of [-1, 1]) {
      into.beam(at(a, side, low(a)), at(b, side, low(b)), thin, thin, water);
      into.beam(at(a, side, high(a)), at(b, side, high(b)), thin, thin, water);
      into.beam(at(a, side, low(a)), at(a, side, high(a)), thin * 0.6, thin * 0.6, water);
      // The web leans towards the middle from both sides.
      if (a < -1e-6) into.beam(at(a, side, high(a)), at(b, side, low(b)), thin * 0.5, thin * 0.5, water);
      else into.beam(at(a, side, low(a)), at(b, side, high(b)), thin * 0.5, thin * 0.5, water);
      if (i && low(a) > HARBOUR.deck) into.beam(at(a, side, HARBOUR.deck), at(a, side, low(a)), thin * 0.35, thin * 0.35, water);
    }
    into.beam(at(a, -1, high(a)), at(a, 1, high(a)), thin * 0.5, thin * 0.5, water);
  }
  for (const side of [-1, 1]) into.beam(at(1, side, low(1)), at(1, side, high(1)), thin * 0.6, thin * 0.6, water);
  for (const end of [-1.06, 1.06]) for (const side of [-1.15, 1.15]) into.beam(at(end, side, 0), at(end, side, 89), Math.max(0.016, thin * 2.4), Math.max(0.022, thin * 3.2), water);
}

// Sydney Opera House: its podium (metres east and north of here) as mapped, and its sails by eye.
export const OPERA = { lat: -33.8568, lng: 151.2152 };
const PODIUM: [number, number][] = [[12, -126], [-71, -106], [-47, -3], [-50, 32], [-42, 52], [-16, 55], [8, 49], [14, 14], [29, 34], [48, 30], [64, 19], [57, -10], [47, -23], [27, -105]];
// Each hall: the middle of its harbour end, the bearing it faces, its size, and its sails from that end: where each
// springs from and reaches to (metres back from the end), how high and how wide. The last ones face the city.
const SAILS: [number, number, number][] = [[-34, 4, 36], [-58, -17, 52], [-84, -40, 66], [-74, -104, 44]];
const HALLS: { at: [number, number]; bearing: number; size: number; sails: [number, number, number][] }[] = [
  { at: [-21, 47], bearing: 6, size: 1, sails: SAILS },
  { at: [45, 25], bearing: 21, size: 0.82, sails: SAILS },
  { at: [-44, -72], bearing: 13, size: 0.36, sails: [[-34, 4, 46], [-24, -62, 40]] },
];

export function operaHouse(into: Solid, place: (east: number, north: number) => [number, number], up: number, ground: number) {
  const y = (metres: number) => ground + (metres / 1000) * up;
  const podium = 11;
  const ring = PODIUM.map(([e, n]) => place(e, n));
  const middle = place(0, -35);
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    into.quad([a[0], y(0), a[1]], [b[0], y(0), b[1]], [b[0], y(podium), b[1]], [a[0], y(podium), a[1]], ground, [(a[0] + b[0]) / 2 - middle[0], 0, (a[1] + b[1]) / 2 - middle[1]]);
    into.triangle([a[0], y(podium), a[1]], [b[0], y(podium), b[1]], [middle[0], y(podium), middle[1]], ground, [0, 1, 0]);
  });
  for (const { at, bearing, size, sails } of HALLS) {
    const turn = (bearing * Math.PI) / 180;
    for (const [from, to, tall] of sails) {
      const [reach, wide] = [to - from, tall * 0.92];
      // Along the ridge from where it springs to its tip, and down either side of it to the podium.
      const point = (u: number, v: number, side: number): Vec => {
        const bend = (u * 72 * Math.PI) / 180;
        const ridge = [from + (reach * (1 - Math.cos(bend))) / (1 - Math.cos((72 * Math.PI) / 180)), (tall * Math.sin(bend)) / Math.sin((72 * Math.PI) / 180)];
        const foot = from + reach * 0.6 * u;
        const w = (v * Math.PI) / 2;
        const a = (ridge[0] * Math.cos(w) + foot * (1 - Math.cos(w))) * size;
        const b = (side * wide * 0.5 * Math.pow(u, 0.6) * Math.sin(w) + 0) * size;
        const [x, z] = place(at[0] + Math.sin(turn) * a + Math.cos(turn) * b, at[1] + Math.cos(turn) * a - Math.sin(turn) * b);
        return [x, y(podium + ridge[1] * Math.pow(Math.cos(w), 0.75) * size), z];
      };
      const [n, m] = [7, 6];
      for (const side of [-1, 1])
        for (let i = 0; i < n; i++)
          for (let j = 0; j < m; j++) {
            const [p, q, r, s] = [point(i / n, j / m, side), point((i + 1) / n, j / m, side), point((i + 1) / n, (j + 1) / m, side), point(i / n, (j + 1) / m, side)];
            const [ox, oz] = place(Math.cos(turn) * side, -Math.sin(turn) * side);
            const [zx, zz] = place(0, 0);
            into.quad(p, q, r, s, ground, [ox - zx, 0.0004, oz - zz]);
          }
    }
  }
}
