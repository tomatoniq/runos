import { Spot } from "./Spot";
import { CountUp } from "./fx";
import { fmtDate, fmtNumber } from "./format";
import { countryAt } from "./geo";
import { info } from "./Details";
import Scale from "./Scale";
import { rampColor } from "./themes";
import type { WeatherMoment, WeatherYear } from "./types";
import styles from "./wrapped.module.css";

const LABELS = {
  sun: "Sunny",
  cloud: "Cloudy",
  rain: "In rain",
  snow: "Snowing",
  ground: "On snow/ice",
  dark: "After dark",
};
const COLD_TO_HOT: [string, string] = ["#3f7bff", "#ff8a3d"];
export const deg = (c: number) => `${c < 0 ? "−" : ""}${Math.abs(c)}°`;

const CLOUD = "M7 17h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.1 10.1 3.5 3.5 0 0 0 7 17Z";

export function Icon({ kind }: { kind: keyof typeof LABELS }) {
  return (
    <svg viewBox="0 0 24 24" className={styles[`wx_${kind}`]} aria-hidden>
      {kind === "sun" && (
        <>
          <circle cx="12" cy="12" r="4.5" fill="currentColor" stroke="none" />
          <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" />
        </>
      )}
      {kind === "dark" && <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z" fill="currentColor" stroke="none" />}
      {kind === "cloud" && <path d={CLOUD} fill="currentColor" stroke="none" />}
      {kind === "ground" && (
        <>
          <path d="M12 2.5v11M7.2 5.2l9.6 5.6M16.8 5.2l-9.6 5.6" />
          <path d="M2.5 20.5c2-3 4.5-3 6.5-1.5s4 1.5 6 0 4.5-1.5 6.5 1.5" />
        </>
      )}
      {(kind === "rain" || kind === "snow") && (
        <>
          <path d={CLOUD} fill="currentColor" stroke="none" transform="translate(0 -4)" />
          <path d={kind === "rain" ? "M8 16l-1 4M12.5 16l-1 4M17 16l-1 4" : "M8 17v.01M12 17v.01M16 17v.01M10 21v.01M14 21v.01"} />
        </>
      )}
    </svg>
  );
}

const kms = (moment: WeatherMoment) => <>{moment.km.toFixed(1)}<small>km</small></>;

function Moment({ label, value, moment, note, delay }: { label: string; value: React.ReactNode; moment: WeatherMoment; note?: string; delay: number }) {
  return (
    <div data-run={moment.date} className={`${styles.wxCard} ${styles.pop}`} style={{ "--d": `${delay}ms` } as React.CSSProperties}>
      <span className={styles.statLabel}>{label}</span>
      <strong>{value}</strong>
      {note && <span className={styles.wxDetail}>{note}</span>}
      <span className={styles.wxDetail}>
        <Spot at={moment} name={moment.place ?? countryAt(moment.lat, moment.lng)?.name ?? null} />
      </span>
      <span className={styles.wxDetail}>{fmtDate(moment.date, false)}</span>
    </div>
  );
}

/** The year's weather, counted in runs or (`byKm`) in distance. */
export default function Weather({ weather, byKm = false }: { weather: WeatherYear; byKm?: boolean }) {
  const { coldest, hottest, wettest, bands } = weather;
  const amount = (x: { count: number; km: number }) => (byKm ? x.km : x.count);
  const most = Math.max(1, ...bands.map(amount));
  const share = (x: { count: number; km: number }) => `${Math.round((100 * amount(x)) / (byKm ? weather.measured_km : weather.measured))}%`;
  const about = (title: string, x: { count: number; km: number }) =>
    info(title, [["Runs", x.count], ["Distance", `${fmtNumber(x.km, 1)} km`], [byKm ? "Share of outdoor distance" : "Share of outdoor runs", share(x)]]);
  const runs = (n: number) => `${n} run${n === 1 ? "" : "s"}`;
  const tiles: { key: keyof typeof LABELS; count: number; km: number }[] = weather.conditions.flatMap((c) =>
    c.key === "snow" ? [c, { key: "ground" as const, count: weather.snow_ground, km: weather.snow_ground_km }] : [c],
  );
  return (
    <div className={styles.rhythm}>
      <h2 className={`${styles.h2} ${styles.rise}`} style={{ "--d": "100ms" } as React.CSSProperties}>
        {byKm ? `${fmtNumber(weather.measured_km)} km outdoors` : `From ${deg(coldest.temp_c)} to ${deg(hottest.temp_c)}`}
      </h2>

      <div className={`${styles.wxConditions} ${byKm ? styles.wxByKm : ""}`}>
        {tiles.map((c, i) => (
          <div key={c.key} data-info={about(LABELS[c.key], c)} className={`${styles.wxCondition} ${styles.pop}`} style={{ "--d": `${250 + i * 120}ms` } as React.CSSProperties}>
            <div>
              <Icon kind={c.key} />
              <strong>
                <CountUp value={amount(c)} delay={250 + i * 120} duration={1100} />
                {!byKm && "×"}
              </strong>
            </div>
            <span>{byKm ? `km ${LABELS[c.key].toLowerCase()}` : LABELS[c.key]}</span>
          </div>
        ))}
      </div>

      <div className={styles.panel}>
        <span className={styles.statLabel}>{byKm ? "Kilometres by temperature" : "Runs by temperature"}</span>
        <div className={styles.wxBars} style={{ gridTemplateColumns: `repeat(${bands.length}, 1fr)` }}>
          <Scale top={most} className={styles.scaleUnderLabel} />
          {bands.map((b, i) => (
            <div key={b.min_c} data-info={about(`${deg(b.min_c)} to ${deg(b.max_c)}`, b)} title={`${deg(b.min_c)} to ${deg(b.max_c)}: ${runs(b.count)}`}>
              <b className={styles.reveal} style={{ "--d": `${900 + i * 70}ms` } as React.CSSProperties}>
                {b.count ? fmtNumber(amount(b)) : ""}
              </b>
              <i
                style={
                  {
                    "--share": amount(b) / most,
                    background: rampColor(COLD_TO_HOT, (b.min_c + 15) / 45),
                    "--d": `${900 + i * 70}ms`,
                  } as React.CSSProperties
                }
              />
            </div>
          ))}
        </div>
        {/* Labels sit on the lines between bars: each bar covers the 5 degrees between two of them. */}
        <div className={styles.wxAxis} aria-hidden>
          {[...bands.map((b) => b.min_c), bands[bands.length - 1].max_c].map((c, i) => (
            <span key={c} style={{ left: `${(i / bands.length) * 100}%` }}>
              {deg(c)}
            </span>
          ))}
        </div>
      </div>

      <div className={styles.wxCards}>
        <Moment label="Coldest" value={byKm ? kms(coldest) : `${deg(coldest.temp_c)}C`} moment={coldest} note={byKm ? `At ${deg(coldest.temp_c)}` : `Felt like ${deg(coldest.feels_c)}`} delay={1900} />
        <Moment label="Hottest" value={byKm ? kms(hottest) : `${deg(hottest.temp_c)}C`} moment={hottest} note={byKm ? `At ${deg(hottest.temp_c)}` : `Felt like ${deg(hottest.feels_c)}`} delay={2050} />
        {wettest && <Moment label="Wettest" value={byKm ? kms(wettest) : `${wettest.rain_mm} mm`} moment={wettest} note={byKm ? `In ${wettest.rain_mm} mm` : "Fell during the run"} delay={2200} />}
      </div>
      <small className={styles.wxCredit}>{runs(weather.measured)} outdoors. Weather data by Open-Meteo.com</small>
    </div>
  );
}
