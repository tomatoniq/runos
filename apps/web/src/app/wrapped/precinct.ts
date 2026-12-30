import { Bridge, type Kit, type Solid, triangles, type Vec } from "./structures3d";

/**
 * Melbourne's sports precinct, round the MCG: Melbourne Park's arenas and courts, AAMI Park, the training ovals and the
 * footbridges between them. Places are metres east and north of the MCG (see MCG in structures3d), from their outlines
 * on the map (© OpenStreetMap contributors); how each building goes up from there is from photographs.
 */

type P = [number, number]; // metres east and north
type Place = (east: number, north: number) => [number, number];

/** The land it's all on, which is as good as flat: west, south, east, north. */
export const PRECINCT = [-700, -760, 520, 215] as const;

// Each outline is east, north, east, north...
const OUTLINES = {
  rla: [-427,-114,-397,-119,-389,-123,-381,-128,-375,-135,-370,-143,-367,-152,-366,-161,-371,-203,-373,-211,-377,-220,-382,-227,-389,-234,-397,-238,-406,-242,-417,-243,-440,-240,-458,-234,-465,-229,-471,-222,-476,-214,-480,-193,-480,-187,-476,-154,-473,-145,-470,-137,-464,-129,-457,-123,-449,-118,-437,-114],
  mca: [-425,-84,-437,-114,-449,-118,-457,-123,-464,-129,-470,-137,-473,-145,-480,-187,-479,-203,-486,-204,-486,-199,-497,-209,-558,-151,-560,-153,-563,-151,-561,-148,-567,-142,-544,-118,-536,-57,-529,-39],
  jca: [-116,-396,-173,-389,-169,-365,-179,-363,-183,-359,-187,-353,-188,-348,-187,-336,-192,-336,-183,-276,-180,-277,-176,-262,-172,-258,-167,-255,-158,-253,-153,-254,-153,-251,-150,-251,-147,-229,-95,-237,-99,-258,-95,-259,-96,-262,-90,-263,-81,-269,-76,-277,-77,-291,-73,-292,-81,-351,-86,-350,-87,-360,-89,-365,-92,-369,-102,-374,-113,-373],
  kia: [-250,-172,-240,-171,-219,-174,-212,-177,-205,-183,-202,-190,-201,-198,-206,-237,-211,-245,-215,-249,-220,-253,-228,-255,-234,-255,-254,-252,-266,-244,-271,-234,-271,-220,-265,-188,-262,-181,-258,-176],
  aami: [56,-667,48,-673,44,-674,38,-673,30,-668,20,-673,11,-672,4,-665,-6,-668,-11,-667,-15,-665,-21,-657,-28,-656,-39,-651,-47,-642,-49,-630,-48,-624,-54,-615,-56,-611,-55,-601,-51,-597,-55,-593,-57,-583,-57,-578,-51,-570,-55,-565,-56,-556,-52,-548,-48,-544,-50,-539,-51,-530,-45,-521,-41,-519,-43,-507,-41,-504,-35,-496,-31,-493,-30,-485,-24,-475,-15,-469,-2,-466,4,-468,7,-464,17,-461,22,-462,30,-467,35,-464,44,-462,50,-464,56,-470,61,-468,71,-468,75,-470,81,-478,94,-481,100,-484,107,-493,109,-504,108,-512,113,-518,115,-524,115,-534,112,-539,115,-543,118,-553,115,-561,112,-565,116,-575,116,-580,112,-588,108,-591,111,-596,111,-606,106,-614,102,-617,103,-623,101,-632,96,-639,91,-642,90,-649,85,-659,74,-666,63,-668],
  kgm: [-303,-493,-323,-506,-367,-442,-363,-439,-366,-435,-357,-429,-364,-417,-388,-413,-385,-394,-380,-395,-379,-392,-353,-396,-354,-399,-343,-403,-342,-401,-334,-403,-335,-406,-331,-408,-331,-411,-319,-403,-316,-407,-312,-404,-270,-464,-275,-467,-272,-471,-283,-479,-278,-485,-299,-500],
  ntc: [-32,-361,-33,-331,-21,-296,51,-307,104,-326,104,-327,118,-329,118,-331,120,-331,121,-353,111,-381],
};
const HARD: [number, number, number][] = [[-609.7,135.8,82],[-592.2,44.2,82],[-585.7,88.0,82],[-579.5,131.5,82],[-562.0,43.0,82],[-555.8,86.5,82],[-532.2,32.1,82],[-525.6,76.3,82],[-502.5,19.8,82],[-495.4,68.9,82],[-183.6,-222.3,82],[-156.8,-195.0,82],[7.9,-388.4,82],[26.2,-391.0,82],[44.2,-393.6,82],[75.3,-398.2,82],[93.4,-400.7,82],[134.9,-413.1,82],[153.0,-415.6,82]];
const CLAY: [number, number, number][] = [[171.2,-418.3,82],[189.4,-420.9,82],[209.2,-430.1,82],[227.3,-432.7,82],[245.4,-435.4,82],[263.6,-438.0,82]];
const OVALS: number[][] = [[363,-193,376,-180,386,-173,394,-168,403,-163,411,-161,419,-158,433,-158,440,-158,448,-160,455,-163,463,-168,472,-175,478,-183,483,-191,487,-200,489,-207,490,-214,491,-221,490,-228,487,-243,482,-257,475,-270,466,-282,455,-293,444,-302,430,-309,416,-314,408,-316,400,-316,392,-316,385,-315,375,-312,366,-307,352,-294,346,-285,342,-276,340,-269,338,-262,338,-254,338,-247,342,-232,344,-225,347,-218,354,-205],
  [-233,-454,-219,-443,-212,-439,-205,-436,-197,-433,-190,-432,-184,-431,-173,-431,-167,-432,-160,-434,-150,-438,-144,-441,-135,-448,-127,-456,-122,-463,-115,-479,-113,-490,-112,-495,-111,-502,-111,-515,-115,-532,-117,-539,-123,-554,-130,-565,-141,-577,-148,-583,-161,-592,-167,-595,-177,-598,-185,-600,-191,-600,-204,-600,-214,-598,-221,-596,-227,-593,-232,-589,-241,-582,-244,-579,-251,-570,-256,-561,-258,-556,-261,-547,-263,-533,-263,-518,-260,-501,-256,-489,-249,-475,-244,-467],
  [341,-796,333,-792,326,-788,318,-781,312,-772,306,-760,302,-745,299,-730,299,-713,301,-698,305,-685,312,-667,320,-654,327,-646,337,-638,348,-633,357,-631,379,-634,384,-636,392,-641,401,-648,408,-658,414,-672,418,-688,420,-706,419,-718,417,-734,413,-747,407,-762,401,-772,392,-783,382,-791,371,-796,362,-798]];
