"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Flag } from "./Flag";
import { usePrefersReducedMotion, type OnLeft } from "./fx";
import { fmtNumber, raceTitle } from "./format";
import { countryAt } from "./geo";
import { rampColor, routeColours, useTheme } from "./themes";
import type { CityRoutes, Place } from "./types";
import { LABEL_FONT, placeLabels, type MapLabel } from "./mapLabels";
import styles from "./wrapped.module.css";

type Pt = [number, number]; // x, y in metres from the city centre (y down)

const BEFORE_MS = 2600; // earlier years' routes, in grey with their name, before this year's start
const DRAW_MS = 4200; // painting on all the everyday runs
const TRACE_MS = 800; // each one, start to finish (many overlap)
const RACE_MS = 1300; // tracing each race on top
const HOLD_MS = 1800; // a look at the races, or at what's new, with their names
const FADE_MS = 1000; // before they turn as blue as the rest
/** All of the races' part, for this many of them. */
const racesMs = (races: number) => (races ? races * RACE_MS + HOLD_MS + FADE_MS : 0);
const NEW_PAUSE_MS = 500; // a beat once everything is drawn, then the new ground turns orange
const NEW_MS = 1400;
/** All of the new sections' part. */
const FRESH_MS = NEW_PAUSE_MS + NEW_MS + HOLD_MS + FADE_MS;
const HOT_AT = 14; // passes along the same street before it's at its brightest
const BEFORE_WIDTH = 2;
const HEAT_WIDTH = 3;
const RACE_WIDTH = 3;
const WIDER = 0.2; // the most a map is zoomed out to catch what's off its edges
const CATCH_M = 200; // of one run, for that to be worth doing
const SAMPLE_M = 100;
const PASS = 16; // brightness one pass adds to the (8-bit) heat layer

