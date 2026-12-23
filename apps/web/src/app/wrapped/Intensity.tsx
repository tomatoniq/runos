"use client";

import { useState } from "react";
import { MONTHS, fmtNumber, fmtPace } from "./format";
import type { IntensityMeasure } from "./types";
import styles from "./wrapped.module.css";

type Key = IntensityMeasure["key"];

const NAMES: Record<Key, string> = { hr: "Heart rate", power: "Power", pace: "Pace" };
const KINDS = {
  polarized: { name: "Polarized", means: "Lots of easy, some hard, not much in between." },
  pyramidal: { name: "Pyramidal", means: "Mostly easy, less moderate, a little hard." },
  threshold: { name: "Threshold-heavy", means: "More time at moderate effort than easy." },
  hard: { name: "Hard-heavy", means: "More time hard than easy." },
};
const EFFORTS = ["Easy", "Moderate", "Hard"];
const TEXTBOOK = [80, 5, 15];

/** Whole percentages that add up to 100. */
function shares(seconds: number[]) {
  const total = seconds.reduce((a, b) => a + b, 0) || 1;
  const exact = seconds.map((s) => (s / total) * 100);
  const whole = exact.map(Math.floor);
  const byRemainder = [0, 1, 2].sort((a, b) => exact[b] - whole[b] - (exact[a] - whole[a]));
  const short = Math.round(exact.reduce((a, b) => a + b, 0)) - whole.reduce((a, b) => a + b, 0);
  for (const i of byRemainder.slice(0, short)) whole[i]++;
  return whole;
}

function threshold(m: IntensityMeasure) {
  if (!m.threshold) return "";
  const show = (v: number) => (m.key === "hr" ? `${v} bpm` : m.key === "power" ? `${v} W` : `${fmtPace(v)}/km`);
  const steps = m.threshold.filter((v, i, all) => v !== all[i - 1]);
  return `Threshold ${steps.map(show).join(" → ")}${m.key === "pace" ? ", estimated from my races" : ""}`;
}

function SplitBar({ parts, delay, slim }: { parts: number[]; delay: number; slim?: boolean }) {
  return (
    <div className={`${styles.zoneBar} ${slim ? styles.zoneBarSlim : ""}`} style={{ "--d": `${delay}ms` } as React.CSSProperties}>
      {parts.map((p, i) => (
        <span key={i} className={styles[`zone${i}`]} style={{ flexGrow: p }}>
          {p >= 7 && <b className={styles.reveal}>{p}%</b>}
        </span>
      ))}
    </div>
  );
}

function Compare({ measures }: { measures: IntensityMeasure[] }) {
  return (
    <div className={styles.zoneRows}>
      {measures.map((m, i) => (
        <div key={m.key} className={styles.panel}>
          <div className={styles.zoneRowHead}>
            <strong>{NAMES[m.key]}</strong>
            <span>{KINDS[m.kind].name}</span>
          </div>
          <SplitBar parts={shares(m.seconds)} delay={250 + i * 350} />
        </div>
      ))}
      <div className={`${styles.panel} ${styles.zoneTextbook}`}>
        <div className={styles.zoneRowHead}>
          <strong>Textbook polarized</strong>
          <span>roughly</span>
        </div>
        <SplitBar parts={TEXTBOOK} delay={250 + measures.length * 350} slim />
      </div>
    </div>
  );
}

function Detail({ m, year }: { m: IntensityMeasure; year: number }) {
  const parts = shares(m.seconds);
  return (
    <div className={styles.zoneRows}>
      <div className={styles.panel}>
        <div className={styles.zoneTiles}>
          {parts.map((p, i) => (
            <div key={i}>
              <span className={styles.statLabel}>
                <i className={styles[`zone${i}`]} /> {EFFORTS[i]}
              </span>
              <strong>{p}%</strong>
              <small>{fmtNumber(m.seconds[i] / 3600)} h</small>
            </div>
          ))}
        </div>
        <SplitBar parts={parts} delay={200} />
        {m.previous && (
          <>
            <div className={styles.zoneRowHead}>
              <span>{year - 1}</span>
              <span>{KINDS[m.previous.kind].name}</span>
            </div>
            <SplitBar parts={shares(m.previous.seconds)} delay={500} slim />
          </>
        )}
      </div>
      <div className={styles.panel}>
        <span className={styles.statLabel}>Month by month</span>
        <div className={styles.zoneMonths}>
          {m.months.map((month, i) => {
            const month100 = shares(month);
            const any = month.some((s) => s > 0);
            return (
              <div key={i} title={any ? `${MONTHS[i]}: ${month100.map((p, e) => `${p}% ${EFFORTS[e].toLowerCase()}`).join(", ")}` : MONTHS[i]}>
                <div style={{ "--d": `${500 + i * 60}ms` } as React.CSSProperties}>
                  {any && [2, 1, 0].map((e) => <span key={e} className={styles[`zone${e}`]} style={{ flexGrow: month[e] }} />)}
                </div>
                <small>{MONTHS[i][0]}</small>
              </div>
            );
          })}
        </div>
      </div>
      <p className={styles.zoneNote}>
        {[threshold(m), `${m.runs} runs`, m.index !== null && `polarization index ${m.index.toFixed(1)} (polarized is 2+)`].filter(Boolean).join(" · ")}
      </p>
    </div>
  );
}

export default function Intensity({ measures, year }: { measures: IntensityMeasure[]; year: number }) {
  const [view, setView] = useState<Key | "all">(measures.length > 1 ? "all" : measures[0].key);
  const shown = measures.find((m) => m.key === view);
  const kinds = new Set(measures.map((m) => m.kind));
  const title = shown ? KINDS[shown.kind].name : kinds.size === 1 ? KINDS[measures[0].kind].name : "Depends how I measure it";
  return (
    <div className={styles.rhythm}>
      <p className={`${styles.kicker} ${styles.rise}`}>Nerding out · how hard I train</p>
      <h2 className={`${styles.h2} ${styles.zoneTitle} ${styles.rise}`} style={{ "--d": "100ms" } as React.CSSProperties}>
        {title}
      </h2>
      {measures.length > 1 && (
        <div className={`${styles.zoneTabs} ${styles.noVideo}`} role="group" aria-label="Measure by">
          {(["all", ...measures.map((m) => m.key)] as const).map((k) => (
            <button key={k} aria-pressed={view === k} onClick={() => setView(k)}>
              {k === "all" ? "Compare" : NAMES[k]}
            </button>
          ))}
        </div>
      )}
      <div className={styles.zoneLegend}>
        {EFFORTS.map((e, i) => (
          <span key={e}>
            <i className={styles[`zone${i}`]} /> {e}
          </span>
        ))}
      </div>
      {/* A new key per view, so its bars draw again. */}
      {shown ? <Detail key={view} m={shown} year={year} /> : <Compare key="all" measures={measures} />}
      <p className={styles.zoneNote}>{shown ? KINDS[shown.kind].means : "Share of running time. Easy is zones 1–2, hard is above threshold."}</p>
    </div>
  );
}
