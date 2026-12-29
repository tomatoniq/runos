"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Logo from "@/app/Logo";
import Mark from "@/app/Mark";
import BarBuild from "./BarBuild";
import CityHeat from "./CityHeat";
import Details, { info, pickAt, type Picked } from "./Details";
import { FlagRow } from "./Flag";
import { Spot, spotName } from "./Spot";
import { countryAt, type CountryInfo } from "./geo";
import Globe, { loadDetailedCountries } from "./Globe";
import { CountUp, Fit, useMotionChoice, useTimeBar } from "./fx";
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
import Intensity, { intensityBy } from "./Intensity";
import Weeks, { weekByWeek } from "./Weeks";
import Weather, { deg, Icon as WeatherIcon } from "./Weather";
import Scale from "./Scale";
import { chooseTheme, rampColor, THEMES, themeStyle, useTheme, type Theme } from "./themes";
import type { NewGround, Race, RunItem, Wrapped, YearRoutes } from "./types";
import styles from "./wrapped.module.css";

type SlideId = "intro" | "build" | "races" | "map" | "totals" | "weekruns" | "highlights" | "rhythm" | "weather" | "weatherkm" | "intensity" | "beyond" | "finale" | `city-${number}`;


// Video mode: how long each slide stays up before moving on (build and map wait for their animation).
const VIDEO_SLIDE_MS: Partial<Record<SlideId, number>> = {
  intro: 3500,
  totals: 7500,
  weekruns: 9500,
  highlights: 9500,
  rhythm: 9500,
  weather: 9000,
  weatherkm: 9000,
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
  routes,
}: {
  data: Wrapped;
  years: number[];
  onYear?: (year: number) => void;
  onResynced?: (summary: string) => void;
  video?: boolean;
  /** The maps' data: undefined while loading, null if that failed. */
  routes: YearRoutes | null | undefined;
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
    list.push("totals", "highlights");
    if (data.runs.length) list.push("weekruns");
    list.push("rhythm");
    if (intensityBy(data.intensity)) list.push("intensity");
    if (data.weather) list.push("weather", "weatherkm");
    if (data.other_activities.length) list.push("beyond");
    list.push("finale");
    return list;
  }, [data]);

  const [index, setIndex] = useState(0);
  const [buildDone, setBuildDone] = useState(false);
  const [mapDone, setMapDone] = useState(false);
  const slide = slides[index];
  const cityPlace = slide.startsWith("city-") ? Number(slide.slice(5)) : null;

  const cities = routes?.cities ?? null;
  const newGround = routes?.new_ground ?? null;
  const citiesFailed = routes === null;
  const animating = (slide === "build" && !buildDone) || (slide === "map" && !mapDone);
  const [picked, setPicked] = useState<Picked | null>(null);

  const next = useCallback(() => setIndex((i) => Math.min(slides.length - 1, i + 1)), [slides.length]);
  const prev = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);
  const onBuildDone = useCallback(() => setBuildDone(true), []);
  const onMapDone = useCallback(() => setMapDone(true), []);

  // Get the globe's detailed map ready before it's needed.
  useEffect(() => void loadDetailedCountries().catch(() => {}), []);
  useEffect(() => setPicked(null), [index, data]);
  // Mark what the open card is about.
  useEffect(() => {
    const el = picked?.kind === "run" ? (document.querySelector(`section [data-run="${CSS.escape(picked.key)}"]`) ?? picked.el) : picked?.el;
    el?.setAttribute("data-picked", "");
    return () => el?.removeAttribute("data-picked");
  }, [picked]);

  // The current segment at the top fills over the slide's animations or, in video mode, for as long as it's up.
  const { ref: barRef, reset: resetBar, left: barLeft } = useTimeBar();
  const sectionRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => resetBar(), [index, data, resetBar]); // before a slide's own effects report their time
  const waits = slide === "build" || slide === "map";
  const onLeft = useCallback(
    (ms: number) => {
      if (!video) barLeft(ms);
      else if (waits) barLeft(ms + VIDEO_AFTER_ANIMATION_MS);
    },
    [video, waits, barLeft],
  );
  useEffect(() => {
    // The city maps, the build and the globe report theirs; the rest is read off the animations.
    if (waits || cityPlace !== null || (video && slide !== "finale")) return;
    const frame = requestAnimationFrame(() => {
      const ends = (sectionRef.current?.getAnimations({ subtree: true }) ?? []).map((a) => Number(a.effect?.getComputedTiming().endTime)).filter(Number.isFinite);
      barLeft(Math.max(0, ...ends));
    });
    return () => cancelAnimationFrame(frame);
  }, [slide, waits, cityPlace, video, data, barLeft]);

  // Video mode plays itself, so a screen recording needs no taps.
  useEffect(() => {
    if (!video) return;
    let ms: number | undefined;
    if (slide === "build") ms = buildDone ? VIDEO_AFTER_ANIMATION_MS : undefined;
    else if (slide === "map") ms = mapDone ? VIDEO_AFTER_ANIMATION_MS + 500 : undefined;
    else if (slide === "races") ms = 4500 + Math.min(data.races.length, 8) * 500;
    else if (cityPlace !== null) {
      const city = cities?.find((c) => c.place === cityPlace);
      const races = city?.routes.filter((r) => r.race).length ?? 0;
      ms = 7200 + races * 1300 + (city?.new_ground ? 2400 : 0);
    } else ms = VIDEO_SLIDE_MS[slide];
    if (ms === undefined) return;
    barLeft(ms);
    const timer = window.setTimeout(() => setIndex((i) => Math.min(slides.length - 1, i + 1)), ms);
    return () => window.clearTimeout(timer);
  }, [video, slide, cityPlace, cities, buildDone, mapDone, data.races.length, slides.length, barLeft]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Enter and Space belong to a focused button or link.
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && (e.target as HTMLElement).closest?.("button, a")) return;
      if (e.key === "ArrowRight" || e.key === " " || e.key === "Enter") {
        e.preventDefault();
        next();
      } else if (e.key === "ArrowLeft") {
        prev();
      } else if (e.key === "Escape") setPicked(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev]);

  function onTap(e: React.MouseEvent<HTMLDivElement>) {
    const target = e.target as Element;
    if (video || target.closest("button, a")) return;
    const found = pickAt(target, e.clientX, e.clientY);
    setPicked(found && found.el !== picked?.el ? found : null);
  }

  // Swiping sideways changes slide.
  const touch = useRef<{ x: number; y: number; id: number } | null>(null);
  const swiped = useRef(0);
  function onPointerDown(e: React.PointerEvent) {
    swiped.current = 0;
    // A second finger means a pinch, not a swipe.
    touch.current = e.pointerType === "touch" && e.isPrimary ? { x: e.clientX, y: e.clientY, id: e.pointerId } : null;
  }
  function onPointerUp(e: React.PointerEvent) {
    const from = touch.current;
    touch.current = null;
    if (!from || from.id !== e.pointerId) return;
    const dx = e.clientX - from.x;
    if (Math.abs(dx) < 45 || Math.abs(dx) < 1.5 * Math.abs(e.clientY - from.y)) return;
    swiped.current = e.timeStamp;
    if (dx < 0) next();
    else prev();
  }

  // Every city keeps room for the longest key, so the map never changes size.
  const mostRaces = Math.max(0, ...data.top_cities.map((i) => data.places[i].race_types.length));
  const title =
    cityPlace !== null
      ? theme.plain ? "Routes in" : "My routes in"
      : slide === "build"
        ? theme.plain ? `Every run in ${data.year}` : `${data.year}, one run at a time`
        : (theme.plain ? PLAIN_TITLES : TITLES)[slide];

  function replay() {
    setBuildDone(false);
    setMapDone(false);
    setIndex(0);
  }

  return (
    <div
      className={`${styles.story} ${video ? styles.video : ""}`}
      data-theme={cityPlace !== null ? "city" : slide === "weatherkm" ? "weather" : slide}
      data-skin={theme.key}
      data-motion={motion.forced ? "on" : undefined}
      data-flat={theme.flat ? "" : undefined}
      style={themeStyle(theme)}
      data-details={picked ? "" : undefined}
      onClick={onTap}
      onClickCapture={(e) => {
        // The end of a swipe isn't a tap.
        if (e.timeStamp - swiped.current < 400) e.stopPropagation();
      }}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={() => (touch.current = null)}
    >
      <div className={styles.bg} aria-hidden>
        <span />
        <span />
        <span />
      </div>

      <nav className={styles.progress} aria-label="Story progress">
        {slides.map((id, i) => (
          <span key={id} className={i < index ? styles.segDone : i === index ? styles.segOn : ""}>
            {i === index && <i ref={barRef} />}
          </span>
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

      {/* Outside the slide, so it stays put while slides change. */}
      {title && <p className={`${styles.kicker} ${styles.title}`}>{title}</p>}
      {/* The city maps share one slide: only what's in the frame changes from one to the next. */}
      <section ref={sectionRef} className={`${styles.slide} ${title ? styles.titled : ""}`} key={`${data.year}-${cityPlace !== null ? "city" : slide}`}>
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
        {slide === "build" && <BarBuild data={data} onDone={onBuildDone} onLeft={onLeft} />}
        {slide === "races" && (
          <Fit>
            <Races races={data.races} places={data.places} />
          </Fit>
        )}
        {slide === "map" && <Globe data={data} onDone={onMapDone} onLeft={onLeft} />}
        {cityPlace !== null && (
          <CityHeat city={cities?.find((c) => c.place === cityPlace)} place={data.places[cityPlace]} year={data.year} failed={citiesFailed} legendRows={2 + mostRaces} onLeft={onLeft} />
        )}
        {slide === "totals" && (
          <Fit>
            <Totals data={data} newGround={newGround} />
          </Fit>
        )}
        {slide === "weekruns" && (
          <Fit>
            <Weeks data={data} />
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
        {slide === "intensity" && (
          <Fit>
            <Intensity m={intensityBy(data.intensity)!} year={data.year} />
          </Fit>
        )}
        {slide === "weatherkm" && data.weather && (
          <Fit>
            <Weather weather={data.weather} byKm />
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


      {slide !== "intro" && slide !== "finale" && !animating && !picked && (
        <div className={`${styles.hint} ${styles.noVideo}`}>{slide === "build" ? "Tap a run for details · swipe →" : "Swipe →"}</div>
      )}
      {/* With a mouse: buttons, which the arrow keys also work. */}
      <nav className={`${styles.arrows} ${styles.noVideo}`} aria-label="Slides">
        {slide === "build" && !animating && <span>Click a run for details</span>}
        <button onClick={prev} disabled={index === 0}>← Back</button>
        <button onClick={next} disabled={index === slides.length - 1}>Next →</button>
      </nav>
      {picked && <Details data={data} picked={picked} onRun={(id) => setPicked({ ...picked, kind: "run", key: id })} onClose={() => setPicked(null)} />}
    </div>
  );
}

/** The small title at the top of each slide, always in the same spot. */
const TITLES: Partial<Record<SlideId, string>> = {
  races: "Race day",
  map: "Where I ran",
  totals: "The year in numbers",
  weekruns: "Every run, week by week",
  rhythm: "My rhythm",
  intensity: "Numbers for nerds",
  weather: "Rain or shine",
  weatherkm: "Rain or shine, by distance",
  beyond: "Beyond the run",
  highlights: "My standouts",
};

const PLAIN_TITLES: typeof TITLES = {
  races: "Races",
  map: "Where I ran",
  totals: "Totals",
  weekruns: "Distance by week",
  rhythm: "When I run",
  intensity: "Training intensity",
  weather: "Weather",
  weatherkm: "Weather, by distance",
  beyond: "Other training",
  highlights: "Highlights",
};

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
  const { plain } = useTheme();
  const { runs, km, races } = data.totals;
  return (
    <div className={styles.intro}>
      <p className={`${styles.kicker} ${styles.rise}`}>{plain ? "Running" : "This was my"}</p>
      <h1 className={styles.bigYear} data-text={data.year}>
        {data.year}
      </h1>
      {!plain && (
        <p className={`${styles.introSub} ${styles.rise}`} style={{ "--d": "400ms" } as React.CSSProperties}>
          in running
        </p>
      )}
      <p className={`${styles.teaser} ${styles.rise}`} style={{ "--d": "700ms" } as React.CSSProperties}>
        {plain ? (
          `${runs} runs, ${fmtNumber(km)} km, ${races} race${races === 1 ? "" : "s"}`
        ) : (
          <>
            {runs} runs. {fmtNumber(km)} km. {races} races.
            <br />
            Let&apos;s run it back.
          </>
        )}
      </p>
      <span className={styles.rise} style={{ "--d": "850ms" } as React.CSSProperties}>
        <FlagRow countries={yearCountries(data)} size="lg" />
      </span>
      <div className={styles.noVideo}>
        <button className={`${styles.cta} ${styles.rise}`} style={{ "--d": "950ms" } as React.CSSProperties} onClick={onStart}>
          {plain ? "Start" : "Start ▶"}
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
          <ThemeChips />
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

function ThemeChips() {
  const current = useTheme();
  return (
    <div className={`${styles.years} ${styles.themes}`} role="group" aria-label="Theme">
      {THEMES.map((t) => (
        <button key={t.key} className={`${t.key === current.key ? styles.yearOn : ""} ${t.pro ? styles.proOnly : ""}`} aria-pressed={t.key === current.key} title={t.tagline} onClick={() => chooseTheme(t)}>
          {t.name}
        </button>
      ))}
    </div>
  );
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

/** Official distances, so two marathons measured at 42.5 and 42.7 km sort as equals. */
const RACE_KM: Record<string, number> = { "5K": 5, "10K": 10, "Half Marathon": 21.1, Marathon: 42.2 };
const raceKm = (r: Race) => RACE_KM[r.category] ?? r.km;

function Races({ races, places }: { races: Race[]; places: Wrapped["places"] }) {
  const { plain } = useTheme();
  const pbs = races.filter((r) => r.is_pb).length;
  const headline = plain
    ? `${races.length} race${races.length === 1 ? "" : "s"}${pbs ? `, ${pbs} personal best${pbs === 1 ? "" : "s"}` : ""}`
    : pbs === races.length && races.length > 1
      ? `${races.length} races. ${pbs} PBs.`
      : `${races.length} race${races.length === 1 ? "" : "s"}${pbs ? `, ${pbs} PB${pbs === 1 ? "" : "s"}` : ""}.`;
  // Keep the whole list arriving within ~2s, however many races there are.
  const step = Math.min(220, 2000 / Math.max(1, races.length));
  return (
    <div className={styles.races}>
      <h2 className={`${styles.h2} ${styles.rise}`} style={{ "--d": "120ms" } as React.CSSProperties}>
        {headline}
      </h2>
      <ol
        className={`${styles.raceList} ${races.length > 6 ? styles.raceListTwoCol : ""} ${races.length > 8 ? styles.raceListDense : ""}`}
      >
        {/* Shortest first; the same distance in date order. */}
        {[...races].sort((a, b) => raceKm(a) - raceKm(b) || a.date.localeCompare(b.date)).map((race, i) => (
          <RaceRow key={race.id} race={race} where={spotName(race, places)} delay={350 + i * step} />
        ))}
      </ol>
    </div>
  );
}

function RaceRow({ race, where, delay }: { race: Race; where: string | null; delay: number }) {
  const best = race.previous_best_s;
  const { plain } = useTheme();
  return (
    <li data-run={race.id} className={`${styles.raceRow} ${styles.pop}`} style={{ "--d": `${delay}ms` } as React.CSSProperties}>
      <span className={`${styles.raceCat} ${race.category === "Marathon" ? styles.raceCatLong : ""}`}>{race.category === "Half Marathon" ? "Half" : race.category}</span>
      <span className={styles.raceMain}>
        <strong>
          {race.name}
        </strong>
        <span className={styles.raceMeta}>
          {fmtDate(race.date, false)}
          {where && " · "}
          <Spot at={race} name={where} />
          {race.start_temp_c != null && (
            <span className={styles.raceWeather}>
              {" · "}
              {race.weather && <WeatherIcon kind={race.weather} />}
              {deg(race.start_temp_c)}
            </span>
          )}
        </span>
        <span className={styles.raceEffort}>
          {fmtPace(race.time_s / race.km)}/km
          {race.hr_avg ? ` · ${race.hr_avg} bpm` : ""}
        </span>
      </span>
      <span className={styles.raceClock}>{fmtDuration(race.time_s)}</span>
      <span className={styles.raceResult}>
        {race.first_time ? (
          <span className={styles.pb}>{plain ? "First" : "Debut"}</span>
        ) : race.is_pb && best ? (
          <>
            <b className={styles.raceSaved}>−{fmtDuration(best - race.time_s)}</b>
            <span className={`${styles.pb} ${styles.pbGood}`}>PB</span>
          </>
        ) : best ? (
          <span className={`${styles.raceDelta} ${styles.slower}`}>+{fmtDuration(race.time_s - best)}</span>
        ) : null}
        {race.previous_best && (
          <span className={styles.racePrevious}>
            Prev best: {fmtDuration(race.previous_best.time_s)} ({race.previous_best.date.slice(0, 4)})
          </span>
        )}
      </span>
    </li>
  );
}

function VersusLine({ versus, delay }: { versus: Versus; delay: number }) {
  return (
    <span className={`${styles.statVersus} ${styles.reveal}`} style={{ "--d": `${delay}ms` } as React.CSSProperties}>
      {versus.change && <b className={versus.better === null ? "" : versus.better ? styles.faster : styles.slower}>{versus.change}</b>}
      {versus.was}
    </span>
  );
}

type Versus = { change: string; was: string; better: boolean | null };

/** "+30%" and "2025: 2,275 km". */
function versusLast(now: number, was: number | null | undefined, year: number, show: (v: number) => string): Versus | null {
  if (!was) return null;
  const change = Math.round((now / was - 1) * 100);
  return { change: change ? `${change > 0 ? "+" : "−"}${Math.abs(change)}%` : "Same", was: `${year - 1}: ${show(was)}`, better: change ? change > 0 : null };
}

function Stat({
  label,
  value,
  unit,
  digits = 0,
  delay,
  format,
  big,
  versus,
  more,
}: {
  label: string;
  value: number;
  unit?: string;
  digits?: number;
  delay: number;
  format?: (v: number) => string;
  big?: boolean;
  /** How it compares with last year: the change, and what it was. */
  versus?: Versus | null;
  /** What a tap on it adds. */
  more?: [string, string][];
}) {
  return (
    <div data-info={more && info(label, more)} className={`${styles.stat} ${big ? styles.statBig : ""} ${styles.pop}`} style={{ "--d": `${delay}ms` } as React.CSSProperties}>
      <span className={styles.statLabel}>{label}</span>
      <span className={styles.statValue}>
        <CountUp value={value} digits={digits} delay={delay} format={format} />
        {unit && <small>{unit}</small>}
      </span>
      {versus && <VersusLine versus={versus} delay={delay + 900} />}
    </div>
  );
}

const shortCount = (v: number) => (v >= 10000 ? `${Math.round(v / 1000)}k` : fmtNumber(v));

function Totals({ data, newGround }: { data: Wrapped; newGround: NewGround | null }) {
  const t = data.totals;
  const p = data.previous_year;
  const hours = t.moving_s / 3600;
  const paceDelta = p && t.avg_pace_s && p.avg_pace_s ? Math.round(t.avg_pace_s - p.avg_pace_s) : null;
  const versus = (now: number, was: number | null | undefined, show: (v: number) => string) => versusLast(now, was, data.year, show);
  const weeks = data.highlights.weeks;
  const per = (v: number, unit: string, digits = 0): string => `${fmtNumber(v, digits)} ${unit}`;
  const runs = Math.max(1, t.runs);
  const km = Math.max(1, t.km);
  return (
    <div className={styles.totals}>
      <div className={styles.statGrid}>
        <Stat more={[["Average run", per(t.km / runs, "km", 1)], ...(weeks ? [["Average week", per(weeks.average_km, "km", 1)] as [string, string]] : []), ["Per day run", per(t.km / Math.max(1, t.active_days), "km", 1)]]} big label="Distance" value={t.km} unit="km" delay={150} versus={versus(t.km, p?.km, (v) => `${fmtNumber(v)} km`)} />
        <Stat more={[["Days with a run", String(t.active_days)], ...(weeks ? [["Runs a week", String(weeks.average_runs)] as [string, string]] : []), ["Races", String(t.races)]]} label="Runs" value={t.runs} delay={350} versus={versus(t.runs, p?.runs, fmtNumber)} />
        <Stat more={[["Average run", per(t.moving_s / 60 / runs, "min")], ["In days", per(t.moving_s / 86400, "days", 1)]]} label="Time on feet" value={hours} unit="h" delay={500} versus={versus(hours, p && p.moving_s / 3600, (v) => `${fmtNumber(v)} h`)} />
        <Stat more={[["Average run", per(t.elevation_m / runs, "m")], ["Per km", per(t.elevation_m / km, "m", 1)]]} label="Climbed" value={t.elevation_m} unit="m" delay={650} versus={versus(t.elevation_m, p?.elevation_m, (v) => `${fmtNumber(v)} m`)} />
        <Stat
          more={[["Speed", per(t.avg_pace_s ? 3600 / t.avg_pace_s : 0, "km/h", 1)], ...(t.avg_hr ? [["Avg heart rate", per(t.avg_hr, "bpm")] as [string, string]] : [])]}
          label="Avg pace"
          value={t.avg_pace_s ?? 0}
          unit="/km"
          delay={800}
          format={fmtPace}
          versus={
            p?.avg_pace_s && paceDelta !== null
              ? {
                  change: paceDelta ? `${paceDelta < 0 ? "−" : "+"}${Math.abs(paceDelta)}s` : "Same",
                  was: `${data.year - 1}: ${fmtPace(p.avg_pace_s)}/km`,
                  better: paceDelta ? paceDelta < 0 : null,
                }
              : null
          }
        />
        <Stat more={[["Total", per(t.calories, "kcal")], ["Average run", per(t.calories / runs, "kcal")], ["Per km", per(t.calories / km, "kcal")]]} label="Calories" value={t.calories} unit="kcal" delay={950} format={shortCount} versus={versus(t.calories, p?.calories, shortCount)} />
        {newGround && (
          <Stat more={[["Share of my distance", `${Math.round((100 * newGround.km) / km)}%`]]} label="On new routes" value={newGround.km} unit="km" delay={1100} versus={versus(newGround.km, newGround.previous_km, (v) => `${fmtNumber(v)} km`)} />
        )}
      </div>
    </div>
  );
}

function Highlight({
  label,
  value,
  detail,
  about,
  versus,
  delay,
}: {
  label: string;
  value: string;
  detail: React.ReactNode;
  about: Record<string, string>;
  versus?: Versus | null;
  delay: number;
}) {
  return (
    <div {...about} className={`${styles.hl} ${styles.pop}`} style={{ "--d": `${delay}ms` } as React.CSSProperties}>
      <span className={styles.statLabel}>{label}</span>
      <span className={styles.hlValue}>{value}</span>
      <span className={styles.hlDetail}>
        {detail}
      </span>
      {versus && <VersusLine versus={versus} delay={delay + 500} />}
    </div>
  );
}

function Highlights({ data }: { data: Wrapped }) {
  const { plain } = useTheme();
  const h = data.highlights;
  const items: { label: string; value: string; detail: React.ReactNode; about: Record<string, string>; versus?: Versus | null }[] = [];
  const p = data.previous_highlights;
  const km = (v: number) => `${fmtNumber(v, 1)} km`;
  const versus = (now: number, was: number | null | undefined, show: (v: number) => string) => versusLast(now, was, data.year, show);
  // For things that are neither better nor worse.
  const lastYear = (was: string | undefined): Versus | null => (was ? { change: "", was: `${data.year - 1}: ${was}`, better: null } : null);
  const faster = p?.fastest_pace_s && h.fastest_run?.pace_s ? Math.round(h.fastest_run.pace_s - p.fastest_pace_s) : null;
  const weeksOff = weekByWeek(data).filter((w) => !w.runs.length);
  const spot = (run: RunItem, extra: string) => {
    const name = spotName(run, data.places);
    return (
      <>
        <Spot at={run} name={name} />
        {name && " · "}
        {extra}
      </>
    );
  };
  if (h.longest_run)
    items.push({
      label: "Longest run",
      versus: versus(h.longest_run.km, p?.longest_km, km),
      about: { "data-run": h.longest_run.id },
      value: `${h.longest_run.km.toFixed(1)} km`,
      detail: spot(h.longest_run, fmtDate(h.longest_run.date, false)),
    });
  if (h.fastest_run)
    items.push({
      label: "Fastest run",
      versus: p && faster !== null ? { change: faster ? `${faster < 0 ? "−" : "+"}${Math.abs(faster)}s` : "Same", was: `${data.year - 1}: ${fmtPace(p.fastest_pace_s)}/km`, better: faster ? faster < 0 : null } : null,
      about: { "data-run": h.fastest_run.id },
      value: `${fmtPace(h.fastest_run.pace_s)} /km`,
      detail: spot(h.fastest_run, `${h.fastest_run.km.toFixed(1)} km`),
    });
  if (h.weeks)
    items.push({
      label: "Average week",
      versus: versus(h.weeks.average_km, p?.average_week_km, km),
      about: { "data-info": info("Average week", [["Runs", h.weeks.average_runs], ["Distance", `${fmtNumber(h.weeks.average_km, 1)} km`], ["Average run", `${fmtNumber(data.totals.km / Math.max(1, data.totals.runs), 1)} km`]]) },
      value: `${fmtNumber(h.weeks.average_km, 1)} km`,
      detail: `${h.weeks.average_runs} runs a week`,
    });
  if (h.biggest_week)
    items.push({
      label: "Biggest week",
      versus: versus(h.biggest_week.km, p?.biggest_week_km, km),
      about: { "data-set": `dates:${h.biggest_week.start.slice(0, 10)}_${new Date(Date.parse(`${h.biggest_week.start.slice(0, 10)}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10)}` },
      value: `${fmtNumber(h.biggest_week.km, 1)} km`,
      detail: `${h.biggest_week.runs} runs, week of ${fmtDate(h.biggest_week.start, false)}`,
    });
  if (h.longest_streak)
    items.push({
      label: "Longest streak",
      versus: versus(h.longest_streak.days, p?.streak_days, (v) => `${v} days`),
      about: { "data-set": `dates:${h.longest_streak.start.slice(0, 10)}_${h.longest_streak.end.slice(0, 10)}` },
      value: `${h.longest_streak.days} days`,
      detail: `${fmtDate(h.longest_streak.start, false)} → ${fmtDate(h.longest_streak.end, false)}`,
    });
  if (h.weeks)
    items.push({
      label: "Active weeks",
      versus: lastYear(p ? `${p.active_weeks} / ${p.total_weeks}` : undefined),
      about: { "data-info": info("Weeks without a run", weeksOff.length ? weeksOff.map((w, i) => [String(i + 1), `Week of ${fmtDate(w.start, false)}`]) : [["None", "Every week had a run"]]) },
      value: `${h.weeks.active} / ${h.weeks.total}`,
      detail:
        h.weeks.active === h.weeks.total
          ? plain ? "Every week had a run" : "Never missed a week"
          : `${h.weeks.total - h.weeks.active} week${h.weeks.total - h.weeks.active === 1 ? "" : "s"} off`,
    });
  if (h.busiest_month)
    items.push({
      label: "Busiest month",
      versus: versus(h.busiest_month.km, p?.busiest_month_km, (v) => `${MONTHS[p!.busiest_month - 1]}, ${fmtNumber(v)} km`),
      about: { "data-set": `month:${h.busiest_month.month}` },
      value: MONTHS_LONG[h.busiest_month.month - 1],
      detail: `${fmtNumber(h.busiest_month.km, 1)} km over ${h.busiest_month.runs} runs`,
    });
  if (h.hilliest_run)
    items.push({
      label: "Hilliest run",
      versus: versus(h.hilliest_run.elevation_m, p?.hilliest_m, (v) => `${fmtNumber(v)} m`),
      about: { "data-run": h.hilliest_run.id },
      value: `${fmtNumber(h.hilliest_run.elevation_m)} m`,
      detail: spot(h.hilliest_run, `${h.hilliest_run.km.toFixed(1)} km`),
    });
  if (h.earliest_run)
    items.push({
      label: "Earliest start",
      versus: lastYear(p?.earliest),
      about: { "data-run": h.earliest_run.id },
      value: fmtTimeOfDay(h.earliest_run.date),
      detail: spot(h.earliest_run, fmtDate(h.earliest_run.date, false)),
    });
  if (h.latest_run)
    items.push({
      label: "Latest start",
      versus: lastYear(p?.latest),
      about: { "data-run": h.latest_run.id },
      value: fmtTimeOfDay(h.latest_run.date),
      detail: spot(h.latest_run, fmtDate(h.latest_run.date, false)),
    });

  return (
    <div className={styles.highlights}>
      <div className={styles.hlGrid}>
        {items.map((item, i) => (
          <Highlight key={item.label} {...item} delay={150 + i * 140} />
        ))}
      </div>
    </div>
  );
}

const SLOT_PERSONA: Record<string, string> = {
  dawn: "Dawn patrol",
  morning: "Morning runner",
  midday: "Lunch-break runner",
  afternoon: "Afternoon runner",
  evening: "Night owl",
};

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

/** The shortest stretch of the day holding at least half the runs (the busiest one, if several tie). */
function usualHours(hours: { hour: number; runs: number }[]) {
  const total = hours.reduce((sum, h) => sum + h.runs, 0);
  if (!total) return null;
  for (let size = 1; size <= hours.length; size++) {
    let best = { from: 0, runs: 0 };
    for (let i = 0; i + size <= hours.length; i++) {
      const runs = hours.slice(i, i + size).reduce((sum, h) => sum + h.runs, 0);
      if (runs > best.runs) best = { from: i, runs };
    }
    if (best.runs * 2 >= total) {
      return { from: hours[best.from].hour, to: (hours[best.from].hour + size) % 24, percent: Math.round((best.runs / total) * 100) };
    }
  }
  return null;
}

function Rhythm({ data }: { data: Wrapped }) {
  const theme = useTheme();
  const h = data.highlights;
  const maxDayKm = Math.max(1, ...h.weekdays.map((d) => d.km));
  const favDay = [...h.weekdays].sort((a, b) => b.km - a.km)[0];
  const favSlot = [...h.time_of_day].sort((a, b) => b.runs - a.runs)[0];
  const hours = h.hours;
  const bands = h.distance_bands;
  const peak = hours.reduce((best, h) => (h.runs > best.runs ? h : best), hours[0]);
  const usual = usualHours(hours);
  const maxHour = Math.max(1, ...hours.map((h) => h.runs));
  // Most runs wins; a tie goes to the band with more kilometres.
  const sweet = bands.reduce(
    (best, b) => (b.runs > best.runs || (b.runs === best.runs && b.km > best.km) ? b : best),
    bands[0],
  );
  const maxBand = Math.max(1, ...bands.map((b) => b.runs));

  return (
    <div className={styles.rhythm}>
      <h2 className={`${styles.h2} ${styles.rise}`} style={{ "--d": "100ms" } as React.CSSProperties}>
        {theme.plain
          ? `${favDay ? `Most distance on ${WEEKDAYS[favDay.day]}s` : ""}${peak?.runs ? `, most starts around ${fmtHour(peak.hour)}` : ""}`
          : `${favSlot?.runs ? SLOT_PERSONA[favSlot.slot] : "Runner"}, ${favDay ? WEEKDAYS[favDay.day] : ""} devotee`}
      </h2>

      <div className={styles.rhythmGrid}>
        <div className={styles.panel}>
          <span className={styles.statLabel}>Kilometres by weekday</span>
          <div className={styles.dayBars}>
            <Scale top={maxDayKm} className={styles.scaleDays} />
            {h.weekdays.map((d, i) => (
              <div key={d.day} data-set={`weekday:${d.day}`} className={styles.dayBar}>
                <span className={`${styles.dayKm} ${styles.reveal}`} style={{ "--d": `${300 + i * 90}ms` } as React.CSSProperties}>{Math.round(d.km)}</span>
                <span
                  className={`${styles.dayFill} ${d.day === favDay?.day ? styles.dayFav : ""}`}
                  style={{ "--share": d.km / maxDayKm, "--d": `${300 + i * 90}ms` } as React.CSSProperties}
                />
                <span className={styles.dayLabel}>{WEEKDAYS[d.day].slice(0, 3)}</span>
              </div>
            ))}
          </div>
        </div>

        <div className={styles.panel}>
          <span className={styles.statLabel}>Start time</span>
          <div className={styles.hourBars}>
            <Scale top={maxHour} />
            {hours.map((h, i) => (
              <div key={h.hour} data-set={h.runs ? `hour:${h.hour}` : undefined} className={styles.hourBar} title={`${fmtHour(h.hour)}: ${h.runs} runs`}>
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
                      background: h.hour === peak.hour ? undefined : theme.pro || theme.plain ? "var(--a1)" : hourColor(h.hour, theme),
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
          {usual && (
            <p className={styles.hourNote}>
              {usual.percent}% of my runs were between {fmtHour(usual.from)} and {fmtHour(usual.to)}
            </p>
          )}
        </div>

        <div className={styles.panel}>
          <span className={styles.statLabel}>Run length</span>
          <ul className={styles.bands}>
            {bands.map((b, i) => (
              <li key={b.key} data-set={`km:${b.min_km}-${b.max_km ?? ""}`} className={b.key === sweet.key ? styles.bandSweet : ""}>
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
            {theme.pro && (
              <li aria-hidden>
                <span />
                <Scale top={maxBand} across />
                <span />
              </li>
            )}
          </ul>
        </div>
      </div>
    </div>
  );
}

function Beyond({ data }: { data: Wrapped }) {
  const items = data.other_activities.slice(0, 6);
  const otherHours = data.other_activities.reduce((s, a) => s + a.moving_s, 0) / 3600;
  const runHours = data.totals.moving_s / 3600;
  const { plain } = useTheme();
  return (
    <div className={styles.beyond}>
      <h2 className={`${styles.h2} ${styles.rise}`} style={{ "--d": "100ms" } as React.CSSProperties}>
        {!plain && "Another "}
        <CountUp value={otherHours} delay={300} /> hours{plain ? " besides running" : " of training"}
      </h2>
      <div className={styles.beyondList}>
        {items.map((a, i) => (
          <div key={a.type} data-info={info(activityLabel(a.type), [["Sessions", a.count], ["Total time", `${fmtNumber(a.moving_s / 3600, 1)} h`], ["Average session", `${fmtNumber(a.moving_s / 60 / a.count)} min`], ["Share of other training", `${Math.round((a.moving_s / 36 / otherHours))}%`]])} className={`${styles.beyondRow} ${styles.pop}`} style={{ "--d": `${400 + i * 140}ms` } as React.CSSProperties}>
            <span className={styles.beyondName}>{activityLabel(a.type)}</span>
            <span className={styles.beyondCount}>
              {a.count} session{a.count === 1 ? "" : "s"}
            </span>
            <span className={styles.beyondHours}>{fmtNumber(a.moving_s / 3600)} h</span>
          </div>
        ))}
      </div>
      <p className={`${styles.muted} ${styles.rise}`} style={{ "--d": "1900ms" } as React.CSSProperties}>
        {plain ? `${fmtNumber(runHours + otherHours)} hours in total, with running` : `All in: ${fmtNumber(runHours + otherHours)} hours of moving this year.`}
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
  const { plain } = useTheme();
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
            <span key={m.month} data-set={m.runs ? `month:${m.month}` : undefined} title={`${MONTHS[m.month - 1]}: ${m.km} km`}>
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
            <dt>Top month</dt>
            <dd>{busiest ? MONTHS[busiest.month - 1] : "–"}</dd>
          </div>
        </dl>
      </div>
      <div className={`${styles.finaleActions} ${styles.noVideo}`}>
        <button className={styles.cta} onClick={onReplay}>
          {plain ? "Watch again" : "↺ Replay"}
        </button>
        {onYear && <ShareButton year={data.year} hasMaps={data.top_cities.length > 0} />}
        {onYear && years.length > 1 && <YearChips years={years} current={data.year} onYear={onYear} />}
      </div>
    </div>
  );
}
