"use client";

import { geoDistance } from "d3-geo";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Logo from "@/app/Logo";
import Mark from "@/app/Mark";
import BarBuild from "./BarBuild";
import CityHeat from "./CityHeat";
import { Flag, FlagRow } from "./Flag";
import { countryAt, type CountryInfo } from "./geo";
import Globe from "./Globe";
import { CountUp, Fit, useMotionChoice } from "./fx";
import {
  MONTHS,
  MONTHS_LONG,
  WEEKDAYS,
  activityLabel,
  fmtDate,
  fmtDuration,
  fmtNumber,
  fmtPace,
  fmtTimeOfDay,
  pct,
} from "./format";
import ShareButton from "./ShareButton";
import { GROUND_VIEW_MS, MAX_EXPLORED, NewGround } from "./Ground";
import Intensity from "./Intensity";
import Weather from "./Weather";
import { rampColor, themeStyle, useTheme, type Theme } from "./themes";
import type { CityRoutes, GroundYear, Race, Wrapped } from "./types";
import styles from "./wrapped.module.css";

type SlideId = "intro" | "build" | "races" | "map" | "clock" | "totals" | "highlights" | "rhythm" | "weather" | "intensity" | "newground" | "beyond" | "finale" | `city-${number}`;

const EARTH_KM = 40075;
const EVEREST_M = 8849;
const MARATHON_KM = 42.195;

// Video mode: how long each slide stays up before moving on (build and map wait for their animation).
const VIDEO_SLIDE_MS: Partial<Record<SlideId, number>> = {
  intro: 3500,
  totals: 7500,
  highlights: 8000,
  rhythm: 8000,
  clock: 8500,
  weather: 9000,
  intensity: 8000,
  beyond: 6000,
};
const VIDEO_AFTER_ANIMATION_MS = 2500;

