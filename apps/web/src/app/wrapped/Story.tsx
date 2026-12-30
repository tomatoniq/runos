"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import Logo from "@/app/Logo";
import Mark from "@/app/Mark";
import BarBuild, { buildMs } from "./BarBuild";
import Opening, { type Placed } from "./Opening";
import Landing, { LANDING_MS } from "./Landing";
import type { Shot } from "./frame";
import Replay, { getRecording, OPENING_MS, ReplayPanel } from "./Replay";
import CityHeat, { cityMs } from "./CityHeat";
import Details, { info, pickAt, type Picked } from "./Details";
import { FlagRow } from "./Flag";
import { Spot, spotName } from "./Spot";
import { countryAt, type CountryInfo } from "./geo";
import Globe, { globeMs, loadDetailedCountries } from "./Globe";
import { cellAt, CountUp, Fit, Plot, StillContext, useMotionChoice, useTimeBar, type OnLeft } from "./fx";
import Reorder from "./Reorder";
import Scene3D, { getScene, scene3dMs, TRAIL_FILM_MS } from "./Scene3D";
import { playing, savedArrangement } from "./videoSlides";
import {
  WEEKDAYS,
  activityLabel,
  fmtDate,
  fmtDuration,
  fmtNumber,
  fmtPace,
  raceTitle,
  vdot,
  pct,
} from "./format";
import ShareButton from "./ShareButton";
import Intensity, { intensityBy } from "./Intensity";
import Weeks from "./Weeks";
import Weather, { deg, Icon as WeatherIcon } from "./Weather";
import Scale from "./Scale";
import { chooseTheme, rampColor, THEMES, themeStyle, useTheme, type Theme } from "./themes";
import type { NewGround, Race, RunItem, Wrapped, YearRoutes } from "./types";
import styles from "./wrapped.module.css";

type SlideId = "intro" | "buildflow" | "races" | "bestrace" | "map" | "trail3d" | "totals" | "weekruns" | "rhythm" | "weather" | "intensity" | "beyond" | `city-${number}`;


