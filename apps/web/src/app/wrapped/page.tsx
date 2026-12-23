"use client";

import { useCallback, useEffect, useState } from "react";
import Story from "./Story";
import { ThemeContext, themeByKey, themeStyle } from "./themes";
import type { Wrapped } from "./types";
import styles from "./wrapped.module.css";

type Phase = "auth" | "syncing" | "loading" | "ready" | "empty" | "error";

const PHASE_TEXT: Record<string, string> = {
  auth: "Warming up…",
  syncing: "Pulling your latest runs from Intervals.icu…",
  loading: "Lacing up your year…",
};

export default function WrappedPage() {
  const [phase, setPhase] = useState<Phase>("auth");
  const [years, setYears] = useState<number[]>([]);
  const [data, setData] = useState<Wrapped | null>(null);
  const [notice, setNotice] = useState("");
  const [video, setVideo] = useState(false);
  const [themeKey, setThemeKey] = useState("neon");
  const theme = themeByKey(themeKey);

  // Theme: ?theme= in the link wins (so video-mode links keep their look), then the last one picked here.
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("theme");
    const saved = window.localStorage.getItem("wrapped-theme");
    setThemeKey(themeByKey(fromUrl ?? saved).key);
  }, []);

  const chooseTheme = useCallback((key: string) => {
    setThemeKey(key);
    window.localStorage.setItem("wrapped-theme", key);
    const url = new URL(window.location.href);
    url.searchParams.set("theme", key);
    window.history.replaceState(null, "", url);
  }, []);

  const loadYear = useCallback(async (year: number) => {
    setPhase("loading");
    const response = await fetch(`/api/wrapped/${year}`, { credentials: "include" });
    if (!response.ok) throw new Error("Could not load your year.");
    const payload: Wrapped = await response.json();
    setData(payload);
    setPhase(payload.runs.length ? "ready" : "empty");
    const url = new URL(window.location.href);
    url.searchParams.set("year", String(year));
    window.history.replaceState(null, "", url);
  }, []);

  // Notices (sync problems, resync results) fade away on their own.
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 8000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // After a full resync: reload the year list and the current year, and say what changed.
  const onResynced = useCallback(
    async (summary: string) => {
      const year = data?.year;
      try {
        const response = await fetch("/api/wrapped/years", { credentials: "include" });
        if (response.ok) {
          const { years: available } = (await response.json()) as { years: number[] };
          setYears(available);
          await loadYear(year && available.includes(year) ? year : available[0]);
        }
        setNotice(summary);
      } catch {
        setPhase("error");
      }
    },
    [data?.year, loadYear],
  );

  useEffect(() => {
    async function start() {
      try {
        const me = await fetch("/api/auth/me", { credentials: "include" });
        if (!me.ok) {
          window.location.href = "/login";
          return;
        }

        setPhase("syncing");
        try {
          const sync = await fetch("/api/wrapped/refresh", { method: "POST", credentials: "include" });
          if (sync.ok) {
            const result = await sync.json();
            if (result.status === "not_connected") setNotice("Connect Intervals.icu in Account to sync new runs.");
          } else {
            setNotice("Couldn't reach Intervals.icu, so this shows the runs already synced.");
          }
        } catch {
          setNotice("Couldn't reach Intervals.icu, so this shows the runs already synced.");
        }

        setPhase("loading");
        const yearsResponse = await fetch("/api/wrapped/years", { credentials: "include" });
        if (!yearsResponse.ok) throw new Error("No athlete profile.");
        const { years: available } = (await yearsResponse.json()) as { years: number[] };
        setYears(available);
        if (!available.length) {
          setPhase("empty");
          return;
        }
        const params = new URLSearchParams(window.location.search);
        setVideo(params.get("video") === "1");
        const requested = Number(params.get("year"));
        await loadYear(available.includes(requested) ? requested : available[0]);
      } catch {
        setPhase("error");
      }
    }
    start();
  }, [loadYear]);

  if (phase === "ready" && data) {
    return (
      <>
        <ThemeContext.Provider value={theme}>
        <Story
          key={data.year}
          data={data}
          years={years}
          video={video}
          onResynced={onResynced}
          onTheme={chooseTheme}
          onYear={(y) => loadYear(y).catch(() => setPhase("error"))}
        />
        </ThemeContext.Provider>
        {notice && !video && <div className={styles.notice}>{notice}</div>}
      </>
    );
  }

  return (
    <main
      className={styles.loader}
      style={themeStyle(theme)}
      data-skin={theme.key}
      data-flat={theme.flat ? "" : undefined}
    >
      <div className={styles.bg} aria-hidden>
        <span />
        <span />
        <span />
      </div>
      {phase === "error" ? (
        <p className={styles.loaderText}>
          Something tripped us up. <a href="/wrapped">Try again</a> or open <a href="/account">your account</a>.
        </p>
      ) : phase === "empty" ? (
        <p className={styles.loaderText}>
          No runs found yet. Connect Intervals.icu in <a href="/account">your account</a> and come back.
        </p>
      ) : (
        <>
          <div className={styles.loaderBars} aria-hidden>
            {Array.from({ length: 12 }, (_, i) => (
              <span key={i} style={{ animationDelay: `${i * 80}ms` }} />
            ))}
          </div>
          <p className={styles.loaderText}>{PHASE_TEXT[phase]}</p>
        </>
      )}
    </main>
  );
}
