"use client";

import { useRef, useState } from "react";
import { MONTHS, fmtDate, fmtNumber, fmtPace, paceColor, paceRange } from "./format";
import PaceLegend from "./PaceLegend";
import { niceStep } from "./Scale";
import { useTheme } from "./themes";
import type { Wrapped } from "./types";
import { dayOf, WEEK, weekByWeek } from "./weekly";
import { FlagRow } from "./Flag";
import type { CountryInfo } from "./geo";
import Logo from "@/app/Logo";
import Mark from "@/app/Mark";
import { summaryImage, type SummaryText } from "./summaryImage";
import { cellAt, Plot } from "./fx";
import styles from "./wrapped.module.css";

const DROP_MS = 1500; // from the first run of the year landing to the last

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

/** The year on one card: every run, week by week, as its own block, with the average week as a line behind them. */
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
  const lineAt = `${DROP_MS + 1000}ms`; // once the last run has landed
  const start = dayOf(weeks[0].start);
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
        <header>
          <span>{text.title}</span>
          <FlagRow countries={countries} />
        </header>
        <h2>{data.year}</h2>
        <p className={styles.summaryFacts}>
          {text.facts.map((f) => (
            <b key={f}>{f}</b>
          ))}
        </p>
        <span className={styles.summaryLabel}>Every run, week by week</span>
        <div className={styles.weekChart}>
          {lines.map((km) => (
            <span key={km} className={styles.weekGrid} style={{ bottom: `${(km / most) * 100}%` }}>
              <i>{km}</i>
            </span>
          ))}
          {/* Before the bars, so that the blocks stand in front of it. */}
          {usual && <span className={`${styles.weekAverage} ${styles.reveal}`} style={{ bottom: `${(usual.average_km / most) * 100}%`, "--d": lineAt } as React.CSSProperties} />}
          <div className={styles.weekBars}><Plot>
            {weeks.map((w, at) => (
              <div key={w.start} className={`${styles.weekStack} ${styles.cell}`} style={{ ...cellAt(at, n), "--total": `${(w.km / most) * 100}%` } as React.CSSProperties}>
                {w.runs.map((run, i) => (
                  <div
                    key={run.id}
                    data-run={run.id}
                    className={`${styles.block} ${styles.weekBlock} ${run.is_race ? styles.blockRace : ""} ${run.indoor ? styles.blockIndoor : ""}`}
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
          </Plot></div>
          <b
            className={`${styles.weekBest} ${styles.reveal}`}
            style={{ left: `${((best + 0.5) / n) * 100}%`, bottom: "100%", "--d": `${bestAt}ms` } as React.CSSProperties}
          >
            {fmtNumber(most)}
          </b>
        </div>
        <div className={styles.weekMonths} aria-hidden>
          {MONTHS.map((month, m) => {
            const at = (Date.UTC(data.year, m, 15) - start) / (n * WEEK);
            return at < 1 && <span key={month} style={{ left: `${at * 100}%` }}>{month[0]}</span>;
          })}
        </div>
        <div className={styles.weekKey}>
          <PaceLegend />
          {usual && (
            <span>
              <i className={styles.weekKeyLine} /> Average week
            </span>
          )}
        </div>
        <dl className={styles.summaryStats}>
          {text.stats.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <footer>
          <Mark size={20} />
          <Logo />
          <span>treximos.com</span>
        </footer>
      </div>
      <ShareImage name={`treximos-${data.year}.png`} make={() => summaryImage(data, theme, card.current!, text)} />
    </div>
  );
}