// Video mode: how long each slide stays up before moving on (build and map wait for their animation).
const VIDEO_SLIDE_MS: Partial<Record<SlideId, number>> = {
  intro: 3500,
  totals: 9500,
  weekruns: 9500,
  rhythm: 9500,
  weather: 9000,
  intensity: 8000,
  beyond: 6000,
};
const VIDEO_AFTER_ANIMATION_MS = 2500;
const VIDEO_AFTER_GLOBE_MS = 3000;
const HOLD_FOR_DETAILS_MS = 400;
const SIDE = 0.22; // of the screen's width, at each side, where a tap on a race only moves through the story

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
  // The size of a screen pixel goes into the styles below, and can change with the window.
  const [, resized] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    window.addEventListener("resize", resized);
    return () => window.removeEventListener("resize", resized);
  }, []);
  const everySlide = useMemo<SlideId[]>(() => {
    const list: SlideId[] = ["intro", "buildflow"];
    if (data.best_race && data.races.some((r) => r.id === data.best_race!.id)) list.push("bestrace");
    if (data.races.length) list.push("races");
    if (!sharedToken && data.trail) list.push("trail3d"); // on trial, for its owner only
    if (data.places.length) list.push("map");
    for (const place of data.top_cities) list.push(`city-${place}`);
    if (!data.hidden?.includes("times")) list.push("rhythm");
    if (data.weather) list.push("weather");
    if (intensityBy(data.intensity)) list.push("intensity");
    list.push("totals");
    if (data.other_activities.length) list.push("beyond");
    if (data.runs.length) list.push("weekruns");
    return list;
  }, [data, sharedToken]);
  // The video plays them as they've been arranged.
  const slides = useMemo(() => (video ? playing(everySlide, savedArrangement(data.year)) : everySlide), [video, everySlide, data.year]);
  const [arranging, setArranging] = useState(false);
  const openArranging = useCallback(() => setArranging(true), []);
  const closeArranging = useCallback(() => setArranging(false), []);

  const [index, setIndex] = useState(0);
  const [flowDone, setFlowDone] = useState(false);
  const [atRuns, setAtRuns] = useState(false); // the first slide has gone from comparing the years to the runs
  const [mapDone, setMapDone] = useState(false);
  const [filmDone, setFilmDone] = useState(false); // the best race's
  const slide = slides[index];
  const last = index === slides.length - 1;
  const cityPlace = placeOf(slide);

  const building = slide === "buildflow";
  const animating = (slide === "buildflow" && !flowDone) || (slide === "map" && !mapDone);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [replaying, setReplaying] = useState<RunItem | null>(null); // the run being watched again
  // Runs with a route, or on a shared link the ones whose recording is stored.
  const watchable = (run: RunItem) => !!data.replays && !run.indoor && (!sharedToken || !!data.replayable?.includes(run.id));
  const recordingUrl = useCallback((id: string) => (sharedToken ? `/api/wrapped/shared/${encodeURIComponent(sharedToken)}/runs/${id}/recording` : `/api/wrapped/runs/${id}/recording`), [sharedToken]);
  // Where a run's 3D map is, if it has one: any run with a route, or on a shared link the races whose map is stored.
  const sceneOf = useCallback<SceneOf>(
    (run) => {
      if (sharedToken) return data.scenes?.includes(run.id) ? `/api/wrapped/shared/${encodeURIComponent(sharedToken)}/runs/${run.id}/scene` : null;
      return run.km >= 1 && !run.indoor ? `/api/wrapped/runs/${run.id}/scene` : null;
    },
    [data.scenes, sharedToken],
  );
  // Get the best race ready straight away, as it's the second thing shown, and then the rest in the background, one at a
  // time, so that they play at once. The first time ever, the server has a map to put together for each.
  useEffect(() => {
    if (!data.replays) return;
    let cancelled = false;
    const best = data.races.find((r) => r.id === data.best_race?.id);
    const trail = everySlide.includes("trail3d") ? data.runs.find((r) => r.id === data.trail) : undefined;
    const others = video ? [] : data.races.filter((r) => r !== best && !r.indoor);
    (async () => {
      for (const run of [best, trail, ...others]) {
        if (cancelled) return;
        const url = run && sceneOf(run);
        if (url) await getScene(url);
        else if (run && run !== best && (!sharedToken || data.replayable?.includes(run.id))) await getRecording(recordingUrl(run.id));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [data, video, everySlide, sharedToken, sceneOf, recordingUrl]);
  const watch = (id: string) => {
    setPicked(null);
    setReplaying(data.runs.find((r) => r.id === id) ?? data.races.find((r) => r.id === id) ?? null);
  };

  const next = useCallback(() => setIndex((i) => Math.min(slides.length - 1, i + 1)), [slides.length]);

  // The slide before this one, for the two moves that carry something from one slide to the next.
  const [trail, setTrail] = useState({ now: slide, before: slide });
  if (trail.now !== slide) setTrail({ now: slide, before: trail.now });
  const still = motion.off && !motion.forced;
  const landing = slide === "races" && trail.before === "bestrace" && !!data.best_race && !still;

  // The best race, remembered as it was left.
  const bestShot = useRef<Shot | null>(null);
  const noteShot = useCallback((shot: Shot) => {
    bestShot.current = shot;
  }, []);

  // Where the front page's year is, noted while it's there to be seen.
  const frontYear = useRef<Placed | null>(null);
  const noteYear = useCallback(() => {
    const heading = sectionRef.current?.querySelector("h1");
    if (!heading) return;
    const range = document.createRange();
    range.selectNodeContents(heading);
    const { left, top, width, height } = range.getBoundingClientRect();
    const shrunk = heading.getBoundingClientRect().width / heading.offsetWidth || 1;
    frontYear.current = { left, top, width, height, size: parseFloat(getComputedStyle(heading).fontSize) * shrunk };
  }, []);
  useEffect(() => {
    if (slide !== "intro") return;
    const timer = window.setTimeout(noteYear, 600);
    return () => window.clearTimeout(timer);
  }, [slide, data, noteYear]);
  // Start: the rest of the front page goes first, leaving the year to carry across.
  const [leaving, setLeaving] = useState(false);
  const start = useCallback(() => {
    noteYear();
    setLeaving(true);
    window.setTimeout(() => {
      setLeaving(false);
      next();
    }, 240);
  }, [noteYear, next]);
  const prev = useCallback(() => setIndex((i) => Math.max(0, i - 1)), []);
  const onFlowDone = useCallback(() => setFlowDone(true), []);
  const onMapDone = useCallback(() => setMapDone(true), []);
  const onFilmDone = useCallback(() => setFilmDone(true), []);

  // Get the globe's detailed map ready before it's needed.
  useEffect(() => void loadDetailedCountries().catch(() => {}), []);
  useEffect(() => {
    setPicked(null);
    setReplaying(null);
  }, [index, data]);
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
  const waits = building || slide === "map" || slide === "bestrace";
  const onLeft = useCallback(
    (ms: number) => {
      if (!video) barLeft(ms);
      else if (waits) barLeft(ms + VIDEO_AFTER_ANIMATION_MS);
    },
    [video, waits, barLeft],
  );
  useEffect(() => {
    // The city maps, the build and the globe report theirs; the rest is read off the animations.
    if (waits || cityPlace !== null || slide.endsWith("3d") || video) return;
    const frame = requestAnimationFrame(() => {
      const ends = (sectionRef.current?.getAnimations({ subtree: true }) ?? []).map((a) => Number(a.effect?.getComputedTiming().endTime)).filter(Number.isFinite);
      barLeft(Math.max(landing ? LANDING_MS : 0, ...ends));
    });
    return () => cancelAnimationFrame(frame);
  }, [slide, waits, cityPlace, video, data, landing, barLeft]);

  // Video mode plays itself, so a screen recording needs no taps.
  useEffect(() => {
    if (!video) return;
    // The first chart, the best race and the globe say when they're done; the rest are timed.
    let ms: number | undefined;
    if (slide === "buildflow") ms = flowDone ? VIDEO_AFTER_ANIMATION_MS : undefined;
    else if (slide === "bestrace") ms = filmDone ? VIDEO_AFTER_ANIMATION_MS : undefined;
    else if (slide === "map") ms = mapDone ? VIDEO_AFTER_GLOBE_MS : undefined;
    else ms = slideMs(slide, data, routes, landing);
    if (ms === undefined) return;
    barLeft(ms);
    const timer = window.setTimeout(() => setIndex((i) => Math.min(slides.length - 1, i + 1)), ms);
    return () => window.clearTimeout(timer);
  }, [video, slide, data, routes, flowDone, filmDone, mapDone, landing, slides.length, barLeft]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (arranging) return;
      if (replaying) {
        if (e.key === "Escape") setReplaying(null);
        return;
      }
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
  }, [next, prev, replaying, arranging]);

  // A finger taps the right of the screen to go on and the left to go back, and presses for the details of something.
  // A mouse clicks things for their details, as it has buttons for the rest.
  const finger = useRef<{ x: number; y: number; timer: number; held: boolean } | null>(null);
  function onPointerDown(e: React.PointerEvent) {
    window.clearTimeout(finger.current?.timer);
    finger.current = null;
    if (e.pointerType !== "touch" || !e.isPrimary || video) return;
    const { clientX: x, clientY: y } = e;
    const target = e.target as Element;
    const press = { x, y, held: false, timer: 0 };
    press.timer = window.setTimeout(() => {
      const found = target.closest("button, a") ? null : pickAt(target, x, y);
      if (!found) return;
      press.held = true;
      setPicked(found);
    }, HOLD_FOR_DETAILS_MS);
    finger.current = press;
  }
  function onPointerMove(e: React.PointerEvent) {
    const press = finger.current;
    if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) window.clearTimeout(press.timer);
  }
  function onTap(e: React.MouseEvent<HTMLDivElement>) {
    const target = e.target as Element;
    if (video || target.closest("button, a")) return;
    const press = finger.current;
    // A race on the list plays it. Not from a finger near either side, though: that's someone moving on or back.
    const toWatch = target.closest<HTMLElement>("[data-watch]")?.dataset.watch;
    const nearSide = !!press && (e.clientX < window.innerWidth * SIDE || e.clientX > window.innerWidth * (1 - SIDE));
    if (toWatch && !nearSide && !press?.held && !picked) return watch(toWatch);
    if (!press) {
      const found = pickAt(target, e.clientX, e.clientY);
      setPicked(found && found.el !== picked?.el ? found : null);
    } else if (press.held) return; // letting go of what opened the details
    else if (picked) setPicked(null);
    else if (slide === "intro" || animating) return; // it has a button of its own; the animation has too
    else if (e.clientX < window.innerWidth / 3) prev();
    else next();
  }

  const bestTitle = `My best race in ${data.year}`;
  const title = titleOf(slide, data, theme, atRuns);

  const drawStill = useCallback((id: SlideId) => <Still id={id} data={data} routes={routes} years={years} sceneOf={sceneOf} />, [data, routes, years, sceneOf]);
  const nameOf = useCallback((id: SlideId) => slideName(id, data), [data]);
  const timeOf = useCallback((id: SlideId, before?: SlideId) => slideMs(id, data, routes, before === "bestrace"), [data, routes]);
  if (arranging) return <Reorder year={data.year} slides={everySlide} name={nameOf} time={timeOf} preview={drawStill} onClose={closeArranging} />;

  return (
    <div
      className={`${styles.story} ${video ? styles.video : ""}`}
      data-theme={themeOf(slide)}
      data-skin={theme.key}
      data-motion={motion.forced ? "on" : undefined}
      data-flat={theme.flat ? "" : undefined}
      style={themeStyle(theme)}
      data-details={picked ? "" : undefined}
      onClick={onTap}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => window.clearTimeout(finger.current?.timer)}
      onPointerCancel={() => window.clearTimeout(finger.current?.timer)}
      onContextMenu={(e) => finger.current && e.preventDefault()} // a long press is for details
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
          <Link href="/account" className={`${styles.homeLink} ${styles.noVideo}`} aria-label="Account" title="Account">
            <svg viewBox="0 0 24 24" aria-hidden>
              <path d="M3.5 11 12 4l8.5 7M6 9.5V20h4.5v-5.5h3V20H18V9.5" />
            </svg>
          </Link>
        )}
      </div>

      {/* Outside the slide, so it stays put while slides change. */}
      {title && <p data-title key={slide === "buildflow" ? title : ""} className={`${styles.kicker} ${styles.title} ${slide !== "buildflow" ? "" : !atRuns && data.previous_days.length > 0 && !still ? styles.titleAfterOpening : styles.titleIn} ${slide === "bestrace" ? styles.titleLate : ""}`}>{title}</p>}
      {slide === "buildflow" && !atRuns && data.previous_days.length > 0 && !still && <Opening key={index} text={`How ${data.year} stacked up`} holdMs={1150} flying={String(data.year)} from={trail.before === "intro" ? frontYear.current : null} />}
      {slide === "bestrace" && !still && <Opening key={index} text={bestTitle} holdMs={850} />}
      {landing && <Landing key={index} shot={bestShot} race={data.races.find((r) => r.id === data.best_race!.id)!} />}
      {/* The city maps share one slide: only what's in the frame changes from one to the next. */}
      <section ref={sectionRef} className={`${styles.slide} ${title ? styles.titled : ""}`} key={`${data.year}-${cityPlace !== null ? "city" : slide}`}>
        <SlideContent
          id={slide}
          data={data}
          routes={routes}
          watchable={watchable}
          opening={!still}
          onFlowDone={onFlowDone}
          onRuns={setAtRuns}
          onMapDone={onMapDone}
          onFilmDone={onFilmDone}
          sceneOf={sceneOf}
          onLeft={onLeft}
          onLeave={noteShot}
          intro={<Intro data={data} years={years} onYear={onYear} onStart={start} leaving={leaving} onResynced={onResynced} onArrange={openArranging} />}
        />
      </section>


      {slide !== "intro" && !last && !animating && !picked && (
        <div className={`${styles.hint} ${styles.noVideo}`}>{building ? "Hold a run for details · tap →" : slide === "races" && data.replays ? "Tap a race to watch it · elsewhere →" : "Tap →"}</div>
      )}
      {/* With a mouse: buttons, which the arrow keys also work. */}
      <nav className={`${styles.arrows} ${styles.noVideo}`} aria-label="Slides">
        {building && !animating && <span>Click a run for details</span>}
        {slide === "races" && data.replays && <span>Click a race to watch it</span>}
        <button onClick={prev} disabled={index === 0}>← Back</button>
        <button onClick={next} disabled={last}>Next →</button>
      </nav>
      {picked && <Details data={data} picked={picked} onRun={(id) => setPicked({ ...picked, kind: "run", key: id })} onWatch={(run) => (watchable(run) ? watch : undefined)} onClose={() => setPicked(null)} />}
      {replaying && (
        <ReplayPanel
          key={replaying.id}
          data={data}
          run={replaying}
          url={recordingUrl(replaying.id)}
          in3d={sceneOf(replaying) ? (otherwise) => <Scene3D data={data} run={replaying} url={sceneOf(replaying)!} otherwise={otherwise} /> : undefined}
          onClose={() => setReplaying(null)}
        />
      )}
    </div>
  );
}

