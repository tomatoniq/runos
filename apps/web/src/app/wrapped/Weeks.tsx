"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { MONTHS, fmtDate, fmtNumber, fmtPace, paceColor, paceRange } from "./format";
import PaceLegend from "./PaceLegend";
import { niceStep } from "./Scale";
import { onePixel, useTheme } from "./themes";
import type { Wrapped } from "./types";
import { dayOf, WEEK, weekByWeek } from "./weekly";
import { FlagRow } from "./Flag";
import type { CountryInfo } from "./geo";
import Logo from "@/app/Logo";
import Mark from "@/app/Mark";
import { summaryImage, type SummaryText } from "./summaryImage";
import styles from "./wrapped.module.css";

const DROP_MS = 1500; // from the first run of the year landing to the last
const SPILL = 8; // how far the weeks may reach into the card's padding, sooner than all be drawn narrower

/**
 * Every week the same width with the same gap, in whole screen pixels: shared out as fractions, some would come out a
 * pixel wider than others. What's left over is split between the two sides.
 */
function useColumns(n: number) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const px = onePixel(); // the screen's own pixels, several to a CSS one on a phone: finer steps, wider weeks
  const pitch = Math.max(2, Math.floor((width + SPILL) / px / n));
  const gap = Math.max(1, Math.floor(pitch * 0.15));
  const used = (pitch * n - gap) * px;
  const lead = Math.max(0, Math.floor((width - used) / 2 / px)) * px;
  return { ref, column: (i: number) => ({ left: lead + i * pitch * px, width: (pitch - gap) * px }), along: (share: number) => lead + share * pitch * n * px };
}

/** Saves the card as a picture, or on a phone hands it to whichever app it's going to. */
function ShareImage({ make, name }: { make: () => Promise<Blob>; name: string }) {
  const [state, setState] = useState<"" | "busy" | "saved" | "failed">("");
  async function share() {
    setState("busy");
    try {
      const file = new File([await make()], name, { type: "image/png" });
      if (window.matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file] });
          setState("");
          return;
        } catch (e) {
          if ((e as Error).name === "AbortError") return setState(""); // changed their mind
        }
      }
      const link = document.createElement("a");
      link.href = URL.createObjectURL(file);
      link.download = name;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
      setState("saved");
    } catch {
      setState("failed");
    }
  }
  return (
    <button className={`${styles.cta} ${styles.summaryShare} ${styles.noVideo}`} onClick={share} disabled={state === "busy"} aria-live="polite">
      {state === "busy" ? "Making the image…" : state === "saved" ? "Image saved" : state === "failed" ? "That didn't work. Try again" : "Share as an image"}
    </button>
  );
}