export default function Story({
  data,
  years,
  onYear,
  onResynced,
  video = false,
  sharedToken,
}: {
  data: Wrapped;
  years: number[];
  onYear?: (year: number) => void;
  onResynced?: (summary: string) => void;
  video?: boolean;
  /** Set when opened from a share link: hides everything that needs an account. */
  sharedToken?: string;
}) {
  const theme = useTheme();
  const motion = useMotionChoice();
  const slides = useMemo<SlideId[]>(() => {
    const list: SlideId[] = ["intro", "build"];
    if (data.races.length) list.push("races");
    if (data.places.length) list.push("map");
    for (const place of data.top_cities) list.push(`city-${place}`);
    if (data.ground) list.push("newground");
    list.push("totals", "highlights", "rhythm", "clock");
    if (data.intensity.length) list.push("intensity");
    if (data.weather) list.push("weather");
    if (data.other_activities.length) list.push("beyond");
    list.push("finale");
    return list;
  }, [data]);

  const [index, setIndex] = useState(0);
  const [buildDone, setBuildDone] = useState(false);
  const [mapDone, setMapDone] = useState(false);
  const slide = slides[index];
  const cityPlace = slide.startsWith("city-") ? Number(slide.slice(5)) : null;

  // Route lines are bulky, so they load in the background while the first slides play.
  const [cities, setCities] = useState<CityRoutes[] | null>(null);
  const [ground, setGround] = useState<GroundYear | null>(null);
  const [citiesFailed, setCitiesFailed] = useState(false);
  useEffect(() => {
    if (!data.top_cities.length && !data.ground) return;
    let cancelled = false;
    fetch(sharedToken ? `/api/wrapped/shared/${encodeURIComponent(sharedToken)}/routes` : `/api/wrapped/${data.year}/routes`, {
      credentials: "include",
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("routes"))))
      .then((body: { cities: CityRoutes[]; ground: GroundYear | null }) => {
        if (cancelled) return;
        setCities(body.cities);
        setGround(body.ground);
      })
      .catch(() => !cancelled && setCitiesFailed(true));
    return () => {
      cancelled = true;
    };
  }, [data, sharedToken]);
  const blocked = (slide === "build" && !buildDone) || (slide === "map" && !mapDone);

  const next = useCallback(() => {
    if (blocked) return;
    setIndex((i) => Math.min(slides.length - 1, i + 1));
  }, [blocked, slides.length]);
  const prev = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);
  const onBuildDone = useCallback(() => setBuildDone(true), []);
  const onMapDone = useCallback(() => setMapDone(true), []);

  // Video mode plays itself, so a screen recording needs no taps.
  useEffect(() => {
    if (!video) return;
    let ms: number | undefined;
    if (slide === "build") ms = buildDone ? VIDEO_AFTER_ANIMATION_MS : undefined;
    else if (slide === "map") ms = mapDone ? VIDEO_AFTER_ANIMATION_MS + 500 : undefined;
    else if (slide === "races") ms = 4500 + Math.min(data.races.length, 8) * 500;
    else if (cityPlace !== null) {
      const races = cities?.find((c) => c.place === cityPlace)?.routes.filter((r) => r.race).length ?? 0;
      const fresh = ground?.explored.some((c) => c.place === cityPlace);
      ms = 7200 + races * 1300 + (fresh ? 2400 : 0);
    } else if (slide === "newground") {
      const views = ground?.explored.slice(0, MAX_EXPLORED).length ?? 1;
      ms = Math.max(1, views) * GROUND_VIEW_MS + 800;
    } else ms = VIDEO_SLIDE_MS[slide];
    if (ms === undefined) return;
    const timer = window.setTimeout(() => setIndex((i) => Math.min(slides.length - 1, i + 1)), ms);
    return () => window.clearTimeout(timer);
  }, [video, slide, cityPlace, cities, ground, buildDone, mapDone, data.races.length, slides.length]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Enter and Space belong to a focused button or link.
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && (e.target as HTMLElement).closest?.("button, a")) return;
      if (e.key === "ArrowRight" || e.key === " " || e.key === "Enter") {
        e.preventDefault();
        next();
      } else if (e.key === "ArrowLeft") {
        prev();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev]);

  function onTap(e: React.MouseEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest("button, a")) return;
    const x = e.clientX / window.innerWidth;
    if (x < 0.28) prev();
    else next();
  }

  function replay() {
    setBuildDone(false);
    setMapDone(false);
    setIndex(0);
  }

  return (
    <div
      className={`${styles.story} ${video ? styles.video : ""}`}
      data-theme={cityPlace !== null ? "city" : slide}
      data-skin={theme.key}
      data-motion={motion.forced ? "on" : undefined}
      data-flat={theme.flat ? "" : undefined}
      style={themeStyle(theme)}
      onClick={onTap}
    >
      <div className={styles.bg} aria-hidden>
        <span />
        <span />
        <span />
      </div>

      <nav className={styles.progress} aria-label="Story progress">
        {slides.map((id, i) => (
          <span key={id} className={i < index ? styles.segDone : i === index ? styles.segOn : ""} />
        ))}
      </nav>

      <div className={styles.topBar}>
        <span className={styles.brand}>
          <Mark size={18} motion="drop" />
          <Logo /> · Wrapped
        </span>
        {!sharedToken && (
          <div className={`${styles.topRight} ${styles.noVideo}`}>
            <Link href="/account" className={styles.topLink}>
              Account
            </Link>
          </div>
        )}
      </div>

      <section className={styles.slide} key={`${data.year}-${slide}`}>
        {slide === "intro" && (
          <Fit>
            <Intro
              data={data}
              years={years}
              onYear={onYear}
              onStart={next}
              onResynced={onResynced}
            />
          </Fit>
        )}
        {slide === "build" && <BarBuild data={data} onDone={onBuildDone} />}
        {slide === "races" && (
          <Fit>
            <Races races={data.races} places={data.places} />
          </Fit>
        )}
        {slide === "map" && <Globe data={data} onDone={onMapDone} />}
        {cityPlace !== null && (
          <CityHeat city={cities?.find((c) => c.place === cityPlace)} place={data.places[cityPlace]} explored={ground?.explored.find((c) => c.place === cityPlace)} year={data.year} failed={citiesFailed} />
        )}
        {slide === "newground" && (
          <NewGround ground={ground} cities={cities} places={data.places} year={data.year} failed={citiesFailed} />
        )}
        {slide === "totals" && (
          <Fit>
            <Totals data={data} />
          </Fit>
        )}
        {slide === "highlights" && (
          <Fit>
            <Highlights data={data} />
          </Fit>
        )}
        {slide === "rhythm" && (
          <Fit>
            <Rhythm data={data} />
          </Fit>
        )}
        {slide === "clock" && (
          <Fit>
            <Clock data={data} />
          </Fit>
        )}
        {slide === "intensity" && (
          <Fit>
            <Intensity measures={data.intensity} year={data.year} />
          </Fit>
        )}
        {slide === "weather" && data.weather && (
          <Fit>
            <Weather weather={data.weather} />
          </Fit>
        )}
        {slide === "beyond" && (
          <Fit>
            <Beyond data={data} />
          </Fit>
        )}
        {slide === "finale" && (
          <Fit>
            <Finale data={data} years={years} onYear={onYear} onReplay={replay} />
          </Fit>
        )}
      </section>


      {slide !== "intro" && slide !== "finale" && !blocked && (
        <div className={`${styles.hint} ${styles.noVideo}`}>tap →</div>
      )}
    </div>
  );
}