/** Where a run's 3D map is to be had, or null without one. */
type SceneOf = (run: RunItem) => string | null;

const placeOf = (id: SlideId) => (id.startsWith("city") ? Number(id.split("-")[1]) : null);

const NOTHING = () => {};

/** What's on a slide, under its title. */
function SlideContent({
  id,
  data,
  routes,
  intro,
  watchable,
  opening = false,
  onFlowDone = NOTHING,
  onRuns,
  onMapDone = NOTHING,
  onFilmDone = NOTHING,
  sceneOf,
  onLeft = NOTHING,
  onLeave,
}: {
  id: SlideId;
  data: Wrapped;
  routes: YearRoutes | null | undefined;
  intro: React.ReactNode;
  watchable: (run: RunItem) => boolean;
  opening?: boolean;
  onFlowDone?: () => void;
  onRuns?: (on: boolean) => void;
  onMapDone?: () => void;
  onFilmDone?: () => void;
  sceneOf: SceneOf;
  onLeft?: OnLeft;
  onLeave?: (shot: Shot) => void;
}) {
  const cities = routes?.cities;
  const place = placeOf(id);
  if (place !== null) {
    // Every city keeps room for the longest key, so the map never changes size.
    const keyRows = 1 + (cities?.some((c) => c.before.length) ? 1 : 0);
    return <CityHeat city={cities?.find((c) => c.place === place)} place={data.places[place]} year={data.year} failed={routes === null} legendRows={keyRows} onLeft={onLeft} />;
  }
  if (id === "buildflow") return <BarBuild data={data} onDone={onFlowDone} onLeft={onLeft} onRuns={onRuns} />;
  if (id === "bestrace") {
    const run = data.races.find((r) => r.id === data.best_race!.id)!;
    const url = sceneOf(run);
    // On a flat map if there's no 3D one, or it can't be drawn here.
    const flat = <Replay data={data} best={data.best_race!} run={run} opening={opening} onLeft={onLeft} onDone={onFilmDone} onLeave={onLeave} />;
    return url ? <Scene3D data={data} run={run} url={url} opening={opening} onLeft={onLeft} onDone={onFilmDone} onLeave={onLeave} otherwise={flat} /> : flat;
  }
  if (id === "trail3d") {
    const run = data.runs.find((r) => r.id === data.trail)!;
    return <Scene3D data={data} run={run} url={sceneOf(run)!} onLeft={onLeft} />;
  }
  if (id === "map") return <Globe data={data} onDone={onMapDone} onLeft={onLeft} />;
  if (id === "weekruns") return <Weeks data={data} countries={yearCountries(data)} />;
  return (
    <Fit>
      {id === "intro" && intro}
      {id === "races" && <Races races={data.races} places={data.places} watchable={watchable} />}
      {id === "totals" && <Totals data={data} newGround={routes?.new_ground ?? null} />}
      {id === "rhythm" && <Rhythm data={data} />}
      {id === "intensity" && <Intensity m={intensityBy(data.intensity)!} year={data.year} />}
      {id === "weather" && data.weather && <Weather weather={data.weather} />}
      {id === "beyond" && <Beyond data={data} />}
    </Fit>
  );
}

