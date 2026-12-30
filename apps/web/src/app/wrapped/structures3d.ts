/**
 * Bridges, and the landmarks no map has the shape of, as triangles for world3d. Distances are in km: x east, y up,
 * z south. Landmarks are at their true size, from their published dimensions and their outlines on the map.
 */

export type Vec = [number, number, number];

/** Triangles covering a simple outline (its corners in either direction), by snipping off ears. Indexes into `p`. */
export function triangles(p: [number, number][]): number[] {
  const left = p.map((_, i) => i);
  const turn = (a: number, b: number, c: number) => (p[b][0] - p[a][0]) * (p[c][1] - p[a][1]) - (p[b][1] - p[a][1]) * (p[c][0] - p[a][0]);
  if (p.reduce((sum, [x, y], i) => sum + x * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y, 0) < 0) left.reverse();
  const out: number[] = [];
  for (let tries = left.length * left.length; left.length > 3 && tries > 0; tries--) {
    const ear = left.findIndex((b, i) => {
      const [a, c] = [left[(i + left.length - 1) % left.length], left[(i + 1) % left.length]];
      return turn(a, b, c) > 0 && left.every((q) => q === a || q === b || q === c || turn(a, b, q) < 0 || turn(b, c, q) < 0 || turn(c, a, q) < 0);
    });
    if (ear < 0) break;
    out.push(left[(ear + left.length - 1) % left.length], left[ear], left[(ear + 1) % left.length]);
    left.splice(ear, 1);
  }
  if (left.length === 3) out.push(...left);
  return out;
}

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

  /** Part of a curved surface: each corner has a facing of its own. */
  curved(corners: [Vec, Vec][], foot: number) {
    for (const [p, n] of corners) this.out.push(...p, ...n, p[1] - foot);
  }

  /** A block standing on `foot`, tapering from one size to another: `dir` is the way its depth runs. */
  block(at: [number, number], dir: [number, number], from: [number, number, number], to: [number, number, number], foot: number) {
    const corner = ([wide, deep, y]: [number, number, number], i: number): Vec => {
      const [s, t] = [[-1, 1, 1, -1][i] * (wide / 2), [-1, -1, 1, 1][i] * (deep / 2)];
      return [at[0] - dir[1] * s + dir[0] * t, y, at[1] + dir[0] * s + dir[1] * t];
    };
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const [p, q] = [corner(from, i), corner(from, j)];
      this.quad(p, q, corner(to, j), corner(to, i), foot, [(p[0] + q[0]) / 2 - at[0], 0, (p[2] + q[2]) / 2 - at[1]]);
    }
    this.quad(corner(to, 0), corner(to, 1), corner(to, 2), corner(to, 3), foot, [0, 1, 0]);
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
  spot?: [number, number]; // where its tower is, if the map says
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
  build(into: Solid, ground: (x: number, z: number) => number, thick: number, legs: number, open?: [number, number], piers?: number[]) {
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
    for (const s of piers ?? Array.from({ length: count }, (_, i) => ((i + 1) / (count + 1)) * this.length)) {
      if (open && s > open[0] && s < open[1]) continue;
      const { x, z } = this.along(s);
      const foot = ground(x, z);
      const top = this.deck(s) - thick;
      if (top - foot > thick * 1.5) into.beam([x, foot, z], [x, top, z], Math.min(this.wide * 0.5, thick * 2.2), thick, foot);
    }
  }
}

/** An arch over the deck, or two towers with cables down to it, for bridges only known to be built that way. */
export function dress(into: Solid, bridge: Bridge, how: string, thin: number, foot: number) {
  const { length } = bridge;
  if (how === "arch") {
    const tall = Math.min(0.06, length * 0.18);
    for (const side of [-1, 1])
      for (let i = 0; i < 16; i++) {
        const [a, b] = [i / 16, (i + 1) / 16].map((t) => beside(bridge, length * (0.1 + 0.8 * t), side, tall * 4 * t * (1 - t)));
        into.beam(a, b, thin, thin, foot);
        if (i && i % 2 === 0) into.beam(beside(bridge, length * (0.1 + (0.8 * i) / 16), side), a, thin * 0.4, thin * 0.4, foot);
      }
  } else if (how === "suspension") hung(into, bridge, [length * 0.25, length * 0.75], length * 0.22, length * 0.07, thin, foot);
  else for (const tower of [0.25, 0.75]) stayed(into, bridge, length * tower, length * 0.12, [length * 0.23, length * 0.23], 5, thin, foot);
}

/** A place on a bridge: this far along, on one side of it (-1 or 1), this high over its deck. */
function beside(bridge: Bridge, s: number, side: number, over = 0): Vec {
  const { x, z, dx, dz } = bridge.along(s);
  return [x - dz * bridge.wide * 0.5 * side, bridge.deck(s) + over, z + dx * bridge.wide * 0.5 * side];
}

