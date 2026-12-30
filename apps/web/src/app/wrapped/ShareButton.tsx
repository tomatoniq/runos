"use client";

import { useRef, useState } from "react";
import styles from "./wrapped.module.css";

type Share = { token: string; hidden: string[] };

/** What a link can leave out, by the names in share.py. */
const PARTS: { key: string; label: string; note: string }[] = [
  { key: "races", label: "Races", note: "The list, times and PBs. Without them, races look like any other run." },
  { key: "replays", label: "Run animations", note: "Your best race and any run to watch. They show exact routes, so can hint at where you live." },
  { key: "maps", label: "City route maps", note: "With routes from previous years. These can hint at where you live too." },
  { key: "places", label: "Places", note: "The globe, flags and place names. Leaving these out takes the maps and animations with them." },
  { key: "heart_rate", label: "Heart rate", note: "On each run, and as the red line in run animations." },
  { key: "times", label: "When you run", note: "Your start times and weekdays." },
  { key: "intensity", label: "Training split", note: "With your FTP." },
  { key: "weather", label: "Weather", note: "The conditions and temperatures you ran in." },
  { key: "other", label: "Other training", note: "Your hours of anything besides running." },
];
// A new link starts without whatever shows exact routes.
const AT_FIRST = ["replays", "maps"];

/** Creates, copies and turns off the public link to one year. */
export default function ShareButton({ year }: { year: number }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const linkInput = useRef<HTMLInputElement>(null);
  const [share, setShare] = useState<Share | null>(null);
  const [hidden, setHidden] = useState(AT_FIRST);
  const latest = useRef(0); // so a slow answer doesn't undo a newer choice
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");
  const [explained, setExplained] = useState(""); // the part whose note is showing

  async function call(method: "GET" | "PUT" | "DELETE", choice = hidden) {
    const asked = ++latest.current;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/wrapped/${year}/share`, {
        method,
        credentials: "include",
        ...(method === "PUT" && {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hidden: choice }),
        }),
      });
      if (!response.ok) throw new Error();
      const next = ((await response.json()) as { share: Share | null }).share;
      if (asked !== latest.current) return;
      setShare(next);
      setHidden(next?.hidden ?? (method === "DELETE" ? choice : AT_FIRST));
    } catch {
      setMessage("That didn't work. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  function open() {
    dialog.current?.showModal();
    call("GET");
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setMessage("Link copied.");
    } catch {
      linkInput.current?.select();
      setMessage("Press copy on the selected link.");
    }
  }

  const url = share ? `${window.location.origin}/wrapped/s/${share.token}` : "";

  return (
    <>
      <button className={styles.resyncBtn} onClick={open}>
        ↗ Share {year}
      </button>
      {/* Keep taps and keys in here from moving the story along. */}
      <dialog
        ref={dialog}
        className={styles.share}
        aria-label={`Share ${year}`}
        onKeyDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          if (e.target === dialog.current) dialog.current?.close();
        }}
      >
        <div className={styles.shareBody}>
          <h2>Share {year}</h2>
          <p>
            {share
              ? "Anyone with your link can watch it, without logging in. It updates as your new runs sync, and as soon as you change a box."
              : "Create a link anyone can watch without logging in. It shows your year and how it compares with the last, and you can turn it off whenever you like."}
          </p>
          <fieldset className={styles.shareParts}>
            <legend>Choose what it shows</legend>
            {PARTS.map(({ key, label, note }) => {
              const goesWithPlaces = hidden.includes("places") && (key === "maps" || key === "replays");
              return (
                <div key={key} className={styles.sharePart}>
                  <label>
                    <input
                      type="checkbox"
                      checked={!hidden.includes(key) && !goesWithPlaces}
                      disabled={goesWithPlaces}
                      onChange={(e) => {
                        const choice = e.target.checked ? hidden.filter((k) => k !== key) : [...hidden, key];
                        setHidden(choice);
                        if (share) call("PUT", choice);
                      }}
                    />
                    <span>{label}</span>
                  </label>
                  <button type="button" className={styles.shareInfo} aria-label={`About ${label}`} aria-expanded={explained === key} aria-controls={`about-${key}`} onClick={() => setExplained(explained === key ? "" : key)}>
                    <span>i</span>
                  </button>
                  {explained === key && <small id={`about-${key}`}>{note}</small>}
                </div>
              );
            })}
          </fieldset>
          {share && (
            <input ref={linkInput} readOnly value={url} aria-label="Share link" onFocus={(e) => e.currentTarget.select()} />
          )}
          <div className={styles.shareActions}>
            {share ? (
              <>
                <button className={styles.sharePrimary} onClick={copy} disabled={busy}>
                  Copy link
                </button>
                <button onClick={() => call("DELETE")} disabled={busy}>
                  Stop sharing
                </button>
              </>
            ) : (
              <button className={styles.sharePrimary} onClick={() => call("PUT")} disabled={busy}>
                Create link
              </button>
            )}
            <button onClick={() => dialog.current?.close()}>Close</button>
          </div>
          <p role="status" className={styles.shareMessage}>
            {message}
          </p>
        </div>
      </dialog>
    </>
  );
}
