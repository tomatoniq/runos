"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Mark from "@/app/Mark";
import { loadFlags } from "../../flags";
import Story from "../../Story";
import { DEFAULT_THEME, ThemeContext, themeStyle } from "../../themes";
import type { Wrapped } from "../../types";
import { RoutesBar, useRoutes } from "../../useRoutes";
import styles from "../../wrapped.module.css";

/** One year's wrapped, opened from a share link: no login and no account controls. */
export default function SharedStory({ token }: { token: string }) {
  const [data, setData] = useState<Wrapped | null>(null);
  const [problem, setProblem] = useState("");
  const theme = DEFAULT_THEME;
  const year = data?.year;
  const years = useMemo(() => (year === undefined ? [] : [year]), [year]);
  const routesUrl = useCallback(() => `/api/wrapped/shared/${encodeURIComponent(token)}/routes`, [token]);
  const routes = useRoutes(years, year, routesUrl);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/wrapped/shared/${encodeURIComponent(token)}`)
      .then(async (response) => {
        if (response.status === 404) throw new Error("This link isn't active any more.");
        if (!response.ok) throw new Error("Couldn't load this page. Please try again in a minute.");
        const body: Wrapped = await response.json();
        await loadFlags(body);
        if (!cancelled) setData(body);
      })
      .catch((e: Error) => !cancelled && setProblem(e.message));
    return () => {
      cancelled = true;
    };
  }, [token]);

  if (data) {
    return (
      <ThemeContext.Provider value={theme}>
        <Story data={data} years={years} routes={routes.loaded[data.year]} sharedToken={token} />
        <RoutesBar done={routes.done} total={1} />
      </ThemeContext.Provider>
    );
  }
  return (
    <main className={styles.loader} style={themeStyle(theme)} data-skin={theme.key} data-flat={theme.flat ? "" : undefined}>
      {!problem && <Mark size={64} motion="loop" />}
      <p className={styles.loaderText}>{problem || "Lacing up…"}</p>
    </main>
  );
}