/** Google encoded polyline -> [lat, lng] pairs. */
function decodeLine(line: string): Pt[] {
  const out: Pt[] = [];
  const at = [0, 0];
  let i = 0;
  let axis = 0;
  while (i < line.length) {
    let shift = 0;
    let result = 0;
    let b: number;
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

/** "Routes run 2023–2025", or the one year. */
const beforeName = (since: number | null | undefined, year: number) =>
  !since ? "Routes from previous years" : `Routes run ${since}${since < year - 1 ? `–${year - 1}` : ""}`;

const lengthOf = (l: Pt[]) => l.reduce((s, p, i) => (i ? s + Math.hypot(p[0] - l[i - 1][0], p[1] - l[i - 1][1]) : 0), 0);

/** The span holding the middle `keep` of the running, so one far-flung run doesn't shrink the map. */
function span(samples: number[], keep: number): [number, number] {
  const s = [...samples].sort((a, b) => a - b);
  const cut = (1 - keep) / 2;
  return [s[Math.floor(cut * (s.length - 1))], s[Math.ceil((1 - cut) * (s.length - 1))]];
}

/** The whole extent, unless a few far-flung stretches would make everything else much smaller. */
function frame(samples: number[], keep: number): [number, number] {
  const main = span(samples, keep);
  const all = samples.reduce<[number, number]>(([lo, hi], v) => [Math.min(lo, v), Math.max(hi, v)], main);
  return all[1] - all[0] <= 1.3 * (main[1] - main[0]) ? all : main;
}

/**
 * How much smaller to draw a map, about the same middle, so that runs going off its edges are in view: 1 if there are
 * none that it helps, and no smaller than the limit. `room` is how far the edges are from the middle, in pixels.
 */
function wider(runs: Pt[][], middle: Pt, scale: number, room: [number, number, number, number]): number {
  const [left, top, right, bottom] = room;
  let to = 1;
  for (const run of runs) {
    // For each place on it, how small the map has to be for it to show.
    const caught = run
      .map(([x, y]) => [(x - middle[0]) * scale, (y - middle[1]) * scale])
      .map(([x, y]) => Math.min((x < 0 ? left : right) / Math.max(1e-6, Math.abs(x)), (y < 0 ? top : bottom) / Math.max(1e-6, Math.abs(y))))
      .filter((f) => f < 1 && f >= 1 - WIDER);
    if (caught.length * SAMPLE_M >= CATCH_M) to = caught.reduce((a, b) => Math.min(a, b), to);
  }
  return to;
}

type Water = { areas: Pt[][][]; rivers: Pt[][] } | null;

/** Lakes, sea and rivers, in the canvas's own text colour. */
function paintWater(canvas: HTMLCanvasElement, W: number, H: number, dpr: number, water: Water, px: (p: Pt) => Pt) {
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx || !water) return;
  ctx.fillStyle = ctx.strokeStyle = getComputedStyle(canvas).color;
  ctx.lineWidth = 1.5 * dpr;
  ctx.lineJoin = ctx.lineCap = "round";
  const shape = new Path2D();
  for (const ring of water.areas.flat()) {
    ring.forEach((p, i) => (i ? shape.lineTo(...px(p)) : shape.moveTo(...px(p))));
    shape.closePath();
  }
  ctx.fill(shape, "evenodd");
  const rivers = new Path2D();
  for (const l of water.rivers) l.forEach((p, i) => (i ? rivers.lineTo(...px(p)) : rivers.moveTo(...px(p))));
  ctx.stroke(rivers);
}

/** Earlier years' routes, all in one plain colour (the canvas's text colour). */
function paintBefore(canvas: HTMLCanvasElement, W: number, H: number, dpr: number, lines: Pt[][], px: (p: Pt) => Pt) {
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.strokeStyle = getComputedStyle(canvas).color;
  ctx.lineWidth = BEFORE_WIDTH * dpr;
  ctx.lineJoin = ctx.lineCap = "round";
  const path = new Path2D();
  for (const l of lines) l.forEach((p, i) => (i ? path.lineTo(...px(p)) : path.moveTo(...px(p))));
  ctx.stroke(path);
}

type Prepared = {
  newKm: number;
  before: Pt[][]; // routes from earlier years
  fresh: Pt[][]; // stretches never run before this year
  water: Water;
  centre: Pt | null; // the city centre
  along: Pt[][]; // each run and race again, as places evenly spaced
  runs: Pt[][][]; races: { name: string; lines: Pt[][] }[]; box: [number, number, number, number] };

function prepare(city: CityRoutes, place: Place): Prepared {
  const k = Math.cos((place.lat * Math.PI) / 180) * 111_195;
  const project = ([lat, lng]: Pt): Pt => [(lng - place.lng) * k, (place.lat - lat) * 111_195];
  const toXY = (line: string): Pt[] => decodeLine(line).map(project);
  const centre = city.water?.centre ? project(city.water.centre) : null;
  const runs: Pt[][][] = [];
  const races: Prepared["races"] = [];
  const xs: number[] = [];
  const ys: number[] = [];
  const raceXs: number[] = [];
  const raceYs: number[] = [];
  const along: Pt[][] = [];
  for (const route of city.routes) {
    const lines = route.lines.map(toXY);
    if (route.race) races.push({ name: raceTitle(route.race), lines });
    else runs.push(lines);
    const places: Pt[] = [];
    along.push(places);
    for (const l of lines) {
      // Simplified lines have uneven points: sample every ~100 m so distance counts, not detail.
      for (let i = 1; i < l.length; i++) {
        const n = Math.max(1, Math.round(Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]) / SAMPLE_M));
        for (let j = 0; j < n; j++) {
          const x = l[i - 1][0] + ((l[i][0] - l[i - 1][0]) * j) / n;
          const y = l[i - 1][1] + ((l[i][1] - l[i - 1][1]) * j) / n;
          places.push([x, y]);
          (route.race ? raceXs : xs).push(x);
          (route.race ? raceYs : ys).push(y);
        }
      }
    }
  }
  // Races and the city centre always fit in the frame.
  if (centre) {
    raceXs.push(centre[0]);
    raceYs.push(centre[1]);
  }
  const [x0, x1] = frame(xs.length ? xs : raceXs, 0.95);
  const [y0, y1] = frame(ys.length ? ys : raceYs, 0.95);
  return {
    water: city.water && { areas: city.water.areas.map((rings) => rings.map(toXY)), rivers: city.water.rivers.map(toXY) },
    newKm: city.new_ground?.new_km ?? 0,
    before: city.before.map(toXY),
    fresh: city.new_ground?.fresh.map(toXY) ?? [],
    centre,
    along,
    runs,
    races,
    box: [
      raceXs.reduce((a, b) => Math.min(a, b), x0),
      raceYs.reduce((a, b) => Math.min(a, b), y0),
      raceXs.reduce((a, b) => Math.max(a, b), x1),
      raceYs.reduce((a, b) => Math.max(a, b), y1),
    ],
  };
}

