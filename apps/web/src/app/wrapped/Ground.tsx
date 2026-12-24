"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { decodeLine, lengthOf, paintWater, span, type Pt } from "./CityHeat";
import { Flag } from "./Flag";
import { usePrefersReducedMotion } from "./fx";
import { fmtDate, fmtNumber } from "./format";
import { countryAt } from "./geo";
import type { CityRoutes, GroundYear, Place } from "./types";
import styles from "./wrapped.module.css";

/** How long each city's map stays up before the next one, until someone picks one. */
export const GROUND_VIEW_MS = 5600;
export const MAX_EXPLORED = 4; // cities shown on the New ground slide
const DRAW_MS = 2800;
const TRACE_MS = 600;

type Explored = GroundYear["explored"][number];

const cityName = (place: Place) => place.label ?? countryAt(place.lat, place.lng)?.name ?? "Somewhere";

/** The city's water and centre, from its heatmap or (for places without one) the ground data. */
const waterOf = (place: number | undefined, ground: GroundYear | null, cities: CityRoutes[] | null) =>
  [...(cities ?? []), ...(ground?.water ?? [])].find((c) => c.place === place)?.water ?? null;

function CentreKey({ water }: { water: CityRoutes["water"] }) {
  return water?.centre ? (
    <span>
      <i className={styles.centreMark} /> centre
    </span>
  ) : null;
}

function GroundMap({ view, place, water, label }: { view: Explored; place: Place; water: CityRoutes["water"]; label: string }) {
  const reduced = usePrefersReducedMotion();
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const waterRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<[number, number] | null>(null);
  const [centreAt, setCentreAt] = useState<Pt | null>(null);

  const shapes = useMemo(() => {
    const k = Math.cos((place.lat * Math.PI) / 180) * 111_195;
    const at = (lat: number, lng: number): Pt => [(lng - place.lng) * k, (place.lat - lat) * 111_195];
    const toXY = (line: string) => decodeLine(line).map(([lat, lng]) => at(lat, lng));
    const base = view.base.map(toXY);
    const fresh = view.fresh.map(toXY);
    const along = (lines: Pt[][]) =>
      lines.flatMap((l) =>
        l.slice(1).flatMap((p, i) => {
          const n = Math.max(1, Math.round(Math.hypot(p[0] - l[i][0], p[1] - l[i][1]) / 100));
          return Array.from({ length: n }, (_, j): Pt => [l[i][0] + ((p[0] - l[i][0]) * j) / n, l[i][1] + ((p[1] - l[i][1]) * j) / n]);
        }),
      );
    const frame = along(fresh);
    const [x0, x1] = span(frame.map((p) => p[0]), 0.98);
    const [y0, y1] = span(frame.map((p) => p[1]), 0.98);
    const centre = water?.centre ? at(...water.centre) : null; // always in the frame
    return {
      base, fresh, centre,
      water: water && { areas: water.areas.map((rings) => rings.map(toXY)), rivers: water.rivers.map(toXY) },
      box: centre
        ? [Math.min(x0, centre[0]), Math.min(y0, centre[1]), Math.max(x1, centre[0]), Math.max(y1, centre[1])]
        : [x0, y0, x1, y1],
    };
  }, [view, place, water]);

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
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || !size || !size[0] || !size[1]) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = (canvas.width = Math.round(size[0] * dpr));
    const H = (canvas.height = Math.round(size[1] * dpr));
    const [x0, y0, x1, y1] = shapes.box;
    const pad = 26 * dpr;
    const scale = Math.min((W - pad * 2) / Math.max(800, x1 - x0), (H - pad * 2) / Math.max(800, y1 - y0));
    const px = (p: Pt): Pt => [W / 2 + (p[0] - (x0 + x1) / 2) * scale, H / 2 + (p[1] - (y0 + y1) / 2) * scale];
    if (waterRef.current) paintWater(waterRef.current, W, H, dpr, shapes.water, px);
    setCentreAt(shapes.centre && (px(shapes.centre).map((v) => v / dpr) as Pt));
    const css = getComputedStyle(canvas);
    const ink = css.getPropertyValue("--ink") || "#fff";
    const good = css.getPropertyValue("--good") || "#7dffb3";
    ctx.lineJoin = ctx.lineCap = "round";
    /** The first `t` (0-1) of some lines, by distance. */
    const stroke = (lines: Pt[][], t: number) => {
      let left = t >= 1 ? Infinity : lines.reduce((s, l) => s + lengthOf(l), 0) * t;
      ctx.beginPath();
      for (const l of lines) {
        if (left <= 0) break;
        ctx.moveTo(...px(l[0]));
        for (let i = 1; i < l.length && left > 0; i++) {
          const d = Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]);
          const f = d > left ? left / d : 1;
          ctx.lineTo(...px([l[i - 1][0] + (l[i][0] - l[i - 1][0]) * f, l[i - 1][1] + (l[i][1] - l[i - 1][1]) * f]));
          left -= d;
        }
      }
      ctx.stroke();
    };
    const gap = shapes.fresh.length > 1 ? (DRAW_MS - TRACE_MS) / (shapes.fresh.length - 1) : 0;

    let frame = 0;
    const start = performance.now() + 400;
    const tick = (now: number) => {
      const elapsed = reduced ? Infinity : now - start;
      ctx.clearRect(0, 0, W, H);
      // Where I'd run anyway, faintly.
      ctx.strokeStyle = ink;
      ctx.globalAlpha = 0.13;
      ctx.lineWidth = 1.5 * dpr;
      stroke(shapes.base, 1);
      ctx.globalAlpha = 1;
      ctx.strokeStyle = good;
      ctx.lineWidth = 3 * dpr;
      shapes.fresh.forEach((line, i) => {
        const t = Math.min(1, (elapsed - i * gap) / TRACE_MS);
        if (t > 0) stroke([line], t);
      });
      if (elapsed < DRAW_MS) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [shapes, size, reduced]);

  return (
    <div className={styles.cityMap} ref={wrapRef}>
      <canvas ref={waterRef} className={styles.cityWater} aria-hidden />
      <canvas ref={canvasRef} role="img" aria-label={label} />
      {centreAt && <i className={styles.centreMark} style={{ left: centreAt[0], top: centreAt[1] }} aria-hidden />}
      {water && <small className={styles.cityCredit}>{water.centre ? "Water and city centre" : "Water"} © OpenStreetMap contributors</small>}
    </div>
  );
}

