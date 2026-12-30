import { BOWL, CENOTAPH, HAMER, hamerHall, musicBowl, SHRINE, shrine, ST_PATRICKS, stPatricks } from "./melbourne";
import { ARTS_CENTRE, artsCentre, Bridge, dress, FINISH_HALF, finishLine, HARBOUR, harbourBridge, inMcg, type Kit, KNOWN, MASTS, MCG, mcg, OPERA, operaHouse, Solid, triangles, type Vec } from "./structures3d";
import { inPrecinct, PRECINCT, precinct, walkways } from "./precinct";

/**
 * Draws a piece of country in 3D: a grey block of ground with contours, water, streets and buildings, and a run over it.
 * Plain WebGL 2, as one kind of scene doesn't need a library. Distances are in km: x east, y up, z south, from the middle.
 */

export type Scene = {
  id: string;
  km: number;
  kind: "trail" | "town";
  bounds: [number, number, number, number]; // south, west, north, east
  cols: number;
  rows: number;
  low: number; // metres above the sea at the lowest point
  heights: string; // base64, two bytes each: decimetres above `low`, north first
  points: [number, number, number, number, number | null, number | null, number][]; // lat, lng, metres, seconds, height, heart rate, climbed
  areas: string[][]; // water, as encoded rings
  rivers: string[];
  streams: string[];
  names: { name: string; lat: number; lng: number; ele: number | null; kind: "peak" | "place" | "street" | "bridge" | "landmark" | "beach"; tall?: number }[];
  roads?: [number, string][]; // 0 main, 1 street, 2 path
  rails?: string[];
  // Outline and height in metres, and how high up it starts if not on the ground. From a survey, also its roof (1 sloping,
  // 2 pointed) and how it looks (see BLOCK_FS; 99 for the parts that are gold).
  buildings?: [string, number, number?, number?, number?][];
  survey?: string; // whose
  bridges?: [string, number, string][]; // line, width in metres and how it's built
  over?: [number, number, number][]; // first point, last point and the bridge they're on
  landmarks?: string[];
};

export type Colours = { ground: RGB; low: RGB; high: RGB; ink: RGB; water: RGB; road: RGB; building: RGB; trace: RGB; green: RGB; snow: RGB };
export type RGB = [number, number, number]; // 0 to 1
/** A landmark at the finish, and how to look at it: from which way, how closely, and at what height over the ground. */
export type Finale = {
  at: Vec;
  km: number;
  yaw: number;
  pitch: number;
  up: number;
  runMs?: number; // how long the run takes, if not as long as any other
  nearMs?: number; // how long before the end it starts going in to it, and how long after it takes to settle
  settleMs?: number;
  approach?: { metres: number; yaw: number; pitch: number; km: number; lateMs: number }; // flying the last of the course behind the runner, and getting there this long after them
  turn?: number; // then turning this far round it and back, rather than round and round
  line?: readonly [number, number]; // the way across the finish line (east, south), where GPS among tall buildings has it askew
};
export type View = { yaw: number; pitch: number; distance: number; target: [number, number, number]; metres: number; rise: number };

const FIELD = (34 * Math.PI) / 180; // of view, up and down
export const TALLER = 3.2; // mountains, which look flat from the air on a small screen
// Metres above the sea: trees and grass thin out over the first two, and snow takes over from rock across the others.
const GREEN_TO = [1780, 1900];
const SNOW_FROM = [1920, 2030];
const TEXTURE = 2048;
const FINALE_KM = 0.35; // a run ending this near a landmark ends on a close look at it

/** Google encoded polyline -> [lat, lng] pairs. */
export function decodeLine(line: string): [number, number][] {
  const out: [number, number][] = [];
  const at = [0, 0];
  let [i, axis] = [0, 0];
  while (i < line.length) {
    let [shift, result, b] = [0, 0, 0];
    do {
      b = line.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    at[axis] += result & 1 ? ~(result >> 1) : result >> 1;
    if (axis) out.push([at[0] / 1e5, at[1] / 1e5]);
    axis ^= 1;
  }
  return out;
}

const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec): Vec => {
  const n = Math.hypot(...a) || 1;
  return [a[0] / n, a[1] / n, a[2] / n];
};
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const LIGHT = `
const vec3 SUN = vec3(-0.52, 0.62, -0.58);
float lit(vec3 n) { return clamp(dot(normalize(n), normalize(SUN)) * 0.72 + 0.34, 0.0, 1.0); }
`;