type Props = { city: CityRoutes | undefined; place: Place; year: number; failed: boolean; legendRows: number; onLeft: OnLeft };

/** Names on the map, each pointing at its route, until that turns blue like the rest. */
function MapLabels({ labels, className, inMs, outMs }: { labels: MapLabel[]; className: string; inMs: (label: MapLabel) => number; outMs: number }) {
  return (
    <div className={`${styles.mapNames} ${className}`} style={{ "--out": `${outMs}ms` } as React.CSSProperties}>
      {labels.map((l) => (
        <div key={l.name} style={{ "--in": `${inMs(l)}ms` } as React.CSSProperties}>
          <svg aria-hidden>
            <line x1={l.at[0]} y1={l.at[1]} x2={l.edge[0]} y2={l.edge[1]} />
            <circle cx={l.at[0]} cy={l.at[1]} r={3} />
          </svg>
          <span style={{ left: l.left, top: l.top, width: l.width }}>{l.name}</span>
        </div>
      ))}
    </div>
  );
}

/** How long a city's routes take to paint on, races and new ground included. */
export function cityMs(city: CityRoutes | undefined) {
  const races = city?.routes.filter((r) => r.race).length ?? 0;
  const runs = city ? city.routes.length > races : true;
  return 500 + (city?.before.length ? BEFORE_MS : 0) + (runs ? DRAW_MS : 0) + racesMs(races) + (city?.new_ground?.fresh.length ? FRESH_MS : 0);
}