/** A suspension bridge: a gateway at each tower, and a cable each side over both, holding the deck up by its hangers. */
function hung(into: Solid, bridge: Bridge, [a, b]: [number, number], back: number, tall: number, thin: number, foot: number) {
  const low = tall * 0.08;
  // Over the deck: straight down from a tower to where it's anchored, and hanging in a curve between the two.
  const cable = (s: number) => {
    if (s < a) return tall * Math.max(0, 1 - (a - s) / back);
    if (s > b) return tall * Math.max(0, 1 - (s - b) / back);
    const t = (2 * (s - a)) / (b - a) - 1;
    return low + (tall - low) * t * t;
  };
  const [from, to] = [Math.max(0, a - back), Math.min(bridge.length, b + back)];
  const n = Math.max(12, Math.round((to - from) / 0.009));
  for (const side of [-1, 1]) {
    for (let i = 0; i < n; i++) {
      const [s, t] = [i, i + 1].map((k) => from + ((to - from) * k) / n);
      into.beam(beside(bridge, s, side, cable(s)), beside(bridge, t, side, cable(t)), thin * 0.4, thin * 0.4, foot);
      if (i && cable(s) > tall * 0.03) into.beam(beside(bridge, s, side), beside(bridge, s, side, cable(s)), thin * 0.16, thin * 0.16, foot);
    }
    for (const s of [a, b]) {
      const top = beside(bridge, s, side * 1.15, tall);
      into.beam([top[0], foot, top[2]], top, thin, thin * 1.2, foot);
    }
  }
  for (const s of [a, b]) for (const over of [tall * 0.97, tall * 0.6, -0.003]) into.beam(beside(bridge, s, -1.15, over), beside(bridge, s, 1.15, over), thin * 0.8, thin, foot);
}

/** A cable-stayed bridge's tower: two legs leaning together into one mast, with a fan of cables each way along the deck. */
function stayed(into: Solid, bridge: Bridge, at: number, tall: number, reach: [number, number], stays: number, thin: number, foot: number) {
  const { x, z } = bridge.along(at);
  const deck = bridge.deck(at);
  const joint: Vec = [x, deck + tall * 0.7, z];
  const top: Vec = [x, deck + tall, z];
  for (const side of [-1, 1]) {
    const base = beside(bridge, at, side * 1.45);
    into.beam([base[0], foot, base[2]], joint, thin * 1.5, thin * 1.7, foot);
    for (let k = 1; k <= stays; k++)
      reach.forEach((far, way) => {
        const s = at + (way ? 1 : -1) * far * (k / stays);
        if (s < 0 || s > bridge.length) return;
        into.beam([x, joint[1] + ((top[1] - joint[1]) * (0.1 + 0.85 * k)) / stays, z], beside(bridge, s, side * 0.92), thin * 0.22, thin * 0.22, foot);
      });
  }
  into.beam([joint[0], joint[1] - tall * 0.03, joint[2]], top, thin * 2, thin * 2, foot);
  into.beam(beside(bridge, at, -1.3, -0.004), beside(bridge, at, 1.3, -0.004), thin * 1.4, thin * 1.4, foot);
}

/**
 * Bridges whose real shape is known: where each is, at least how long (km), how wide and high its deck is and how
 * soon it gets that high, where its piers stand, and what holds it up. All in km, from its western or southern end.
 */
export type Known = {
  lat: number;
  lng: number;
  tall?: number; // metres to the top of its towers, if it's worth looking at
  close?: [number, number]; // how much is in view (km) as a run goes by it, from about how far off
  least: number;
  wide: number;
  clear: number;
  ramp: number;
  thick: number;
  piers?: number[]; // 0 to 1, along it
  every?: number; // or one this often
  open?: [number, number]; // without any between these
  dress?: (into: Solid, bridge: Bridge, thin: number, foot: number) => void;
};
export const KNOWN: Known[] = [
  // Parkovyi, Kyiv: the footbridge to Trukhaniv island. A suspension bridge with 180 m between its towers.
  { lat: 50.45662, lng: 30.53408, tall: 50, least: 0.35, wide: 0.007, clear: 0.024, ramp: 0.11, thick: 0.002, every: 0.032, open: [0.055, 0.345], dress: (into, b, thin, foot) => hung(into, b, [0.11, 0.29], 0.06, 0.024, thin, foot) },
  // Pivnichnyi, Kyiv: one 119 m tower near the left bank, and a 300 m span hanging from it. Then 63 m spans.
  { lat: 50.49065, lng: 30.5359, tall: 119, close: [0.46, 0.8], least: 0.6, wide: 0.0314, clear: 0.019, ramp: 0.2, thick: 0.0035, every: 0.063, open: [0.37, 0.78], dress: (into, b, thin, foot) => stayed(into, b, b.nearest(...b.spot!).s, 0.1, [0.285, 0.1], 7, thin * 1.3, foot) },
  // Havanskyi, Kyiv: a plain road bridge on piers.
  { lat: 50.46926, lng: 30.5274, least: 0.3, wide: 0.026, clear: 0.013, ramp: 0.12, thick: 0.0025, every: 0.045 },
  // Khvylia Azovu ("wave"), Kyiv: a footbridge humped like one, on five piers.
  { lat: 50.5025, lng: 30.52213, close: [0.62, 1.1], least: 0.1, wide: 0.0045, clear: 0.0075, ramp: 0.073, thick: 0.0011, piers: [0.18, 0.33, 0.5, 0.67, 0.84] },
  // The glass bridge over Volodymyrskyi Descent, Kyiv: a steel beam between two hills, on two piers.
  { lat: 50.4549, lng: 30.5297, least: 0.15, wide: 0.006, clear: 0.001, ramp: 0.03, thick: 0.0022, piers: [0.3, 0.7] },
];

/**
 * Towers whose tops the map has wrong, or only as a box: where each is, how high the map has it, and its real storeys as
 * [up to, share of its footprint], from its published heights and photographs. A mast is [off east, off north, from, to].
 */