const NOT_WATCHED = () => false;

/** A slide as it looks in the video once it has finished: a real one, from the same data, holding still. */
function Still({ id, data, routes, years, sceneOf }: { id: SlideId; data: Wrapped; routes: YearRoutes | null | undefined; years: number[]; sceneOf: SceneOf }) {
  const theme = useTheme();
  const title = titleOf(id, data, theme, true);
  return (
    <StillContext.Provider value={true}>
      <div className={`${styles.story} ${styles.video} ${styles.preview}`} data-theme={themeOf(id)} data-skin={theme.key} data-flat={theme.flat ? "" : undefined} style={themeStyle(theme)}>
        <div className={styles.topBar}>
          <span className={styles.brand}>
            <Mark size={18} />
            <Logo /> · Wrapped
          </span>
        </div>
        {title && <p className={`${styles.kicker} ${styles.title}`}>{title}</p>}
        <section className={`${styles.slide} ${title ? styles.titled : ""}`}>
          <SlideContent id={id} data={data} routes={routes} watchable={NOT_WATCHED} sceneOf={sceneOf} intro={<Intro data={data} years={years} onStart={NOTHING} />} />
        </section>
      </div>
    </StillContext.Provider>
  );
}

/** How long a slide is up for in the video: its animation, then a moment to look. `landing`: the best race comes just before, and moves into the list. */
function slideMs(id: SlideId, data: Wrapped, routes: YearRoutes | null | undefined, landing: boolean) {
  const place = placeOf(id);
  if (place !== null) return cityMs(routes?.cities.find((c) => c.place === place)) + VIDEO_AFTER_ANIMATION_MS;
  if (id === "buildflow") return buildMs(data) + VIDEO_AFTER_ANIMATION_MS;
  if (id === "map") return globeMs(data) + VIDEO_AFTER_GLOBE_MS;
  if (id === "bestrace") return OPENING_MS + scene3dMs(data.best_race!.points) + VIDEO_AFTER_ANIMATION_MS;
  if (id === "trail3d") return TRAIL_FILM_MS + VIDEO_AFTER_ANIMATION_MS;
  if (id === "races") return racesMs(data.races) + (landing ? LANDING_MS : 0);
  return VIDEO_SLIDE_MS[id] ?? 8000;
}

