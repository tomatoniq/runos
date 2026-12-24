import { countryAt } from "./geo";
import type { Wrapped } from "./types";

// Flags as data: URLs, so an <img> has its picture at once instead of asking the server.
const ready = new Map<string, string>();
const GIVE_UP_MS = 3000;

export const flagSrc = (code: string) => ready.get(code) ?? `/flags/${code}.svg`;

async function load(code: string) {
  const response = await fetch(`/flags/${code}.svg`);
  if (!response.ok) return;
  const src = `data:image/svg+xml,${encodeURIComponent(await response.text())}`;
  const image = new Image();
  image.src = src;
  await image.decode();
  ready.set(code, src);
}

/** Gets every flag a year can show. Wait for it before showing the year; it never fails. */
export async function loadFlags(data: Wrapped) {
  const spots = [...data.runs, ...data.places, ...data.races.flatMap((r) => r.previous_best ?? [])];
  const codes = new Set(spots.map((s) => countryAt(s.lat, s.lng)?.code).filter((c): c is string => !!c && !ready.has(c)));
  await Promise.race([
    Promise.allSettled([...codes].map(load)),
    new Promise((resolve) => setTimeout(resolve, GIVE_UP_MS)), // a slow flag shouldn't hold up the year
  ]);
}