export default function CityHeat({ city, place, year, failed, legendRows, onLeft }: Props) {
  const theme = useTheme();
  const reduced = usePrefersReducedMotion();
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const waterRef = useRef<HTMLCanvasElement>(null);
  const beforeRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<[number, number] | null>(null);
  const [names, setNames] = useState<{ before: MapLabel[]; races: MapLabel[]; fresh: MapLabel[]; key: number; startMs: number } | null>(null);
  const [centreAt, setCentreAt] = useState<Pt | null>(null); // css pixels
  const [scaleBar, setScaleBar] = useState<{ km: number; px: number } | null>(null);
  const prepared = useMemo(() => (city?.routes.length ? prepare(city, place) : null), [city, place]);
  const country = countryAt(place.lat, place.lng);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setSize([el.clientWidth, el.clientHeight]);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas && !prepared) {
      // Nothing to draw yet: don't leave the last city's map up.
      for (const c of [canvas, waterRef.current, beforeRef.current]) if (c) c.width = 0;
    }
    if (!canvas || !prepared || !size || !size[0] || !size[1]) return;
    const [w, h] = size;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(w * dpr);
    const H = Math.round(h * dpr);
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext("2d");
    const heat = document.createElement("canvas");
    heat.width = W;
    heat.height = H;
    const hctx = heat.getContext("2d", { willReadFrequently: true });
    if (!ctx || !hctx) return;

    const [x0, y0, x1, y1] = prepared.box;
    const pad = 18 * dpr;
    // The scale and the credit; and, where the map fills the screen, the heading and the key too.
    const top = theme.fullMaps ? 176 * dpr : pad;
    const foot = (theme.fullMaps ? 72 + legendRows * 22 : 52) * dpr;
    const fits = Math.min((W - pad * 2) / Math.max(500, x1 - x0), (H - top - foot) / Math.max(500, y1 - y0));
    const middle: Pt = [(x0 + x1) / 2, (y0 + y1) / 2];
    const [cx, cy] = [W / 2, (H + top - foot) / 2];
    // What's further out may go right to the edges of the map, behind its heading and key.
    const edge = 6 * dpr;
    const scale = fits * wider(prepared.along, middle, fits, [cx - edge, cy - edge, W - cx - edge, H - cy - edge]);
    canvas.dataset.zoom = (scale / fits).toFixed(3);
    const px = (p: Pt): Pt => [cx + (p[0] - middle[0]) * scale, cy + (p[1] - middle[1]) * scale];
    const barKm = [20, 10, 5, 2, 1, 0.5].find((km) => (km * 1000 * scale) / dpr <= w * 0.28) ?? 0.5;
    setScaleBar({ km: barKm, px: (barKm * 1000 * scale) / dpr });

    setCentreAt(prepared.centre && (px(prepared.centre).map((v) => v / dpr) as Pt));

    if (waterRef.current) paintWater(waterRef.current, W, H, dpr, prepared.water, px);
    const lead = prepared.before.length ? BEFORE_MS : 0;
    if (beforeRef.current) {
      paintBefore(beforeRef.current, W, H, dpr, prepared.before, px);
      if (!reduced) beforeRef.current.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 800, delay: 200, fill: "backwards" });
    }

    if (reduced || !(prepared.before.length || prepared.races.length || prepared.fresh.length)) setNames(null);
    else {
      const css = (p: Pt) => px(p).map((v) => v / dpr) as Pt;
      ctx.font = `${LABEL_FONT} ${getComputedStyle(canvas).fontFamily}`;
      const label = (name: string, route: Pt[][]) => ({ name, width: Math.ceil(ctx.measureText(name).width) + 8, route: route.map((l) => l.map(css)) });
      const routes = [...prepared.runs.flat(), ...prepared.races.flatMap((r) => r.lines)].map((l) => l.map(css));
      const area: [number, number, number, number] = [10, theme.fullMaps ? 164 : 10, w - 10, h - foot / dpr];
      const place = (labels: ReturnType<typeof label>[]) => placeLabels(labels, routes, prepared.centre && css(prepared.centre), area);
      // Points at whichever of the longest new stretches has the clearest space beside it.
      const fresh = [...prepared.fresh]
        .sort((a, b) => lengthOf(b) - lengthOf(a))
        .slice(0, 6)
        .flatMap((stretch, i) => place([label(`${fmtNumber(prepared.newKm)} km of new trails in ${year}`, [stretch])]).map((l) => ({ ...l, cost: l.cost + i * 3 })))
        .sort((a, b) => a.cost - b.cost)
        .slice(0, 1);
      // The grey's name, while it's all there is on the map.
      const grey = prepared.before.map((l) => l.map(css));
      const earlier = grey.length ? [label(beforeName(city?.before_since, year), prepared.before)] : [];
      setNames((last) => ({
        before: placeLabels(earlier, grey, prepared.centre && css(prepared.centre), area),
        races: place(prepared.races.map((r) => label(r.name, r.lines))),
        fresh,
        key: (last?.key ?? 0) + 1, // so they start again with the drawing
        startMs: 500 + (prepared.before.length ? BEFORE_MS : 0) + (prepared.runs.length ? DRAW_MS : 0),
      }));
    }

    const frameCanvas = document.createElement("canvas");
    frameCanvas.width = W;
    frameCanvas.height = H;
    const fctx = frameCanvas.getContext("2d", { willReadFrequently: true });
    if (!fctx) return;

    /** The first `t` (0-1) of a route, by distance. */
    const partial = (lines: Pt[][], total: number, t: number) => {
      const path = new Path2D();
      let left = t >= 1 ? Infinity : total * t;
      for (const l of lines) {
        if (left <= 0) break;
        path.moveTo(...px(l[0]));
        for (let i = 1; i < l.length && left > 0; i++) {
          const d = Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]);
          const f = d > left ? left / d : 1;
          path.lineTo(...px([l[i - 1][0] + (l[i][0] - l[i - 1][0]) * f, l[i - 1][1] + (l[i][1] - l[i - 1][1]) * f]));
          left -= d;
        }
      }
      return path;
    };
    const total = (lines: Pt[][]) => lines.reduce((sum, l) => sum + lengthOf(l), 0);

    // Heat value -> colour: the ramp's dark-to-light, ending near white (except on a white page).
    const colours = (ramp: [string, string]) => {
      const lut = new Uint8ClampedArray(256 * 4);
      for (let v = 1; v < 256; v++) {
        const passes = v / PASS;
        const t = Math.min(1, Math.log(Math.max(1, passes)) / Math.log(HOT_AT));
        const [r, g, b] = (rampColor(ramp, 0.18 + 0.82 * t).match(/\d+/g) ?? []).map(Number);
        const white = theme.pro ? 0 : Math.max(0, t - 0.75) * 2.4;
        lut[v * 4] = r + (255 - r) * white;
        lut[v * 4 + 1] = g + (255 - g) * white;
        lut[v * 4 + 2] = b + (255 - b) * white;
        lut[v * 4 + 3] = 255 * Math.min(1, passes);
      }
      return new Uint32Array(lut.buffer);
    };

    // Opaque black first: on a transparent canvas, reading back soft edges gives wrong values.
    hctx.fillStyle = "#000";
    hctx.fillRect(0, 0, W, H);
    for (const c of [hctx, fctx]) {
      c.strokeStyle = `rgb(${PASS} 0 0)`;
      c.lineWidth = HEAT_WIDTH * dpr;
      c.lineJoin = c.lineCap = "round";
    }
    hctx.globalCompositeOperation = "lighter";
    const heated = ctx.createImageData(W, H);
    // Whole pixels at a time: this runs every frame while the routes paint on.
    const lut32 = colours(routeColours(theme).heat);
    const heated32 = new Uint32Array(heated.data.buffer);
    const colourise = () => {
      const src = fctx.getImageData(0, 0, W, H).data;
      for (let i = 0; i < heated32.length; i++) heated32[i] = lut32[src[i * 4]];
    };
    /** The finished heat again, in orange, only along the new ground. */
    const paintNew = () => {
      const layer = document.createElement("canvas");
      layer.width = W;
      layer.height = H;
      const nctx = layer.getContext("2d");
      if (!nctx) return null;
      const image = nctx.createImageData(W, H);
      const pixels = new Uint32Array(image.data.buffer);
      const orange = colours(routeColours(theme).fresh);
      const src = hctx.getImageData(0, 0, W, H).data;
      for (let i = 0; i < pixels.length; i++) pixels[i] = orange[src[i * 4]];
      nctx.putImageData(image, 0, 0);
      // Keep it only along the new stretches; a little wider than the lines, to cover their edges.
      nctx.globalCompositeOperation = "destination-in";
      nctx.lineWidth = (HEAT_WIDTH + 2) * dpr;
      nctx.lineJoin = nctx.lineCap = "round";
      nctx.stroke(partial(prepared.fresh, 0, 1));
      return layer;
    };
    const runLengths = prepared.runs.map(total);
    const raceLengths = prepared.races.map((r) => total(r.lines));
    const gold = getComputedStyle(canvas).getPropertyValue("--gold") || "#ffd23f";
    const drawRace = (index: number, t: number, strength: number) => {
      ctx.lineJoin = ctx.lineCap = "round";
      ctx.strokeStyle = gold;
      ctx.lineWidth = RACE_WIDTH * dpr;
      ctx.globalAlpha = strength;
      ctx.stroke(partial(prepared.races[index].lines, raceLengths[index], t));
      ctx.globalAlpha = 1;
    };

    const count = prepared.runs.length;
    const drawMs = count ? DRAW_MS : 0;
    const gap = count > 1 ? (DRAW_MS - TRACE_MS) / (count - 1) : 0; // between one run starting and the next
    let finished = 0; // runs fully drawn onto the heat layer
    let painted = false;
    let racesIn = 0; // races that have joined the heat, under their yellow
    let newLayer: HTMLCanvasElement | null = null;
    const racesEnd = drawMs + racesMs(prepared.races.length);
    const newAt = racesEnd + NEW_PAUSE_MS;
    const endAt = racesEnd + (prepared.fresh.length ? FRESH_MS : 0);
    let frame = 0;
    const start = performance.now() + 500 + lead;
    onLeft(reduced ? 0 : 500 + lead + endAt);
    const tick = (now: number) => {
      const elapsed = reduced ? Infinity : now - start;
      if (!painted) {
        const progress = (i: number) => (elapsed - i * gap) / TRACE_MS;
        // Runs start in order and take equally long, so they finish in order too. One stroke
        // per run, so laps within a run count once.
        while (finished < count && progress(finished) >= 1) {
          hctx.stroke(partial(prepared.runs[finished], runLengths[finished], 1));
          finished++;
        }
        fctx.globalCompositeOperation = "copy";
        fctx.drawImage(heat, 0, 0);
        fctx.globalCompositeOperation = "lighter";
        for (let i = finished; i < count && progress(i) > 0; i++) fctx.stroke(partial(prepared.runs[i], runLengths[i], progress(i)));
        colourise();
        painted = finished === count;
      }
      const raceTime = elapsed - drawMs;
      while (painted && racesIn < prepared.races.length && raceTime >= (racesIn + 1) * RACE_MS) {
        hctx.stroke(partial(prepared.races[racesIn].lines, raceLengths[racesIn], 1));
        racesIn++;
        fctx.globalCompositeOperation = "copy";
        fctx.drawImage(heat, 0, 0);
        colourise();
      }
      ctx.putImageData(heated, 0, 0);
      if (prepared.fresh.length && elapsed > newAt && elapsed < endAt) {
        newLayer ??= paintNew();
        ctx.globalAlpha = Math.min(1, (elapsed - newAt) / NEW_MS, (endAt - elapsed) / FADE_MS);
        if (newLayer) ctx.drawImage(newLayer, 0, 0);
        ctx.globalAlpha = 1;
      }
      const yellow = Math.min(1, (racesEnd - elapsed) / FADE_MS);
      prepared.races.forEach((_, i) => {
        const t = Math.min(1, (raceTime - i * RACE_MS) / RACE_MS);
        if (t > 0 && yellow > 0) drawRace(i, t, yellow);
      });
      if (!painted || elapsed < endAt) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [prepared, size, reduced, theme, legendRows, city, year, onLeft]);

  const leadMs = prepared?.before.length ? BEFORE_MS : 0;
  return (
    <div className={styles.city} style={{ "--rows": legendRows } as React.CSSProperties}>
      <div className={styles.cityHead}>
        <h2 className={styles.h2}>
          <Flag country={country} />
          {place.label ?? country?.name ?? "This city"}
        </h2>
        <p className={styles.cityStats}>
          <b>{place.runs}</b> runs · <b>{fmtNumber(place.km)}</b> km
        </p>
      </div>
      <div className={styles.cityMap} ref={wrapRef}>
        <canvas ref={waterRef} className={styles.cityWater} aria-hidden />
        <canvas ref={beforeRef} className={styles.cityBefore} aria-hidden />
        <canvas ref={canvasRef} role="img" aria-label={`Heatmap of my running routes in ${place.label ?? "this city"}`} />
        {prepared && names && (
          <Fragment key={names.key}>
            {/* Gone before this year's routes start painting on. */}
            <MapLabels labels={names.before} className={styles.beforeNames} inMs={() => 500} outMs={BEFORE_MS - 500} />
            <MapLabels labels={names.races} className={styles.raceNames} inMs={(l) => names.startMs + prepared.races.findIndex((r) => r.name === l.name) * RACE_MS + 300} outMs={names.startMs + racesMs(prepared.races.length) - FADE_MS} />
            <MapLabels labels={names.fresh} className={styles.freshNames} inMs={() => names.startMs + racesMs(prepared.races.length) + NEW_PAUSE_MS + 400} outMs={names.startMs + racesMs(prepared.races.length) + FRESH_MS - FADE_MS} />
          </Fragment>
        )}
        {prepared && centreAt && <i className={styles.centreMark} style={{ left: centreAt[0], top: centreAt[1] }} aria-hidden />}
        {prepared?.water && <small className={styles.cityCredit}>{prepared.centre ? "Water and city centre" : "Water"} © OpenStreetMap contributors</small>}
        {scaleBar && prepared && (
          <span className={styles.scaleBar} style={{ width: scaleBar.px }}>
            {scaleBar.km} km
          </span>
        )}
        {!prepared && (
          <p className={styles.cityEmpty}>
            {failed ? "Couldn't load these routes." : city ? "These routes haven't synced yet." : "Loading routes…"}
          </p>
        )}
      </div>
      <div className={styles.cityLegend}>
        {/* From streets run once to often. */}
        <span className={styles.cityYearKey}>
          <i /> Routes run in {year}
        </span>
        {leadMs > 0 && (
          <span className={styles.cityBeforeKey}>
            <i /> {beforeName(city?.before_since, year)}
          </span>
        )}
      </div>
    </div>
  );
}