function Intro({
  data,
  years,
  onYear,
  onStart,
  onResynced,
}: {
  data: Wrapped;
  years: number[];
  onYear?: (y: number) => void;
  onStart: () => void;
  onResynced?: (summary: string) => void;
}) {
  const motion = useMotionChoice();
  return (
    <div className={styles.intro}>
      <p className={`${styles.kicker} ${styles.rise}`}>This was my</p>
      <h1 className={styles.bigYear} data-text={data.year}>
        {data.year}
      </h1>
      <p className={`${styles.introSub} ${styles.rise}`} style={{ "--d": "400ms" } as React.CSSProperties}>
        in running
      </p>
      <p className={`${styles.teaser} ${styles.rise}`} style={{ "--d": "700ms" } as React.CSSProperties}>
        {data.totals.runs} runs. {fmtNumber(data.totals.km)} km. {data.totals.races} races.
        <br />
        Let&apos;s run it back.
      </p>
      <span className={styles.rise} style={{ "--d": "850ms" } as React.CSSProperties}>
        <FlagRow countries={yearCountries(data)} size="lg" />
      </span>
      <div className={styles.noVideo}>
        <button className={`${styles.cta} ${styles.rise}`} style={{ "--d": "950ms" } as React.CSSProperties} onClick={onStart}>
          Start ▶
        </button>
        {motion.off && (
          <p className={styles.motionAsk}>
            {motion.forced ? "Playing animations, though this device has them off." : "This device has animations turned off."}
            <button className={styles.ghostBtn} onClick={() => motion.setForced(!motion.forced)}>
              {motion.forced ? "Turn them off" : "Play animations anyway"}
            </button>
          </p>
        )}
      </div>
      {onYear && onResynced && (
        <div className={`${styles.introExtras} ${styles.noVideo}`}>
          {years.length > 1 && <YearChips years={years} current={data.year} onYear={onYear} />}
          <a className={styles.videoBtn} href={`/wrapped?year=${data.year}&video=1`}>
            Video mode: plays by itself, for screen recording
          </a>
          <div className={styles.introTools}>
            <ShareButton year={data.year} hasMaps={data.top_cities.length > 0} />
            <ResyncButton onResynced={onResynced} />
          </div>
          {data.as_of && <p className={styles.asOf}>Synced through {fmtDate(data.as_of, false)} {data.as_of.slice(0, 4)}</p>}
        </div>
      )}
    </div>
  );
}

type ResyncStatus = {
  status: "idle" | "running" | "done" | "error";
  stage?: string;
  months_done?: number;
  months_total?: number;
  inserted?: number;
  updated?: number;
  changed?: number;
  renamed?: number;
  deleted?: number;
  located?: number;
  error?: string | null;
};

function resyncSummary(s: ResyncStatus) {
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const parts: string[] = [];
  if (s.inserted) parts.push(`${plural(s.inserted, "new run")}`);
  if (s.renamed) parts.push(`${s.renamed} renamed`);
  const otherEdits = (s.changed ?? 0) - (s.renamed ?? 0);
  if (otherEdits > 0) parts.push(`${otherEdits} otherwise edited`);
  if (s.deleted) parts.push(`${s.deleted} removed`);
  if (s.located) parts.push(`${s.located} newly located`);
  const checked = (s.updated ?? 0) + (s.inserted ?? 0);
  return parts.length
    ? `Resynced ${checked} activities from Intervals.icu: ${parts.join(", ")}.`
    : `Resynced ${checked} activities from Intervals.icu: everything was already up to date.`;
}

