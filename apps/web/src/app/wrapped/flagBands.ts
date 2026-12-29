import { geoArea, geoBounds } from "d3-geo";
import type { Country } from "./geo";
import table from "./flagBands.json";

/** A flag boiled down to bands of its colours: across, upright or slanting, with where each ends (0-1). */
export type FlagBands = { from: [number, number]; to: [number, number]; bands: { colour: string; start: number; end: number }[] };

/** The bands of a country's flag, placed over its largest piece of land so they turn with the globe. */
export function flagBands(country: Country, code: string | null): FlagBands | null {
  // Each entry: h, v or d, then a colour and its percentage for each band.
  const entry = code && (table as Record<string, string>)[code];
  const g = country.geometry;
  if (!entry || (g.type !== "Polygon" && g.type !== "MultiPolygon")) return null;
  const pieces = (g.type === "Polygon" ? [g.coordinates] : g.coordinates).map((coordinates) => ({ type: "Polygon" as const, coordinates }));
  const mainland = pieces.reduce((best, p) => (geoArea(p) > geoArea(best) ? p : best));
  const [[w, s], [e, n]] = geoBounds(mainland);
  const wide = (e - w + 360) % 360;
  const [way, ...parts] = entry.split(" ");
  let at = 0;
  const bands = parts.map((p, i) => {
    const start = at;
    at = i === parts.length - 1 ? 1 : at + Number(p.slice(6)) / 100;
    return { colour: `#${p.slice(0, 6)}`, start, end: at };
  });
  const midLng = w + wide / 2;
  const midLat = (s + n) / 2;
  if (way === "h") return { from: [midLng, n], to: [midLng, s], bands };
  if (way === "v") return { from: [w, midLat], to: [w + wide, midLat], bands };
  return { from: [w, n], to: [w + wide, s], bands };
}