export type Tower = { lat: number; lng: number; mapped: number; tiers: [number, number][]; masts?: [number, number, number, number][] };
export const TOWERS: Tower[] = [
  // Melbourne
  { lat: -37.82315, lng: 144.96396, mapped: 317, tiers: [[258, 1], [268, 0.86], [312, 0.66], [317, 0.5]] }, // Australia 108
  { lat: -37.81383, lng: 144.96951, mapped: 266, tiers: [[188, 1], [203, 0.84], [214, 0.66], [222, 0.46], [232, 0.16]], masts: [[0, 0, 232, 265]] }, // 120 Collins Street
  { lat: -37.81491, lng: 144.97065, mapped: 260, tiers: [[172, 1], [186, 0.84], [195, 0.66]], masts: [[0, 0, 195, 260]] }, // 101 Collins Street
  { lat: -37.81606, lng: 144.95591, mapped: 223, tiers: [[202, 1], [213, 0.72], [224, 0.42]], masts: [[-6, 4, 224, 254]] }, // Bourke Place
  { lat: -37.82295, lng: 144.96134, mapped: 244, tiers: [[232, 1], [244, 0.88], [254, 0.68]] }, // Prima Pearl
  { lat: -37.81886, lng: 144.95778, mapped: 251, tiers: [[243, 1], [251, 0.86]] }, // Rialto
  { lat: -37.81081, lng: 144.96216, mapped: 211, tiers: [[194, 1], [211, 0.78]], masts: [[-9, 0, 211, 246], [9, 0, 211, 246]] }, // Melbourne Central
  { lat: -37.81739, lng: 144.9537, mapped: 246, tiers: [[38, 1], [95, 0.74], [128, 0.66], [170, 0.62], [205, 0.68], [246, 0.74]] }, // Premier Tower
];
// Drawn white, as they're the parts that stand out: the ledge round Australia 108, and the top of Eureka Tower.
export const BRIGHT: { lat: number; lng: number; from: number }[] = [
  { lat: -37.82313, lng: 144.96404, from: 208 },
  { lat: -37.82159, lng: 144.96454, from: 261 },
];

export const ARTS_CENTRE = { lat: -37.82149, lng: 144.96842, mapped: 100 }; // the map has a column there, at least so high
/** The Arts Centre Melbourne's spire: a steel lattice that spreads into a skirt at its foot, 162 m high. */
export function artsCentre(into: Solid, place: (east: number, north: number) => [number, number], ground: number) {
  // How far out it is at each height.
  const profile: [number, number][] = [[6, 34], [13, 23], [22, 14], [34, 8.5], [50, 5.6], [72, 3.8], [98, 2.6], [122, 1.4]];
  const sides = 8;
  const at = (i: number, k: number): Vec => {
    const [up, out] = profile[i];
    const angle = ((k + (i % 2) / 2) / sides) * 2 * Math.PI;
    const [x, z] = place(Math.cos(angle) * out, Math.sin(angle) * out);
    return [x, ground + up / 1000, z];
  };
  for (let i = 0; i < profile.length; i++)
    for (let k = 0; k < sides; k++) {
      into.beam(at(i, k), at(i, k + 1), 0.0006, 0.0006, ground);
      if (i + 1 === profile.length) continue;
      // Each corner to the two above it, which are half a step round.
      into.beam(at(i, k), at(i + 1, k), 0.0007, 0.0007, ground);
      into.beam(at(i, k), at(i + 1, i % 2 ? k + 1 : k - 1), 0.0007, 0.0007, ground);
    }
  const [x, z] = place(0, 0);
  into.beam([x, ground + 0.09, z], [x, ground + 0.162, z], 0.0011, 0.0011, ground);
}

// Sydney Harbour Bridge, in metres: half its arch, and its deck.
export const HARBOUR = { lat: -33.85222, lng: 151.21056, half: 251.5, deck: 52, wide: 49 };

/** The materials landmarks are made of. */
export type Kit = { shell: Solid; stone: Solid; glass: Solid; field: Solid; court: Solid };