const GROUND_VS = `#version 300 es
in vec3 at; in vec3 normal; uniform mat4 see; uniform vec2 size; uniform float rise;
out vec3 n; out vec2 uv; out float h; out float far;
void main() { vec3 p = vec3(at.x, at.y > 0.0 ? at.y * rise : at.y, at.z); n = vec3(normal.x * rise, normal.y, normal.z * rise); uv = at.xz / size + 0.5; h = at.y; gl_Position = see * vec4(p, 1.0); far = gl_Position.w; }`;
const GROUND_FS = `#version 300 es
precision highp float;
in vec3 n; in vec2 uv; in float h; in float far; out vec4 colour;
uniform vec3 ground, low, high, ink, water, road, green, snow; uniform vec2 greenTo, snowFrom; uniform float wild, top, step, side, fogFrom, fogTo; uniform sampler2D drape;
${LIGHT}
float line(float v) { float d = fwidth(v); float edge = abs(fract(v - 0.5) - 0.5) / max(d, 1e-5); return (1.0 - smoothstep(0.55, 1.35, edge)) * (1.0 - smoothstep(0.3, 0.7, d)); }
void main() {
  vec3 c;
  if (side > 0.5) { c = mix(ground, low, 0.55 + 0.25 * lit(n)); }
  else {
    float l = lit(n);
    c = mix(low, high, l * 0.86 + 0.14 * clamp(h / top, 0.0, 1.0));
    if (wild > 0.5) {
      // Steep faces shed their snow, and are too bare for grass.
      float steep = 1.0 - normalize(n).y;
      float up = h - (snowFrom.y - snowFrom.x) * 1.6 * smoothstep(0.25, 0.6, steep);
      c = mix(green * (0.42 + 0.95 * l), c, smoothstep(greenTo.x, greenTo.y, h));
      c = mix(c, snow * (0.5 + 0.56 * l), smoothstep(snowFrom.x, snowFrom.y, up));
    }
    if (step > 0.0) { c = mix(c, ink, 0.1 * line(h / step)); c = mix(c, ink, 0.2 * line(h / (step * 5.0))); }
    vec4 d = texture(drape, uv);
    c = mix(c, road, d.g * 0.9);
    c = mix(c, water * (0.72 + 0.4 * l), d.r);
  }
  colour = vec4(mix(c, ground, smoothstep(fogFrom, fogTo, far)), 1.0);
}`;
const GOLD = 99;
const BLOCK_VS = `#version 300 es
in vec3 at; in vec3 normal; in float above; in float look; uniform mat4 see; uniform float rise; uniform vec4 grow; out vec3 n; out float far; out float high; out vec2 flat_; flat out float front;
void main() { n = normal; front = look; high = above; flat_ = at.xz; vec3 p = (vec3(at.x, (at.y - above) + above * rise, at.z) - grow.xyz) * grow.w; p += grow.xyz; gl_Position = see * vec4(p, 1.0); far = gl_Position.w; }`;
const BLOCK_FS = `#version 300 es
precision highp float; in vec3 n; in float far; in float high; in vec2 flat_; flat in float front; out vec4 colour; uniform vec3 ground, building; uniform float city; uniform float fogFrom, fogTo, soft;
${LIGHT}
// A line every so often, gone before they'd be too fine to draw.
float rows(float v) { float d = fwidth(v); return (1.0 - smoothstep(0.1, 0.1 + d, abs(fract(v) - 0.5))) * (1.0 - smoothstep(0.18, 0.5, d)); }
// Light and dark by turns, and the average of them from far off.
float wave(float v) { return mix(smoothstep(0.35, 0.65, abs(fract(v) - 0.5) * 2.0), 0.5, smoothstep(0.25, 0.6, fwidth(v))); }
const vec3 FILL = vec3(0.83, 0.1, 0.35);
void main() { float walls = city * (0.24 * clamp(dot(normalize(n), normalize(FILL)), 0.0, 1.0)); float up = mix(1.0, mix(0.78, 1.16, smoothstep(0.0, 0.19, high)), city);
  if (city > 0.5 && abs(n.y) < 0.5) {
    float along = dot(flat_, normalize(vec2(-n.z, n.x))) * 1000.0; float m = high * 1000.0;
    int kind = front < 0.5 ? 0 : int(front - 0.5) % 4;
    if (kind == 0) up *= 1.0 - 0.13 * rows(m / 4.0) - 0.12 * rows(m / 15.0) - 0.15 * rows(along / 7.5); // a grid
    else if (kind == 1) up *= 1.0 - 0.17 * wave(along / 3.6) - 0.1 * rows(m / 24.0); // ribs
    else if (kind == 2) up *= (0.86 + 0.0011 * m) * (1.0 - 0.2 * rows(m / 12.0) - 0.1 * rows(along / 9.0)); // glass
    else up *= 1.0 - 0.18 * wave(m / 3.9) - 0.08 * rows(along / 12.0); // bands
  }
  if (front > 0.5) up *= mix(int(front - 0.5) % 4 == 2 ? 0.5 : 0.66, 1.14, floor((front - 0.5) / 4.0) / 9.0);
  colour = vec4(mix(building * up * (walls + mix(0.42 + 0.62 * lit(n), 0.64 + 0.38 * lit(n), soft)), ground, smoothstep(fogFrom, fogTo, far)), 1.0); }`;
const RUN_VS = `#version 300 es
in vec3 was; in vec3 at; in vec3 next; in float side; in float m; uniform mat4 see; uniform vec2 screen; uniform float wide, rise, lift, nearer; out float along; out float across;
vec4 put(vec3 p) { return see * vec4(p.x, p.y * rise + lift, p.z, 1.0); }
void main() {
  vec4 a = put(was), p = put(at), b = put(next); vec2 s = screen;
  vec2 way = b.xy / max(b.w, 1e-4) * s - a.xy / max(a.w, 1e-4) * s; way = length(way) < 1e-4 ? vec2(1.0, 0.0) : normalize(way);
  p.xy += vec2(-way.y, way.x) * side * wide / s * p.w; p.z -= nearer * p.w; gl_Position = p; along = m; across = side;
}`;
const RUN_FS = `#version 300 es
precision highp float; in float along; in float across; out vec4 colour; uniform vec3 paint; uniform float from, to, strength;
void main() { if (along < from || along > to) discard; colour = vec4(paint, strength * (1.0 - smoothstep(0.75, 1.0, abs(across)))); }`;

/** Landmarks that races finish at, and how that's filmed. */
const ENDS: [string, { lat: number; lng: number }, Omit<Finale, "at"> & { off: [number, number] }][] = [
  ["opera-house", OPERA, { off: [-20, -60], km: 0.135, yaw: 0, pitch: 0.13, up: 0.03, runMs: 36_000, settleMs: 4000, turn: 0.624, line: [83, 20], approach: { metres: 1450, yaw: 0, pitch: 0.36, km: 0.42, lateMs: 3800 } }], // down Macquarie Street to the foot of its steps, then round until the Harbour Bridge is behind it
  ["mcg", MCG, { off: [0, 0], km: 0.285, yaw: 0.95, pitch: 0.35, up: 0.17, nearMs: 7500, settleMs: 3400, turn: 0.5 }], // over the near stand, with the city behind the far one
];
/** How a run ending here is filmed, if it's at one of them. */
export function endAt(lat: number, lng: number): Omit<Finale, "at"> | null {
  const end = ENDS.find(([, at, { off }]) => Math.hypot((lat - at.lat) * 111.195 - off[1] / 1000, (lng - at.lng) * 111.195 * Math.cos((lat * Math.PI) / 180) - off[0] / 1000) < FINALE_KM);
  return end ? end[2] : null;
}

export class World {
  readonly size: [number, number]; // km, east and south
  readonly centre: Vec; // of the course
  readonly reach: number; // km from there to its furthest point
  readonly lift: number;
  readonly up: number; // how much buildings are stretched
  readonly finale: Finale | null;
  readonly track: Vec[]; // the run, over the ground and its bridges
  private gl: WebGL2RenderingContext;
  private grid: Float32Array; // heights in world units
  private see = new Float32Array(16);
  private eye: Vec = [0, 1, 1];
  private programs: Record<"ground" | "block" | "run", { program: WebGLProgram; at: (name: string) => WebGLUniformLocation | null }>;
  private meshes: Record<string, { vao: WebGLVertexArrayObject; count: number; elements: boolean }> = {};
  private top: number;
  private tall: number; // how much heights are stretched
  private kx: number;
  private scale = 1;
  private home: readonly [number, number] = [0, 1]; // the way the run was going at its end