/** The year on one card: every run, week by week, as its own block. */
export default function Weeks({ data, countries }: { data: Wrapped; countries: CountryInfo[] }) {
  const card = useRef<HTMLDivElement>(null);
  const theme = useTheme();
  const [fast, slow] = paceRange(data.runs);
  const order = new Map(data.runs.map((r, i) => [r.id, i]));
  const wait = (i: number) => 300 + (i * DROP_MS) / data.runs.length;
  const weeks = weekByWeek(data);
  const most = Math.max(1, ...weeks.map((w) => w.km));
  const best = weeks.findIndex((w) => w.km === most);
  const step = niceStep(most);
  const lines = Array.from({ length: Math.floor(most / step) }, (_, i) => (i + 1) * step);
  const n = weeks.length;
  const start = dayOf(weeks[0].start);
  const { ref: bars, column, along } = useColumns(n);
  const usual = data.highlights.weeks;
  const lastOfBest = weeks[best].runs.at(-1);
  const bestAt = lastOfBest ? wait(order.get(lastOfBest.id)!) + 100 : 0;

  const { totals, races, highlights } = data;
  const pbs = races.filter((r) => r.is_pb).length;
  const count = (many: number, one: string) => `${fmtNumber(many)} ${one}${many === 1 ? "" : "s"}`;
  const text: SummaryText = {
    title: `${data.display_name ? `${data.display_name}'s` : "My"} year in running`,
    facts: [`${fmtNumber(totals.km)} km`, count(totals.runs, "run"), ...(races.length ? [count(races.length, "race")] : []), ...(pbs ? [count(pbs, "PB")] : [])],
    stats: [
      ...(usual ? ([["Average week", `${fmtNumber(usual.average_km, 1)} km`], ["Runs a week", fmtNumber(usual.average_runs, 1)]] as [string, string][]) : []),
      ...(highlights.longest_run ? ([["Longest run", `${highlights.longest_run.km.toFixed(1)} km`]] as [string, string][]) : []),
      ["Average pace", `${fmtPace(totals.avg_pace_s)} /km`],
    ],
    flags: countries.flatMap((c) => c.code ?? []),
  };

  return (
    <div className={styles.summaryWrap}>
      <div className={styles.summary} ref={card}>
        <header className={styles.summaryTop}>
          <div className={styles.summaryName}>
            <span>{text.title}</span>
            <h2>{data.year}</h2>
          </div>
          <div className={styles.summaryBrand}>
            <Mark size={20} />
            <Logo />
          </div>
        </header>
        <p className={styles.summaryFacts}>
          {text.facts.map((f) => (
            <b key={f}>{f}</b>
          ))}
        </p>
        <FlagRow countries={countries} />
        <div className={styles.weekChart}>
          {lines.map((km) => (
            <span key={km} className={styles.weekGrid} style={{ bottom: `${(km / most) * 100}%` }}>
              <i>{km}</i>
            </span>
          ))}
          <div className={styles.weekBars} ref={bars}>
            {weeks.map((w, at) => (
              <div key={w.start} className={styles.weekStack} style={{ ...column(at), "--total": `${(w.km / most) * 100}%` } as React.CSSProperties}>
                {w.runs.map((run, i) => (
                  <div
                    key={run.id}
                    data-run={run.id}
                    className={`${styles.block} ${styles.weekBlock} ${run.is_race ? styles.blockRace : ""}`}
                    title={`${fmtDate(run.date)} · ${run.name} · ${run.km.toFixed(1)} km @ ${fmtPace(run.pace_s)}/km${run.indoor ? " · indoor" : ""}`}
                    style={
                      {
                        "--from": `${(w.runs.slice(0, i).reduce((sum, r) => sum + r.km, 0) / most) * 100}%`,
                        "--to": `${(w.runs.slice(0, i + 1).reduce((sum, r) => sum + r.km, 0) / most) * 100}%`,
                        backgroundColor: run.is_race ? undefined : paceColor(run.pace_s, fast, slow, theme.pace),
                        "--wait": `${wait(order.get(run.id)!)}ms`,
                      } as React.CSSProperties
                    }
                  >
                    {run.is_race && run.km / most > 0.06 && <span className={`${styles.blockR} ${styles.weekR}`}>R</span>}
                  </div>
                ))}
              </div>
            ))}
          </div>
          {/* Over the tallest week, saying what the heights are. */}
          <b
            className={`${styles.weekBest} ${styles.reveal}`}
            style={{ "--x": `${along((best + 0.5) / n)}px`, "--d": `${bestAt}ms` } as React.CSSProperties}
          >
            Biggest week: {fmtNumber(most)} km
          </b>
        </div>
        <div className={styles.weekMonths} aria-hidden>
          {MONTHS.map((month, m) => {
            const at = (Date.UTC(data.year, m, 15) - start) / (n * WEEK);
            return at < 1 && <span key={month} style={{ left: along(at) }}>{month[0]}</span>;
          })}
        </div>
        <div className={styles.weekKey}>
          <PaceLegend indoor={false} />
        </div>
        <dl className={styles.summaryStats}>
          {text.stats.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <small className={styles.summarySite}>treximos.com</small>
      </div>
      <ShareImage name={`treximos-${data.year}.png`} make={() => summaryImage(data, theme, card.current!, text)} />
    </div>
  );
}