/** The Harbour Bridge's arch, its pylons and the steel under its approaches, round a deck already built. `middle` is how far along that is. */
export function harbourBridge(kit: Kit, bridge: Bridge, middle: number, thin: number, water: number) {
  const into = kit.shell;
  const half = HARBOUR.half / 1000;
  const at = (t: number, side: number, metres: number): Vec => {
    const { x, z, dx, dz } = bridge.along(middle + t * half);
    return [x - dz * 0.015 * side, water + metres / 1000, z + dx * 0.015 * side]; // its two trusses are 30 m apart
  };
  // 57 m deep at the ends and 18 at the crown, which is 134 m over the water. The top flattens out towards the pylons.
  const low = (t: number) => 10 + 106 * (1 - t * t);
  const high = (t: number) => 67 + 67 * Math.pow(1 - t * t, 1.15);
  const panels = 28;
  for (let i = 0; i <= panels; i++) {
    const [a, b] = [(i / panels) * 2 - 1, ((i + 1) / panels) * 2 - 1];
    for (const side of [-1, 1]) {
      into.beam(at(a, side, low(a)), at(a, side, high(a)), thin * 0.4, thin * 0.4, water);
      if (i && i < panels && low(a) > HARBOUR.deck) into.beam(at(a, side, HARBOUR.deck), at(a, side, low(a)), thin * 0.28, thin * 0.28, water);
      if (i === panels) continue;
      into.beam(at(a, side, low(a)), at(b, side, low(b)), thin, thin, water);
      into.beam(at(a, side, high(a)), at(b, side, high(b)), thin * 0.85, thin * 0.85, water);
      // The web leans towards the middle from both sides.
      if (i < panels / 2) into.beam(at(a, side, high(a)), at(b, side, low(b)), thin * 0.38, thin * 0.38, water);
      else into.beam(at(a, side, low(a)), at(b, side, high(b)), thin * 0.38, thin * 0.38, water);
    }
    for (const chord of [high, low]) into.beam(at(a, -1, chord(a)), at(a, 1, chord(a)), thin * 0.35, thin * 0.35, water);
  }
  for (const end of [-1, 1]) {
    // A granite base the width of the road, and two pylons standing on it, 89 m high.
    const { x, z, dx, dz } = bridge.along(middle + end * (half + 0.022));
    const dir: [number, number] = [dx, dz];
    kit.stone.block([x, z], dir, [0.058, 0.036, water], [0.056, 0.034, water + 0.047], water);
    for (const side of [-1, 1]) {
      const foot: [number, number] = [x - dz * 0.0285 * side, z + dx * 0.0285 * side];
      kit.stone.block(foot, dir, [0.0155, 0.025, water], [0.0135, 0.0215, water + 0.08], water);
      kit.stone.block(foot, dir, [0.0155, 0.0235, water + 0.08], [0.0155, 0.0235, water + 0.083], water);
      kit.stone.block(foot, dir, [0.0115, 0.019, water + 0.083], [0.0105, 0.018, water + 0.089], water);
    }
    // Five steel spans up to it, each a truss under the road, on pairs of piers.
    for (let span = 0; span < 5; span++) {
      const s = (k: number) => middle + end * (half + 0.042 + 0.05 * (span + k));
      if (s(1) < 0 || s(1) > bridge.length) break;
      for (const side of [-1, 1]) {
        const deck = (k: number, down: number) => {
          const p = bridge.along(s(k));
          return [p.x - p.dz * 0.015 * side, bridge.deck(s(k)) - down, p.z + p.dx * 0.015 * side] as Vec;
        };
        into.beam(deck(0, 0.0095), deck(1, 0.0095), thin * 0.5, thin * 0.5, water);
        for (let k = 0; k < 6; k++) into.beam(deck(k / 6, k % 2 ? 0.0095 : 0.002), deck((k + 1) / 6, k % 2 ? 0.002 : 0.0095), thin * 0.3, thin * 0.3, water);
        const pier = deck(1, 0.01);
        if (pier[1] > water + 0.004) kit.stone.beam([pier[0], water, pier[2]], pier, 0.006, 0.006, water);
      }
    }
  }
}

// Sydney Opera House. Metres east and north of here, with its podium as mapped.
export const OPERA = { lat: -33.8568, lng: 151.2152 };
const PODIUM: [number, number][] = [[17, -105], [-66, -85], [-47, -3], [-50, 32], [-42, 52], [-16, 55], [8, 49], [14, 14], [29, 34], [48, 30], [64, 19], [57, -10], [47, -23], [27, -103]];
const STEPS: [[number, number], [number, number]] = [[12, -126], [-71, -106]];
const SPHERE = 75.2; // every shell is a piece of one ball, which is how they could be built at all

/**
 * A shell: where its ridge starts and where it peaks (metres along the hall, and up), and its feet (along, out to each
 * side, and up). Its ribs fan out from each foot to the ridge.
 */
type Shell = { back: [number, number]; peak: [number, number]; feet: [number, number, number]; flare?: number };
/** The halls: where, the bearing they face, and their shells: the main one, those in front of it, and the one facing the city. */
const HALLS: { at: [number, number]; bearing: number; shells: Shell[] }[] = [
  {
    at: [-20, 0],
    bearing: 1,
    shells: [
      { back: [-33, 25], peak: [12, 67], feet: [-9, 25, 12] },
      { back: [2, 24], peak: [31, 53], feet: [12, 26, 12] },
      { back: [23, 19], peak: [49, 38], feet: [31, 22, 12], flare: 10 },
      { back: [-32, 26], peak: [-62, 47], feet: [-45, 20, 12], flare: 7 },
    ],
  },
  {
    at: [21, -34],
    bearing: 24,
    shells: [
      { back: [-2, 23], peak: [35, 56], feet: [18, 20, 12] },
      { back: [28, 21], peak: [51, 44], feet: [36, 20, 12] },
      { back: [45, 17], peak: [66, 32], feet: [51, 17, 12], flare: 8 },
      { back: [-1, 23], peak: [-25, 39], feet: [-11, 16, 12], flare: 6 },
    ],
  },
  {
    at: [-47, -80],
    bearing: 13,
    shells: [
      { back: [-3, 17], peak: [16, 27], feet: [6, 11, 11], flare: 4 },
      { back: [-3, 17], peak: [-21, 29], feet: [-10, 12, 11], flare: 4 },
    ],
  },
];

type V = [number, number, number]; // along a hall, out from its middle, up: metres
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V, b: V, k = 1): V => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const inner = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const outer = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** One side of a shell: `at(u, v)` is u along its ridge from the back, and v up a rib from the foot. */
function half({ back, peak, feet }: Shell) {
  const [f, b, p]: V[] = [feet, [back[0], 0, back[1]], [peak[0], 0, peak[1]]];
  // The middle of the ball through all three, on the side that has the shell bulging up and out.
  const [x, y] = [sub(b, f), sub(p, f)];
  const n = outer(x, y);
  const nn = inner(n, n);
  const flat = add(add([0, 0, 0], outer(n, x), inner(y, y) / (2 * nn)), outer(y, n), inner(x, x) / (2 * nn));
  const off = Math.sqrt(Math.max(0, SPHERE * SPHERE - inner(flat, flat)) / nn);
  const [c] = [off, -off].map((k) => add(add(f, flat), n, k)).sort((q, w) => q[1] + q[2] - w[1] - w[2]);
  const r = Math.sqrt(Math.max(0, SPHERE * SPHERE - c[1] * c[1]));
  const angle = (q: V) => Math.atan2(q[2] - c[2], q[0] - c[0]);
  const [from, to] = [angle(b), angle(p)];
  return (u: number, v: number): { p: V; n: V } => {
    const a = from + (to - from) * u;
    const [m, q] = [sub(f, c), sub([c[0] + r * Math.cos(a), 0, c[2] + r * Math.sin(a)], c)];
    const w = Math.acos(Math.min(1, inner(m, q) / (SPHERE * SPHERE)));
    const out = add(add([0, 0, 0], m, Math.sin((1 - v) * w) / Math.sin(w)), q, Math.sin(v * w) / Math.sin(w));
    return { p: add(c, out), n: [out[0] / SPHERE, out[1] / SPHERE, out[2] / SPHERE] };
  };
}

