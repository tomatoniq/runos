import type { Recording } from "./types";

/**
 * How far the run had got at each moment, from its start, and how long it took: a replay keeps to the clock, so that
 * the line goes as fast as the runner did, and stops where they stopped.
 */
export function pacing(points: Recording["points"]) {
  // The seconds come as whole ones, which up close makes an even pace look uneven: evened out by no more than was rounded off.
  let at = points.map((p) => p[3]);
  for (let pass = 0; pass < 4; pass++) at = at.map((s, i) => (i && i < at.length - 1 ? Math.min(points[i][3] + 0.5, Math.max(points[i][3] - 0.5, (at[i - 1] + s + at[i + 1]) / 3)) : s));
  const seconds = at[at.length - 1];
  const metres = (clock: number) => {
    if (clock >= seconds) return points[points.length - 1][2];
    let [low, high] = [0, at.length - 1];
    while (high - low > 1) {
      const mid = (low + high) >> 1;
      if (at[mid] <= clock) low = mid;
      else high = mid;
    }
    const t = at[high] > at[low] ? Math.max(0, (clock - at[low]) / (at[high] - at[low])) : 1;
    return points[low][2] + (points[high][2] - points[low][2]) * t;
  };
  return { seconds, metres };
}
