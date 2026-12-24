"use client";

import { geoBounds, geoCentroid, geoDistance, geoGraticule10, geoInterpolate, geoOrthographic, geoPath } from "d3-geo";
import type { FeatureCollection, Geometry } from "geojson";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Flag, FlagRow } from "./Flag";
import { CountUp, usePrefersReducedMotion } from "./fx";
import { COUNTRIES, countryAt, countryFeatureAt, type Country, type CountryInfo } from "./geo";
import { fmtDate, fmtNumber } from "./format";
import type { JourneyLeg, Place, Wrapped } from "./types";
import styles from "./wrapped.module.css";

type Rotation = [number, number];

const GRATICULE = geoGraticule10();

// When zoomed in past this, draw the detailed (50m) map so islands and coastlines show.
const DETAIL_ZOOM = 1.6;

type DetailedCountry = { f: Country; centroid: [number, number]; radius: number };

/** The 50m map, loaded once in the background; only countries near the view are drawn. */
function useDetailedCountries() {
  const [countries, setCountries] = useState<DetailedCountry[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    import("world-atlas/countries-50m.json").then((mod) => {
      if (cancelled) return;
      const topo = (mod.default ?? mod) as unknown as Topology<{ countries: GeometryCollection<{ name: string }> }>;
      const fc = feature(topo, topo.objects.countries) as FeatureCollection<Geometry, { name: string }>;
      setCountries(
        (fc.features as Country[]).map((f) => {
          const centroid = geoCentroid(f) as [number, number];
          const [[w, s], [e, n]] = geoBounds(f);
          const radius = Math.max(
            geoDistance(centroid, [w, s]),
            geoDistance(centroid, [e, n]),
            geoDistance(centroid, [w, n]),
            geoDistance(centroid, [e, s]),
          );
          return { f, centroid, radius: w > e ? Math.PI : radius };
        }),
      );
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return countries;
}

const INTRO_SPIN_MS = 1600;
// Extra time on a stop for each additional stay listed in its caption.
const HOLD_PER_STAY_MS = 600;
const ZOOM_OUT_MS = 700;
const ZOOM_IN_MS = 1000;
const NEARBY_DEG = 25; // about 2,800 km. Closer than this: pan across at country level instead of zooming out
const DEFAULT_ZOOM = 4;
const MIN_ZOOM = 1.6;
const MAX_ZOOM = 7;

function centreOn(p: Place): Rotation {
  return [-p.lng, -p.lat];
}

/** Zoom that fits a country's extent into ~75% of the globe disc. */
function countryZoom(country: Country | undefined) {
  if (!country) return DEFAULT_ZOOM;
  const [[w, s], [e, n]] = geoBounds(country);
  const halfDiagonal = geoDistance([w, s], [e, n]) / 2;
  if (!isFinite(halfDiagonal) || halfDiagonal <= 0) return DEFAULT_ZOOM;
  const z = 0.75 / Math.sin(Math.min(halfDiagonal, Math.PI / 2 - 0.05));
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));
}

/** Angular distance in degrees between the centres of two rotations. */
function rotationAngle(a: Rotation, b: Rotation) {
  return (geoDistance([-a[0], -a[1]], [-b[0], -b[1]]) * 180) / Math.PI;
}

/** Shortest-path interpolation between two rotations. */
function lerpRotation(a: Rotation, b: Rotation, t: number): Rotation {
  let dl = b[0] - a[0];
  dl = ((((dl + 180) % 360) + 360) % 360) - 180;
  return [a[0] + dl * t, a[1] + (b[1] - a[1]) * t];
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const SHORT_RACE: Record<string, string> = { Marathon: "M", "Half Marathon": "HM" };
const shortRace = (type: string) => SHORT_RACE[type] ?? type.replace(/\.0 km$|(?<=\.\d) km$/, "K");

/** The distances raced, in yellow: "10K HM", with a count for more than one of the same. */
function RaceTypes({ types }: { types: string[] }) {
  const counts = new Map<string, number>();
  for (const t of types) counts.set(t, (counts.get(t) ?? 0) + 1);
  return (
    <span className={styles.raceR} role="img" aria-label={`Raced: ${types.join(", ")}`}>
      {[...counts].map(([t, n]) => `${shortRace(t)}${n > 1 ? ` ×${n}` : ""}`).join(" · ")}
    </span>
  );
}

function placeName(p: Place, country: string | null) {
  return p.label ?? country ?? `${Math.abs(p.lat).toFixed(1)}°${p.lat >= 0 ? "N" : "S"}, ${Math.abs(p.lng).toFixed(1)}°${p.lng >= 0 ? "E" : "W"}`;
}

export default function Globe({ data, onDone }: { data: Wrapped; onDone: () => void }) {
  const places = data.places;
  const reduced = usePrefersReducedMotion();
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(360);
  const [rotation, setRotation] = useState<Rotation>(() => {
    const first = places[0];
    return first ? [-first.lng - 140, -15] : [0, -15];
  });
  const rotationRef = useRef(rotation);
  rotationRef.current = rotation;
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const clipId = useId();
  // One stop per place, in order of first visit.
  const legs: JourneyLeg[] = useMemo(() => {
    return places.map((p, i) => ({
      place: i,
      first_visit: true,
      start: p.first_date,
      end: p.last_date,
      runs: p.runs,
      km: p.km,
      races: p.races,
      race_types: p.race_types,
    }));
  }, [places]);
  // Each place's separate stays (from the journey), for its caption.
  const staysByPlace = useMemo(() => {
    const stays: JourneyLeg[][] = places.map(() => []);
    for (const leg of data.journey ?? []) stays[leg.place]?.push(leg);
    return stays;
  }, [data.journey, places]);
  const [arrived, setArrived] = useState(0); // legs reached so far
  const [focus, setFocus] = useState<number | null>(null); // leg index
  const [travel, setTravel] = useState<{ leg: number; t: number } | null>(null);
  const [finished, setFinished] = useState(false);
  const drag = useRef<{ x: number; y: number; rot: Rotation; moved: boolean } | null>(null);
  const skipRef = useRef(false);

  // Which country each place is in (from the map polygons).
  const placeFeatures = useMemo(() => places.map((p) => countryFeatureAt(p.lat, p.lng)), [places]);
  const detailed = useDetailedCountries();
  const placeInfos = useMemo(() => places.map((p) => countryAt(p.lat, p.lng)), [places]);
  const placeCountries = useMemo(() => placeInfos.map((c) => c?.name ?? null), [placeInfos]);
  // Countries in order of the first run in each, for the flag row.
  const yearCountries = useMemo(() => {
    const first = new Map<string, { country: CountryInfo; date: string }>();
    placeInfos.forEach((c, i) => {
      if (!c) return;
      const seen = first.get(c.name);
      if (!seen || places[i].first_date < seen.date) first.set(c.name, { country: c, date: places[i].first_date });
    });
    return [...first.values()].sort((a, b) => a.date.localeCompare(b.date)).map((e) => e.country);
  }, [placeInfos, places]);
  const visitedCountries = useMemo(() => new Set(placeCountries.filter(Boolean) as string[]), [placeCountries]);
  // Match visited countries across both map resolutions by ISO number (name as a fallback).
  const visitedKeys = useMemo(
    () => new Set(placeFeatures.filter(Boolean).map((f) => String(f!.id ?? f!.properties.name))),
    [placeFeatures],
  );

  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => setSize(Math.max(220, Math.min(el.clientWidth, el.clientHeight || el.clientWidth)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // The journey: for each leg, zoom out, fly along the route, zoom in to the country, then
  // drop a pin (first visit) or pulse the existing one (coming back).
  useEffect(() => {
    let cancelled = false;
    let frame = 0;
    const stopped = () => cancelled || skipRef.current;
    const animateView = (toRot: Rotation, toZoom: number, ms: number, onProgress?: (k: number) => void) =>
      new Promise<void>((resolve) => {
        const fromRot = rotationRef.current;
        const fromZoom = zoomRef.current;
        const start = performance.now();
        const tick = (now: number) => {
          if (stopped()) return resolve();
          const t = Math.min(1, (now - start) / ms);
          const k = ease(t);
          setRotation(lerpRotation(fromRot, toRot, k));
          // Interpolate zoom geometrically so zooming in and out feel even.
          setZoom(fromZoom * Math.pow(toZoom / fromZoom, k));
          onProgress?.(k);
          if (t < 1) frame = requestAnimationFrame(tick);
          else resolve();
        };
        frame = requestAnimationFrame(tick);
      });
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

    async function run() {
      if (reduced || !legs.length) skipRef.current = true;
      if (!stopped()) await animateView(centreOn(places[legs[0].place]), 1, INTRO_SPIN_MS);
      const many = legs.length > 12;
      for (let i = 0; i < legs.length && !stopped(); i++) {
        const leg = legs[i];
        const target = centreOn(places[leg.place]);
        const targetZoom = countryZoom(placeFeatures[leg.place]);
        const angle = rotationAngle(rotationRef.current, target);
        const draw = i > 0 ? (k: number) => setTravel({ leg: i, t: k }) : undefined;
        if (i > 0) {
          setFocus(null); // hide the last stop's caption while travelling
          setTravel({ leg: i, t: 0 });
        }
        if (i > 0 && angle > NEARBY_DEG) {
          await animateView(rotationRef.current, 1, ZOOM_OUT_MS);
          if (stopped()) break;
          await animateView(target, 1, Math.min(1800, Math.max(700, angle * 10)), draw);
          if (stopped()) break;
          await animateView(target, targetZoom, ZOOM_IN_MS);
        } else {
          await animateView(target, targetZoom, i === 0 ? ZOOM_IN_MS : Math.max(1000, angle * 60), draw);
        }
        if (stopped()) break;
        setTravel(null);
        setArrived(i + 1);
        setFocus(i);
        const big = leg.runs >= 5 || leg.races > 0;
        const stays = Math.max(1, staysByPlace[leg.place]?.length ?? 1);
        await wait((big ? (many ? 1800 : 2300) : many ? 1000 : 1400) + (stays - 1) * HOLD_PER_STAY_MS);
      }
      if (cancelled) return;
      setTravel(null);
      setArrived(legs.length);
      setFocus(null);
      if (!skipRef.current) {
        // Pull back out to the whole globe, looking slightly down.
        const [l, p] = rotationRef.current;
        await animateView([l, Math.max(-35, Math.min(35, p * 0.6))], 1, 1100);
      }
      if (cancelled) return;
      setZoom(1);
      setFinished(true);
    }
    run();
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [legs, places, placeFeatures, staysByPlace, reduced]);

  useEffect(() => {
    if (finished) onDone();
  }, [finished, onDone]);

  // Slow spin once everything has landed (paused while dragging).
  useEffect(() => {
    if (!finished || reduced) return;
    let frame = 0;
    const tick = () => {
      if (!drag.current) setRotation(([l, p]) => [l + 0.06, p]);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [finished, reduced]);

  const r = size / 2;
  const projection = useMemo(
    () =>
      geoOrthographic()
        .scale((r - 6) * zoom)
        .translate([r, r])
        .rotate([rotation[0], rotation[1], 0])
        .clipAngle(90),
    [r, rotation, zoom],
  );
  const path = useMemo(() => geoPath(projection), [projection]);
  const centre: [number, number] = [-rotation[0], -rotation[1]];

  const maxRuns = Math.max(1, ...places.map((p) => p.runs));
  // Pins for every place reached so far (each place once).
  const shownPlaces = useMemo(() => {
    const seen = new Set<number>();
    for (const leg of legs.slice(0, arrived)) seen.add(leg.place);
    return [...seen];
  }, [legs, arrived]);
  // Travel lines: completed legs in full, plus the one being flown right now.
  const routes: { from: Place; to: Place; t: number; key: string }[] = [];
  for (let i = 1; i < arrived; i++) {
    routes.push({ from: places[legs[i - 1].place], to: places[legs[i].place], t: 1, key: `leg-${i}` });
  }
  if (travel && travel.leg > 0) {
    routes.push({ from: places[legs[travel.leg - 1].place], to: places[legs[travel.leg].place], t: travel.t, key: `leg-${travel.leg}-live` });
  }
  const focusLeg = focus !== null ? legs[focus] : null;
  const focusPlace = focusLeg ? places[focusLeg.place] : null;
  const focusIndex = focusLeg ? focusLeg.place : -1;

  function skip() {
    skipRef.current = true;
    setZoom(1);
    setTravel(null);
    setArrived(legs.length);
    setFocus(null);
    setFinished(true);
  }

  function onPointerDown(e: React.PointerEvent) {
    if (!finished) return;
    drag.current = { x: e.clientX, y: e.clientY, rot: rotationRef.current, moved: false };
    (e.target as Element).setPointerCapture?.(e.pointerId);
  }
  function onPointerMove(e: React.PointerEvent) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 4) d.moved = true;
    const k = 180 / (Math.PI * r);
    setRotation([d.rot[0] + dx * k, Math.max(-80, Math.min(80, d.rot[1] - dy * k))]);
  }
  function onPointerUp() {
    // Keep the drag record until the click fires so a drag doesn't advance the story.
    setTimeout(() => (drag.current = null), 0);
  }

  function onClick(e: React.MouseEvent) {
    if (drag.current?.moved) {
      e.stopPropagation();
      return;
    }
    if (!finished) {
      e.stopPropagation();
      skip();
    }
  }

  const geo = data.geo;
  const home = geo?.home ?? null;
  const homeIndex = home ? places.findIndex((p) => p.lat === home.lat && p.lng === home.lng) : -1;
  const furthest = geo?.furthest ?? null;
  const furthestIndex = furthest ? places.findIndex((p) => p.lat === furthest.lat && p.lng === furthest.lng) : -1;
  // 5K and 10K speak for themselves.
  const raceKey = Object.entries({ "Half Marathon": "HM half", Marathon: "M marathon" })
    .filter(([type]) => places.some((p) => p.race_types.includes(type)))
    .map(([, text]) => text)
    .join(", ");
  const ranked = [...places.map((p, i) => ({ p, i }))].sort((a, b) => b.p.runs - a.p.runs).slice(0, 5);

  return (
    <div className={styles.mapSlide} onClick={onClick}>
      <div className={styles.mapHead}>
        <p className={styles.kicker}>Where I ran</p>
        <h2 className={styles.h2}>
          {places.length} place{places.length === 1 ? "" : "s"},
          <br />
          {visitedCountries.size} countr
          {visitedCountries.size === 1 ? "y" : "ies"}
        </h2>
        <FlagRow countries={yearCountries} size="lg" />
      </div>

      <div className={styles.mapBody}>
        <div
          className={styles.globeWrap}
          ref={wrapRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className={styles.globe} role="img" aria-label="Globe with a pin for each place I ran">
            <defs>
              <radialGradient id="ocean" cx="40%" cy="35%" r="75%">
                <stop offset="0%" style={{ stopColor: "var(--ocean-1)" }} />
                <stop offset="70%" style={{ stopColor: "var(--ocean-2)" }} />
                <stop offset="100%" style={{ stopColor: "var(--ocean-3)" }} />
              </radialGradient>
              <radialGradient id="atmo" cx="50%" cy="50%" r="50%">
                <stop offset="86%" style={{ stopColor: "rgb(var(--cool-rgb) / 0)" }} />
                <stop offset="93%" style={{ stopColor: "rgb(var(--cool-rgb) / calc(0.45 * var(--glow)))" }} />
                <stop offset="100%" style={{ stopColor: "rgb(var(--cool-rgb) / 0)" }} />
              </radialGradient>
              <radialGradient id="shine" cx="35%" cy="28%" r="60%">
                <stop offset="0%" style={{ stopColor: "rgb(var(--tint) / calc(0.14 * var(--glow)))" }} />
                <stop offset="100%" style={{ stopColor: "rgb(var(--tint) / 0)" }} />
              </radialGradient>
            </defs>
            <clipPath id={clipId}>
              <circle cx={r} cy={r} r={r - 6} />
            </clipPath>
            <circle cx={r} cy={r} r={r} fill="url(#atmo)" />
            <circle cx={r} cy={r} r={r - 6} fill="url(#ocean)" />
            <g clipPath={`url(#${clipId})`}>
            <path d={path(GRATICULE) ?? ""} className={styles.graticule} />
            {(zoom > DETAIL_ZOOM && detailed
              ? detailed
                  .filter(({ centroid, radius }) => geoDistance(centroid, centre) - radius < Math.asin(Math.min(1, 1.15 / zoom)) + 0.05)
                  .map(({ f }) => f)
              : COUNTRIES
            ).map((c, i) => (
              <path
                key={`${zoom > DETAIL_ZOOM && detailed ? "d" : "c"}-${c.id ?? c.properties.name}-${i}`}
                d={path(c) ?? ""}
                className={visitedKeys.has(String(c.id ?? c.properties.name)) ? styles.landVisited : styles.land}
              />
            ))}
            {/* Legs are drawn on the surface along the shortest route (a great circle). */}
            {routes.map((rt) => {
              const interp = geoInterpolate([rt.from.lng, rt.from.lat], [rt.to.lng, rt.to.lat]);
              const line = { type: "LineString" as const, coordinates: Array.from({ length: 33 }, (_, k) => interp((k / 32) * rt.t)) };
              return <path key={rt.key} d={path(line) ?? ""} className={styles.arc} />;
            })}
            {shownPlaces.map((i) => {
              const p = places[i];
              // Hide (rather than unmount) pins on the far side so their drop animation doesn't replay.
              const hidden = geoDistance([p.lng, p.lat], centre) > Math.PI / 2 - 0.02;
              const xy = projection([p.lng, p.lat]);
              if (!xy) return null;
              const radius = 3 + Math.sqrt(p.runs / maxRuns) * Math.max(8, size / 40);
              const isFocus = focusIndex === i;
              return (
                <g
                  key={`${p.lat},${p.lng}`}
                  transform={`translate(${xy[0]},${xy[1]})`}
                  visibility={hidden ? "hidden" : "visible"}
                >
                  <g className={styles.pinDrop}>
                    <circle r={radius * 2.4} className={`${styles.pinRipple} ${p.races ? styles.pinRaceFill : ""}`} />
                    <circle r={radius * 1.6} className={`${styles.pinGlow} ${p.races ? styles.pinRaceFill : ""}`} />
                    <circle r={radius} className={`${styles.pin} ${p.races ? styles.pinRace : ""} ${isFocus ? styles.pinFocus : ""}`} />
                  </g>
                </g>
              );
            })}
            </g>
            <circle cx={r} cy={r} r={r - 6} fill="url(#shine)" pointerEvents="none" />
          </svg>

          {focusPlace && focusLeg && (
            <div key={focus} className={styles.placeCard}>
              <span className={styles.tickerTag}>
                {focus === 0 ? "First stop · " : ""}
                {`Stop ${focus! + 1} of ${legs.length}`}
                {focusPlace.races ? <> · <RaceTypes types={focusPlace.race_types} /></> : null}
              </span>
              <strong className={styles.placeName}>
                <Flag country={placeInfos[focusIndex]} size="lg" />
                {placeName(focusPlace, placeCountries[focusIndex])}
                {focusPlace.label && placeCountries[focusIndex] ? <small>, {placeCountries[focusIndex]}</small> : null}
              </strong>
              {(() => {
                const stays = staysByPlace[focusIndex] ?? [];
                const range = (a: string, b: string) => (a === b ? fmtDate(a) : `${fmtDate(a, false)} → ${fmtDate(b, false)}`);
                return (
                  <>
                    <span className={styles.tickerStats}>
                      <b>{focusPlace.runs}</b> run{focusPlace.runs === 1 ? "" : "s"} · <b>{fmtNumber(focusPlace.km)}</b> km
                      {stays.length <= 1 && <> · {range(focusPlace.first_date, focusPlace.last_date)}</>}
                    </span>
                    {stays.length > 1 && (
                      <ul className={styles.stays}>
                        {stays.map((st) => (
                          <li key={st.start}>
                            <span>{range(st.start, st.end)}</span>
                            <b>
                              {st.runs} run{st.runs === 1 ? "" : "s"}
                              {st.races ? <> <RaceTypes types={st.race_types} /></> : null}
                            </b>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                );
              })()}
            </div>
          )}
        </div>

        <aside className={`${styles.mapPanel} ${finished ? styles.mapPanelOn : ""}`}>
          <div className={styles.mapStats}>
          {home && (
            <div className={styles.mapStat}>
              <span className={styles.statLabel}>Home base</span>
              <span className={styles.mapStatValue}>
                <Flag country={placeInfos[homeIndex]} />
                {placeName(home, placeCountries[homeIndex] ?? null)}
              </span>
              <span className={styles.hlDetail}>
                {home.runs} runs · {fmtNumber(home.km)} km
              </span>
            </div>
          )}
          {furthest && geo && (
            <div className={styles.mapStat}>
              <span className={styles.statLabel}>Furthest from home</span>
              <span className={styles.mapStatValue}>
                <Flag country={placeInfos[furthestIndex]} />
                {placeName(furthest, placeCountries[furthestIndex] ?? null)}
              </span>
              <span className={styles.hlDetail}>
                {finished ? <CountUp value={geo.furthest_km} duration={1400} /> : fmtNumber(geo.furthest_km)} km away
              </span>
            </div>
          )}
          </div>
          <ol className={styles.placeList}>
            {ranked.map(({ p, i }) => (
              <li key={i}>
                <span className={styles.placeListName}>
                  <Flag country={placeInfos[i]} />
                  {placeName(p, placeCountries[i])}
                  {p.races ? <> <RaceTypes types={p.race_types} /></> : null}
                </span>
                <span className={styles.placeBar}>
                  <span style={{ "--w": `${(p.runs / maxRuns) * 100}%` } as React.CSSProperties} />
                </span>
                <b>{p.runs}</b>
              </li>
            ))}
          </ol>
        </aside>
      </div>

      <footer className={styles.mapFoot}>
        {finished && raceKey && <span className={styles.raceKey}>{raceKey}</span>}
        {!finished ? (
          <button className={`${styles.ghostBtn} ${styles.noVideo}`} onClick={(e) => { e.stopPropagation(); skip(); }}>
            Skip to the end »
          </button>
        ) : (
          <span className={`${styles.muted} ${styles.noVideo}`}>Drag the globe to spin it</span>
        )}
      </footer>
    </div>
  );
}
