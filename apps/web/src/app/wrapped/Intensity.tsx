"use client";

import { MONTHS, MONTHS_LONG, fmtNumber, fmtPace } from "./format";
import type { IntensityMeasure } from "./types";
import { info } from "./Details";
import Scale from "./Scale";
import { useTheme } from "./themes";
import { cellAt, Plot } from "./fx";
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

/** Where part `i` starts and ends, as shares of them all. */
function between(parts: number[], i: number) {
  const total = parts.reduce((a, b) => a + b, 0) || 1;
  const upTo = (n: number) => `${(parts.slice(0, n).reduce((a, b) => a + b, 0) / total) * 100}%`;
  return { "--from": upTo(i), "--to": upTo(i + 1) } as React.CSSProperties;
}

function SplitBar({ parts, delay, slim }: { parts: number[]; delay: number; slim?: boolean }) {
  return (
    <div className={`${styles.zoneBar} ${slim ? styles.zoneBarSlim : ""}`} style={{ "--d": `${delay}ms` } as React.CSSProperties}>
<Plot>
      {parts.map((p, i) => (
        <span key={i} className={styles[`zone${i}`]} style={between(parts, i)}>
          {p >= 7 && <b className={styles.reveal}>{p}%</b>}
        </span>
      ))}
</Plot>
    </div>
  );
}

const split = (title: string, parts: number[], seconds?: number[]) =>
  info(title, parts.map((p, i) => [EFFORTS[i], `${p}%${seconds ? ` · ${fmtNumber(seconds[i] / 3600, 1)} h` : ""}`]));

function Row({ name, kind, parts, seconds, delay, slim }: { name: string | number; kind?: string; parts: number[]; seconds?: number[]; delay: number; slim?: boolean }) {
  return (
    <div data-info={split(String(name), parts, seconds)}>
      <div className={styles.zoneRowHead}>
        <strong>{name}</strong>
        <span>{kind}</span>
      </div>
      <SplitBar parts={parts} delay={delay} slim={slim} />
    </div>
  );
}

export default function Intensity({ m, year }: { m: IntensityMeasure; year: number }) {
  const { plain } = useTheme();
  const parts = shares(m.seconds);
  const facts = [
    [m.key === "power" ? "Threshold power" : "Threshold pace, from my races", threshold(m)],
    [`Runs with ${m.key}`, m.runs],
    ["Polarization index (2+ is polarized)", m.index?.toFixed(1)],
  ].filter(([, value]) => value != null);
  return (
    <div className={styles.rhythm}>
      <h2 className={`${styles.h2} ${styles.zoneTitle} ${styles.rise}`} style={{ "--d": "100ms" } as React.CSSProperties}>
        {!plain && (
          <>
            Training distribution:
            <br />
          </>
        )}
        {KINDS[m.kind].name}
      </h2>
      <p className={`${styles.zoneMeans} ${styles.rise}`} style={{ "--d": "180ms" } as React.CSSProperties}>
        {KINDS[m.kind].means}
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
          <Row name={year} kind={KINDS[m.kind].name} parts={parts} seconds={m.seconds} delay={200} />
          {m.previous && <Row name={year - 1} kind={KINDS[m.previous.kind].name} parts={shares(m.previous.seconds)} seconds={m.previous.seconds} delay={450} slim />}
          <Row name="Textbook polarized" kind="Roughly" parts={TEXTBOOK} delay={700} slim />
          <Scale top={100} unit="%" across />
        </div>
        <div className={styles.panel}>
          <div className={styles.zoneMonthsHead}>
            <span className={styles.statLabel}>Month by month</span>
            <span className={`${styles.zoneTarget} ${styles.reveal}`} style={{ "--d": "1500ms" } as React.CSSProperties}>
              <i /> 80% easy
            </span>
          </div>
          <div className={styles.zoneMonths}><Plot>
            <Scale top={100} unit="%" className={styles.scaleMonths} />
            {m.months.map((month, i) => {
              const month100 = shares(month);
              const any = month.some((s) => s > 0);
              return (
                <div key={i} className={styles.cell} style={cellAt(i, 12) as React.CSSProperties} data-info={any ? split(MONTHS_LONG[i], month100, month) : undefined} title={any ? `${MONTHS[i]}: ${month100.map((p, e) => `${p}% ${EFFORTS[e].toLowerCase()}`).join(", ")}` : MONTHS[i]}>
                  <div style={{ "--d": `${500 + i * 60}ms` } as React.CSSProperties}>
                    {any && [2, 1, 0].map((e) => <span key={e} className={styles[`zone${e}`]} style={between(month, e)} />)}
                  </div>
                  <small>{MONTHS[i][0]}</small>
                </div>
              );
            })}
          </Plot></div>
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