export function operaHouse(kit: Kit, place: (east: number, north: number) => [number, number], ground: number) {
  const y = (metres: number) => ground + metres / 1000;
  const floor = 12;
  const spot = ([e, n]: [number, number], up: number): Vec => {
    const [x, z] = place(e, n);
    return [x, y(up), z];
  };
  const middle = spot([0, -35], floor);
  PODIUM.forEach((a, i) => {
    const b = PODIUM[(i + 1) % PODIUM.length];
    kit.stone.quad(spot(a, 0), spot(b, 0), spot(b, floor), spot(a, floor), ground, [a[0] + b[0], 0, -(a[1] + b[1]) - 70]);
    kit.stone.triangle(spot(a, floor), spot(b, floor), middle, ground, [0, 1, 0]);
  });
  // The great steps up from the forecourt.
  const flights = 9;
  const step = (k: number, end: 0 | 1): [number, number] => [0, 1].map((i) => STEPS[end][i] + (PODIUM[end][i] - STEPS[end][i]) * (k / flights)) as [number, number];
  for (let k = 0; k < flights; k++) {
    const [h, was] = [((k + 1) / flights) * floor, (k / flights) * floor];
    kit.stone.quad(spot(step(k, 0), was), spot(step(k, 1), was), spot(step(k, 1), h), spot(step(k, 0), h), ground, [-0.23, 0, 0.97]);
    kit.stone.quad(spot(step(k, 0), h), spot(step(k, 1), h), spot(step(k + 1, 1), h), spot(step(k + 1, 0), h), ground, [0, 1, 0]);
    for (const end of [0, 1] as const) kit.stone.quad(spot(step(k, end), 0), spot(step(k + 1, end), 0), spot(step(k + 1, end), h), spot(step(k, end), h), ground, [end ? -1 : 1, 0, 0]);
  }
  for (const { at, bearing, shells } of HALLS) {
    const turn = (bearing * Math.PI) / 180;
    const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
    const put = ([a, b, up]: V): Vec => spot([at[0] + sin * a + cos * b, at[1] + cos * a - sin * b], up);
    const face = ([a, b, up]: V): Vec => [sin * a + cos * b, up, -(cos * a - sin * b)];
    const mirror = (v: V, side: number): V => [v[0], v[1] * side, v[2]];
    const made = shells.map(half);
    /** A surface stretched between two edges, each from 0 to 1. */
    const between = (into: Solid, one: (t: number) => V, two: (t: number) => V, side: number) => {
      const n = 8;
      for (let i = 0; i < n; i++) into.quad(...([one(i / n), two(i / n), two((i + 1) / n), one((i + 1) / n)].map((p) => put(mirror(p, side))) as [Vec, Vec, Vec, Vec]), ground, face([0, side, 0.2]));
    };
    made.forEach((shell, k) => {
      const way = shells[k].peak[0] > shells[k].back[0] ? 1 : -1;
      const [n, m] = [12, 12];
      for (const side of [-1, 1]) {
        for (let i = 0; i < n; i++)
          for (let j = 0; j < m; j++) {
            const [a, b, c, d] = [shell(i / n, j / m), shell((i + 1) / n, j / m), shell((i + 1) / n, (j + 1) / m), shell(i / n, (j + 1) / m)].map(({ p, n }) => [put(mirror(p, side)), face(mirror(n, side))] as [Vec, Vec]);
            kit.shell.curved([a, b, c, a, c, d], ground);
          }
        // The edge round its mouth, which is as thick as a room is high.
        for (let j = 0; j < m; j++) kit.shell.beam(put(mirror(shell(1, j / m).p, side)), put(mirror(shell(1, (j + 1) / m).p, side)), 0.0014, 0.0014, ground);
      }
      // Its mouth is walled in glass, set back under the edge and spreading out at the foot of the outermost ones.
      const pane = (u: number, t: number) => {
        const { p } = shell(1, t);
        return put([p[0] + way * (-2.5 + (shells[k].flare ?? 0) * (1 - u * u) * (1 - t) ** 2), p[1] * u * 0.98, p[2] - 0.6]);
      };
      const [across, up] = [8, 10];
      for (let i = 0; i < across; i++)
        for (let j = 0; j < up; j++) {
          const [u, w] = [i, i + 1].map((q) => (q / across) * 2 - 1);
          kit.glass.quad(pane(u, j / up), pane(w, j / up), pane(w, (j + 1) / up), pane(u, (j + 1) / up), ground, face([way, 0, 0.15]));
        }
    });
    // The low shells at the sides: between the main one and the one facing the city, and then glass on towards the harbour.
    const city = made.length - 1;
    for (const side of [-1, 1]) {
      between(kit.shell, (t) => made[0](0, t).p, (t) => made[city](0, t).p, side);
      for (let k = 0; k + 1 < city; k++) between(kit.glass, (t) => made[k](1, t * 0.45).p, (t) => made[k + 1](0, t).p, side);
    }
  }
}

