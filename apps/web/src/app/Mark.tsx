/** The logo mark: a Ξ made of stacked sessions. Work, recover (the short one), work. */
const BARS = [
  { y: 16.4, x: 3, width: 18, fill: "#6440e0" },
  { y: 9.7, x: 6.5, width: 11, fill: "#b069d0" },
  { y: 3, x: 3, width: 18, fill: "#ff9ad6" },
];

/** `drop` stacks the bars once, bottom first; `loop` keeps restacking them (for loading). */
export default function Mark({ size = 28, motion }: { size?: number; motion?: "drop" | "loop" }) {
  return (
    <svg className={`mark ${motion ? `mark-${motion}` : ""}`} width={size} height={size} viewBox="0 0 24 24" aria-hidden>
      {BARS.map((b) => (
        <rect key={b.y} x={b.x} y={b.y} width={b.width} height="4.6" rx="2.3" fill={b.fill} />
      ))}
    </svg>
  );
}