const PITCHES: number[][] = [[193,-534,260,-543,244,-659,176,-649]];
const OTHERS: [number, number[]][] = [
  [9, [-346,-134,-335,-65,-295,-71,-296,-80,-252,-86,-258,-129,-256,-147]], // Centrepiece Melbourne
  [9, [-270,-558,-276,-563,-315,-505,-312,-504,-315,-501,-303,-493,-299,-500,-278,-485,-281,-481,-270,-475,-271,-474,-265,-464,-262,-471,-259,-470,-256,-472,-269,-508,-270,-520]], // The Glasshouse
  [9, [-354,-226,-365,-220,-366,-209,-372,-208,-366,-166,-359,-166,-357,-158,-352,-155,-339,-155,-328,-161,-337,-222,-337,-224,-343,-225]], // unnamed
  [12, [314,-231,314,-217,316,-217,326,-184,328,-186,335,-176,358,-188,341,-211,339,-218,341,-218,335,-239,337,-275,330,-276,318,-251,319,-251,315,-240,315,-231]], // Swinburne Centre
  [21, [-335,-37,-280,-80,-277,-80,-275,-53,-331,-9,-334,-10,-337,-34]], // Tennis Australia Headquarters
  [20, [482,-594,508,-597,506,-614,511,-614,506,-651,482,-648,483,-643,482,-645,471,-642,477,-596,482,-597]], // unnamed
  [9, [-401,-118,-400,-114,-395,-114,-389,-109,-388,-101,-405,-92,-415,-88,-427,-87,-431,-98,-428,-103,-433,-113]], // unnamed
  [9, [436,-414,438,-409,588,-460,586,-466]], // unnamed
  [9, [484,-445,432,-427,434,-421,583,-473,581,-479]], // unnamed
  [9, [590,-453,440,-401,442,-396,592,-447]], // unnamed
  [6, [-446,-238,-447,-241,-451,-243,-454,-248,-452,-259,-434,-264,-416,-264,-414,-263,-412,-251,-413,-248,-417,-246,-417,-243]], // unnamed
  [6, [-577,171,-577,167,-511,117,-452,80,-439,68,-389,36,-389,39,-438,71,-451,83,-510,120]], // unnamed
  [12, [496,-654,501,-654,498,-672,494,-672,493,-674,470,-671,471,-662,492,-665,493,-660,471,-657,473,-647,497,-650]], // unnamed
  [6, [154,-502,180,-506,177,-525,154,-522,152,-519]], // unnamed
  [5, [479,-587,480,-574,517,-579,515,-592]], // unnamed
  [6, [-227,-100,-229,-114,-255,-110,-253,-96]], // unnamed
  [4, [489,-734,464,-731,466,-717,491,-721]], // unnamed
];