// Melbourne Cricket Ground, from its outline on the map and photographs of it. Metres east and north of here: the middle
// of its oval, and how far the fence is from that. Everything else is so far out from the fence, all the way round.
export const MCG = { lat: -37.82, lng: 144.9834, middle: [5, 2] as [number, number], oval: [87, 74] as [number, number] };
// The Shane Warne Stand is the southern half. The other three make the northern one, between these bearings (degrees
// from east, round by north), with a big screen at each join. The marathon comes in under the western one.
const NORTHERN: [number, number] = [22, 214];
const TUNNEL: [number, number] = [207, 221];
const LIGHTS: [number, number][] = [[11, 142], [0, -132], [-120, -50], [-112, 86], [132, 64], [125, -72]];
// The seats in section, tier by tier: how far out and how high each starts and ends.
const SEATS: Record<"north" | "south", [number, number][][]> = {
  south: [[[2, 2], [20, 10]], [[18, 12], [26, 16]], [[25, 19], [31, 22]], [[29, 25], [47, 38]]],
  north: [[[2, 2], [22, 11]], [[20, 13], [31, 18]], [[29, 23], [49, 38]]],
};
const ROOF = { from: 23, to: 50, high: 43.5, low: 41 };
// An Australian rules field: its boundary, and metres as in the laws of the game.
const GRASS = { long: 80, wide: 70, square: 25, arc: 50, goal: 3.2, behind: 9.6 };

/** Whether somewhere (metres east and north) is on the grass, or in the stadium at all. */
export function inMcg(east: number, north: number): "oval" | "stands" | null {
  const [x, y] = [east - MCG.middle[0], north - MCG.middle[1]];
  const [a, b] = MCG.oval;
  const angle = Math.atan2(y, x);
  const out = Math.hypot(x, y) - 1 / Math.hypot(Math.cos(angle) / a, Math.sin(angle) / b);
  return out < 0 ? "oval" : out < 72 ? "stands" : null;
}

