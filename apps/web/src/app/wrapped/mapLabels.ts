type Pt = [number, number];
export type MapLabel = { name: string; at: Pt; edge: Pt; left: number; top: number; width: number; cost: number };

export const LABEL_FONT = "600 11px"; // as .mapNames
const HEIGHT = 16;
const CELL = 6; // the map is checked for routes in squares this big
const AWAY = [20, 40, 66, 95];
const DIRECTIONS: Pt[] = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.75, 0.75], [-0.75, 0.75], [0.75, -0.75], [-0.75, -0.75]];

/** Points a few pixels apart all along a route, so that half-way through them is half-way along it. */
function along(lines: Pt[][]): Pt[] {
  const out: Pt[] = [];
  for (const line of lines)
    for (let i = 1; i < line.length; i++) {
      const [[ax, ay], [bx, by]] = [line[i - 1], line[i]];
      const steps = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / 3));
      for (let k = 0; k < steps; k++) out.push([ax + ((bx - ax) * k) / steps, ay + ((by - ay) * k) / steps]);
    }
  return out;
}

/**
 * A spot on the map for each name, with the point on its route to point at: close by, inside `area`
 * [left, top, right, bottom], from the middle of the route if it can, off the other names, clear of the city centre and over as little of the routes as possible. In CSS pixels.
 */
export function placeLabels(names: { name: string; width: number; route: Pt[][] }[], routes: Pt[][], keepClear: Pt | null, area: [number, number, number, number]): MapLabel[] {
  const [x0, y0, x1, y1] = area;
  const races = names.map((n) => ({ ...n, route: along(n.route) }));
  const busy = new Set<string>();
  for (const [x, y] of along(routes)) busy.add(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`);
  const placed: MapLabel[] = [];
  const touches = (left: number, top: number, width: number, gap: number) =>
    placed.some((p) => left < p.left + p.width + gap && left + width + gap > p.left && top < p.top + HEIGHT + gap && top + HEIGHT + gap > p.top);
  for (const race of races) {
    const width = Math.min(race.width, x1 - x0);
    const inside = race.route.filter(([x, y]) => x > x0 && x < x1 && y > y0 && y < y1);
    if (!inside.length) continue;
    // Pointing where two races overlap wouldn't say which one is meant.
    const others = new Set(races.filter((o) => o !== race).flatMap((o) => o.route.map(([x, y]) => `${Math.floor(x / 12)},${Math.floor(y / 12)}`)));
    const shared = ([x, y]: Pt) => [-1, 0, 1].some((i) => [-1, 0, 1].some((j) => others.has(`${Math.floor(x / 12) + i},${Math.floor(y / 12) + j}`)));
    let best: { cost: number; label: MapLabel } | null = null;
    for (let i = 0; i < 20; i++) {
      const at = inside[Math.floor(((i + 0.5) / 20) * inside.length)];
      const nearCentre = keepClear && Math.hypot(at[0] - keepClear[0], at[1] - keepClear[1]) < 26;
      const middle = race.route.length / 2;
      const unclear = (shared(at) ? 25 : 0) + (nearCentre ? 30 : 0) + (14 * Math.abs(race.route.indexOf(at) - middle)) / middle;
      for (const [dx, dy] of DIRECTIONS)
        for (const away of AWAY) {
          const left = at[0] + dx * away + (dx > 0 ? 0 : dx < 0 ? -width : -width / 2);
          const top = at[1] + dy * away + (dy > 0 ? 0 : dy < 0 ? -HEIGHT : -HEIGHT / 2);
          if (left < x0 || top < y0 || left + width > x1 || top + HEIGHT > y1 || touches(left, top, width, 6)) continue;
          let cost = away / 20 + unclear;
          for (let x = Math.floor(left / CELL); x <= (left + width) / CELL; x++) for (let y = Math.floor(top / CELL); y <= (top + HEIGHT) / CELL; y++) if (busy.has(`${x},${y}`)) cost += 3;
          if (keepClear && keepClear[0] > left - 16 && keepClear[0] < left + width + 16 && keepClear[1] > top - 16 && keepClear[1] < top + HEIGHT + 16) cost += 30;
          if (best && cost >= best.cost) continue;
          const edge: Pt = [Math.min(left + width, Math.max(left, at[0])), Math.min(top + HEIGHT, Math.max(top, at[1]))];
          best = { cost, label: { name: race.name, at, edge, left, top, width, cost } };
        }
    }
    if (best) placed.push(best.label);
  }
  return placed;
}