/** Steps through the cities by itself, until one is picked. */
function useCityTour(count: number) {
  const [at, setAt] = useState(0);
  const [picked, setPicked] = useState(false);
  useEffect(() => {
    if (picked || at >= count - 1) return;
    const timer = window.setTimeout(() => setAt(at + 1), GROUND_VIEW_MS);
    return () => window.clearTimeout(timer);
  }, [at, count, picked]);
  return [at, (i: number) => { setPicked(true); setAt(i); }] as const;
}

function CityTabs({ items, at, onPick }: { items: { place: Place; value: string }[]; at: number; onPick: (i: number) => void }) {
  if (items.length < 2) return null;
  return (
    <div className={styles.groundTabs} role="group" aria-label="City">
      {items.map(({ place, value }, i) => (
        <button key={i} aria-pressed={i === at} onClick={() => onPick(i)}>
          <span>{cityName(place)}</span>
          <b>{value}</b>
        </button>
      ))}
    </div>
  );
}

type Props = { ground: GroundYear | null; cities: CityRoutes[] | null; places: Place[]; year: number; failed: boolean };

function Waiting({ title, ground, failed }: { title: string; ground: GroundYear | null; failed: boolean }) {
  return (
    <div className={styles.city}>
      <p className={styles.kicker}>{title}</p>
      <div className={styles.cityMap}>
        <p className={styles.cityEmpty}>{failed ? "Couldn't load these routes." : ground ? "Nothing to show here this year." : "Loading routes…"}</p>
      </div>
    </div>
  );
}

export function NewGround({ ground, cities, places, year, failed }: Props) {
  const list = ground?.explored.slice(0, MAX_EXPLORED) ?? [];
  const [at, pick] = useCityTour(list.length);
  const city = list[at];
  const water = useMemo(() => waterOf(city?.place, ground, cities), [city, ground, cities]);
  if (!ground || !city) return <Waiting title="New ground" ground={ground} failed={failed} />;
  const share = Math.round((ground.new_km / (ground.km || 1)) * 100);
  const { best } = ground;
  return (
    <div className={styles.city}>
      <div className={styles.cityHead}>
        <p className={styles.kicker}>New ground</p>
        <h2 className={styles.h2}>{fmtNumber(ground.new_km)} km I&apos;d never run before</h2>
        <p className={styles.cityStats}>
          <b>{share}%</b> of my running
          {ground.previous_new_km !== null && (
            <>
              {" "}· <b>{fmtNumber(ground.previous_new_km)}</b> km in {year - 1}
            </>
          )}
        </p>
        {ground.new_places.length > 0 && (
          <p className={styles.newPlaces}>
            <span>{ground.new_places.length === 1 ? "New place" : `${ground.new_places.length} new places`}</span>
            {ground.new_places.slice(0, 5).map((i) => (
              <b key={i}>
                <Flag country={countryAt(places[i].lat, places[i].lng)} size="sm" /> {cityName(places[i])}
              </b>
            ))}
            {ground.new_places.length > 5 && <span>+{ground.new_places.length - 5}</span>}
          </p>
        )}
      </div>
      <GroundMap
        key={city.place}
        view={city}
        place={places[city.place]}
        water={water}
        label={`Roads I ran for the first time in ${cityName(places[city.place])}`}
      />
      <CityTabs items={list.map((c) => ({ place: places[c.place], value: `${fmtNumber(c.new_km)} km` }))} at={at} onPick={pick} />
      <div className={styles.cityLegend}>
        <span className={styles.freshKey}>
          <i /> first time
        </span>
        <span className={styles.baseKey}>
          <i /> run before
        </span>
        <CentreKey water={water} />
      </div>
      {best && (
        <p className={styles.groundNote}>
          Biggest adventure: <b>{best.name}</b>, {fmtDate(best.date)}. {fmtNumber(best.new_km)} km of it was new.
        </p>
      )}
    </div>
  );
}