export function mcg(kit: Kit, place: (east: number, north: number) => [number, number], ground: number) {
  const [a, b] = MCG.oval;
  const spot = (e: number, m: number, up: number): Vec => {
    const [x, z] = place(MCG.middle[0] + e, MCG.middle[1] + m);
    return [x, ground + up / 1000, z];
  };
  const n = 144;
  /** This far round the fence (0 to n), and out from it. */
  const flat = (k: number, out: number): [number, number] => {
    const t = (k / n) * 2 * Math.PI;
    const [nx, ny] = [Math.cos(t) / a, Math.sin(t) / b];
    const long = Math.hypot(nx, ny);
    return [a * Math.cos(t) + (nx / long) * out, b * Math.sin(t) + (ny / long) * out];
  };
  const at = (k: number, [out, up]: [number, number]): Vec => spot(...flat(k, out), up);
  const bearing = (k: number) => {
    const [x, y] = flat(k, 40);
    return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  };
  const within = (k: number, [from, to]: [number, number]) => bearing(k) > from && bearing(k) < to;
  const outward = (k: number): Vec => {
    const [p, q] = [flat(k, 0), flat(k, 1)];
    return [q[0] - p[0], 0, -(q[1] - p[1])];
  };
  // The northern half's front: white blocks standing out between walls of glass.
  const block = (k: number) => k % 16 < 7;
  const front = (k: number) => (!within(k, NORTHERN) ? 49 : block(k) ? 63 : 59);
  const tops = (k: number) => (!within(k, NORTHERN) ? 0 : block(k) ? 28 : 25);
  for (let k = 0; k < n; k++) {
    const h = k + 0.5;
    const way = outward(h);
    const back: Vec = [-way[0], 0, -way[2]];
    const north = within(h, NORTHERN);
    const tunnel = within(h, TUNNEL);
    /** A band round, from one place in the section to another. */
    const band = (into: Solid, from: [number, number], to: [number, number], facing: Vec) => into.quad(at(k, from), at(k + 1, from), at(k + 1, to), at(k, to), ground, facing);
    band(kit.stone, [-0.5, 0.45], [2, 0.45], [0, 1, 0]);
    if (!tunnel) band(kit.glass, [0, 0.4], [0, 1.6], back);
    const tiers = SEATS[north ? "north" : "south"];
    tiers.forEach((tier, i) => {
      if (tunnel && i < 1) return;
      band(kit.stone, tier[0], tier[1], [back[0], 1.6, back[2]]);
      const next = tiers[i + 1];
      if (!next) return;
      band(kit.glass, [next[0][0] + 2, tier[1][1] - 1], [next[0][0] + 2, next[0][1]], back); // boxes, in the shade
      band(kit.shell, [next[0][0], next[0][1] - 1.2], [next[0][0], next[0][1] + 0.8], back); // the front of the tier above
    });
    // The roof: grey, edged in white.
    band(kit.stone, [ROOF.from, ROOF.high], [ROOF.to, ROOF.low], [way[0] * 0.09, 1, way[2] * 0.09]);
    band(kit.shell, [ROOF.from, ROOF.high - 1.3], [ROOF.from, ROOF.high + 0.3], back);
    band(kit.shell, [ROOF.from, ROOF.high + 0.3], [ROOF.from + 1.1, ROOF.high + 0.3], [0, 1, 0]);
    band(kit.shell, [ROOF.to, ROOF.low - 1.6], [ROOF.to, ROOF.low + 0.3], way);
    band(kit.shell, [ROOF.to - 1.1, ROOF.low + 0.3], [ROOF.to, ROOF.low + 0.3], [0, 1, 0]);
    if (k % 3 === 0) kit.shell.beam(at(k, [ROOF.from, ROOF.high + 0.25]), at(k, [ROOF.to, ROOF.low + 0.25]), 0.00045, 0.0005, ground);
    // The walls outside, floor by floor.
    const wall = front(h);
    const solid = north && block(h);
    const floors: [number, number, Solid][] = north
      ? solid
        ? [[0, 4, kit.glass], [4, 28, kit.shell]]
        : [[0, 5, kit.glass], [5, 7.5, kit.shell], [7.5, 12, kit.glass], [12, 14, kit.shell], [14, 18.5, kit.glass], [18.5, 20.5, kit.shell], [20.5, 23.5, kit.glass], [23.5, 25, kit.shell]]
      : [[0, 5, kit.glass], [5, 8, kit.shell], [8, 12, kit.glass], [12, 15, kit.shell], [15, 19, kit.glass], [19, 22, kit.shell], [22, 26, kit.glass], [26, 39, kit.stone]];
    for (const [from, to, into] of floors) if (!tunnel || to > 9) band(into, [wall, tunnel ? Math.max(9, from) : from], [wall, to], way);
    if (north) {
      band(kit.stone, [49, tops(h)], [wall, tops(h)], [0, 1, 0]);
      band(kit.stone, [49, 25], [49, 39], way);
      if (solid && k % 16 > 1 && k % 16 < 5) for (const up of [8, 14, 20]) band(kit.glass, [wall + 0.3, up], [wall + 0.3, up + 3], way);
    }
    // Where a wall steps in or out.
    const next = k + 1.5;
    if (front(next) !== wall) {
      const [near, far] = [Math.min(front(next), wall), Math.max(front(next), wall)];
      const high = far === wall ? tops(h) : tops(next);
      const along = at(k + 1, [0, 0]).map((v, i) => at(k, [0, 0])[i] - v) as Vec;
      kit.stone.quad(at(k + 1, [near, 0]), at(k + 1, [far, 0]), at(k + 1, [far, high]), at(k + 1, [near, high]), ground, far === wall ? (along.map((v) => -v) as Vec) : along);
    }
  }

  const bar = (into: Solid, k: number, from: [number, number], to: [number, number], thick: number) => into.beam(at(k, from), at(k, to), thick / 1000, thick / 1000, ground);
  for (let k = 0; k < n; k += 3) {
    const [low, high] = NORTHERN;
    if (within(k, [low + 5, high - 5])) {
      // The northern roof hangs from masts leaning out over the front.
      const top: [number, number] = [61, 66];
      bar(kit.shell, k, [51, 22], top, 0.95);
      for (const to of [[27, ROOF.high + 0.3], [41, ROOF.low + 1], [56, 27]] as [number, number][]) bar(kit.shell, k, top, to, 0.28);
      bar(kit.shell, k, [49, ROOF.low], [55, 39], 0.5);
    } else if (!within(k, [low - 5, high + 5])) {
      // The southern one from a triangle of steel over each of its beams.
      const peak: [number, number] = [45, 52];
      for (const [from, to] of [[[27, ROOF.high + 0.3], peak], [peak, [56, 40]], [[56, 40], [49, 24]], [peak, [45, ROOF.low]], [[49, ROOF.low - 1], [56, 40]]] as [[number, number], [number, number]][]) bar(kit.shell, k, from, to, 0.55);
    }
  }
  // The stairs outside the southern stand, in concrete.
  for (const [e, m, wide] of [[-5, -123, 46], [66, -106, 18], [104, -84, 16], [139, 16, 20], [-79, -96, 18]] as const) {
    const [x, z] = place(MCG.middle[0] + e, MCG.middle[1] + m);
    const long = Math.hypot(e, m);
    kit.stone.block([x, z], [e / long, -m / long], [wide / 1000, 0.01, ground], [wide / 1000, 0.01, ground + 0.024], ground);
  }
  // The screens, in their own dark housings.
  for (const angle of NORTHERN) {
    const [c, d] = [Math.cos((angle * Math.PI) / 180), Math.sin((angle * Math.PI) / 180)];
    const r = 1 / Math.hypot(c / a, d / b);
    const [x, , z] = spot(c * (r + 37), d * (r + 37), 0);
    kit.glass.block([x, z], [c, -d], [0.031, 0.022, ground + 0.024], [0.031, 0.022, ground + 0.047], ground);
    kit.field.block([x, z], [c, -d], [0.034, 0.025, ground + 0.047], [0.034, 0.025, ground + 0.0483], ground);
    const [sx, , sz] = spot(c * (r + 25.6), d * (r + 25.6), 0);
    kit.stone.block([sx, sz], [c, -d], [0.026, 0.0006, ground + 0.029], [0.026, 0.0006, ground + 0.0435], ground);
  }

  // Six light towers: a white column, and lamps in rows that fan out towards the top, leaning in over the stands.
  for (const [e, m] of LIGHTS) {
    const [x0, y0] = [e - MCG.middle[0], m - MCG.middle[1]];
    const away = Math.hypot(x0, y0);
    const [ix, iy] = [-x0 / away, -y0 / away];
    const sides = 10;
    for (let i = 0; i < sides; i++) {
      const round = (k: number, r: number, up: number): [Vec, Vec] => {
        const t = (k / sides) * 2 * Math.PI;
        return [spot(x0 + Math.cos(t) * r, y0 + Math.sin(t) * r, up), [Math.cos(t), 0, -Math.sin(t)]];
      };
      const [p, q, r, s] = [round(i, 1.9, 0), round(i + 1, 1.9, 0), round(i + 1, 1.2, 70.5), round(i, 1.2, 70.5)];
      kit.shell.curved([p, q, r, p, r, s], ground);
    }
    /** On the face of the lamps: from -1 to 1 across, and 0 to 1 up. */
    const lamp = (across: number, up: number, off = 0): Vec => {
      const half = 2.6 + 5.4 * up;
      const lean = 1.4 + 3.6 * up + off - 1.6 * across * across * (0.4 + 0.6 * up); // its face is rounded
      return spot(x0 + ix * lean - iy * across * half, y0 + iy * lean + ix * across * half, 69.5 + 15.5 * up);
    };
    const [rows, cells] = [6, 6];
    for (let i = 0; i < rows; i++)
      for (let c = 0; c < cells; c++) {
        const [l, r] = [c, c + 1].map((v) => (v / cells) * 2 - 1);
        const [low, high] = [(i + 0.12) / rows, (i + 0.72) / rows];
        kit.shell.quad(lamp(l, low), lamp(r, low), lamp(r, high), lamp(l, high), ground, [ix, 0.4, -iy]);
      }
    for (const across of [-1, -0.34, 0.34, 1]) kit.stone.beam(lamp(across * 0.98, 0, -0.5), lamp(across * 0.98, 1, -0.5), 0.0004, 0.0004, ground);
  }

  // The field: mown in stripes, with its lines wider than they are, so that they show.
  const stripes = 28;
  for (let i = 0; i < stripes; i++) {
    const [p, q] = [i, i + 1].map((v) => -a + (2 * a * v) / stripes);
    const [r, t] = [p, q].map((x) => b * Math.sqrt(Math.max(0, 1 - (x / a) ** 2)));
    kit.field.quad(spot(p, -r, 0.5), spot(q, -t, 0.5), spot(q, t, 0.5), spot(p, r, 0.5), ground, i % 2 ? [0, 1, 0] : [0.24, 1, 0.24]);
  }
  /** A line through these places on the grass, joined at its corners. */
  const line = (points: [number, number][], wide = 0.75) => {
    for (let i = 0; i + 1 < points.length; i++) {
      const [[px, py], [qx, qy]] = [points[i], points[i + 1]];
      const long = Math.hypot(qx - px, qy - py) || 1;
      const [ux, uy] = [((qx - px) / long) * (wide / 2), ((qy - py) / long) * (wide / 2)];
      kit.shell.quad(spot(px - ux - uy, py - uy + ux, 0.8), spot(qx + ux - uy, qy + uy + ux, 0.8), spot(qx + ux + uy, qy + uy - ux, 0.8), spot(px - ux + uy, py - uy - ux, 0.8), ground, [0, 1, 0]);
    }
  };
  const circle = (r: number, m: number) => Array.from({ length: m + 1 }, (_, i) => [r * Math.cos((i / m) * 2 * Math.PI), r * Math.sin((i / m) * 2 * Math.PI)] as [number, number]);
  const { long, wide, square, arc, goal, behind } = GRASS;
  line(circle(1, 96).map(([x, y]) => [x * long, y * wide]));
  line([[-square, -square], [square, -square], [square, square], [-square, square], [-square, -square]]);
  line(circle(5, 28), 0.6);
  line(circle(1.5, 14), 0.5);
  line([[0, -7], [0, 7]], 0.5);
  for (const end of [-1, 1]) {
    // Fifty metres from the goal, as far as the boundary each side.
    const reach = Array.from({ length: 65 }, (_, i) => ((i / 64) * 2 - 1) * (Math.PI / 2)).map((t) => [end * (long - arc * Math.cos(t)), arc * Math.sin(t)] as [number, number]);
    line(reach.filter(([x, y]) => Math.hypot(x / long, y / wide) < 1));
    line([[end * long, -goal], [end * (long - 9), -goal], [end * (long - 9), goal], [end * long, goal]], 0.6);
    line([[end * long, -behind], [end * long, behind]], 0.6);
    for (const [y, tall] of [[goal, 16], [behind, 10]]) for (const side of [-1, 1]) kit.shell.beam(spot(end * long, y * side, 0.5), spot(end * long, y * side, tall), 0.00045, 0.00045, ground);
  }
}