const themeOf = (id: SlideId) => (placeOf(id) !== null ? "city" : id === "buildflow" ? "build" : id);

function titleOf(id: SlideId, data: Wrapped, theme: Theme, atRuns: boolean) {
  if (id === "bestrace") return `My best race in ${data.year}`;
  if (placeOf(id) !== null) return theme.fullMaps ? "Routes in" : "My routes in";
  if (id === "buildflow") return atRuns ? "Every run that got me there" : `How ${data.year} stacked up`; // follows on from "This was my 2026 in running"
  return (theme.plain ? PLAIN_TITLES : TITLES)[id];
}

/** What a slide is called where they're listed. */
function slideName(id: SlideId, data: Wrapped) {
  const place = placeOf(id);
  if (place !== null) return data.places[place].label ?? "Routes";
  return { intro: "Opening", buildflow: "Every run", bestrace: "Best race", races: "Races", trail3d: "Trail in 3D", map: "Globe", totals: "Totals", rhythm: "When you run", weather: "Weather", intensity: "Intensity", beyond: "Other training", weekruns: "Summary card" }[id as Exclude<SlideId, `city-${number}`>];
}

/** The small title at the top of each slide, always in the same spot. */
const TITLES: Partial<Record<SlideId, string>> = {
  races: "Race day",
  trail3d: "Into the mountains",
  map: "Where I ran",
  totals: "The year in numbers",
  rhythm: "My rhythm",
  intensity: "Numbers for nerds",
  weather: "Rain or shine",
  beyond: "Beyond the run",
};