/** The footbridges: where each goes, how wide it is, how high its deck is at each end and between, and what's under it. */
type Walk = { path: P[]; wide: number; ends: [number, number]; clear: number; every: number; style?: "frames" | "arch" };
const WALKS: Walk[] = [
  // William Barak Bridge, from Birrarung Marr over the railway to the MCG, with steel frames along its middle stretch.
  { path: [[-836, 160], [-768.9, 172.1], [-641.8, 187.7], [-600.4, 193.8], [-318.9, 152.9], [-286, 146]], wide: 9, ends: [0.5, 2], clear: 8.5, every: 34, style: "frames" },
  // Tanderrum Bridge, from Birrarung Marr to Melbourne Park.
  { path: [[-839.7, 108.4], [-776.2, 80.3], [-714.4, 64.4], [-693.3, 42.3], [-685.4, 37.8], [-579, -11.2]], wide: 5, ends: [0.5, 1], clear: 7.5, every: 40 },
  // From the MCG's western gate over the railway, coming down in two long ramps by the courts.
  { path: [[-176, 92], [-190.2, 86.2], [-212, 23.6], [-214.5, 17], [-241.1, -71.5], [-250, -92]], wide: 10, ends: [6, 7], clear: 1.5, every: 28 },
  { path: [[-237.2, -58.5], [-266, -30.1], [-287, -12.6], [-309.3, 3.9], [-344.1, 26.5]], wide: 3.5, ends: [8, 0.5], clear: 0, every: 22 },
  { path: [[-241.1, -71.5], [-260.8, -51.2], [-289, -26], [-314.8, -6.2], [-343.1, 12.6]], wide: 3.5, ends: [8, 0.5], clear: 0, every: 22 },
  // The way round the outside of the Shane Warne Stand.
  { path: [[-190, 20], [-168.9, 8.6], [-159.1, -18], [-133.8, -51.5], [-88.6, -91.7], [-51.4, -119], [-23.5, -134.6], [-1.3, -137.2]], wide: 7, ends: [7.5, 7.5], clear: 0, every: 24 },
  // Over the railway from there to John Cain Arena, on an arch.
  { path: [[-1, -137], [-2.2, -147.8], [-20.3, -272.2], [-37.2, -288.1], [-42.3, -305.4]], wide: 7, ends: [7.5, 6], clear: 2.5, every: Infinity, style: "arch" },
  // Edwin Flack Bridge, over Olympic Boulevard to AAMI Park.
  { path: [[-18.1, -278.3], [-22.9, -287.4], [-33, -372.5], [-30.8, -412.2], [-32, -452.2], [-40.8, -485.4], [-41.4, -500]], wide: 6, ends: [7, 5], clear: 0.5, every: 30 },
  // The eastern one, from Yarra Park over the railway.
  { path: [[143, -150], [139, -177.4], [121, -315.3], [122.7, -374.7], [123, -392]], wide: 4, ends: [0.5, 6], clear: 5, every: Infinity, style: "arch" },
  { path: [[-28.9, -363.1], [136.8, -386.1], [175.7, -393.1], [217.6, -403.1]], wide: 4, ends: [6, 5], clear: 0, every: 26 },
  // The old one across the railway yards.
  { path: [[-711, -21.9], [-813.6, 123.8]], wide: 4, ends: [0.5, 0.5], clear: 8, every: 30 },
];

const pairs = (flat: number[]): P[] => Array.from({ length: flat.length / 2 }, (_, i) => [flat[2 * i], flat[2 * i + 1]]);

export type Walkway = { bridge: Bridge; walk: Walk };
/** The footbridges as bridges, for the run to go over as well. */
export function walkways(place: Place, ground: number): Walkway[] {
  return WALKS.map((walk) => {
    const line = walk.path.map(([e, n]) => place(e, n));
    const ends = walk.ends.map((h) => ground + h / 1000) as [number, number];
    return { walk, bridge: new Bridge(line, walk.wide / 1000, ends, walk.clear / 1000, Math.min(0.09, new Bridge(line, 0.01, [0, 0], 0, 1).length * 0.4)) };
  });
}

/** Whether a building from the map stands where one here is drawn. */
export function inPrecinct(east: number, north: number): boolean {
  const [w, s, e, n] = PRECINCT;
  if (east < w || east > e || north < s || north > n) return false;
  return [...Object.values(OUTLINES), ...OTHERS.map(([, o]) => o)].some((outline) => {
    const ring = pairs(outline);
    const [ce, cn] = ring.reduce((sum, p) => [sum[0] + p[0] / ring.length, sum[1] + p[1] / ring.length], [0, 0]);
    return ring.some((p) => Math.hypot(p[0] - ce, p[1] - cn) * 0.7 > Math.hypot(east - ce, north - cn));
  });
}