  constructor(private canvas: HTMLCanvasElement, private scene: Scene, private colours: Colours, race = false) {
    const gl = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error("No WebGL 2");
    this.gl = gl;
    const [south, west, north, east] = scene.bounds;
    this.kx = Math.cos((((south + north) / 2) * Math.PI) / 180);
    this.size = [(east - west) * 111.195 * this.kx, (north - south) * 111.195];
    this.tall = scene.kind === "trail" ? TALLER : 0.6; // a town's ground, seen from space, is mostly its trees
    const bytes = Uint8Array.from(atob(scene.heights), (c) => c.charCodeAt(0));
    this.grid = Float32Array.from(new Uint16Array(bytes.buffer), (v) => (v / 10_000) * this.tall);
    this.top = this.grid.reduce((a, b) => Math.max(a, b), 1e-3);
    this.level();
    const track = scene.points.map((p) => this.place(p[0], p[1]));
    const [xs, zs] = [track.map((p) => p[0]), track.map((p) => p[2])];
    const mid = (v: number[]) => (v.reduce((a, b) => Math.min(a, b)) + v.reduce((a, b) => Math.max(a, b))) / 2;
    const [cx, cz] = [mid(xs), mid(zs)];
    this.centre = [cx, this.height(cx, cz), cz];
    this.reach = track.reduce((far, p) => Math.max(far, Math.hypot(p[0] - cx, p[2] - cz)), 0.1);
    this.lift = scene.kind === "trail" ? this.reach * 0.006 : Math.min(0.0025, this.reach * 0.004); // on a town's streets and decks, not over them
    // A small town's houses are stretched a little. A city, with landmarks to stand beside, is as it is.
    this.up = this.reach > 2.5 ? 1.1 : 1.5;
    const last = track[track.length - 1];
    const ends = ENDS.flatMap(([id, { lat, lng }, how]) => {
      if (!scene.landmarks?.includes(id)) return [];
      const [x, y, z] = this.place(lat, lng);
      return [{ ...how, at: [x + how.off[0] / 1000, y, z - how.off[1] / 1000] as Vec }];
    });
    this.finale = ends.find(({ at }) => Math.hypot(at[0] - last[0], at[2] - last[2]) < FINALE_KM) ?? null;
    this.programs = { ground: this.program(GROUND_VS, GROUND_FS), block: this.program(BLOCK_VS, BLOCK_FS), run: this.program(RUN_VS, RUN_FS) };
    this.buildGround();
    if (scene.buildings?.length) this.buildBlocks();
    this.track = scene.landmarks?.includes("mcg") ? this.indoors(track) : track;
    if (scene.bridges?.length || scene.landmarks?.length) this.buildBridges();
    if (race) this.buildFinish();
    this.buildRun(this.track);
    this.buildDrape();
  }

  /** Where a point on the map is, on the ground. */
  place(lat: number, lng: number): Vec {
    const [south, west, north, east] = this.scene.bounds;
    const x = (lng - (west + east) / 2) * 111.195 * this.kx;
    const z = ((south + north) / 2 - lat) * 111.195;
    return [x, this.height(x, z), z];
  }

  height(x: number, z: number) {
    const { cols, rows } = this.scene;
    const u = Math.min(cols - 1.001, Math.max(0, (x / this.size[0] + 0.5) * (cols - 1)));
    const v = Math.min(rows - 1.001, Math.max(0, (z / this.size[1] + 0.5) * (rows - 1)));
    const [i, j] = [Math.floor(u), Math.floor(v)];
    const [fu, fv] = [u - i, v - j];
    const g = this.grid;
    return (g[j * cols + i] * (1 - fu) + g[j * cols + i + 1] * fu) * (1 - fv) + (g[(j + 1) * cols + i] * (1 - fu) + g[(j + 1) * cols + i + 1] * fu) * fv;
  }

  /** East and north of a landmark, in metres. */
  private from({ lat, lng }: { lat: number; lng: number }, x: number, z: number): [number, number] {
    const at = this.place(lat, lng);
    return [(x - at[0]) * 1000, (at[2] - z) * 1000];
  }

