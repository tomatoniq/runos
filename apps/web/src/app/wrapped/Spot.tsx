import { geoDistance } from "d3-geo";
import { Flag } from "./Flag";
import { countryAt } from "./geo";
import type { Wrapped } from "./types";
import styles from "./wrapped.module.css";

type Located = { lat: number | null; lng: number | null };

/** The city something happened in, or its country if the place has no name. */
export function spotName(at: Located, places: Wrapped["places"]) {
  if (at.lat == null || at.lng == null) return null;
  let best: { label: string | null; d: number } | null = null;
  for (const p of places) {
    const d = geoDistance([p.lng, p.lat], [at.lng, at.lat]) * 6371;
    if (d <= 30 && (!best || d < best.d)) best = { label: p.label, d };
  }
  return best?.label ?? countryAt(at.lat, at.lng)?.name ?? null;
}

/** A flag and the place it belongs to. Flags only ever go next to a place's name. */
export function Spot({ at, name }: { at: Located; name: string | null }) {
  if (!name) return null;
  return (
    <span className={styles.spot}>
      <Flag country={countryAt(at.lat, at.lng)} />
      {name}
    </span>
  );
}