export function precinct(kit: Kit, place: Place, ground: number, walks: Walkway[]) {
  const spot = (e: number, n: number, up: number): Vec => {
    const [x, z] = place(e, n);
    return [x, ground + up / 1000, z];
  };
  const face = (e: number, n: number, up = 0): Vec => [e, up, -n];
  /** Along and across something turned this many degrees from east. */
  const frame = (ce: number, cn: number, turn: number) => {
    const [c, s] = [Math.cos((turn * Math.PI) / 180), Math.sin((turn * Math.PI) / 180)];
    return (along: number, across: number): P => [ce + along * c - across * s, cn + along * s + across * c];
  };
  const flat = (into: Solid, ring: P[], up: number, facing: Vec = [0, 1, 0]) => {
    const corners = triangles(ring);
    for (let i = 0; i < corners.length; i += 3) into.triangle(...(corners.slice(i, i + 3).map((k) => spot(...ring[k], up)) as [Vec, Vec, Vec]), ground, facing);
  };
  const line = (points: P[], wide: number, up: number, closed = false) => {
    for (let i = 0; i + (closed ? 0 : 1) < points.length; i++) {
      const [[a, b], [c, d]] = [points[i], points[(i + 1) % points.length]];
      const long = Math.hypot(c - a, d - b) || 1;
      const [u, v] = [((c - a) / long) * (wide / 2), ((d - b) / long) * (wide / 2)];
      kit.shell.quad(spot(a - u - v, b - v + u, up), spot(c + u - v, d + v + u, up), spot(c + u + v, d + v - u, up), spot(a - u + v, b - v - u, up), ground, [0, 1, 0]);
    }
  };
  const walls = (into: Solid, ring: P[], low: number, high: number) => {
    const [ce, cn] = ring.reduce((sum, p) => [sum[0] + p[0] / ring.length, sum[1] + p[1] / ring.length], [0, 0]);
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length];
      const out: P = [q[1] - p[1], p[0] - q[0]];
      const way = out[0] * ((p[0] + q[0]) / 2 - ce) + out[1] * ((p[1] + q[1]) / 2 - cn) < 0 ? -1 : 1;
      into.quad(spot(...p, low), spot(...q, low), spot(...q, high), spot(...p, high), ground, face(out[0] * way, out[1] * way));
    });
  };

  // ---- Courts
  /** A hard court is blue on blue: the run-off darker, then the court, with its lines, its net and the fences at its ends. */
  const court = ([e, n, turn]: [number, number, number], clay = false, fenced = true, up = 0.5) => {
    const at = frame(e, n, turn);
    const box = (l: number, w: number): P[] => [at(-l, -w), at(l, -w), at(l, w), at(-l, w)];
    const surface = clay ? kit.stone : kit.court;
    flat(surface, box(18.2, 9.4), up, clay ? [0, 1, 0] : [0.55, 0.6, 0.55]);
    if (!clay) flat(surface, box(11.9, 5.5), up + 0.12);
    line(box(11.9, 5.5), 0.42, up + 0.25, true);
    for (const w of [-4.1, 4.1]) line([at(-11.9, w), at(11.9, w)], 0.3, up + 0.25);
    for (const l of [-6.4, 6.4]) line([at(l, -4.1), at(l, 4.1)], 0.3, up + 0.25);
    line([at(-6.4, 0), at(6.4, 0)], 0.3, up + 0.25);
    kit.shell.quad(spot(...at(0, -6.4), up), spot(...at(0, 6.4), up), spot(...at(0, 6.4), up + 1.1), spot(...at(0, -6.4), up + 1.1), ground, [1, 0, 0]);
    if (!fenced) return;
    for (const end of [-1, 1]) {
      const [a, b] = [at(18.2 * end, -9.4), at(18.2 * end, 9.4)];
      surface.quad(spot(...a, 0), spot(...b, 0), spot(...b, 3.2), spot(...a, 3.2), ground, face(b[1] - a[1], a[0] - b[0]));
      for (const side of [-9.4, 9.4]) {
        const [c, d] = [at(18.2 * end, side), at(11 * end, side)];
        surface.quad(spot(...c, 0), spot(...d, 0), spot(...d, 3.2), spot(...c, 3.2), ground, face(d[1] - c[1], c[0] - d[0]));
      }
    }
  };
  HARD.forEach((c) => court(c));
  CLAY.forEach((c) => court(c, true, false));

  // ---- Arenas
  /** How far an outline is from a place inside it, whichever way you look. */
  const reach = (ring: P[], [ce, cn]: P) => (angle: number) => {
    const [c, s] = [Math.cos(angle), Math.sin(angle)];
    let far = 0;
    ring.forEach((p, i) => {
      const q = ring[(i + 1) % ring.length];
      const [px, py, ex, ey] = [p[0] - ce, p[1] - cn, q[0] - p[0], q[1] - p[1]];
      const den = c * ey - s * ex;
      if (Math.abs(den) < 1e-9) return;
      const [t, u] = [(px * ey - py * ex) / den, (px * s - py * c) / den];
      if (t > far && u >= -1e-6 && u <= 1 + 1e-6) far = t;
    });
    return far;
  };
  /** A rounded box, likewise: half its length and its width, turned. */
  const rounded = (l: number, w: number, turn: number, square = 5) => (angle: number) => {
    const t = angle - (turn * Math.PI) / 180;
    return 1 / Math.pow(Math.pow(Math.abs(Math.cos(t)) / l, square) + Math.pow(Math.abs(Math.sin(t)) / w, square), 1 / square);
  };
  type Edge = (angle: number) => number;
  /** Bands right round a middle, each from one edge and height to another. */
  const rings = ([ce, cn]: P, n: number) => {
    const at = (k: number, edge: Edge, share: number, up: number) => {
      const angle = (k / n) * 2 * Math.PI;
      const r = edge(angle) * share;
      return spot(ce + Math.cos(angle) * r, cn + Math.sin(angle) * r, up);
    };
    type End = [Edge, number, number];
    const band = (into: Solid, a: End, b: End, way: "out" | "in" | "up" | "over") => {
      for (let k = 0; k < n; k++) {
        const angle = ((k + 0.5) / n) * 2 * Math.PI;
        const [c, s] = [Math.cos(angle), Math.sin(angle)];
        const facing = way === "out" ? face(c, s) : way === "in" ? face(-c, -s) : way === "up" ? face(-c, -s, 1.6) : face(c * 0.15, s * 0.15, 1);
        into.quad(at(k, ...a), at(k + 1, ...a), at(k + 1, ...b), at(k, ...b), ground, facing);
      }
    };
    return { at, band };
  };
  /** Seats from an opening down to a court, and the court. */
  const seats = (middle: P, turn: number, n: number, mouth: Edge, top: number, floor: P = [20.5, 12.5]) => {
    const { band } = rings(middle, n);
    const edge = rounded(...floor, turn, 9);
    const between: Edge = (t) => (mouth(t) + edge(t)) / 2;
    band(kit.stone, [mouth, 1.04, top], [between, 1.06, top * 0.52], "up");
    band(kit.shell, [between, 1.06, top * 0.52], [between, 1.06, top * 0.42], "in");
    band(kit.stone, [between, 1.02, top * 0.42], [edge, 1, 2], "up");
    band(kit.court, [edge, 1, 2], [edge, 1, 0.3], "in");
    court([...middle, turn], false, false, 0.6);
  };
  /** Half a roof that has slid open, on its hoops or under a frame that comes to a point. */
  const slid = (middle: P, turn: number, from: number, to: number, half: number, up: number, hoops: boolean) => {
    const at = frame(...middle, turn);
    for (const end of [-1, 1]) {
      const [a, b] = [from * end, to * end];
      const box = [at(a, -half), at(b, -half), at(b, half), at(a, half)];
      flat(kit.shell, box, up + 1.6);
      walls(kit.shell, box, up - 0.6, up + 1.6);
      if (hoops) {
        const high = (w: number) => up + 1.6 + 9 * Math.cos((w / half) * (Math.PI / 2));
        const steps = 10;
        for (const l of [0.06, 0.36, 0.66, 0.96].map((t) => a + (b - a) * t))
          for (let i = 0; i < steps; i++) {
            const [v, w] = [i, i + 1].map((k) => -half + (2 * half * k) / steps);
            kit.shell.beam(spot(...at(l, v), high(v)), spot(...at(l, w), high(w)), 0.0011, 0.0011, ground);
            if (i % 2) kit.shell.beam(spot(...at(l, v), high(v)), spot(...at(l, v), up + 1.6), 0.0004, 0.0004, ground);
          }
        for (const w of [-0.66, -0.33, 0, 0.33, 0.66].map((t) => t * half)) kit.shell.beam(spot(...at(a, w), high(w)), spot(...at(b, w), high(w)), 0.0006, 0.0006, ground);
      } else {
        const top = spot(...at((a + b) / 2, 0), up + 12);
        const rim = [...box, at((a + b) / 2, -half), at((a + b) / 2, half), at(a, 0), at(b, 0)];
        for (const p of rim) kit.shell.beam(spot(...p, up + 1.6), top, 0.0008, 0.0008, ground);
        const ring = box.map((p) => [0, 1, 2].map((k) => (spot(...p, up + 1.6)[k] + top[k]) / 2) as Vec);
        ring.forEach((p, i) => kit.shell.beam(p, ring[(i + 1) % 4], 0.0006, 0.0006, ground));
      }
    }
  };
  const TURN = 82; // every court here runs very nearly north and south

  { // Rod Laver Arena: a white oval with a colonnade, and a roof that slides open on tall hoops.
    const middle: P = [-422.9, -177];
    const [edge, mouth] = [reach(pairs(OUTLINES.rla), middle), rounded(24, 20, TURN, 9)];
    const { at, band } = rings(middle, 96);
    for (const [from, to, into] of [[0, 5, kit.glass], [5, 6.6, kit.shell], [6.6, 14, kit.glass], [14, 17.5, kit.shell]] as [number, number, Solid][]) band(into, [edge, 0.93, from], [edge, 0.93, to], "out");
    band(kit.shell, [edge, 1, 17], [edge, 1, 19.4], "out");
    band(kit.shell, [edge, 1, 19.4], [edge, 0.94, 20.4], "over");
    band(kit.stone, [edge, 0.94, 20.4], [mouth, 1.02, 25.5], "over");
    band(kit.shell, [mouth, 1.02, 25.8], [mouth, 1.02, 22], "in");
    for (let k = 0; k < 96; k += 4) {
      kit.shell.beam(at(k, edge, 0.99, 0), at(k, edge, 0.99, 17), 0.0008, 0.0008, ground);
      kit.shell.beam(at(k, edge, 0.94, 20.6), at(k, mouth, 1.05, 25.7), 0.0005, 0.0005, ground);
    }
    seats(middle, TURN, 96, mouth, 22);
    slid(middle, TURN, 25, 52, 25, 25, true);
  }
  { // Margaret Court Arena: glass walls under a low copper roof, folded like paper.
    const middle: P = [-504.1, -116.1];
    const [edge, mouth] = [reach(pairs(OUTLINES.mca), middle), rounded(21, 16, TURN, 9)];
    const folds = 88;
    const { at, band } = rings(middle, folds);
    band(kit.glass, [edge, 0.95, 0], [edge, 0.95, 10], "out");
    band(kit.shell, [edge, 0.95, 4.6], [edge, 0.955, 5.6], "out");
    band(kit.shell, [edge, 1, 10.2], [edge, 1, 11.4], "out");
    for (let k = 0; k < folds; k++) {
      const [p, q] = [k, k + 1].map((i) => (i % 2 ? 1.7 : 0));
      const mid = [k, k + 1].map((i) => at(i, (t) => (edge(t) + mouth(t)) / 2, 1, 16.4 + (i % 2 ? 1.9 : 0)));
      const [a, b, c, d] = [at(k, edge, 1, 11.4 + p * 0.5), at(k + 1, edge, 1, 11.4 + q * 0.5), at(k + 1, mouth, 1.02, 20 + q), at(k, mouth, 1.02, 20 + p)];
      kit.field.quad(a, b, mid[1], mid[0], ground, [0, 1, 0]);
      kit.field.quad(mid[0], mid[1], c, d, ground, [0, 1, 0]);
    }
    band(kit.shell, [mouth, 1.02, 21.8], [mouth, 1.02, 17], "in");
    seats(middle, TURN, folds, mouth, 17);
    slid(middle, TURN, 21.5, 37, 18, 21, false);
  }
  { // John Cain Arena (once Vodafone, then Hisense): a blue glass drum, and two halves of a roof under pointed frames.
    const middle: P = [-132.5, -307];
    const [edge, mouth] = [reach(pairs(OUTLINES.jca), middle), rounded(27, 19, TURN, 9)];
    const { band } = rings(middle, 96);
    for (const [from, to, into] of [[0, 5, kit.glass], [5, 7, kit.shell], [7, 11.5, kit.glass], [11.5, 12.6, kit.shell], [12.6, 17, kit.glass], [17, 23, kit.stone]] as [number, number, Solid][]) band(into, [edge, 0.98, from], [edge, 0.98, to], "out");
    band(kit.shell, [edge, 1, 22.6], [edge, 1, 24], "out");
    band(kit.stone, [edge, 1, 24], [mouth, 1.02, 26], "over");
    band(kit.shell, [mouth, 1.02, 26.4], [mouth, 1.02, 22], "in");
    seats(middle, TURN, 96, mouth, 22);
    slid(middle, TURN, 28, 68, 27, 26, false);
  }
  { // Kia Arena: a sunken bowl with a thin shade over its back rows.
    const middle: P = [-235.7, -211.6];
    const edge = reach(pairs(OUTLINES.kia), middle);
    const { band } = rings(middle, 64);
    band(kit.glass, [edge, 0.98, 0], [edge, 0.98, 8], "out");
    band(kit.shell, [edge, 0.99, 8], [edge, 0.99, 11], "out");
    band(kit.shell, [edge, 1.03, 14.5], [edge, 0.8, 15.6], "over");
    band(kit.shell, [edge, 0.8, 15.6], [edge, 0.8, 14.9], "in");
    seats(middle, TURN, 64, edge, 11);
  }
  // The other two show courts: open stands all round, highest along the sides.
  for (const middle of [[-458.7, -26.5], [-565.5, -84.3]] as P[]) {
    const edge = rounded(33, 27, TURN, 3.2);
    const { band } = rings(middle, 48);
    band(kit.stone, [edge, 1, 0], [edge, 1, 8.5], "out");
    band(kit.shell, [edge, 1, 8.5], [edge, 1, 9.6], "out");
    seats(middle, TURN, 48, edge, 9);
  }

  { // AAMI Park: twenty white bubbles of triangles, side by side round a pitch, and four leaning light towers.
    const middle: P = [29, -566];
    const outline = reach(pairs(OUTLINES.aami), middle);
    const mouth = rounded(70, 45, TURN, 3.4);
    const n = 160;
    const { at, band } = rings(middle, n);
    const usual: Edge = (t) => [-4, -3, -2, -1, 0, 1, 2, 3, 4].reduce((sum, k) => sum + outline(t + k * 0.07), 0) / 9;
    // Each bubble takes up as much of the way round as any other.
    const round = [0];
    for (let k = 0; k < n; k++) {
      const [p, q] = [at(k, usual, 1, 0), at(k + 1, usual, 1, 0)];
      round.push(round[k] + Math.hypot(q[0] - p[0], q[2] - p[2]));
    }
    const swell = (k: number) => Math.pow(Math.abs(Math.sin((round[k] / round[n]) * 20 * Math.PI)), 0.62);
    const section: [number, number][] = [[0, 6], [0.05, 12], [0.14, 18], [0.27, 23], [0.43, 26.6], [0.6, 28.6], [0.78, 29.2], [0.92, 28.4], [1, 26.5]];
    const point = (k: number, i: number) => {
      const [share, up] = section[i];
      const s = swell(k);
      return at(k, (t) => usual(t) * (0.955 + 0.05 * s) * (1 - share) + mouth(t) * (1.03 - 0.05 * s) * share, 1, up * (0.84 + 0.22 * s));
    };
    const [mx, mz] = place(...middle);
    for (let k = 0; k < n; k++)
      for (let i = 0; i + 1 < section.length; i++) {
        const [a, b, c, d] = [point(k, i), point(k + 1, i), point(k + 1, i + 1), point(k, i + 1)];
        const over: Vec = [a[0] - mx, 0.12, a[2] - mz];
        const kind = (k * 7 + i * 5) % 11; // a few panels are glass or louvres, more of them low down
        const into = kind < (i < 3 ? 3 : 1) ? kit.glass : kind < 5 ? kit.stone : kit.shell;
        if ((k + i) % 2) {
          kit.shell.triangle(a, b, c, ground, over);
          into.triangle(a, c, d, ground, over);
        } else {
          kit.shell.triangle(a, b, d, ground, over);
          into.triangle(b, c, d, ground, over);
        }
      }
    band(kit.glass, [usual, 0.94, 0], [usual, 0.94, 9], "out");
    const pitch = rounded(68, 41, TURN, 12);
    band(kit.stone, [mouth, 1.12, 23], [(t) => (mouth(t) + pitch(t)) / 2, 1.06, 12], "up");
    band(kit.shell, [(t) => (mouth(t) + pitch(t)) / 2, 1.06, 12], [(t) => (mouth(t) + pitch(t)) / 2, 1.06, 10], "in");
    band(kit.stone, [(t) => (mouth(t) + pitch(t)) / 2, 1.04, 10], [pitch, 1, 1.5], "up");
    const field = frame(...middle, TURN);
    const box = (l: number, w: number): P[] => [field(-l, -w), field(l, -w), field(l, w), field(-l, w)];
    flat(kit.field, box(68, 41), 0.5);
    line(box(52.5, 34), 0.8, 0.8, true);
    line([field(0, -34), field(0, 34)], 0.8, 0.8);
    line(Array.from({ length: 24 }, (_, i) => field(9.15 * Math.cos((i / 24) * 2 * Math.PI), 9.15 * Math.sin((i / 24) * 2 * Math.PI))), 0.6, 0.8, true);
    for (const end of [-1, 1]) line([field(52.5 * end, -20), field(36 * end, -20), field(36 * end, 20), field(52.5 * end, 20)], 0.6, 0.8);
    for (const l of [-1, 1])
      for (const w of [-1, 1]) {
        const [foot, top] = [field(70 * l, 66 * w), field(78 * l, 76 * w)];
        for (const off of [-2.4, 2.4]) kit.shell.beam(spot(foot[0] + off, foot[1], 6), spot(top[0], top[1], 47), 0.001, 0.001, ground);
        const lamp = (across: number, up: number) => spot(top[0] - across * 0.6 * w, top[1] + across * 0.6 * l, up);
        for (const up of [43, 46, 49]) kit.shell.quad(lamp(-9, up), lamp(9, up), lamp(9, up + 2), lamp(-9, up + 2), ground, face(-l, -w, 0.4));
      }
  }

  { // KGM Centre, the swimming hall of the 1956 Olympics: its long walls lean out, and it's glass at both ends.
    const [ce, cn] = [-319, -455];
    const way = [-0.567, 0.824]; // along it
    const [x, z] = place(ce, cn);
    flat(kit.stone, pairs(OUTLINES.kgm), 8);
    walls(kit.glass, pairs(OUTLINES.kgm), 0, 5.5);
    walls(kit.shell, pairs(OUTLINES.kgm), 5.5, 8);
    kit.glass.block([x, z], [way[0], -way[1]], [0.036, 0.074, ground], [0.06, 0.076, ground + 0.021], ground);
    kit.field.block([x, z], [way[0], -way[1]], [0.06, 0.077, ground + 0.021], [0.063, 0.079, ground + 0.0225], ground);
  }
  { // The National Tennis Centre: indoor courts, with more on its roof.
    const ring = pairs(OUTLINES.ntc);
    walls(kit.glass, ring, 0, 7);
    walls(kit.shell, ring, 7, 9.5);
    flat(kit.stone, ring, 9.5);
    const at = frame(46, -338, -8);
    for (let i = -3; i <= 4; i++) kit.shell.beam(spot(...at(i * 17 - 8, -24), 9.8), spot(...at(i * 17 - 8, 24), 9.8), 0.0012, 0.001, ground);
  }
  for (const [high, outline] of OTHERS) {
    const ring = pairs(outline);
    walls(kit.glass, ring, 0, high * 0.42);
    walls(kit.stone, ring, high * 0.42, high);
    flat(kit.stone, ring, high);
  }

  // ---- Ovals and pitches
  for (const outline of OVALS) {
    const ring = pairs(outline);
    const [ce, cn] = ring.reduce((sum, p) => [sum[0] + p[0] / ring.length, sum[1] + p[1] / ring.length], [0, 0]);
    flat(kit.field, ring, 0.4);
    line(ring.map((p) => [ce + (p[0] - ce) * 0.95, cn + (p[1] - cn) * 0.95] as P), 0.9, 0.7, true);
    line(([[-25, -25], [25, -25], [25, 25], [-25, 25]] as P[]).map(([a, b]) => [ce + a, cn + b] as P), 0.8, 0.7, true);
    line(Array.from({ length: 20 }, (_, i) => [ce + 5 * Math.cos((i / 20) * 2 * Math.PI), cn + 5 * Math.sin((i / 20) * 2 * Math.PI)] as P), 0.6, 0.7, true);
  }
  for (const outline of PITCHES) {
    flat(kit.field, pairs(outline), 0.4);
    line(pairs(outline), 0.8, 0.7, true);
  }

  // ---- Footbridges
  for (const { bridge, walk } of walks) {
    const { length, wide } = bridge;
    bridge.build(kit.stone, () => ground, 0.0013, 0.03, undefined, walk.every === Infinity ? [0.004, length - 0.004] : Array.from({ length: Math.floor(length / (walk.every / 1000)) }, (_, i, all = Math.floor(length / (walk.every / 1000))) => ((i + 1) / (all + 1)) * length));
    const side = (s: number, w: number, up: number): Vec => {
      const { x, z, dx, dz } = bridge.along(s);
      return [x - dz * wide * 0.5 * w, bridge.deck(s) + up, z + dx * wide * 0.5 * w];
    };
    const steps = Math.max(6, Math.round(length / 0.012));
    for (let i = 0; i < steps; i++) {
      const [s, t] = [i, i + 1].map((k) => (k / steps) * length);
      for (const w of [-1, 1]) {
        kit.shell.quad(side(s, w, -0.0013), side(t, w, -0.0013), side(t, w, 0.0013), side(s, w, 0.0013), ground, [side(s, w, 0)[0] - side(s, 0, 0)[0], 0, side(s, w, 0)[2] - side(s, 0, 0)[2]]);
        if (walk.style === "arch") {
          // Springing from the banks at each side, and just under the deck in the middle.
          const under = (k: number) => -0.0015 - (bridge.deck(k) - ground - 0.0025) * ((2 * k) / length - 1) ** 2;
          kit.shell.beam(side(s, w * 0.8, under(s)), side(t, w * 0.8, under(t)), 0.0009, 0.0012, ground);
          if (i % 2) kit.shell.beam(side(s, w * 0.8, under(s)), side(s, w * 0.8, -0.001), 0.0004, 0.0004, ground);
        }
      }
      if (walk.style === "frames" && s > length * 0.42 && t < length * 0.72 && i % 1 === 0) {
        // Leaning steel tubes down one side of the middle, joined along their tops.
        const [a, b, top, next] = [side(s, 0.25, 0), side(t, 0.25, 0), side((s + t) / 2, 0.25, 0.0062), side((s + t) / 2 + (t - s), 0.25, 0.0062)];
        kit.shell.beam(a, top, 0.0006, 0.0006, ground);
        kit.shell.beam(b, top, 0.0006, 0.0006, ground);
        kit.shell.beam(top, next, 0.0007, 0.0007, ground);
      }
    }
  }
}
