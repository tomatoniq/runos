import type { CountryInfo } from "./geo";
import styles from "./wrapped.module.css";

/** A small flag (SVG, so it looks the same on every device and in screen recordings). */
export function Flag({ country, size }: { country: CountryInfo | null | undefined; size?: "sm" | "lg" }) {
  if (!country?.code) return null;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      className={`${styles.flag} ${size === "lg" ? styles.flagLg : ""}`}
      src={`/flags/${country.code}.svg`}
      alt={country.name}
      title={country.name}
      loading="lazy"
      decoding="async"
    />
  );
}

/** A row of flags, e.g. every country run in this year. */
export function FlagRow({ countries, size }: { countries: CountryInfo[]; size?: "sm" | "lg" }) {
  const withFlags = countries.filter((c) => c.code);
  if (!withFlags.length) return null;
  return (
    <span className={styles.flagRow}>
      {withFlags.map((c) => (
        <Flag key={c.code} country={c} size={size} />
      ))}
    </span>
  );
}