const PLAIN_TITLES: typeof TITLES = {
  races: "Races",
  trail3d: "Biggest trail run",
  map: "Where I ran",
  totals: "Totals",
  rhythm: "When I run",
  intensity: "Training intensity",
  weather: "Weather",
  beyond: "Other training",
};

function Intro({
  data,
  years,
  onYear,
  onStart,
  leaving,
  onResynced,
  onArrange,
}: {
  data: Wrapped;
  years: number[];
  onYear?: (y: number) => void;
  onStart: () => void;
  leaving?: boolean;
  onResynced?: (summary: string) => void;
  onArrange?: () => void;
}) {
  const motion = useMotionChoice();
  const { plain } = useTheme();
  const { runs, km, races } = data.totals;
  return (
    <div className={`${styles.intro} ${leaving ? styles.introLeaving : ""}`}>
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
          `${runs} runs, ${fmtNumber(km)} km${races ? `, ${races} race${races === 1 ? "" : "s"}` : ""}`
        ) : (
          <>
            {runs} runs. {fmtNumber(km)} km.{races > 0 && ` ${races} races.`}
            <br />
            Let&apos;s run it back.
          </>
        )}
      </p>
      <span className={`${styles.introFlags} ${styles.rise}`} style={{ "--d": "850ms" } as React.CSSProperties}>
        <FlagRow countries={yearCountries(data)} size="lg" />
      </span>
      <div className={styles.noVideo}>
        <button className={`${styles.cta} ${styles.rise}`} style={{ "--d": "950ms" } as React.CSSProperties} onClick={onStart}>
          {plain ? "Start" : "Start ▶"}
        </button>
        {motion.off && (
          <p className={styles.motionAsk}>
            {motion.forced ? "Playing animations, though your device has them off." : "Your device has animations turned off."}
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
          {onArrange && (
            <button className={styles.ghostBtn} onClick={onArrange}>
              ⇅ Reorder slides
            </button>
          )}
          <div className={styles.introTools}>
            <ShareButton year={data.year} />
            <ResyncButton onResynced={onResynced} />
          </div>
          {data.as_of && <p className={styles.asOf}>Your runs are synced to {fmtDate(data.as_of, false)} {data.as_of.slice(0, 4)}</p>}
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
    ? `Resynced ${checked} of your activities from Intervals.icu: ${parts.join(", ")}.`
    : `Resynced ${checked} of your activities from Intervals.icu: everything was already up to date.`;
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
      setState(response.ok ? await response.json() : { status: "error", error: "Couldn't start your resync. Please try again." });
    } catch {
      setState({ status: "error", error: "Couldn't start your resync. Please try again." });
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
      {!state && <small className={styles.resyncHint}>Fetches all your runs again from Intervals.icu, <br />with any edits you&apos;ve made</small>}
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

// Video mode's time on the list.
const racesMs = (races: Race[]) => 4500 + Math.min(races.length, 8) * 500;

function Races({ races, places, watchable }: { races: Race[]; places: Wrapped["places"]; watchable: (run: RunItem) => boolean }) {
  const { plain } = useTheme();
  const pbs = races.filter((r) => r.is_pb).length;
  const headline = plain
    ? `${races.length} race${races.length === 1 ? "" : "s"}${pbs ? `, ${pbs} personal best${pbs === 1 ? "" : "s"}` : ""}`
    : pbs === races.length && races.length > 1
      ? `${races.length} races. ${pbs} PBs.`
      : `${races.length} race${races.length === 1 ? "" : "s"}${pbs ? `, ${pbs} PB${pbs === 1 ? "" : "s"}` : ""}.`;
  // Keep the whole list arriving within ~2s, however many races there are.
  const step = Math.min(220, 2000 / Math.max(1, races.length));
  // Shortest first; the same distance in date order.
  const order = [...races].sort((a, b) => raceKm(a) - raceKm(b) || a.date.localeCompare(b.date));
  return (
    <div className={styles.races}>
      <h2 className={`${styles.h2} ${styles.rise}`} style={{ "--d": "120ms" } as React.CSSProperties}>
        {headline}
      </h2>
      <ol
        className={`${styles.raceList} ${races.length > 6 ? styles.raceListTwoCol : ""} ${races.length > 8 ? styles.raceListDense : ""}`}
      >
        {order.map((race, i) => (
          <RaceRow
            key={race.id}
            race={race}
            watch={watchable(race)}
            where={spotName(race, places)}
            delay={350 + i * step}
          />
        ))}
      </ol>
    </div>
  );
}

function RaceRow({ race, where, watch, delay }: { race: Race; where: string | null; watch: boolean; delay: number }) {
  const best = race.previous_best_s;
  const { plain } = useTheme();
  const score = vdot(race.category, race.time_s);
  return (
    <li data-run={race.id} data-watch={watch ? race.id : undefined} className={`${styles.raceRow} ${styles.pop}`} style={{ "--d": `${delay}ms` } as React.CSSProperties}>
      <span className={`${styles.raceCat} ${race.category === "Marathon" ? styles.raceCatLong : ""}`}>{race.category === "Half Marathon" ? "Half" : race.category}</span>
      <span className={styles.raceMain}>
        <strong>
          {raceTitle(race.name)}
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
        {score && <span className={styles.raceScore}>VDOT {score.toFixed(1)}</span>}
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
  detail,
  about,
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
  /** Where or when it was. */
  detail?: React.ReactNode;
  /** Or: the run or days a tap on it opens. */
  about?: Record<string, string>;
}) {
  return (
    <div data-info={more && info(label, more)} {...about} className={`${styles.stat} ${big ? styles.statBig : ""} ${styles.pop}`} style={{ "--d": `${delay}ms` } as React.CSSProperties}>
      <span className={styles.statLabel}>{label}</span>
      <span className={styles.statValue}>
        <CountUp value={value} digits={digits} delay={delay} format={format} />
        {unit && <small>{unit}</small>}
      </span>
      {detail && <span className={styles.statDetail}>{detail}</span>}
      {versus && <VersusLine versus={versus} delay={delay + 900} />}
    </div>
  );
}

function Totals({ data, newGround }: { data: Wrapped; newGround: NewGround | null }) {
  const t = data.totals;
  const p = data.previous_year;
  const h = data.highlights;
  const ph = data.previous_highlights;
  const runs = Math.max(1, t.runs);
  const km = Math.max(1, t.km);
  const per = (v: number, unit: string, digits = 0): string => `${fmtNumber(v, digits)} ${unit}`;
  const versus = (now: number, was: number | null | undefined, show: (v: number) => string) => versusLast(now, was, data.year, show);
  const kms = (v: number) => per(v, "km", 1);
  /** For pace, where less is better, in seconds. */
  const pace = (now: number | null | undefined, was: number | null | undefined): Versus | null => {
    if (!now || !was) return null;
    const change = Math.round(now - was);
    return { change: change ? `${change < 0 ? "−" : "+"}${Math.abs(change)}s` : "Same", was: `${data.year - 1}: ${fmtPace(was)}/km`, better: change ? change < 0 : null };
  };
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
  const day = (date: string) => fmtDate(date, false);
  const { weeks, biggest_week: big, longest_streak: streak, longest_run: longest, fastest_run: fastest, hilliest_run: hilliest } = h;
  const weekEnd = big && new Date(Date.parse(`${big.start.slice(0, 10)}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
  // In pairs, side by side on a phone and one above the other on a computer.
  return (
    <div className={styles.totals}>
      <div className={styles.statGrid}>
        <Stat big label="Distance" value={t.km} unit="km" delay={150} versus={versus(t.km, p?.km, (v) => per(v, "km"))} more={[["Average run", kms(t.km / runs)], ["Per day run", kms(t.km / Math.max(1, t.active_days))], ["Time running", per(t.moving_s / 3600, "h")]]} />
        <Stat label="Runs" value={t.runs} delay={300} versus={versus(t.runs, p?.runs, fmtNumber)} more={[["Days with a run", String(t.active_days)], ["Races", String(t.races)], ["Average run", per(t.moving_s / 60 / runs, "min")]]} />
        {streak && <Stat label="Longest streak" value={streak.days} unit="days" delay={390} detail={`${day(streak.start)} → ${day(streak.end)}`} about={{ "data-set": `dates:${streak.start.slice(0, 10)}_${streak.end.slice(0, 10)}` }} versus={versus(streak.days, ph?.streak_days, (v) => `${v} days`)} />}
        {weeks && <Stat label="Average week" value={weeks.average_km} digits={1} unit="km" delay={480} detail={`${weeks.average_runs} runs a week`} versus={versus(weeks.average_km, ph?.average_week_km, kms)} more={[["Runs", String(weeks.average_runs)], ["Weeks with a run", `${weeks.active} of ${weeks.total}`]]} />}
        {big && <Stat label="Biggest week" value={big.km} digits={1} unit="km" delay={570} detail={`${big.runs} runs, from ${day(big.start)}`} about={{ "data-set": `dates:${big.start.slice(0, 10)}_${weekEnd}` }} versus={versus(big.km, ph?.biggest_week_km, kms)} />}
        {longest && <Stat label="Longest run" value={longest.km} digits={1} unit="km" delay={660} detail={spot(longest, day(longest.date))} about={{ "data-run": longest.id }} versus={versus(longest.km, ph?.longest_km, kms)} />}
        {fastest && <Stat label="Fastest run" value={fastest.pace_s ?? 0} format={fmtPace} unit="/km" delay={750} detail={spot(fastest, `${fastest.km.toFixed(1)} km`)} about={{ "data-run": fastest.id }} versus={pace(fastest.pace_s, ph?.fastest_pace_s)} />}
        <Stat label="Climbed" value={t.elevation_m} unit="m" delay={840} versus={versus(t.elevation_m, p?.elevation_m, (v) => per(v, "m"))} more={[["Average run", per(t.elevation_m / runs, "m")], ["Per km", per(t.elevation_m / km, "m", 1)]]} />
        {hilliest && <Stat label="Hilliest run" value={hilliest.elevation_m} unit="m" delay={930} detail={spot(hilliest, `${hilliest.km.toFixed(1)} km`)} about={{ "data-run": hilliest.id }} versus={versus(hilliest.elevation_m, ph?.hilliest_m, (v) => per(v, "m"))} />}
        <Stat label="Average pace" value={t.avg_pace_s ?? 0} format={fmtPace} unit="/km" delay={1020} versus={pace(t.avg_pace_s, p?.avg_pace_s)} more={[["Speed", per(t.avg_pace_s ? 3600 / t.avg_pace_s : 0, "km/h", 1)], ...(t.avg_hr ? [["Avg heart rate", per(t.avg_hr, "bpm")] as [string, string]] : [])]} />
        {newGround && <Stat label="On new routes" value={newGround.km} unit="km" delay={1110} versus={versus(newGround.km, newGround.previous_km, (v) => per(v, "km"))} more={[["Share of my distance", `${Math.round((100 * newGround.km) / km)}%`]]} />}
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

function Rhythm({ data }: { data: Wrapped }) {
  const theme = useTheme();
  const h = data.highlights;
  const maxDayKm = Math.max(1, ...h.weekdays.map((d) => d.km));
  const favDay = [...h.weekdays].sort((a, b) => b.km - a.km)[0];
  const favSlot = [...h.time_of_day].sort((a, b) => b.runs - a.runs)[0];
  const hours = h.hours;
  const bands = h.distance_bands;
  const peak = hours.reduce((best, h) => (h.runs > best.runs ? h : best), hours[0]);
  const clock = (time: string) => {
    const [hour, minute] = time.split(":").map(Number);
    return `${hour % 12 || 12}:${String(minute).padStart(2, "0")}${hour < 12 ? "am" : "pm"}`;
  };
  const before = data.previous_highlights?.long_runs;
  const longer = before ? Math.round((h.long_runs / before - 1) * 100) : 0;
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
          <div className={styles.dayBars}><Plot>
            <Scale top={maxDayKm} className={styles.scaleDays} />
            {h.weekdays.map((d, i) => (
              <div key={d.day} data-set={`weekday:${d.day}`} className={`${styles.dayBar} ${styles.cell}`} style={cellAt(i, 7) as React.CSSProperties}>
                <span className={`${styles.dayKm} ${styles.reveal}`} style={{ "--d": `${300 + i * 90}ms` } as React.CSSProperties}>{Math.round(d.km)}</span>
                <span
                  className={`${styles.dayFill} ${d.day === favDay?.day ? styles.dayFav : ""}`}
                  style={{ "--share": d.km / maxDayKm, "--d": `${300 + i * 90}ms` } as React.CSSProperties}
                />
                <span className={styles.dayLabel}>{WEEKDAYS[d.day].slice(0, 3)}</span>
              </div>
            ))}
          </Plot></div>
        </div>

        <div className={styles.panel}>
          <span className={styles.statLabel}>Start time</span>
          <div className={styles.hourBars}><Plot>
            <Scale top={maxHour} />
            {hours.map((h, i) => (
              <div key={h.hour} data-set={h.runs ? `hour:${h.hour}` : undefined} className={`${styles.hourBar} ${styles.cell}`} style={cellAt(i, hours.length) as React.CSSProperties} title={`${fmtHour(h.hour)}: ${h.runs} runs`}>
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
          </Plot></div>
          <div className={styles.hourAxis} aria-hidden>
            <span>12am</span>
            <span>6am</span>
            <span>12pm</span>
            <span>6pm</span>
            <span>12am</span>
          </div>
          {h.earliest_run && h.latest_finish && (
            <p className={styles.hourNote}>
              <span>Earliest run started at {clock(h.earliest_run.date.slice(11, 16))}</span>
              <span>Latest run finished at {clock(h.latest_finish)}</span>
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
          <p className={styles.hourNote}>
            {h.long_runs} long run{h.long_runs === 1 ? "" : "s"} (over 20 km)
            {before !== undefined && (
              <>
                , {longer !== 0 && <b className={longer > 0 ? styles.faster : styles.slower}>{`${longer > 0 ? "+" : "−"}${Math.abs(longer)}% `}</b>}
                {h.long_runs === before ? "the same as" : `from ${before} in`} {data.year - 1}
              </>
            )}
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
