import { useTheme } from "./themes";
import styles from "./wrapped.module.css";

/** A round step giving a chart at most five lines. */
export const niceStep = (top: number) => [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000].find((s) => top / s <= 4.5) ?? 2000;

/** Pro theme only: the lines, pips and values of a chart's scale. It fills the plot; `top` is the value at its far edge. */
export default function Scale({ top, unit = "", across, className = "", style }: { top: number; unit?: string; across?: boolean; className?: string; style?: React.CSSProperties }) {
  const { pro } = useTheme();
  if (!pro || top <= 0) return null;
  const step = niceStep(top);
  const at = (v: number) => ({ [across ? "left" : "bottom"]: `${(v / top) * 100}%` });
  const marks = Array.from({ length: Math.floor(top / step + 1e-6) + 1 }, (_, i) => i * step);
  // Half-way pips, where they'd still be whole numbers.
  const halves = step > 1 && step % 2 === 0 ? marks.map((v) => v + step / 2).filter((v) => v <= top) : [];
  return (
    <div className={`${styles.scale} ${across ? styles.scaleAcross : ""} ${className}`} style={style} aria-hidden>
      {halves.map((v) => <i key={`h${v}`} className={styles.scaleHalf} style={at(v)} />)}
      {marks.map((v) => (
        <i key={v} style={at(v)}>
          <span>{v.toLocaleString("en-AU")}{unit}</span>
        </i>
      ))}
    </div>
  );
}