/** A finish line across the course where a race ends, with an arch over it: larger than life, to show beside the runner. */
export const FINISH_HALF = 0.018; // of its width, in km
export function finishLine(kit: Pick<Kit, "shell" | "glass">, at: Vec, way: readonly [number, number], ground: number) {
  const long = Math.hypot(...way) || 1;
  const [dx, dz] = [way[0] / long, way[1] / long];
  const spot = (across: number, along: number, up: number): Vec => [at[0] - dz * across + dx * along, ground + up, at[2] + dx * across + dz * along];
  const half = FINISH_HALF;
  // Chequered, two squares deep.
  const squares = 12;
  for (let i = 0; i < squares; i++)
    for (let j = 0; j < 2; j++) {
      const [a, b] = [i, i + 1].map((k) => -half + (2 * half * k) / squares);
      const [c, d] = [j, j + 1].map((k) => (k - 1) * 0.003);
      ((i + j) % 2 ? kit.glass : kit.shell).quad(spot(a, c, 0.0009), spot(b, c, 0.0009), spot(b, d, 0.0009), spot(a, d, 0.0009), ground, [0, 1, 0]);
    }
  for (const side of [-half, half]) kit.shell.beam(spot(side, 0, 0), spot(side, 0, 0.018), 0.0018, 0.0018, ground);
  kit.shell.beam(spot(-half, 0, 0.0165), spot(half, 0, 0.0165), 0.0016, 0.0052, ground);
}
