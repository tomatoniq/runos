"use client";

import { geoBounds, geoContains, geoDistance } from "d3-geo";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import countryCodes from "i18n-iso-countries";
import { feature } from "topojson-client";
import type { GeometryCollection, Topology } from "topojson-specification";
import worldData from "world-atlas/countries-110m.json";

export type Country = Feature<Geometry, { name: string }>;
export type CountryInfo = { name: string; code: string | null };

const world = worldData as unknown as Topology<{ countries: GeometryCollection<{ name: string }> }>;
export const COUNTRIES = (feature(world, world.objects.countries) as FeatureCollection<Geometry, { name: string }>)
  .features as Country[];

// Map regions without an ISO number in the map data.
const CODE_BY_NAME: Record<string, string> = { Kosovo: "XK" };

const INFO = new Map<Country, CountryInfo>(
  COUNTRIES.map((c) => [
    c,
    {
      name: c.properties.name,
      code: c.id !== undefined ? (countryCodes.numericToAlpha2(String(c.id)) ?? null) : (CODE_BY_NAME[c.properties.name] ?? null),
    },
  ]),
);

// Bounding boxes to skip most polygon tests (boxes that cross the antimeridian are always tested).
const BOUNDS = COUNTRIES.map((c) => ({ c, b: geoBounds(c) }));

const cache = new Map<string, CountryInfo | null>();

const EARTH_KM = 6371;
/** A route whose midpoint is in the sea (a bay, a coastal loop) still belongs to the nearest country. */
const COAST_SNAP_KM = 100;

function nearbyBounds(lat: number, lng: number, marginDeg: number) {
  return BOUNDS.filter(({ b }) => {
    const [[w, s], [e, n]] = b;
    if (lat < s - marginDeg || lat > n + marginDeg) return false;
    return w > e || (lng >= w - marginDeg && lng <= e + marginDeg);
  });
}

function distanceToOutlineKm(country: Country, point: [number, number]) {
  let best = Infinity;
  const walk = (a: unknown): void => {
    if (Array.isArray(a) && typeof a[0] === "number") best = Math.min(best, geoDistance(a as [number, number], point));
    else if (Array.isArray(a)) a.forEach(walk);
  };
  const g = country.geometry;
  if (g.type === "Polygon" || g.type === "MultiPolygon") walk(g.coordinates);
  return best * EARTH_KM;
}

export function countryFeatureAt(lat: number, lng: number): Country | undefined {
  const point: [number, number] = [lng, lat];
  for (const { c } of nearbyBounds(lat, lng, 0.5)) {
    if (geoContains(c, point)) return c;
  }
  // Not inside any (simplified) country outline: snap to the nearest coast, if it's close.
  let nearest: Country | undefined;
  let nearestKm = COAST_SNAP_KM;
  for (const { c } of nearbyBounds(lat, lng, 1.5)) {
    const km = distanceToOutlineKm(c, point);
    if (km < nearestKm) {
      nearest = c;
      nearestKm = km;
    }
  }
  return nearest;
}

/** Country for a point, cached to ~1 km so repeated lookups are free. */
export function countryAt(lat: number | null | undefined, lng: number | null | undefined): CountryInfo | null {
  if (lat == null || lng == null) return null;
  const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  if (!cache.has(key)) {
    const f = countryFeatureAt(lat, lng);
    cache.set(key, f ? (INFO.get(f) ?? null) : null);
  }
  return cache.get(key) ?? null;
}
