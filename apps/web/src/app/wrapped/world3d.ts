import { Bridge, dress, HARBOUR, harbourBridge, OPERA, operaHouse, Solid, type Vec } from "./structures3d";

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
  names: { name: string; lat: number; lng: number; ele: number | null; kind: "peak" | "place" | "street" | "bridge" | "landmark"; tall?: number }[];
  roads?: [number, string][]; // 0 main, 1 street, 2 path
  rails?: string[];
  buildings?: [string, number][]; // outline and height in metres
  bridges?: [string, number, string][]; // line, width in metres and how it's built
  over?: [number, number, number][]; // first point, last point and the bridge they're on
  landmarks?: string[];
};

export type Colours = { ground: RGB; low: RGB; high: RGB; ink: RGB; water: RGB; road: RGB; building: RGB; trace: RGB };
export type RGB = [number, number, number]; // 0 to 1
export type View = { yaw: number; pitch: number; distance: number; target: [number, number, number]; metres: number; rise: number };

const FIELD = (34 * Math.PI) / 180; // of view, up and down
const TEXTURE = 2048;
const STOREYS = 1.5; // buildings are drawn at least this much taller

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
uniform vec3 ground, low, high, ink, water, road; uniform float top, step, side, fogFrom, fogTo; uniform sampler2D drape;
${LIGHT}
float line(float v) { float d = fwidth(v); float edge = abs(fract(v - 0.5) - 0.5) / max(d, 1e-5); return (1.0 - smoothstep(0.55, 1.35, edge)) * (1.0 - smoothstep(0.3, 0.7, d)); }
void main() {
  vec3 c;
  if (side > 0.5) { c = mix(ground, low, 0.55 + 0.25 * lit(n)); }
  else {
    float l = lit(n);
    c = mix(low, high, l * 0.86 + 0.14 * clamp(h / top, 0.0, 1.0));
    if (step > 0.0) { c = mix(c, ink, 0.15 * line(h / step)); c = mix(c, ink, 0.3 * line(h / (step * 5.0))); }
    vec4 d = texture(drape, uv);
    c = mix(c, road, d.g * 0.9);
    c = mix(c, water * (0.72 + 0.4 * l), d.r);
  }
  colour = vec4(mix(c, ground, smoothstep(fogFrom, fogTo, far)), 1.0);
}`;
const BLOCK_VS = `#version 300 es
in vec3 at; in vec3 normal; in float above; uniform mat4 see; uniform float rise; out vec3 n; out float far;
void main() { n = normal; gl_Position = see * vec4(at.x, (at.y - above) + above * rise, at.z, 1.0); far = gl_Position.w; }`;
const BLOCK_FS = `#version 300 es
precision highp float; in vec3 n; in float far; out vec4 colour; uniform vec3 ground, building; uniform float fogFrom, fogTo;
${LIGHT}
void main() { colour = vec4(mix(building * (0.42 + 0.62 * lit(n)), ground, smoothstep(fogFrom, fogTo, far)), 1.0); }`;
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

export class World {
  readonly size: [number, number]; // km, east and south
  readonly centre: Vec; // of the course
  readonly reach: number; // km from there to its furthest point
  readonly lift: number;
  readonly up: number; // how much buildings and bridges are stretched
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

  constructor(private canvas: HTMLCanvasElement, private scene: Scene, private colours: Colours) {
    const gl = canvas.getContext("webgl2", { antialias: true, alpha: true, premultipliedAlpha: false, preserveDrawingBuffer: false });
    if (!gl) throw new Error("No WebGL 2");
    this.gl = gl;
    const [south, west, north, east] = scene.bounds;
    this.kx = Math.cos((((south + north) / 2) * Math.PI) / 180);
    this.size = [(east - west) * 111.195 * this.kx, (north - south) * 111.195];
    // Real mountains look flat from the air on a small screen, so they're stretched.
    this.tall = scene.kind === "trail" ? 2 : 0.6; // a town's ground, seen from space, is mostly its trees
    const bytes = Uint8Array.from(atob(scene.heights), (c) => c.charCodeAt(0));
    this.grid = Float32Array.from(new Uint16Array(bytes.buffer), (v) => (v / 10_000) * this.tall);
    this.top = this.grid.reduce((a, b) => Math.max(a, b), 1e-3);
    const track = scene.points.map((p) => this.place(p[0], p[1]));
    const [xs, zs] = [track.map((p) => p[0]), track.map((p) => p[2])];
    const mid = (v: number[]) => (v.reduce((a, b) => Math.min(a, b)) + v.reduce((a, b) => Math.max(a, b))) / 2;
    const [cx, cz] = [mid(xs), mid(zs)];
    this.centre = [cx, this.height(cx, cz), cz];
    this.reach = track.reduce((far, p) => Math.max(far, Math.hypot(p[0] - cx, p[2] - cz)), 0.1);
    this.lift = scene.kind === "trail" ? this.reach * 0.006 : Math.min(0.007, this.reach * 0.006); // on a town's streets and decks, not over them
    // Taller still from further off, or a city would be a floor plan.
    this.up = STOREYS * Math.min(1.7, Math.max(1, this.reach / 1.5));
    this.programs = { ground: this.program(GROUND_VS, GROUND_FS), block: this.program(BLOCK_VS, BLOCK_FS), run: this.program(RUN_VS, RUN_FS) };
    this.buildGround();
    if (scene.buildings?.length) this.buildBlocks();
    this.track = track;
    if (scene.bridges?.length || scene.landmarks?.length) this.buildBridges();
    this.buildRun(track);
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
    for (const [outline, metres] of this.scene.buildings!) {
      const ring = decodeLine(outline).slice(0, -1).map(([lat, lng]) => this.place(lat, lng));
      if (ring.length < 3) continue;
      if (ring.some((p) => Math.abs(p[0]) > this.size[0] / 2 || Math.abs(p[2]) > this.size[1] / 2)) continue; // hanging over the edge
      const foot = ring.reduce((low, p) => Math.min(low, p[1]), Infinity) - 0.002;
      const tall = (metres / 1000) * this.up + 0.002;
      const top = foot + tall;
      const flat = ring.map((p) => [p[0], p[2]] as [number, number]);
      const area = flat.reduce((sum, [x, y], i) => sum + x * flat[(i + 1) % flat.length][1] - flat[(i + 1) % flat.length][0] * y, 0);
      ring.forEach((p, i) => {
        const q = ring[(i + 1) % ring.length];
        const n = unit(area > 0 ? [q[2] - p[2], 0, p[0] - q[0]] : [p[2] - q[2], 0, q[0] - p[0]]);
        for (const [v, y, up] of [[p, top, tall], [q, top, tall], [p, foot, 0], [q, top, tall], [q, foot, 0], [p, foot, 0]] as [Vec, number, number][]) out.push(v[0], y, v[2], ...n, up);
      });
      for (const i of triangles(flat)) out.push(ring[i][0], top, ring[i][2], 0, 1, 0, tall);
    }
    this.mesh("blocks", this.programs.block.program, new Float32Array(out), [["at", 3], ["normal", 3], ["above", 1]]);
  }

  private buildBridges() {
    const { scene, reach, up } = this;
    const [solid, marks] = [new Solid(), new Solid()];
    const ground = (x: number, z: number) => this.height(x, z);
    const inside = ([x, z]: [number, number]) => Math.abs(x) < this.size[0] / 2 && Math.abs(z) < this.size[1] / 2;
    const thin = Math.max(0.0025, reach * 0.0022);
    const harbour = scene.landmarks?.includes("harbour-bridge") ? this.place(HARBOUR.lat, HARBOUR.lng) : null;
    const all = (scene.bridges ?? []).map(([line, metres, how]) => {
      const flat = decodeLine(line).map(([lat, lng]) => this.place(lat, lng)).map((p) => [p[0], p[2]] as [number, number]);
      return { flat, how, wide: Math.max(metres / 1000, reach * 0.003) };
    });
    // Each road, railway and path over the Harbour Bridge is a bridge of its own on the map: the longest stands for all.
    const near = harbour ? all.map((b) => new Bridge(b.flat, 0.01, [0, 0], 0, 1)).map((b) => (b.nearest(harbour[0], harbour[2]).away < 0.05 && b.length > 0.4 ? b.length : 0)) : [];
    const main = near.length && Math.max(...near) > 0 ? near.indexOf(Math.max(...near)) : -1;
    const built = all.map(({ flat, how, wide }, i) => {
      if ((near[i] && i !== main) || !flat.every(inside)) return null;
      const ends = [flat[0], flat[flat.length - 1]].map(([x, z]) => ground(x, z)) as [number, number];
      const long = new Bridge(flat, wide, ends, 0, 1).length;
      const clear = i === main ? HARBOUR.deck : long < 0.06 ? 4 : long < 0.2 ? 6 : long < 0.6 ? 11 : 15;
      const bridge = new Bridge(flat, i === main ? Math.max(HARBOUR.wide / 1000, reach * 0.006) : wide, ends, (clear / 1000) * up, Math.min(long * 0.35, 0.3));
      const thick = i === main ? thin * 1.4 : Math.min(thin * 1.2, (clear / 1000) * up * 0.4);
      const mid = i === main && harbour ? bridge.nearest(harbour[0], harbour[2]).s : 0;
      bridge.build(solid, ground, thick, Math.max(0.05, reach * 0.02), i === main ? [mid - HARBOUR.half / 1000, mid + HARBOUR.half / 1000] : undefined);
      if (i === main && harbour) harbourBridge(marks, bridge, mid, up, thin * 1.5, harbour[1]);
      else if (long > 0.15 && /arch|suspension|cable/.test(how)) dress(solid, bridge, how, up, thin, ends[0]);
      return bridge;
    });
    if (scene.landmarks?.includes("opera-house")) {
      const at = this.place(OPERA.lat, OPERA.lng);
      const big = Math.min(1.7, Math.max(1, reach / 4)); // or it would be a speck
      operaHouse(marks, (east, north) => [at[0] + (east / 1000) * big, at[2] - (north / 1000) * big], Math.max(up * 0.75, big), at[1]);
    }

    // The run goes over the ones it went over, along the deck.
    const on = new Map<number, Bridge>();
    for (const [first, last, which] of scene.over ?? []) {
      const bridge = built[near[which] ? main : which];
      if (bridge) for (let i = first; i <= last; i++) on.set(i, bridge);
    }
    // GPS comes and goes beneath steel: a short gap on one bridge is still on it.
    const points = [...on.keys()].sort((a, b) => a - b);
    points.forEach((i, k) => {
      const next = points[k + 1];
      if (next - i > 1 && next - i < 16 && on.get(i) === on.get(next)) for (let j = i + 1; j < next; j++) on.set(j, on.get(i)!);
    });
    for (const [i, bridge] of on) {
      const { s, off } = bridge.nearest(this.track[i][0], this.track[i][2]);
      const { x, z, dx, dz } = bridge.along(s);
      const side = Math.max(-0.42, Math.min(0.42, off / bridge.wide)) * bridge.wide;
      this.track[i] = [x - dz * side, bridge.deck(s), z + dx * side];
    }
    const parts: [string, number][] = [["at", 3], ["normal", 3], ["above", 1]];
    if (solid.out.length) this.mesh("bridges", this.programs.block.program, new Float32Array(solid.out), parts);
    if (marks.out.length) this.mesh("marks", this.programs.block.program, new Float32Array(marks.out), parts);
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
    for (const name of ["ground", "low", "high", "ink", "water", "road"] as const) gl.uniform3f(ground.at(name), ...colours[name]);
    gl.uniform1f(ground.at("rise"), Math.max(0.001, view.rise));
    gl.uniform1f(ground.at("top"), this.top);
    gl.uniform1f(ground.at("step"), this.scene.kind === "trail" ? (view.distance > this.reach * 2.1 ? 0.1 : 0.05) * this.tall : 0); // every 100 m, or 50 close up
    gl.uniform1f(ground.at("fogFrom"), fog[0]);
    gl.uniform1f(ground.at("fogTo"), fog[1]);
    gl.uniform1f(ground.at("side"), 0);
    this.paint("ground", gl.TRIANGLES);
    gl.uniform1f(ground.at("side"), 1);
    this.paint("sides", gl.TRIANGLES);

    if (this.scene.kind === "town") {
      const block = programs.block;
      gl.useProgram(block.program);
      gl.uniformMatrix4fv(block.at("see"), false, this.see);
      gl.uniform3f(block.at("ground"), ...colours.ground);
      gl.uniform1f(block.at("rise"), Math.max(0.001, view.rise));
      gl.uniform1f(block.at("fogFrom"), fog[0]);
      gl.uniform1f(block.at("fogTo"), fog[1]);
      const brighter = (t: number) => colours.building.map((v, i) => v + (colours.ink[i] - v) * t) as RGB;
      for (const [name, colour] of [["blocks", colours.building], ["bridges", brighter(0.25)], ["marks", brighter(1)]] as const) {
        if (!this.meshes[name]) continue;
        gl.uniform3f(block.at("building"), ...colour);
        this.paint(name, gl.TRIANGLES);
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
