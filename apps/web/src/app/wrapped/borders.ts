import { geoContains } from "d3-geo";
import { feature, mergeArcs } from "topojson-client";
import type { GeometryCollection, MultiPolygon, Polygon, Topology } from "topojson-specification";

export type World = Topology<{ countries: GeometryCollection<{ name: string }> }>;

const IN_CRIMEA: [number, number] = [34.1, 45.2];

/**
 * The map's countries, with Crimea in Ukraine. Natural Earth, where the map is from, draws who holds a place rather than
 * whose it is, and gives it to Russia.
 */
export function countriesOf(world: World) {
  const all = world.objects.countries.geometries;
  const named = (name: string) => all.find((c) => (c.properties as { name?: string } | undefined)?.name === name);
  const russia = named("Russia") as MultiPolygon<{ name: string }> | undefined;
  const ukraine = named("Ukraine") as MultiPolygon<{ name: string }> | Polygon<{ name: string }> | undefined;
  const piece = russia?.arcs.find((arcs) => geoContains(feature(world, { type: "Polygon", arcs }), IN_CRIMEA));
  if (!russia || !ukraine || !piece) return all;
  // Joined along the border they share, so that no line is left between them.
  const whole = { ...ukraine, ...mergeArcs(world, [ukraine, { type: "Polygon", arcs: piece }]) };
  const rest = { ...russia, arcs: russia.arcs.filter((arcs) => arcs !== piece) };
  return all.map((c) => (c === ukraine ? whole : c === russia ? rest : c)) as typeof all;
}
