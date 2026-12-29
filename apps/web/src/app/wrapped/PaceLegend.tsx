import { useTheme } from "./themes";
import styles from "./wrapped.module.css";

/** What the run blocks' colours mean. */
export default function PaceLegend() {
  const [slow, fast] = useTheme().pace;
  return (
    <div className={styles.legend}>
      {slow === fast ? (
        <span className={styles.legendRun}>
          <i /> Run
        </span>
      ) : (
        <>
          <span>Slower</span>
          <span className={styles.legendBar} />
          <span>Faster</span>
        </>
      )}
      <span className={styles.legendRace}><b>R</b> Race</span>
      <span className={styles.legendIndoor}>
        <i /> Indoor
      </span>
    </div>
  );
}