  /** A stadium stands on flat ground, which from space is a hill the height of its roof. */
  private level() {
    if (!this.scene.landmarks?.includes("mcg")) return;
    const { cols, rows } = this.scene;
    const [dx, dz] = [this.size[0] / (cols - 1), this.size[1] / (rows - 1)];
    const [cx, y, cz] = this.place(MCG.lat, MCG.lng);
    // So does the rest of its precinct, near enough. The land comes back to its own height over the next few hundred metres.
    const [west, south, east, north] = PRECINCT.map((v) => v / 1000);
    const margin = Math.max(dx, dz);
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < cols; i++) {
        const [e, n] = [-this.size[0] / 2 + i * dx - cx, cz - (-this.size[1] / 2 + j * dz)];
        const off = Math.hypot(Math.max(0, west - margin - e, e - east - margin), Math.max(0, south - margin - n, n - north - margin));
        const t = Math.min(1, off / 0.35);
        this.grid[j * cols + i] = y + (this.grid[j * cols + i] - y) * t * t * (3 - 2 * t);
      }
  }

  /** GPS cuts corners between high stands: a lap of the oval is drawn as the curve it was, through what was recorded. */
  private indoors(track: Vec[]): Vec[] {
    const within = track.map((p) => !!inMcg(...this.from(MCG, p[0], p[2])));
    return track.map((p, i) => {
      if (!within[i]) return p;
      const n = Math.min(4, i, track.length - 1 - i);
      const [out, all] = [[0, 0, 0], (n + 1) ** 2];
      for (let k = -n; k <= n; k++) track[i + k].forEach((v, axis) => (out[axis] += (v * (n + 1 - Math.abs(k))) / all));
      return out as Vec;
    });
  }

  /** Whether an ordinary building stands where a landmark is drawn. */
  private taken(x: number, z: number) {
    const marks = this.scene.landmarks ?? [];
    if (marks.includes("mcg") && (inMcg(...this.from(MCG, x, z)) || inPrecinct(...this.from(MCG, x, z)))) return true;
    if (marks.includes("opera-house")) {
      const [e, n] = this.from(OPERA, x, z);
      if (e > -75 && e < 70 && n > -130 && n < 60) return true;
    }
    for (const [mark, place, away] of [["hamer-hall", HAMER, 42], ["music-bowl", BOWL, 45], ["shrine", SHRINE, 60], ["st-patricks", ST_PATRICKS, 45]] as const) if (marks.includes(mark) && Math.hypot(...this.from(place, x, z)) < away) return true;
    if (marks.includes("shrine")) {
      const [e, n] = this.from(SHRINE, x, z);
      if (Math.hypot(e - CENOTAPH[0], n - CENOTAPH[1]) < 9) return true;
    }
    if (marks.includes("harbour-bridge")) {
      const [e, n] = this.from(HARBOUR, x, z).map(Math.abs);
      if (e < 185 && n < 290) return true;
    }
    return false;
  }

  private program(vs: string, fs: string) {
    const gl = this.gl;
    const program = gl.createProgram()!;
    for (const [kind, text] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, text);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? "Shader");
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? "Program");
    const known = new Map<string, WebGLUniformLocation | null>();
    return {
      program,
      at: (name: string) => {
        if (!known.has(name)) known.set(name, gl.getUniformLocation(program, name));
        return known.get(name)!;
      },
    };
  }

  /** `parts`: each input's name and how many numbers it takes, in the order they're packed. */
  private mesh(name: string, program: WebGLProgram, data: Float32Array, parts: [string, number][], elements?: Uint32Array) {
    const gl = this.gl;
    const vao = gl.createVertexArray()!;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    const stride = parts.reduce((sum, [, n]) => sum + n, 0);
    let from = 0;
    for (const [input, n] of parts) {
      const at = gl.getAttribLocation(program, input);
      if (at >= 0) {
        gl.enableVertexAttribArray(at);
        gl.vertexAttribPointer(at, n, gl.FLOAT, false, stride * 4, from * 4);
      }
      from += n;
    }
    if (elements) {
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, elements, gl.STATIC_DRAW);
    }
    gl.bindVertexArray(null);
    this.meshes[name] = { vao, count: elements ? elements.length : data.length / stride, elements: !!elements };
  }

  private buildGround() {
    const { cols, rows } = this.scene;
    const [w, d] = this.size;
    const g = this.grid;
    const data = new Float32Array(cols * rows * 6);
    const [dx, dz] = [w / (cols - 1), d / (rows - 1)];
    for (let j = 0, o = 0; j < rows; j++)
      for (let i = 0; i < cols; i++, o += 6) {
        const [l, r] = [Math.max(0, i - 1), Math.min(cols - 1, i + 1)];
        const [u, b] = [Math.max(0, j - 1), Math.min(rows - 1, j + 1)];
        const sx = (g[j * cols + r] - g[j * cols + l]) / ((r - l) * dx);
        const sz = (g[b * cols + i] - g[u * cols + i]) / ((b - u) * dz);
        const n = 1 / Math.hypot(sx, 1, sz);
        data.set([-w / 2 + i * dx, g[j * cols + i], -d / 2 + j * dz, -sx * n, n, -sz * n], o);
      }
    const corners = new Uint32Array((cols - 1) * (rows - 1) * 6);
    for (let j = 0, o = 0; j < rows - 1; j++)
      for (let i = 0; i < cols - 1; i++, o += 6) {
        const a = j * cols + i;
        corners.set([a, a + cols, a + 1, a + 1, a + cols, a + cols + 1], o);
      }
    const inputs: [string, number][] = [["at", 3], ["normal", 3]];
    this.mesh("ground", this.programs.ground.program, data, inputs, corners);
    // The sides of the block, cut straight down.
    const foot = -Math.max(w, d) * 0.035;
    const wall: number[] = [];
    const edge = (list: [number, number][], n: Vec) => {
      for (let k = 0; k + 1 < list.length; k++) {
        const [p, q] = [list[k], list[k + 1]].map(([i, j]) => [-w / 2 + i * dx, g[j * cols + i], -d / 2 + j * dz] as Vec);
        for (const v of [p, q, [p[0], foot, p[2]] as Vec, q, [q[0], foot, q[2]] as Vec, [p[0], foot, p[2]] as Vec]) wall.push(...v, ...n);
      }
    };
    const across = Array.from({ length: cols }, (_, i) => i);
    const down = Array.from({ length: rows }, (_, j) => j);
    edge(across.map((i) => [i, 0]), [0, 0, -1]);
    edge(across.map((i) => [i, rows - 1]), [0, 0, 1]);
    edge(down.map((j) => [0, j]), [-1, 0, 0]);
    edge(down.map((j) => [cols - 1, j]), [1, 0, 0]);
    this.mesh("sides", this.programs.ground.program, new Float32Array(wall), inputs);
  }

  private buildBlocks() {
    const out: number[] = [];
    const bright = new Solid(); // masts, and the parts that stand out
    const high = (m: number) => (m ? (m / 1000) * this.up + 0.002 : 0); // over its foot
    for (const [outline, metres, up = 0, roof = 0, look = 0] of this.scene.buildings!) {
      const ring = decodeLine(outline).slice(0, -1).map(([lat, lng]) => this.place(lat, lng));
      if (ring.length < 3) continue;
      if (ring.some((p) => Math.abs(p[0]) > this.size[0] / 2 || Math.abs(p[2]) > this.size[1] / 2)) continue; // hanging over the edge
      const [mx, mz] = [0, 2].map((axis) => ring.reduce((sum, p) => sum + p[axis], 0) / ring.length);
      if (this.taken(mx, mz)) continue;
      if ((metres > 100 || up >= ARTS_CENTRE.over) && Math.hypot(...this.from(ARTS_CENTRE, mx, mz)) < 25) continue;
      const foot = ring.reduce((low, p) => Math.min(low, p[1]), Infinity) - 0.002;
      const gold = look === GOLD;
      const flat = ring.map((p) => [p[0], p[2]] as [number, number]);
      const area = flat.reduce((sum, [x, y], i) => sum + x * flat[(i + 1) % flat.length][1] - flat[(i + 1) % flat.length][0] * y, 0);
      const put = (v: number[], y: number, n: Vec) => {
        const corner = [v[0], foot + y, v[1], ...n, y];
        if (gold) bright.out.push(...corner);
        else out.push(...corner, look);
      };
      // Straight up, or drawn in: to a point, over a dome if it's round, or to a ridge.
      const steps: [number, number][] = !roof ? [[1, 1]] : roof === 2 ? (ring.length > 14 && metres - up < 12 ? [[0.4, 0.9], [0.75, 0.62], [1, 0]] : [[1, 0]]) : [[1, 0.4]];
      let [from, share] = [high(up), 1];
      for (const [part, next] of steps) {
        const top = high(up + (metres - up) * part);
        const [low, over] = [share, next].map((k) => flat.map(([x, z]) => [mx + (x - mx) * k, mz + (z - mz) * k]));
        ring.forEach((_, i) => {
          const j = (i + 1) % ring.length;
          const [p, q] = [low[i], low[j]];
          const long = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
          const lean = share === next ? 0 : Math.min(1.5, (Math.sqrt(Math.abs(area)) * 0.5 * (share - next)) / Math.max(1e-6, top - from));
          const n = unit(area > 0 ? [(q[1] - p[1]) / long, lean, (p[0] - q[0]) / long] : [(p[1] - q[1]) / long, lean, (q[0] - p[0]) / long]);
          for (const [v, y] of [[over[i], top], [over[j], top], [p, from], [over[j], top], [q, from], [p, from]] as [number[], number][]) put(v, y, n);
        });
        if (next) for (const i of triangles(flat)) put(over[i], top, [0, 1, 0]);
        [from, share] = [top, next];
      }
    }
    for (const { lat, lng, at } of MASTS) {
      const [mx, y, mz] = this.place(lat, lng);
      if (Math.abs(mx) > this.size[0] / 2 || Math.abs(mz) > this.size[1] / 2) continue;
      for (const [e, n, low, tip] of at) {
        const [x, z] = [mx + e / 1000, mz - n / 1000];
        const between = (t: number) => y + high(low + (tip - low) * t);
        bright.beam([x, between(0), z], [x, between(0.45), z], 0.0022, 0.0022, y);
        bright.beam([x, between(0.45), z], [x, between(1), z], 0.0011, 0.0011, y);
      }
    }
    const spire = this.place(ARTS_CENTRE.lat, ARTS_CENTRE.lng);
    if (Math.abs(spire[0]) < this.size[0] / 2 && Math.abs(spire[2]) < this.size[1] / 2) artsCentre(bright, (east, north) => [spire[0] + east / 1000, spire[2] - north / 1000], spire[1]);
    if (bright.out.length) this.mesh("bright", this.programs.block.program, new Float32Array(bright.out), [["at", 3], ["normal", 3], ["above", 1]]);
    this.mesh("blocks", this.programs.block.program, new Float32Array(out), [["at", 3], ["normal", 3], ["above", 1], ["look", 1]]);
  }

  private buildBridges() {
    const { scene, reach } = this;
    const solid = new Solid();
    const kit: Kit = { shell: new Solid(), stone: new Solid(), glass: new Solid(), field: new Solid(), court: new Solid() };
    const ground = (x: number, z: number) => this.height(x, z);
    const inside = ([x, z]: [number, number]) => Math.abs(x) < this.size[0] / 2 && Math.abs(z) < this.size[1] / 2;
    const thin = Math.max(0.0022, reach * 0.0004);
    const harbour = scene.landmarks?.includes("harbour-bridge") ? this.place(HARBOUR.lat, HARBOUR.lng) : null;
    const all = (scene.bridges ?? []).map(([line, metres, how]) => {
      const flat = decodeLine(line).map(([lat, lng]) => this.place(lat, lng)).map((p) => [p[0], p[2]] as [number, number]);
      const long = new Bridge(flat, 0.01, [0, 0], 0, 1);
      return { flat, how, long, wide: Math.max(metres / 1000, reach * 0.0012) };
    });
    // Each road, railway and path over a great bridge is a bridge of its own on the map: the longest stands for all.
    const stands = new Map<number, number>();
    const known = new Map<number, (typeof KNOWN)[number]>();
    const join = (x: number, z: number, away: number, least: number): number | null => {
      const near = all.flatMap(({ long }, i) => (long.length > least && long.nearest(x, z).away < away ? [i] : []));
      if (!near.length) return null;
      const main = near.reduce((a, b) => (all[b].long.length > all[a].long.length ? b : a));
      near.forEach((i) => stands.set(i, main));
      // Down the middle of them all, not along one carriageway.
      const { line, off } = { line: all[main].flat, off: near.map((i) => all[i].long.nearest(x, z)).map((q, k) => ({ ...q, i: near[k] })) };
      const here = all[main].long.along(all[main].long.nearest(x, z).s);
      const sides = off.map(({ s, i }) => all[i].long.along(s)).map((p) => (p.x - here.x) * -here.dz + (p.z - here.z) * here.dx);
      const shift = (Math.min(...sides) + Math.max(...sides)) / 2;
      all[main].flat = line.map(([a, b]) => [a - here.dz * shift, b + here.dx * shift]);
      return main;
    };
    const main = harbour ? join(harbour[0], harbour[2], 0.05, 0.4) : null;
    for (const bridge of KNOWN) {
      const [x, , z] = this.place(bridge.lat, bridge.lng);
      const which = inside([x, z]) ? join(x, z, 0.03, bridge.least) : null;
      if (which === null) continue;
      known.set(which, bridge);
      const { flat } = all[which]; // from its western end, or its southern one if it runs north
      const [a, b] = [flat[0], flat[flat.length - 1]];
      if (Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]) * 0.3 ? a[0] > b[0] : a[1] < b[1]) all[which].flat = [...flat].reverse();
      if (bridge.past) {
        const line = all[which].flat;
        const on = ([x, z]: [number, number], [nx, nz]: [number, number]): [number, number] => {
          const long = Math.hypot(nx - x, nz - z) || 1;
          return [x + ((x - nx) / long) * bridge.past!, z + ((z - nz) / long) * bridge.past!];
        };
        all[which].flat = [on(line[0], line[1]), ...line, on(line[line.length - 1], line[line.length - 2])];
      }
    }
    const put = (mark: { lat: number; lng: number }) => {
      const at = this.place(mark.lat, mark.lng);
      return [(east: number, north: number) => [at[0] + east / 1000, at[2] - north / 1000] as [number, number], at[1]] as const;
    };
    const walks = scene.landmarks?.includes("mcg") ? walkways(...put(MCG)) : [];
    const built = all.map(({ flat, how, wide, long }, i) => {
      // One of the precinct's footbridges, which are drawn with it.
      const same = walks.find(({ bridge }) => [0.2, 0.5, 0.8].map((t) => long.along(long.length * t)).every((p) => bridge.nearest(p.x, p.z).away < 0.014));
      if (same) return same.bridge;
      if ((stands.has(i) && stands.get(i) !== i) || !flat.every(inside)) return null;
      const [start, stop] = [flat[0], flat[flat.length - 1]];
      if (long.length > 0.05 && Math.hypot(start[0] - stop[0], start[1] - stop[1]) < 0.004) return null; // the outline of a deck, not a way over it
      const ends = [flat[0], flat[flat.length - 1]].map(([x, z]) => ground(x, z)) as [number, number];
      const { length } = new Bridge(flat, wide, ends, 0, 1);
      const real = known.get(i);
      if (real) {
        const bridge = new Bridge(flat, Math.max(real.wide, reach * 0.0012), ends, real.clear, real.ramp);
        const tower = this.place(50.49178, 30.53953);
        bridge.spot = [tower[0], tower[2]];
        bridge.build(solid, ground, real.thick, real.every ?? 0.05, real.open, real.piers?.map((t) => t * length));
        real.dress?.(kit, bridge, thin, Math.min(...ends));
        return bridge;
      }
      const clear = i === main ? HARBOUR.deck : length < 0.06 ? 4 : length < 0.2 ? 6 : length < 0.6 ? 9 : 13;
      const bridge = new Bridge(flat, i === main ? HARBOUR.wide / 1000 : wide, ends, clear / 1000, Math.min(length * 0.35, 0.3));
      const mid = i === main && harbour ? bridge.nearest(harbour[0], harbour[2]).s : 0;
      bridge.build(solid, ground, i === main ? 0.003 : Math.min(0.002, clear / 2500), i === main ? Infinity : 0.045);
      if (i === main && harbour) harbourBridge(kit, bridge, mid, thin * 1.35, harbour[1]);
      else if (length > 0.15 && /arch|suspension|cable/.test(how)) dress(solid, bridge, how, thin, ends[0]);
      return bridge;
    });
    if (scene.landmarks?.includes("opera-house")) operaHouse(kit, ...put(OPERA));
    if (scene.landmarks?.includes("hamer-hall")) hamerHall(kit, ...put(HAMER));
    if (scene.landmarks?.includes("music-bowl")) musicBowl(kit, ...put(BOWL), ground);
    if (scene.landmarks?.includes("shrine")) shrine(kit, ...put(SHRINE), ground);
    if (scene.landmarks?.includes("st-patricks")) stPatricks(kit, ...put(ST_PATRICKS));
    if (scene.landmarks?.includes("mcg")) {
      mcg(kit, ...put(MCG));
      precinct(kit, ...put(MCG), walks);
    }

    // The run goes over the ones it went over, along the deck.
    const on = new Map<number, Bridge>();
    for (const [first, last, which] of scene.over ?? []) {
      const bridge = built[stands.get(which) ?? which];
      if (bridge) for (let i = first; i <= last; i++) on.set(i, bridge);
    }
    // GPS comes and goes beneath steel: a short gap on one bridge is still on it.
    const points = [...on.keys()].sort((a, b) => a - b);
    points.forEach((i, k) => {
      const next = points[k + 1];
      if (next - i > 1 && next - i < 16 && on.get(i) === on.get(next)) for (let j = i + 1; j < next; j++) on.set(j, on.get(i)!);
    });
    // Nor does it step off one while it's still over the deck.
    for (const [first, last, which] of scene.over ?? []) {
      const bridge = built[stands.get(which) ?? which];
      if (!bridge) continue;
      for (const [from, way] of [[first, -1], [last, 1]])
        for (let i = from + way; i >= 0 && i < this.track.length && !on.has(i); i += way) {
          const { s, away } = bridge.nearest(this.track[i][0], this.track[i][2]);
          if (away > bridge.wide / 2 + 0.008 || s <= 0 || s >= bridge.length) break;
          on.set(i, bridge);
        }
    }
    const flat = this.track.map((p) => p[1]);
    for (const [i, bridge] of on) {
      const { s, off } = bridge.nearest(this.track[i][0], this.track[i][2]);
      const { x, z, dx, dz } = bridge.along(s);
      const side = Math.max(-0.42, Math.min(0.42, off / bridge.wide)) * bridge.wide;
      this.track[i] = [x - dz * side, bridge.deck(s), z + dx * side];
    }
    // Off a high one the road comes down gently: a viaduct or a ramp of its own.
    for (const i of on.keys())
      for (const way of [-1, 1]) {
        if (on.has(i + way)) continue;
        const drop = this.track[i][1] - flat[i];
        const over = drop * 6;
        let [far, k] = [0, i + way];
        for (; drop > 0.003 && k >= 0 && k < this.track.length && !on.has(k); k += way) {
          far += Math.hypot(this.track[k][0] - this.track[k - way][0], this.track[k][2] - this.track[k - way][2]);
          if (far > over) break;
          const t = 1 - far / over;
          this.track[k][1] = Math.max(this.track[k][1], flat[k] + drop * t * t * (3 - 2 * t));
        }
      }
    const parts: [string, number][] = [["at", 3], ["normal", 3], ["above", 1]];
    if (solid.out.length) this.mesh("bridges", this.programs.block.program, new Float32Array(solid.out), parts);
    for (const [name, { out }] of Object.entries(kit)) if (out.length) this.mesh(name, this.programs.block.program, new Float32Array(out), parts);
  }

  /** An arch where a race ends. It's drawn larger the further off it's seen from (see draw). */
  /** Where the line ends as it's drawn, which over mountains is some way off the ground. */
  private finish(): Vec {
    const [x, y, z] = this.track[this.track.length - 1];
    return [x, y + (this.scene.kind === "trail" ? this.lift : 0), z];
  }

  private buildFinish() {
    const end = this.finish();
    this.home = this.finale?.line ?? this.wayHome();
    const kit = { shell: new Solid(), glass: new Solid() };
    finishLine(kit, end, this.home, end[1]);
    const parts: [string, number][] = [["at", 3], ["normal", 3], ["above", 1]];
    this.mesh("arch", this.programs.block.program, new Float32Array(kit.shell.out), parts);
    this.mesh("checks", this.programs.block.program, new Float32Array(kit.glass.out), parts);
  }

  /**
   * Which way the road goes at the finish, so that the arch stands square across it. GPS wanders over the last few metres,
   * and a watch is often stopped a few steps past the line. So it's the longest stretch up to the end that was run
   * straight, and if there's a street on the map there going much the same way, exactly the way that goes.
   */
  private wayHome(): [number, number] {
    const { track } = this;
    const end = track[track.length - 1];
    let way: [number, number] = [0, 1];
    for (const long of [0.03, 0.05, 0.08, 0.12, 0.18, 0.26]) {
      let k = track.length - 2;
      while (k > 0 && Math.hypot(end[0] - track[k][0], end[2] - track[k][2]) < long) k--;
      const part = track.slice(k);
      // The line that lies closest to all of it.
      const [mx, mz] = [0, 2].map((axis) => part.reduce((sum, p) => sum + p[axis], 0) / part.length);
      const [xx, zz, xz] = part.reduce(([a, b, c], p) => [a + (p[0] - mx) ** 2, b + (p[2] - mz) ** 2, c + (p[0] - mx) * (p[2] - mz)], [0, 0, 0]);
      const angle = 0.5 * Math.atan2(2 * xz, xx - zz);
      const on = Math.cos(angle) * (end[0] - part[0][0]) + Math.sin(angle) * (end[2] - part[0][2]) < 0 ? -1 : 1;
      const line: [number, number] = [Math.cos(angle) * on, Math.sin(angle) * on];
      const off = Math.max(...part.map((p) => Math.abs((p[0] - mx) * line[1] - (p[2] - mz) * line[0])));
      if (long > 0.03 && off > 0.0045) break; // it turned a corner before this
      way = line;
    }
    let least = 0.022;
    let street = way;
    for (const [, road] of this.scene.roads ?? []) {
      const line = decodeLine(road).map(([lat, lng]) => this.place(lat, lng));
      for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]];
        const [dx, dz] = [b[0] - a[0], b[2] - a[2]];
        const long = Math.hypot(dx, dz);
        if (long < 0.015) continue; // too short to say which way it goes
        const t = Math.min(1, Math.max(0, ((end[0] - a[0]) * dx + (end[2] - a[2]) * dz) / (long * long)));
        const away = Math.hypot(a[0] + dx * t - end[0], a[2] + dz * t - end[2]);
        const same = (dx * way[0] + dz * way[1]) / long;
        if (away < least && Math.abs(same) > Math.cos(0.45)) [least, street] = [away, [(dx / long) * Math.sign(same), (dz / long) * Math.sign(same)]];
      }
    }
    return street;
  }

  private buildRun(track: Vec[]) {
    const out: number[] = [];
    track.forEach((p, i) => {
      const [a, b] = [track[Math.max(0, i - 1)], track[Math.min(track.length - 1, i + 1)]];
      for (const side of [-1, 1]) out.push(...a, ...p, ...b, side, this.scene.points[i][2]);
    });
    this.mesh("run", this.programs.run.program, new Float32Array(out), [["was", 3], ["at", 3], ["next", 3], ["side", 1], ["m", 1]]);
  }

  /** Water in the red and streets in the green of a picture laid over the ground. */
  private buildDrape() {
    const gl = this.gl;
    const { scene } = this;
    const [south, west, north, east] = scene.bounds;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = Math.min(TEXTURE, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    const c = canvas.getContext("2d")!;
    const n = canvas.width;
    const trace = (path: Path2D, line: string) => decodeLine(line).forEach(([lat, lng], i) => path[i ? "lineTo" : "moveTo"](((lng - west) / (east - west)) * n, ((north - lat) / (north - south)) * n));
    c.fillStyle = "#000";
    c.fillRect(0, 0, n, n);
    c.lineJoin = c.lineCap = "round";
    const metre = n / (this.size[0] * 1000);
    const stroke = (lines: string[], wide: number, colour: string) => {
      const path = new Path2D();
      for (const line of lines) trace(path, line);
      c.strokeStyle = colour;
      c.lineWidth = wide;
      c.stroke(path);
    };
    for (const [kind, wide, strength] of [[2, 2.2, 95], [1, 6, 170], [0, 10, 230]]) stroke((scene.roads ?? []).filter(([k]) => k === kind).map(([, line]) => line), Math.max(1.6, wide * metre), `rgb(0 ${strength} 0)`);
    stroke(scene.rails ?? [], Math.max(1.4, 2 * metre), "rgb(0 120 0)");
    c.globalCompositeOperation = "source-over";
    stroke(scene.streams, 2.2, "rgb(150 0 0)");
    stroke(scene.rivers, Math.max(4, 12 * metre), "rgb(235 0 0)");
    c.fillStyle = "rgb(255 0 0)";
    for (const rings of scene.areas) {
      const path = new Path2D();
      for (const ring of rings) trace(path, ring);
      c.fill(path, "evenodd");
    }
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    for (const wrap of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, wrap, gl.CLAMP_TO_EDGE);
    const sharper = gl.getExtension("EXT_texture_filter_anisotropic");
    if (sharper) gl.texParameterf(gl.TEXTURE_2D, sharper.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(sharper.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
  }

  resize(width: number, height: number, scale: number) {
    this.scale = scale;
    const [w, h] = [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  /** How far back to stand for a circle this many km across to fill the picture. */
  standOff(radius: number) {
    const aspect = this.canvas.width / this.canvas.height;
    return radius / Math.tan(FIELD / 2) / Math.min(1, aspect);
  }

  private look(view: View) {
    const { yaw, pitch, distance, target } = view;
    const eye: Vec = [target[0] + Math.sin(yaw) * Math.cos(pitch) * distance, target[1] + Math.sin(pitch) * distance, target[2] + Math.cos(yaw) * Math.cos(pitch) * distance];
    const back = unit(minus(eye, target));
    const right = unit(cross([0, 1, 0], back));
    const up = cross(back, right);
    const f = 1 / Math.tan(FIELD / 2);
    const [near, far] = [distance * 0.04, distance * 6 + this.size[0]];
    const aspect = this.canvas.width / this.canvas.height;
    const rows = [right, up, back];
    const move = rows.map((r) => -dot(r, eye));
    for (let col = 0; col < 4; col++) {
      const v = col < 3 ? rows.map((r) => r[col]) : move;
      const o = col * 4;
      this.see[o] = (v[0] * f) / aspect;
      this.see[o + 1] = v[1] * f;
      this.see[o + 2] = (v[2] * (far + near)) / (near - far) + (col === 3 ? (2 * far * near) / (near - far) : 0);
      this.see[o + 3] = -v[2];
    }
    this.eye = eye;
  }

  draw(view: View) {
    const { gl, colours, programs } = this;
    this.look(view);
    const { width, height } = this.canvas;
    gl.viewport(0, 0, width, height);
    gl.clearColor(...colours.ground, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    const fog = [view.distance + this.size[0] * 0.35, view.distance + this.size[0] * 1.25];

    const ground = programs.ground;
    gl.useProgram(ground.program);
    gl.uniformMatrix4fv(ground.at("see"), false, this.see);
    gl.uniform2f(ground.at("size"), ...this.size);
    for (const name of ["ground", "low", "high", "ink", "water", "road", "green", "snow"] as const) gl.uniform3f(ground.at(name), ...colours[name]);
    gl.uniform1f(ground.at("rise"), Math.max(0.001, view.rise));
    gl.uniform1f(ground.at("top"), this.top);
    gl.uniform1f(ground.at("wild"), this.scene.kind === "trail" ? 1 : 0);
    const over = (metres: number) => ((metres - this.scene.low) / 1000) * this.tall;
    gl.uniform2f(ground.at("greenTo"), over(GREEN_TO[0]), over(GREEN_TO[1]));
    gl.uniform2f(ground.at("snowFrom"), over(SNOW_FROM[0]), over(SNOW_FROM[1]));
    gl.uniform1f(ground.at("step"), this.scene.kind === "trail" ? (view.distance > this.reach * 2.1 ? 0.1 : 0.05) * this.tall : 0); // every 100 m, or 50 close up
    gl.uniform1f(ground.at("fogFrom"), fog[0]);
    gl.uniform1f(ground.at("fogTo"), fog[1]);
    gl.uniform1f(ground.at("side"), 0);
    this.paint("ground", gl.TRIANGLES);
    gl.uniform1f(ground.at("side"), 1);
    this.paint("sides", gl.TRIANGLES);

    const town = this.scene.kind === "town";
    if (town || this.meshes.arch) {
      const block = programs.block;
      gl.useProgram(block.program);
      gl.uniformMatrix4fv(block.at("see"), false, this.see);
      gl.uniform3f(block.at("ground"), ...colours.ground);
      gl.uniform1f(block.at("rise"), Math.max(0.001, view.rise));
      gl.uniform1f(block.at("fogFrom"), fog[0]);
      gl.uniform1f(block.at("fogTo"), fog[1]);
      gl.uniform4f(block.at("grow"), 0, 0, 0, 1);
      const brighter = (t: number) => colours.building.map((v, i) => v + (colours.ink[i] - v) * t) as RGB;
      const dimmer = (t: number) => colours.low.map((v, i) => v + (colours.building[i] - v) * t) as RGB;
      for (const [name, colour] of [["blocks", colours.building], ["bridges", brighter(0.25)], ["bright", brighter(1)], ["shell", brighter(1)], ["stone", brighter(-0.15)], ["glass", dimmer(0.25)], ["field", dimmer(0.4)], ["court", colours.water.map((v, i) => v * 0.62 + colours.low[i] * 0.3) as RGB]] as const) {
        if (!this.meshes[name]) continue;
        gl.uniform3f(block.at("building"), ...colour);
        gl.uniform1f(block.at("city"), name === "blocks" && this.reach > 2.5 ? 1 : 0);
        gl.uniform1f(block.at("soft"), name === "shell" || name === "bright" ? 1 : 0); // white, so bright in the shade as well
        this.paint(name, gl.TRIANGLES);
      }
      // A finish arch is about as wide in the picture from anywhere, and its true size close up.
      const arch = this.meshes.arch;
      if (arch && view.rise > 0.97) {
        const inView = view.distance * Math.tan(FIELD / 2) * Math.min(1, width / height);
        const end = this.finish();
        gl.uniform4f(block.at("grow"), ...end, Math.min(this.finale ? 1.4 : Infinity, Math.max(1, (inView * 0.085) / FINISH_HALF)));
        if (!town) gl.disable(gl.DEPTH_TEST); // in the mountains it's a sign as well, seen over any hill
        gl.uniform1f(block.at("city"), 0);
        gl.uniform1f(block.at("soft"), 1);
        for (const [name, colour] of [["checks", dimmer(0.25)], ["arch", brighter(1)]] as const) {
          gl.uniform3f(block.at("building"), ...colour);
          this.paint(name, gl.TRIANGLES);
        }
        gl.enable(gl.DEPTH_TEST);
      }
    }

    const run = programs.run;
    gl.useProgram(run.program);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE);
    gl.depthMask(false);
    gl.uniformMatrix4fv(run.at("see"), false, this.see);
    gl.uniform2f(run.at("screen"), width / 2, height / 2);
    gl.uniform1f(run.at("rise"), Math.max(0.001, view.rise));
    gl.uniform1f(run.at("lift"), this.lift);
    gl.uniform1f(run.at("nearer"), 0.0004);
    const pass = (paint: RGB, wide: number, strength: number, from: number, to: number) => {
      gl.uniform3f(run.at("paint"), ...paint);
      gl.uniform1f(run.at("wide"), wide * this.scale);
      gl.uniform1f(run.at("strength"), strength);
      gl.uniform1f(run.at("from"), from);
      gl.uniform1f(run.at("to"), to);
      this.paint("run", gl.TRIANGLE_STRIP);
    };
    const end = this.scene.points[this.scene.points.length - 1][2] + 1;
    // Behind a hill or a building it still shows, faintly.
    gl.depthFunc(gl.GREATER);
    pass(colours.ink, 1.3, 0.16, view.metres, end);
    pass(colours.trace, 1.8, 0.38, -1, view.metres);
    gl.depthFunc(gl.LEQUAL);
    pass(colours.ground, 2.6, 0.45, view.metres, end);
    pass(colours.ink, 1.4, 0.6, view.metres, end);
    pass(colours.ground, 4, 0.7, -1, view.metres);
    pass(colours.trace, 2.6, 1, -1, view.metres);
    gl.depthMask(true);
  }

  private paint(name: string, how: number) {
    const { gl } = this;
    const mesh = this.meshes[name];
    gl.bindVertexArray(mesh.vao);
    if (mesh.elements) gl.drawElements(how, mesh.count, gl.UNSIGNED_INT, 0);
    else gl.drawArrays(how, 0, mesh.count);
    gl.bindVertexArray(null);
  }

  /** Where a place shows in the picture as last drawn, in CSS pixels, and whether a hill hides it. */
  project(p: Vec, rise: number, up = 0): { x: number; y: number; far: number; hidden: boolean } {
    const q: Vec = [p[0], p[1] * rise + up, p[2]];
    const m = this.see;
    const [x, y, , w] = [0, 1, 2, 3].map((r) => m[r] * q[0] + m[4 + r] * q[1] + m[8 + r] * q[2] + m[12 + r]);
    let hidden = w <= 0;
    for (let i = 1; i < 40 && !hidden; i++) {
      const t = i / 40;
      const at = [0, 1, 2].map((k) => q[k] + (this.eye[k] - q[k]) * t);
      if (Math.abs(at[0]) > this.size[0] / 2 || Math.abs(at[2]) > this.size[1] / 2) break;
      hidden = this.height(at[0], at[2]) * rise > at[1] + this.reach * 0.004;
    }
    return { x: ((x / w + 1) / 2) * (this.canvas.width / this.scale), y: ((1 - y / w) / 2) * (this.canvas.height / this.scale), far: w, hidden };
  }

  dispose() {
    this.gl.getExtension("WEBGL_lose_context")?.loseContext();
  }
}