/** Re-pulls all activities from Intervals.icu, showing progress, then reloads the wrapped. */
function ResyncButton({ onResynced }: { onResynced: (summary: string) => void }) {
  const [state, setState] = useState<ResyncStatus | null>(null);
  const reported = useRef(false);
  const running = state?.status === "running";

  useEffect(() => {
    if (!running) return;
    let cancelled = false;
    const timer = window.setInterval(async () => {
      try {
        const response = await fetch("/api/wrapped/resync", { credentials: "include" });
        if (!response.ok || cancelled) return;
        const status: ResyncStatus = await response.json();
        setState(status);
        if (status.status === "done" && !reported.current) {
          reported.current = true;
          onResynced(resyncSummary(status));
        }
      } catch {
        /* keep polling */
      }
    }, 1000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [running, onResynced]);

  async function start() {
    reported.current = false;
    setState({ status: "running", stage: "starting" });
    try {
      const response = await fetch("/api/wrapped/resync", { method: "POST", credentials: "include" });
      setState(response.ok ? await response.json() : { status: "error", error: "Couldn't start the resync." });
    } catch {
      setState({ status: "error", error: "Couldn't start the resync." });
    }
  }

  const pct = state?.months_total ? Math.round(((state.months_done ?? 0) / state.months_total) * 100) : 0;
  return (
    <div className={styles.resync}>
      <button className={styles.resyncBtn} onClick={start} disabled={running}>
        {running ? "Resyncing…" : "↻ Resync all data"}
      </button>
      {running && (
        <div className={styles.resyncProgress}>
          <span className={styles.resyncTrack}>
            <span style={{ width: `${state?.stage === "syncing" ? pct : state?.stage === "starting" ? 2 : 100}%` }} />
          </span>
          <small>
            {state?.stage === "syncing" && state.months_total
              ? `Month ${state.months_done} of ${state.months_total} · ${state.inserted ?? 0} new · ${state.changed ?? 0} changed`
              : state?.stage === "locating new runs"
                ? "Locating new runs…"
                : state?.stage === "cleaning up"
                  ? "Checking for deleted runs…"
                  : "Starting…"}
          </small>
        </div>
      )}
      {state?.status === "error" && <small className={styles.resyncError}>{state.error}</small>}
      {!state && <small className={styles.resyncHint}>Re-pulls every run from Intervals.icu,<br />including edits to old ones</small>}
    </div>
  );
}

/** Countries run in this year, in order of the first run in each. */
function yearCountries(data: Wrapped): CountryInfo[] {
  const first = new Map<string, { country: CountryInfo; date: string }>();
  for (const p of data.places) {
    const c = countryAt(p.lat, p.lng);
    if (!c) continue;
    const seen = first.get(c.name);
    if (!seen || p.first_date < seen.date) first.set(c.name, { country: c, date: p.first_date });
  }
  return [...first.values()].sort((a, b) => a.date.localeCompare(b.date)).map((e) => e.country);
}

function YearChips({ years, current, onYear }: { years: number[]; current: number; onYear: (y: number) => void }) {
  return (
    <div className={styles.years}>
      {years.map((y) => (
        <button key={y} className={y === current ? styles.yearOn : ""} onClick={() => onYear(y)}>
          {y}
        </button>
      ))}
    </div>
  );
}

/** Name for where a race was: the matching place's name, else its country. */
function raceWhere(race: Race, places: Wrapped["places"]) {
  if (race.lat == null || race.lng == null) return null;
  let best: { label: string | null; d: number } | null = null;
  for (const p of places) {
    const d = geoDistance([p.lng, p.lat], [race.lng, race.lat]) * 6371;
    if (d <= 30 && (!best || d < best.d)) best = { label: p.label, d };
  }
  return best?.label ?? countryAt(race.lat, race.lng)?.name ?? null;
}

/** Official distances, so two marathons measured at 42.5 and 42.7 km sort as equals. */
const RACE_KM: Record<string, number> = { "5K": 5, "10K": 10, "Half Marathon": 21.1, Marathon: 42.2 };
const raceKm = (r: Race) => RACE_KM[r.category] ?? r.km;

function Races({ races, places }: { races: Race[]; places: Wrapped["places"] }) {
  const pbs = races.filter((r) => r.is_pb).length;
  const headline =
    pbs === races.length && races.length > 1
      ? `${races.length} races. ${pbs} PBs.`
      : `${races.length} race${races.length === 1 ? "" : "s"}${pbs ? `, ${pbs} PB${pbs === 1 ? "" : "s"}` : ""}.`;
  // Keep the whole list arriving within ~2s, however many races there are.
  const step = Math.min(220, 2000 / Math.max(1, races.length));
  return (
    <div className={styles.races}>
      <p className={`${styles.kicker} ${styles.rise}`}>Race day</p>
      <h2 className={`${styles.h2} ${styles.rise}`} style={{ "--d": "120ms" } as React.CSSProperties}>
        {headline}
      </h2>
      <ol
        className={`${styles.raceList} ${races.length > 6 ? styles.raceListTwoCol : ""} ${races.length > 8 ? styles.raceListDense : ""}`}
      >
        {/* Shortest first; the same distance in date order. */}
        {[...races].sort((a, b) => raceKm(a) - raceKm(b) || a.date.localeCompare(b.date)).map((race, i) => (
          <RaceRow key={race.id} race={race} where={raceWhere(race, places)} delay={350 + i * step} />
        ))}
      </ol>
    </div>
  );
}

function RaceRow({ race, where, delay }: { race: Race; where: string | null; delay: number }) {
  const best = race.previous_best_s;
  return (
    <li className={`${styles.raceRow} ${styles.pop}`} style={{ "--d": `${delay}ms` } as React.CSSProperties}>
      <span className={`${styles.raceCat} ${race.category === "Marathon" ? styles.raceCatLong : ""}`}>{race.category === "Half Marathon" ? "Half" : race.category}</span>
      <span className={styles.raceMain}>
        <strong>
          <Flag country={countryAt(race.lat, race.lng)} />
          {race.name}
        </strong>
        <span className={styles.raceMeta}>
          {fmtDate(race.date)}
          {where ? ` · ${where}` : ""}
        </span>
        <span className={styles.raceEffort}>
          {fmtPace(race.time_s / race.km)}/km
          {race.hr_avg ? ` · ${race.hr_avg} bpm` : ""}
        </span>
      </span>
      <span className={styles.raceClock}>{fmtDuration(race.time_s)}</span>
      <span className={styles.raceResult}>
        {race.first_time ? (
          <span className={styles.pb}>Debut</span>
        ) : race.is_pb && best ? (
          <span className={`${styles.pb} ${styles.pbGood}`}>−{fmtDuration(best - race.time_s)} PB</span>
        ) : best ? (
          <span className={`${styles.raceDelta} ${styles.slower}`}>+{fmtDuration(race.time_s - best)}</span>
        ) : null}
      </span>
    </li>
  );
}

function Stat({
  label,
  value,
  unit,
  digits = 0,
  delay,
  format,
  big,
}: {
  label: string;
  value: number;
  unit?: string;
  digits?: number;
  delay: number;
  format?: (v: number) => string;
  big?: boolean;
}) {
  return (
    <div className={`${styles.stat} ${big ? styles.statBig : ""} ${styles.pop}`} style={{ "--d": `${delay}ms` } as React.CSSProperties}>
      <span className={styles.statLabel}>{label}</span>
      <span className={styles.statValue}>
        <CountUp value={value} digits={digits} delay={delay} format={format} />
        {unit && <small>{unit}</small>}
      </span>
    </div>
  );
}

function Totals({ data }: { data: Wrapped }) {
  const t = data.totals;
  const p = data.previous_year;
  const hours = t.moving_s / 3600;
  const kmDelta = p ? pct(t.km, p.km) : null;
  const runsDelta = p ? t.runs - p.runs : null;
  const paceDelta = p && t.avg_pace_s && p.avg_pace_s ? Math.round(t.avg_pace_s - p.avg_pace_s) : null;
  return (
    <div className={styles.totals}>
      <p className={`${styles.kicker} ${styles.rise}`}>The year in numbers</p>
      <div className={styles.statGrid}>
        <Stat big label="Distance" value={t.km} unit="km" delay={150} />
        <Stat label="Runs" value={t.runs} delay={350} />
        <Stat label="Time on feet" value={hours} unit="h" delay={500} />
        <Stat label="Climbed" value={t.elevation_m} unit="m" delay={650} />
        <Stat label="Avg pace" value={t.avg_pace_s ?? 0} unit="/km" delay={800} format={fmtPace} />
        <Stat label="Calories" value={t.calories} unit="kcal" delay={950} format={(v) => (v >= 10000 ? `${Math.round(v / 1000)}k` : fmtNumber(v))} />
      </div>
      <div className={`${styles.equivs} ${styles.rise}`} style={{ "--d": "2400ms" } as React.CSSProperties}>
        <span>
          <b>{fmtNumber(t.km / MARATHON_KM, 1)}</b> marathons back to back
        </span>
        <span>
          <b>{fmtNumber(t.elevation_m / EVEREST_M, 1)}×</b> up Everest
        </span>
        <span>
          <b>{fmtNumber((t.km / EARTH_KM) * 100, 1)}%</b> of the way around the Earth
        </span>
        <span>
          <b>{fmtNumber(hours / 24, 1)}</b> full days of running
        </span>
      </div>
      {p && (
        <div className={`${styles.versus} ${styles.rise}`} style={{ "--d": "2800ms" } as React.CSSProperties}>
          <span className={styles.versusLabel}>vs {data.year - 1}</span>
          {kmDelta !== null && (
            <span className={kmDelta >= 0 ? styles.up : styles.down}>
              {kmDelta >= 0 ? "+" : ""}
              {kmDelta}% distance
            </span>
          )}
          {runsDelta !== null && (
            <span className={runsDelta >= 0 ? styles.up : styles.down}>
              {runsDelta >= 0 ? "+" : ""}
              {runsDelta} runs
            </span>
          )}
          {paceDelta !== null && paceDelta !== 0 && (
            <span className={paceDelta < 0 ? styles.up : styles.down}>
              {paceDelta < 0 ? `${-paceDelta}s/km faster` : `${paceDelta}s/km slower`} on average
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function Highlight({
  label,
  value,
  detail,
  flag,
  delay,
}: {
  label: string;
  value: string;
  detail: string;
  flag?: CountryInfo | null;
  delay: number;
}) {
  return (
    <div className={`${styles.hl} ${styles.pop}`} style={{ "--d": `${delay}ms` } as React.CSSProperties}>
      <span className={styles.statLabel}>{label}</span>
      <span className={styles.hlValue}>{value}</span>
      <span className={styles.hlDetail}>
        <Flag country={flag} />
        {detail}
      </span>
    </div>
  );
}

function Highlights({ data }: { data: Wrapped }) {
  const h = data.highlights;
  const items: { label: string; value: string; detail: string; flag?: CountryInfo | null }[] = [];
  if (h.longest_run)
    items.push({
      flag: countryAt(h.longest_run.lat, h.longest_run.lng),
      label: "Longest run",
      value: `${h.longest_run.km.toFixed(1)} km`,
      detail: `${h.longest_run.name} · ${fmtDate(h.longest_run.date)}`,
    });
  if (h.fastest_run)
    items.push({
      flag: countryAt(h.fastest_run.lat, h.fastest_run.lng),
      label: "Fastest run",
      value: `${fmtPace(h.fastest_run.pace_s)} /km`,
      detail: `${h.fastest_run.km.toFixed(1)} km · ${h.fastest_run.name}`,
    });
  if (h.biggest_week)
    items.push({
      label: "Biggest week",
      value: `${fmtNumber(h.biggest_week.km, 1)} km`,
      detail: `${h.biggest_week.runs} runs, week of ${fmtDate(h.biggest_week.start, false)}`,
    });
  if (h.longest_streak)
    items.push({
      label: "Longest streak",
      value: `${h.longest_streak.days} days`,
      detail: `${fmtDate(h.longest_streak.start, false)} → ${fmtDate(h.longest_streak.end, false)}`,
    });
  if (h.hilliest_run)
    items.push({
      flag: countryAt(h.hilliest_run.lat, h.hilliest_run.lng),
      label: "Hilliest run",
      value: `${fmtNumber(h.hilliest_run.elevation_m)} m`,
      detail: `${h.hilliest_run.name} · ${h.hilliest_run.km.toFixed(1)} km`,
    });
  items.push({
    label: "Months with a run",
    value: `${h.months_active} / 12`,
    detail: h.months_active === 12 ? "Never missed a month" : "Room to grow",
  });
  if (h.earliest_run)
    items.push({
      flag: countryAt(h.earliest_run.lat, h.earliest_run.lng),
      label: "Earliest start",
      value: fmtTimeOfDay(h.earliest_run.date),
      detail: `${h.earliest_run.name} · ${fmtDate(h.earliest_run.date)}`,
    });
  if (h.busiest_month)
    items.push({
      label: "Busiest month",
      value: MONTHS_LONG[h.busiest_month.month - 1],
      detail: `${fmtNumber(h.busiest_month.km, 1)} km over ${h.busiest_month.runs} runs`,
    });

  return (
    <div className={styles.highlights}>
      <p className={`${styles.kicker} ${styles.rise}`}>My standouts</p>
      <div className={styles.hlGrid}>
        {items.map((item, i) => (
          <Highlight key={item.label} {...item} delay={150 + i * 140} />
        ))}
      </div>
    </div>
  );
}

const SLOT_LABELS: Record<string, string> = {
  dawn: "Before 7am",
  morning: "7–11am",
  midday: "11am–2pm",
  afternoon: "2–6pm",
  evening: "After 6pm",
};
const SLOT_PERSONA: Record<string, string> = {
  dawn: "Dawn patrol",
  morning: "Morning runner",
  midday: "Lunch-break runner",
  afternoon: "Afternoon runner",
  evening: "Night owl",
};

function Rhythm({ data }: { data: Wrapped }) {
  const h = data.highlights;
  const maxDayKm = Math.max(1, ...h.weekdays.map((d) => d.km));
  const favDay = [...h.weekdays].sort((a, b) => b.km - a.km)[0];
  const totalRuns = Math.max(1, data.totals.runs);
  const favSlot = [...h.time_of_day].sort((a, b) => b.runs - a.runs)[0];
  const maxSlot = Math.max(1, ...h.time_of_day.map((s) => s.runs));
  const m = h.milestones;

  return (
    <div className={styles.rhythm}>
      <p className={`${styles.kicker} ${styles.rise}`}>My rhythm</p>
      <h2 className={`${styles.h2} ${styles.rise}`} style={{ "--d": "100ms" } as React.CSSProperties}>
        {favSlot?.runs ? SLOT_PERSONA[favSlot.slot] : "Runner"}, {favDay ? WEEKDAYS[favDay.day] : ""} devotee
      </h2>

      <div className={styles.rhythmGrid}>
        <div className={styles.panel}>
          <span className={styles.statLabel}>Kilometres by weekday</span>
          <div className={styles.dayBars}>
            {h.weekdays.map((d, i) => (
              <div key={d.day} className={styles.dayBar}>
                <span className={`${styles.dayKm} ${styles.reveal}`} style={{ "--d": `${300 + i * 90}ms` } as React.CSSProperties}>{Math.round(d.km)}</span>
                <span
                  className={`${styles.dayFill} ${d.day === favDay?.day ? styles.dayFav : ""}`}
                  style={{ "--h": `${(d.km / maxDayKm) * 100}%`, "--d": `${300 + i * 90}ms` } as React.CSSProperties}
                />
                <span className={styles.dayLabel}>{WEEKDAYS[d.day].slice(0, 3)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className={styles.panel}>
          <span className={styles.statLabel}>When I head out</span>
          <ul className={styles.slots}>
            {h.time_of_day.map((s, i) => (
              <li key={s.slot}>
                <span>{SLOT_LABELS[s.slot]}</span>
                <span className={styles.slotTrack}>
                  <span
                    className={`${styles.slotFill} ${s.slot === favSlot?.slot ? styles.dayFav : ""}`}
                    style={{ "--w": `${(s.runs / maxSlot) * 100}%`, "--d": `${500 + i * 110}ms` } as React.CSSProperties}
                  />
                </span>
                <b className={styles.reveal} style={{ "--d": `${500 + i * 110}ms` } as React.CSSProperties}>
                  {Math.round((s.runs / totalRuns) * 100)}%
                </b>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className={styles.milestones}>
        {[
          { label: "runs over 5 km", value: m["5k"] },
          { label: "over 10 km", value: m["10k"] },
          { label: "half marathon+", value: m.half },
          { label: "marathon+", value: m.marathon },
        ].map((item, i) => (
          <div key={item.label} className={`${styles.milestone} ${styles.pop}`} style={{ "--d": `${1100 + i * 150}ms` } as React.CSSProperties}>
            <CountUp value={item.value} delay={1100 + i * 150} duration={1200} />
            <span>{item.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function fmtHour(hour: number) {
  const h = hour % 12 || 12;
  return `${h}${hour < 12 ? "am" : "pm"}`;
}

function bandLabel(b: Wrapped["highlights"]["distance_bands"][number]) {
  if (b.key === "ultra") return `Ultra ${b.min_km} km+`;
  if (b.max_km === null || b.key.endsWith("+")) return `${b.min_km} km+`;
  return b.min_km === 0 ? `Under ${b.max_km} km` : `${b.min_km}–${b.max_km} km`;
}

/** Colour for an hour of the day. Ramp themes follow the sun along their pace scale. */
function hourColor(hour: number, theme: Theme) {
  if (theme.hours === "ramp") {
    const daylight = (1 - Math.cos((2 * Math.PI * hour) / 24)) / 2; // 0 at midnight, 1 at noon
    return rampColor(theme.pace, 0.15 + daylight * 0.85);
  }
  // Original spectrum: night blues, day pinks, dusk violet.
  const stops: [number, number][] = [
    [0, 230], [5, 250], [11, 330], [16, 345], [19, 280], [22, 235], [24, 230],
  ];
  for (let i = 1; i < stops.length; i++) {
    const [h1, c1] = stops[i - 1];
    const [h2, c2] = stops[i];
    if (hour < h2) {
      const t = (hour - h1) / (h2 - h1);
      const hue = c1 + (c2 - c1) * t;
      return `hsl(${hue} 90% 62%)`;
    }
  }
  return "hsl(230 90% 62%)";
}

function Clock({ data }: { data: Wrapped }) {
  const theme = useTheme();
  const hours = data.highlights.hours;
  const bands = data.highlights.distance_bands;
  const totalRuns = Math.max(1, data.totals.runs);
  const peak = hours.reduce((best, h) => (h.runs > best.runs ? h : best), hours[0]);
  const maxHour = Math.max(1, ...hours.map((h) => h.runs));
  // Most runs wins; a tie goes to the band with more kilometres.
  const sweet = bands.reduce(
    (best, b) => (b.runs > best.runs || (b.runs === best.runs && b.km > best.km) ? b : best),
    bands[0],
  );
  const maxBand = Math.max(1, ...bands.map((b) => b.runs));

  return (
    <div className={styles.clock}>
      <p className={`${styles.kicker} ${styles.rise}`}>When and how far</p>
      <h2 className={`${styles.h2} ${styles.rise}`} style={{ "--d": "100ms" } as React.CSSProperties}>
        Out the door at {fmtHour(peak.hour)}, {bandLabel(sweet).replace("Under ", "under ")} at a time
      </h2>

      <div className={styles.clockGrid}>
        <div className={styles.panel}>
          <span className={styles.statLabel}>Start time</span>
          <div className={styles.hourBars}>
            {hours.map((h, i) => (
              <div key={h.hour} className={styles.hourBar} title={`${fmtHour(h.hour)}: ${h.runs} runs`}>
                {h.hour === peak.hour && h.runs > 0 && (
                  <span className={`${styles.hourPeak} ${styles.reveal}`} style={{ "--d": `${250 + i * 45}ms` } as React.CSSProperties}>
                    {h.runs}
                  </span>
                )}
                <span
                  className={`${styles.hourFill} ${h.hour === peak.hour ? styles.dayFav : ""}`}
                  style={
                    {
                      "--h": `${(h.runs / maxHour) * 100}%`,
                      "--d": `${250 + i * 45}ms`,
                      background: h.hour === peak.hour ? undefined : hourColor(h.hour, theme),
                    } as React.CSSProperties
                  }
                />
              </div>
            ))}
          </div>
          <div className={styles.hourAxis} aria-hidden>
            <span>12am</span>
            <span>6am</span>
            <span>12pm</span>
            <span>6pm</span>
            <span>12am</span>
          </div>
          <p className={`${styles.clockNote} ${styles.reveal}`} style={{ "--d": `${250 + 23 * 45}ms` } as React.CSSProperties}>
            Busiest hour: <b>{fmtHour(peak.hour)}–{fmtHour((peak.hour + 1) % 24)}</b>, {peak.runs} runs (
            {Math.round((peak.runs / totalRuns) * 100)}%)
          </p>
        </div>

        <div className={styles.panel}>
          <span className={styles.statLabel}>Run length</span>
          <ul className={styles.bands}>
            {bands.map((b, i) => (
              <li key={b.key} className={b.key === sweet.key ? styles.bandSweet : ""}>
                <span className={styles.bandLabel}>{bandLabel(b)}</span>
                <span className={styles.slotTrack}>
                  <span
                    className={`${styles.slotFill} ${b.key === sweet.key ? styles.dayFav : ""}`}
                    style={{ "--w": `${(b.runs / maxBand) * 100}%`, "--d": `${900 + i * 90}ms` } as React.CSSProperties}
                  />
                </span>
                <b className={styles.reveal} style={{ "--d": `${900 + i * 90}ms` } as React.CSSProperties}>
                  {b.runs}
                </b>
              </li>
            ))}
          </ul>
          <p className={`${styles.clockNote} ${styles.reveal}`} style={{ "--d": `${900 + (bands.length - 1) * 90}ms` } as React.CSSProperties}>
            Sweet spot: <b>{bandLabel(sweet)}</b>, {sweet.runs} runs ({Math.round((sweet.runs / totalRuns) * 100)}%)
          </p>
        </div>
      </div>
    </div>
  );
}

function Beyond({ data }: { data: Wrapped }) {
  const items = data.other_activities.slice(0, 6);
  const otherHours = data.other_activities.reduce((s, a) => s + a.moving_s, 0) / 3600;
  const runHours = data.totals.moving_s / 3600;
  return (
    <div className={styles.beyond}>
      <p className={`${styles.kicker} ${styles.rise}`}>Beyond the run</p>
      <h2 className={`${styles.h2} ${styles.rise}`} style={{ "--d": "100ms" } as React.CSSProperties}>
        Another <CountUp value={otherHours} delay={300} /> hours of training
      </h2>
      <div className={styles.beyondList}>
        {items.map((a, i) => (
          <div key={a.type} className={`${styles.beyondRow} ${styles.pop}`} style={{ "--d": `${400 + i * 140}ms` } as React.CSSProperties}>
            <span className={styles.beyondName}>{activityLabel(a.type)}</span>
            <span className={styles.beyondCount}>
              {a.count} session{a.count === 1 ? "" : "s"}
            </span>
            <span className={styles.beyondHours}>{fmtNumber(a.moving_s / 3600)} h</span>
          </div>
        ))}
      </div>
      <p className={`${styles.muted} ${styles.rise}`} style={{ "--d": "1900ms" } as React.CSSProperties}>
        All in: {fmtNumber(runHours + otherHours)} hours of moving this year.
      </p>
    </div>
  );
}

function Finale({
  data,
  years,
  onYear,
  onReplay,
}: {
  data: Wrapped;
  years: number[];
  onYear?: (y: number) => void;
  onReplay: () => void;
}) {
  const t = data.totals;
  const maxKm = Math.max(1, ...data.months.map((m) => m.km));
  const pbs = data.races.filter((r) => r.is_pb).length;
  const busiest = data.highlights.busiest_month;
  return (
    <div className={styles.finale}>
      <div className={`${styles.poster} ${styles.pop}`}>
        <div className={styles.posterHead}>
          <span>{data.display_name || "My"} · Running</span>
          <b>{data.year}</b>
        </div>
        <FlagRow countries={yearCountries(data)} />
        <div className={styles.posterKm}>
          <CountUp value={t.km} delay={200} />
          <small>km</small>
        </div>
        <div className={styles.posterBars} aria-hidden>
          {data.months.map((m) => (
            <span key={m.month} title={`${MONTHS[m.month - 1]}: ${m.km} km`}>
              <i
                style={{ "--h": `${(m.km / maxKm) * 100}%`, "--d": `${300 + m.month * 60}ms` } as React.CSSProperties}
              />
            </span>
          ))}
        </div>
        <dl className={`${styles.posterStats} ${styles.reveal}`} style={{ "--d": "1020ms" } as React.CSSProperties}>
          <div>
            <dt>Runs</dt>
            <dd>{t.runs}</dd>
          </div>
          <div>
            <dt>Hours</dt>
            <dd>{fmtNumber(t.moving_s / 3600)}</dd>
          </div>
          <div>
            <dt>Avg pace</dt>
            <dd>{fmtPace(t.avg_pace_s)}</dd>
          </div>
          <div>
            <dt>Races</dt>
            <dd>{t.races}</dd>
          </div>
          <div>
            <dt>PBs</dt>
            <dd>{pbs}</dd>
          </div>
          <div>
            <dt>Best month</dt>
            <dd>{busiest ? MONTHS[busiest.month - 1] : "–"}</dd>
          </div>
        </dl>
      </div>
      <div className={`${styles.finaleActions} ${styles.noVideo}`}>
        <button className={styles.cta} onClick={onReplay}>
          ↺ Replay
        </button>
        {onYear && <ShareButton year={data.year} hasMaps={data.top_cities.length > 0} />}
        {onYear && years.length > 1 && <YearChips years={years} current={data.year} onYear={onYear} />}
      </div>
    </div>
  );
}
