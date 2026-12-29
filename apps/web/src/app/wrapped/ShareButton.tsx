"use client";

import { useRef, useState } from "react";
import styles from "./wrapped.module.css";

type Share = { token: string; include_maps: boolean };

/** Creates, copies and turns off the public link to one year. */
export default function ShareButton({ year, hasMaps }: { year: number; hasMaps: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const linkInput = useRef<HTMLInputElement>(null);
  const [share, setShare] = useState<Share | null>(null);
  const [maps, setMaps] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState("");

  async function call(method: "GET" | "PUT" | "DELETE", includeMaps = maps) {
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/wrapped/${year}/share`, {
        method,
        credentials: "include",
        ...(method === "PUT" && {
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ include_maps: includeMaps }),
        }),
      });
      if (!response.ok) throw new Error();
      const next = ((await response.json()) as { share: Share | null }).share;
      setShare(next);
      setMaps(next?.include_maps ?? false);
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
              ? "Anyone with this link can watch it, without logging in. It updates as new runs sync."
              : "Create a link anyone can watch without logging in. It shows this year and how it compares with the last, and I can turn it off whenever I like."}
          </p>
          {hasMaps && (
            <label>
              <input
                type="checkbox"
                checked={maps}
                disabled={busy}
                onChange={(e) => {
                  setMaps(e.target.checked);
                  if (share) call("PUT", e.target.checked);
                }}
              />
              <span>
                Include city route maps
                <small>These also show routes from previous years, and can hint at where I live, so think about who will see it.</small>
              </span>
            </label>
          )}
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
