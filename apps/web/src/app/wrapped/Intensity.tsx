"use client";

import { MONTHS, fmtNumber, fmtPace } from "./format";
import type { IntensityMeasure } from "./types";
import styles from "./wrapped.module.css";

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
  if (!m.threshold?.length) return null;
  const steps = m.threshold.filter((v, i, all) => v !== all[i - 1]);
  return m.key === "power" ? `${steps.join(" → ")} W` : `${steps.map(fmtPace).join(" → ")} /km`;
}

/** Judged by power, or by pace for a runner without it. Heart rate lags too much to compare. */
export const intensityBy = (measures: IntensityMeasure[]) =>
  measures.find((m) => m.key === "power") ?? measures.find((m) => m.key === "pace");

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

function Row({ name, kind, parts, delay, slim }: { name: string | number; kind?: string; parts: number[]; delay: number; slim?: boolean }) {
  return (
    <div>
      <div className={styles.zoneRowHead}>
        <strong>{name}</strong>
        <span>{kind}</span>
      </div>
      <SplitBar parts={parts} delay={delay} slim={slim} />
    </div>
  );
}

export default function Intensity({ m, year }: { m: IntensityMeasure; year: number }) {
  const parts = shares(m.seconds);
  const facts = [
    [m.key === "power" ? "Threshold power" : "Threshold pace, from my races", threshold(m)],
    [`Runs with ${m.key}`, m.runs],
    ["Polarization index (2+ is polarized)", m.index?.toFixed(1)],
  ].filter(([, value]) => value != null);
  return (
    <div className={styles.rhythm}>
      <p className={`${styles.kicker} ${styles.rise}`}>Numbers for nerds</p>
      <h2 className={`${styles.h2} ${styles.zoneTitle} ${styles.rise}`} style={{ "--d": "100ms" } as React.CSSProperties}>
        Training distribution:
        <br />
        {KINDS[m.kind].name}
      </h2>
      <p className={`${styles.zoneMeans} ${styles.rise}`} style={{ "--d": "180ms" } as React.CSSProperties}>
        {KINDS[m.kind].means} Measured by {m.key}.
      </p>
      <div className={styles.zoneRows}>
        <div className={`${styles.panel} ${styles.zoneSplits}`}>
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
          <Row name={year} kind={KINDS[m.kind].name} parts={parts} delay={200} />
          {m.previous && <Row name={year - 1} kind={KINDS[m.previous.kind].name} parts={shares(m.previous.seconds)} delay={450} slim />}
          <Row name="Textbook polarized" kind="roughly" parts={TEXTBOOK} delay={700} slim />
        </div>
        <div className={styles.panel}>
          <div className={styles.zoneMonthsHead}>
            <span className={styles.statLabel}>Month by month</span>
            <span className={styles.zoneTarget}>
              <i /> 80% easy
            </span>
          </div>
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
        <dl className={`${styles.zoneFacts} ${styles.reveal}`} style={{ "--d": "1100ms" } as React.CSSProperties}>
          {facts.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}
