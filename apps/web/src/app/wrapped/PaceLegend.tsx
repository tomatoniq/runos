import styles from "./wrapped.module.css";

/** What the run blocks' colours mean. */
export default function PaceLegend({ indoor = true }: { indoor?: boolean }) {
  return (
    <div className={styles.legend}>
      <span>Slower</span>
      <span className={styles.legendBar} />
      <span>Faster</span>
      <span className={styles.legendRace}>Race</span>
      {indoor && (
        <span className={styles.legendIndoor}>
          <i /> Indoor
        </span>
      )}
    </div>
  );
}
