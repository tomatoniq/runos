"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Logo from "@/app/Logo";
import Mark from "@/app/Mark";
import { bringIn, type Going } from "./garmin";
import { WATCHES } from "./watches";
import styles from "./welcome.module.css";

type State = {
  name: string;
  timezone: string;
  connect: { open: boolean; connected: boolean };
  import: { status: "running" | "done" | "error"; stage: string; months_done: number; months_total: number; error: string | null } | null;
  progress: { activities: number; runs: number; routes: number; details: number };
  own_file: boolean; // some came from their own Garmin file
  finished: boolean;
};
type Source = { runs: number; others: number; from_strava: number; years: { year: number; runs: number }[]; sources: string[]; oldest: string | null; steady_s: number };
type RaceRow = { id: string; name: string; date: string; km: number; time_s: number; url: string | null };
type Races = { marked: RaceRow[]; maybe: RaceRow[]; changed: number; all: RaceRow[] | null };
type EffortInfo = {
  runs: number;
  power: { runs: number; enough: boolean; ftp: number | null; estimate: number | null; dated: boolean };
  pace: { own_s: number | null; races_s: number | null; intervals_s: number | null };
  easy_to: number | null;
  by: "power" | "pace";
};

const STEPS = ["You", "Watch", "Connect", "Runs", "Races", "Effort", "Ready"] as const;
const FILE_STEPS = ["You", "Watch", "File", "Races", "Effort", "Ready"] as const; // with their own Garmin file, and no Intervals.icu
type Step = (typeof STEPS)[number] | "File";
const KEPT = "treximos-welcome";
const SETTLED_S = 90; // with nothing new for this long, that's probably all of them

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-GB")} ${n === 1 ? one : many}`;
const clock = (s: number) => `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ""}${String(Math.floor(s / 60) % 60).padStart(s >= 3600 ? 2 : 1, "0")}:${String(Math.round(s) % 60).padStart(2, "0")}`;
const day = (iso: string) => new Date(`${iso}T12:00`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** Asks the server. What went wrong comes back as a sentence to show. */
async function ask<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { method, credentials: "include", ...(body !== undefined && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
  } catch {
    throw new Error("Couldn't reach Treximos. Check your connection and try again.");
  }
  if (response.status === 401) {
    window.location.href = "/login";
    throw new Error("Please sign in again.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(typeof data?.detail === "string" ? data.detail : "Something went wrong. Please try again.");
  return data as T;
}
const sentence = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Please try again.");

const CAME_BACK: Record<string, string> = {
  declined: "You didn't say yes to sharing your activities, so nothing is connected. Press Connect to try again.",
  expired: "That took a bit too long, so it didn't go through. Press Connect to try again.",
  failed: "Intervals.icu didn't answer properly. Please try again in a minute.",
};

/** Where somebody is, from what they've done. Before they're connected, only this browser knows. */
function stepFor(state: State, kept: string | null): Step {
  if (!state.connect.connected && !state.own_file) return kept === "Watch" || kept === "Connect" || kept === "File" ? kept : "You";
  if (!state.connect.connected && kept === "File") return kept;
  if (!state.import && !state.progress.activities) return "Runs";
  return kept === "Effort" || kept === "Ready" ? kept : "Races";
}

export default function Welcome() {
  const [state, setState] = useState<State | null>(null);
  const [step, setStep] = useState<Step>("You");
  const [problem, setProblem] = useState("");
  const top = useRef<HTMLHeadingElement>(null);

  const load = useCallback(() => ask<State>("/api/welcome").then((s) => (setState(s), s)), []);
  const go = useCallback((to: Step) => {
    setProblem("");
    setStep(to);
    try {
      localStorage.setItem(KEPT, to);
    } catch {
      // Private browsing: they start from what the server knows.
    }
    window.scrollTo(0, 0);
    requestAnimationFrame(() => top.current?.focus({ preventScroll: true }));
  }, []);

  useEffect(() => {
    load()
      .then((s) => {
        const url = new URL(window.location.href);
        const back = url.searchParams.get("connect");
        url.searchParams.delete("connect");
        window.history.replaceState(null, "", url);
        let kept: string | null = null;
        try {
          kept = localStorage.getItem(KEPT);
        } catch {}
        setStep(back && !s.connect.connected ? "Connect" : stepFor(s, kept));
        if (back && CAME_BACK[back]) setProblem(CAME_BACK[back]);
      })
      .catch((e) => setProblem(sentence(e)));
  }, [load]);

  // While runs are coming in, keep the count up to date.
  const running = state?.import?.status === "running";
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => load().catch(() => {}), 3000);
    return () => window.clearInterval(timer);
  }, [running, load]);

  const steps: readonly Step[] = step === "File" || (state?.own_file && !state.connect.connected) ? FILE_STEPS : STEPS;
  const at = steps.indexOf(step);
  if (!state)
    return (
      <main className={styles.page}>
        <div className={styles.wait}>{problem ? <p role="alert">{problem}</p> : <Mark size={56} motion="loop" />}</div>
      </main>
    );
  const shared = { state, go, load, setProblem, top };
  return (
    <main className={styles.page}>
      <header className={styles.top}>
        <span className={styles.brand}>
          <Mark size={22} /> <Logo />
        </span>
        <span className={styles.where}>
          Step {at + 1} of {steps.length}
        </span>
        <ol className={styles.steps} aria-hidden>
          {steps.map((name, i) => (
            <li key={name} data-done={i < at || undefined} data-on={i === at || undefined} />
          ))}
        </ol>
      </header>
      <section className={styles.card} key={step}>
        {step === "You" && <You {...shared} />}
        {step === "Watch" && <WatchStep {...shared} />}
        {step === "Connect" && <Connect {...shared} />}
        {step === "Runs" && <Runs {...shared} />}
        {step === "File" && <OwnFile {...shared} />}
        {step === "Races" && <RacesStep {...shared} />}
        {step === "Effort" && <Effort {...shared} />}
        {step === "Ready" && <Ready {...shared} />}
        {problem && (
          <p className={styles.problem} role="alert">
            {problem}
          </p>
        )}
      </section>
      {(step === "Races" || step === "Effort") && <Coming state={state} load={load} setProblem={setProblem} />}
    </main>
  );
}

type StepProps = { state: State; go: (to: Step) => void; load: () => Promise<State>; setProblem: (text: string) => void; top: React.RefObject<HTMLHeadingElement | null> };

const Title = ({ top, children }: { top: StepProps["top"]; children: React.ReactNode }) => (
  <h1 ref={top} tabIndex={-1} className={styles.title}>
    {children}
  </h1>
);

function You({ state, go, load, setProblem, top }: StepProps) {
  const [name, setName] = useState(state.name);
  const [busy, setBusy] = useState(false);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || state.timezone;
      await ask("/api/auth/athlete", "PUT", { display_name: name.trim(), timezone });
      await load();
      go("Watch");
    } catch (error) {
      setProblem(sentence(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save}>
      <Title top={top}>Welcome. Let&apos;s get your running in here.</Title>
      <p>Treximos turns your year of running into something worth watching. It takes about ten minutes to set up, plus some waiting while your runs arrive.</p>
      <label className={styles.field}>
        What should we call you?
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required autoComplete="given-name" />
        <small>It&apos;s shown on your year, and on the link if you share it.</small>
      </label>
      <div className={styles.buttons}>
        <button className={styles.go} disabled={busy || !name.trim()}>
          Next
        </button>
      </div>
    </form>
  );
}

function WatchStep({ go, top }: StepProps) {
  const [key, setKey] = useState("");
  const watch = WATCHES.find((w) => w.key === key);
  return (
    <>
      <Title top={top}>First, a home for your runs</Title>
      <p>
        Your runs go from your watch to <b>Intervals.icu</b>, a free training site, and from there to Treximos. If you haven&apos;t got an account there, make one now.
      </p>
      <a className={styles.link} href="https://intervals.icu" target="_blank" rel="noreferrer">
        Open Intervals.icu ↗
      </a>
      <h2>What do you record your runs with?</h2>
      <div className={styles.picks} role="group" aria-label="Your watch">
        {WATCHES.map((w) => (
          <button key={w.key} type="button" aria-pressed={w.key === key} onClick={() => setKey(w.key)}>
            {w.name}
          </button>
        ))}
      </div>
      {watch && (
        <div className={styles.how} key={watch.key}>
          <ol>
            {watch.steps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ol>
          {watch.older && (
            <>
              <h3>Your past runs</h3>
              <ul>
                {watch.older.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </>
          )}
          {watch.key === "garmin" && (
            <div className={styles.note}>
              <p>
                <b>Rather not use Intervals.icu?</b> You can bring in the file Garmin gives you with all your data. New runs won&apos;t arrive by themselves, so you&apos;d bring in a newer file now and then.
              </p>
              <button className={styles.link} onClick={() => go("File")}>
                Use my Garmin file
              </button>
            </div>
          )}
          {watch.key !== "strava" && (
            <p className={styles.note}>
              <b>Connect your watch, not Strava.</b> Strava doesn&apos;t let Intervals.icu pass runs on, so any that arrive that way can&apos;t be shown here.
            </p>
          )}
        </div>
      )}
      <div className={styles.buttons}>
        <button className={styles.back} onClick={() => go("You")}>
          Back
        </button>
        <button className={styles.go} onClick={() => go("Connect")} disabled={!watch}>
          That&apos;s done
        </button>
      </div>
    </>
  );
}

function Connect({ state, go, top }: StepProps) {
  const { open, connected } = state.connect;
  return (
    <>
      <Title top={top}>Now connect it to Treximos</Title>
      <p>You&apos;ll go to Intervals.icu, sign in if you need to, and say yes. Then you&apos;ll come straight back.</p>
      <ul className={styles.plain}>
        <li>We read your activities: your runs, routes, heart rate, pace and power.</li>
        <li>We never change anything there.</li>
        <li>Only you see your runs, unless you make a link to share.</li>
        <li>You can disconnect whenever you like.</li>
      </ul>
      <p className={styles.small}>
        More in the <a href="/privacy">privacy notice</a>.
      </p>
      {!open && !connected && <p className={styles.note}>Connecting isn&apos;t open just yet. Everything you&apos;ve done so far is kept, so come back and carry on from here.</p>}
      <div className={styles.buttons}>
        <button className={styles.back} onClick={() => go("Watch")}>
          Back
        </button>
        {connected ? (
          <button className={styles.go} onClick={() => go("Runs")}>
            Next
          </button>
        ) : (
          open && (
            <a className={styles.go} href="/api/intervals/oauth/start">
              Connect Intervals.icu
            </a>
          )
        )}
      </div>
    </>
  );
}

function Runs({ state, go, load, setProblem, top }: StepProps) {
  const [source, setSource] = useState<Source | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let stopped = false;
    const look = () =>
      ask<Source>("/api/welcome/source")
        .then((s) => {
          if (stopped) return;
          setSource(s);
          setProblem("");
        })
        .catch((e) => !stopped && setProblem(sentence(e)));
    look();
    const timer = window.setInterval(look, 10_000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [setProblem]);
  const bringIn = async () => {
    setBusy(true);
    try {
      await ask("/api/welcome/import", "POST");
      await load();
      go("Races");
    } catch (e) {
      setProblem(sentence(e));
      setBusy(false);
    }
  };
  const most = Math.max(1, ...(source?.years ?? []).map((y) => y.runs));
  const settled = !!source?.runs && source.steady_s >= SETTLED_S;
  return (
    <>
      <Title top={top}>{state.connect.connected ? "You're connected" : "Your runs"}</Title>
      {!source ? (
        <p>Looking at what&apos;s in Intervals.icu…</p>
      ) : source.runs === 0 ? (
        <>
          <p>Intervals.icu doesn&apos;t have any runs of yours yet. After connecting a watch, the first ones usually take a few minutes. This page keeps looking.</p>
          <button className={styles.link} onClick={() => go("Watch")}>
            How to connect your watch
          </button>
        </>
      ) : (
        <>
          <p className={styles.big}>
            <strong>{source.runs.toLocaleString("en-GB")}</strong> {source.runs === 1 ? "run" : "runs"} in Intervals.icu
          </p>
          <p className={styles.status} data-live={!settled || undefined}>
            {settled ? "Nothing new for a while, so that looks like all of them." : "Still checking whether more are arriving…"}
          </p>
          <ul className={styles.years}>
            {source.years.map((y) => (
              <li key={y.year}>
                <span>{y.year}</span>
                <i style={{ "--share": y.runs / most } as React.CSSProperties} />
                <b>{y.runs}</b>
              </li>
            ))}
          </ul>
          <p className={styles.small}>Is a year missing? Go back to see how to get past runs. You don&apos;t have to wait for them: any that turn up later are added by themselves.</p>
        </>
      )}
      {!!source?.from_strava && (
        <p className={styles.note}>
          <b>{count(source.from_strava, "activity", "activities")} came from Strava,</b> which doesn&apos;t let them be passed on. Connect your watch to Intervals.icu directly, and it swaps them for your watch&apos;s own.
        </p>
      )}
      <div className={styles.buttons}>
        <button className={styles.back} onClick={() => go("Watch")}>
          Back
        </button>
        <button className={styles.go} onClick={bringIn} disabled={busy || !source?.runs}>
          Bring them in
        </button>
      </div>
    </>
  );
}

/** Their own Garmin file, read here on their device. */
function OwnFile({ state, go, load, setProblem, top }: StepProps) {
  const [going, setGoing] = useState<Going | null>(null);
  const [busy, setBusy] = useState(false);
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  // Leaving the page would stop it half way.
  useEffect(() => {
    if (!busy) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);
  const read = async (file: File) => {
    setProblem("");
    setGoing(null);
    setBusy(true);
    try {
      const send = async (activities: unknown[]) => {
        for (let attempt = 1; ; attempt++) {
          try {
            return (await ask<{ added: number }>("/api/welcome/garmin", "POST", { activities })).added;
          } catch (e) {
            if (attempt === 4) throw Object.assign(new Error(sentence(e)), { name: "Sending" });
            await new Promise((r) => setTimeout(r, attempt * 3000));
          }
        }
      };
      const done = await bringIn(file, send, setGoing, () => gone.current);
      if (!done.runs && !done.others) setProblem("There weren't any activities in that file. It should be the one from Garmin's email, as it came.");
      await load();
    } catch (e) {
      const why = e instanceof Error ? e : null;
      setProblem(why?.name === "Sending" ? `${why.message} What's in so far is kept, so choose the same file to carry on.` : "That doesn't look like Garmin's file. It should be the .zip from their email, as it came.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Title top={top}>Bring in your Garmin file</Title>
      <div className={styles.how}>
        <ol>
          <li>
            Go to{" "}
            <a href="https://www.garmin.com/account/datamanagement/exportdata/" target="_blank" rel="noreferrer">
              Garmin&apos;s Export Your Data page ↗
            </a>{" "}
            and ask for your data.
          </li>
          <li>Garmin emails you a link, often within a day or two, though it can take longer. Download the file, and leave it zipped.</li>
          <li>Come back here and choose it. A computer is easiest, as it can be very big.</li>
        </ol>
      </div>
      <p className={styles.small}>It&apos;s opened here, on your own device. Only your activities are sent to us. Everything else Garmin put in it, like your sleep, is never opened.</p>
      <label className={styles.file} data-off={busy || undefined}>
        <input
          type="file"
          accept=".zip,application/zip"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) read(file);
          }}
        />
        {busy ? "Reading it…" : going || state.own_file ? "Choose another file" : "Choose the file"}
      </label>
      {going && (
        <>
          <p className={styles.big}>
            <strong>{going.runs.toLocaleString("en-GB")}</strong> {going.runs === 1 ? "run" : "runs"} found
          </p>
          <div className={styles.bar}>
            <i style={{ "--share": busy ? going.looked / Math.max(1, going.of) : 1 } as React.CSSProperties} />
          </div>
          <p className={styles.status} role="status">
            {busy ? "Keep this page open while it's read." : `${count(going.added, "new activity", "new activities")} added${going.others ? `, with ${going.others.toLocaleString("en-GB")} of them other training` : ""}.`}
          </p>
        </>
      )}
      <div className={styles.buttons}>
        <button className={styles.back} onClick={() => go("Watch")} disabled={busy}>
          Back
        </button>
        <button className={styles.go} onClick={() => go("Races")} disabled={busy || !state.progress.runs}>
          Next
        </button>
      </div>
    </>
  );
}

/** Which runs were races, ticked here: for runs that came from a file. */
function PickRaces({ races, go, setProblem, top }: Pick<StepProps, "go" | "setProblem" | "top"> & { races: Races & { all: RaceRow[] } }) {
  const [picked, setPicked] = useState(() => new Set(races.marked.map((r) => r.id)));
  const [find, setFind] = useState("");
  const [shown, setShown] = useState(30);
  const [busy, setBusy] = useState(false);
  const flip = (id: string) =>
    setPicked((now) => {
      const next = new Set(now);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const words = find.toLowerCase().split(/\s+/).filter(Boolean);
  const found = races.all.filter((r) => {
    const text = `${r.name} ${day(r.date)} ${r.km} km`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
  const save = async () => {
    setBusy(true);
    try {
      await ask("/api/welcome/races", "PUT", { ids: [...picked] });
      go("Effort");
    } catch (e) {
      setProblem(sentence(e));
      setBusy(false);
    }
  };
  const row = (r: RaceRow) => (
    <li key={r.id} data-marked={picked.has(r.id) || undefined}>
      <label>
        <input type="checkbox" checked={picked.has(r.id)} onChange={() => flip(r.id)} />
        <span>
          <b>{r.name}</b>
          <small>
            {day(r.date)} · {r.km} km · {clock(r.time_s)}
          </small>
        </span>
      </label>
    </li>
  );
  return (
    <>
      <Title top={top}>Which of these were races?</Title>
      <p>Tick your races, and we&apos;ll work out your personal bests from them. You can come back and change this.</p>
      {races.maybe.length > 0 && (
        <>
          <h2>These look like they might be</h2>
          <ul className={styles.races}>{races.maybe.map(row)}</ul>
        </>
      )}
      <h2>All your runs</h2>
      <label className={styles.field} style={{ marginTop: 0 }}>
        <input type="search" placeholder="Find by name, date or distance" aria-label="Find a run" value={find} onChange={(e) => (setFind(e.target.value), setShown(30))} />
      </label>
      <ul className={styles.races} style={{ marginTop: 12 }}>
        {found.slice(0, shown).map(row)}
      </ul>
      {!found.length && <p className={styles.small}>No runs match that.</p>}
      {found.length > shown && (
        <button className={styles.link} style={{ marginTop: 12 }} onClick={() => setShown(shown + 60)}>
          Show more
        </button>
      )}
      <div className={`${styles.buttons} ${styles.stays}`}>
        <button className={styles.back} onClick={() => go("File")}>
          Back
        </button>
        <button className={styles.go} onClick={save} disabled={busy}>
          {picked.size ? `Save ${count(picked.size, "race")}` : "I haven't raced"}
        </button>
      </div>
    </>
  );
}

/** How the import is going, along the bottom while they get on with the rest. */
function Coming({ state, load, setProblem }: Pick<StepProps, "state" | "load" | "setProblem">) {
  const { import: job, progress } = state;
  if (!job) return null;
  const again = () => ask("/api/welcome/import", "POST").then(load).catch((e) => setProblem(sentence(e)));
  if (job.status === "error")
    return (
      <aside className={styles.coming} role="alert">
        <p>{job.error}</p>
        <button className={styles.link} onClick={again}>
          Try again
        </button>
      </aside>
    );
  const [share, text] = howFar(state);
  return (
    <aside className={styles.coming}>
      <p>{job.status === "done" ? `All ${count(progress.runs, "run")} are in.` : text}</p>
      <div className={styles.bar}>
        <i style={{ "--share": job.status === "done" ? 1 : share } as React.CSSProperties} />
      </div>
    </aside>
  );
}

function howFar({ import: job, progress }: State): [number, string] {
  if (!job || job.status === "done") return [1, `All ${count(progress.runs, "run")} are in.`];
  if (job.stage === "activities") return [job.months_total ? (0.25 * job.months_done) / job.months_total : 0, `Bringing in your runs: ${progress.runs.toLocaleString("en-GB")} so far`];
  const both = progress.runs ? (progress.routes + progress.details) / (2 * progress.runs) : 0;
  const left = Math.ceil(((1 - both) * progress.runs * 0.9) / 60); // about a second a run
  return [0.25 + 0.75 * both, `Getting routes, pace and power${left > 1 ? `, about ${left} minutes to go` : ", nearly there"}`];
}

function RacesStep({ state, go, setProblem, top }: StepProps) {
  const [races, setRaces] = useState<Races | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const here = state.import?.stage !== "activities" || state.import.status !== "running"; // every run is in, if not yet its details
  useEffect(() => {
    if (here) ask<Races>("/api/welcome/races").then(setRaces).catch((e) => setProblem(sentence(e)));
  }, [here, setProblem]);
  const check = async () => {
    setBusy(true);
    setSaid("");
    try {
      const found = await ask<Races>("/api/welcome/races?check=true");
      setRaces(found);
      setSaid(found.changed ? `Updated ${count(found.changed, "run")}.` : "Nothing has changed there yet.");
      setProblem("");
    } catch (e) {
      setProblem(sentence(e));
    } finally {
      setBusy(false);
    }
  };
  if (races?.all) return <PickRaces races={{ ...races, all: races.all }} go={go} setProblem={setProblem} top={top} />;
  return (
    <>
      <Title top={top}>Which of these were races?</Title>
      <p>Your races and personal bests come from the runs marked as races in Intervals.icu.</p>
      {!races ? (
        <p className={styles.status} data-live>
          Your runs are still coming in…
        </p>
      ) : (
        <>
          <h2>{races.marked.length ? `Marked as races: ${races.marked.length}` : "None are marked yet"}</h2>
          <ul className={styles.races}>
            {races.marked.slice(0, 8).map((r) => (
              <RaceLine key={r.id} race={r} marked />
            ))}
          </ul>
          {races.marked.length > 8 && <p className={styles.small}>And {races.marked.length - 8} more.</p>}
          {races.maybe.length > 0 && (
            <>
              <h2>These might be too</h2>
              <ul className={styles.races}>
                {races.maybe.map((r) => (
                  <RaceLine key={r.id} race={r} />
                ))}
              </ul>
            </>
          )}
          <div className={styles.how}>
            <h3>To mark one</h3>
            <ol>
              <li>Open the run in Intervals.icu{races.maybe.length > 0 && ", with the links above or from your calendar there"}.</li>
              <li>Edit its name, tick Race in the box that opens, and save.</li>
              <li>Come back and press Check again.</li>
            </ol>
          </div>
          <p className={styles.status} role="status">
            {said}
          </p>
          <button className={styles.link} onClick={check} disabled={busy}>
            {busy ? "Checking…" : "Check again"}
          </button>
        </>
      )}
      <div className={styles.buttons}>
        <button className={styles.go} onClick={() => go("Effort")} disabled={!races}>
          {races?.marked.length === 0 ? "I haven't raced" : "That's right"}
        </button>
      </div>
    </>
  );
}

function RaceLine({ race, marked }: { race: RaceRow; marked?: boolean }) {
  return (
    <li data-marked={marked || undefined}>
      <div>
        <b>{race.name}</b>
        <small>
          {day(race.date)} · {race.km} km · {clock(race.time_s)}
        </small>
      </div>
      {!marked && race.url && (
        <a href={race.url} target="_blank" rel="noreferrer">
          Open ↗
        </a>
      )}
    </li>
  );
}

const paceText = (s: number | null) => (s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "");
function paceSeconds(text: string): number | null {
  const m = text.trim().match(/^(\d{1,2})[:.](\d{2})$/);
  return m && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : null;
}

function Effort({ go, setProblem, top }: StepProps) {
  const [info, setInfo] = useState<EffortInfo | null>(null);
  const [by, setBy] = useState<"power" | "pace">("pace");
  const [ftp, setFtp] = useState("");
  const [pace, setPace] = useState("");
  const [easy, setEasy] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    ask<EffortInfo>("/api/welcome/effort")
      .then((e) => {
        setInfo(e);
        setBy(e.by);
        setFtp(String(e.power.ftp ?? e.power.estimate ?? ""));
        setEasy(e.easy_to ? (e.by === "power" ? String(e.easy_to) : paceText(e.easy_to)) : "");
        setPace(paceText(e.pace.own_s ?? (e.pace.races_s ? null : e.pace.intervals_s)));
      })
      .catch((e) => setProblem(sentence(e)));
  }, [setProblem]);
  if (!info)
    return (
      <>
        <Title top={top}>How hard do you train?</Title>
        <p>Looking at your runs…</p>
      </>
    );
  const { power, pace: paces } = info;
  const watts = /^\d+$/.test(ftp.trim()) ? Number(ftp) : null;
  const seconds = paceSeconds(pace);
  const good = by === "power" ? power.dated || (watts !== null && watts >= 80 && watts <= 600) : pace.trim() ? seconds !== null && seconds >= 150 && seconds <= 600 : !!paces.races_s;
  // Where easy ends: empty is a usual share of the threshold.
  const limit = by === "power" ? (power.dated ? power.ftp : watts) : (seconds ?? paces.races_s);
  const usual = limit ? Math.round(by === "power" ? limit * 0.9 : limit / 0.877) : null;
  const ends = !easy.trim() ? null : by === "power" ? (/^\d+$/.test(easy.trim()) ? Number(easy) : NaN) : (paceSeconds(easy) ?? NaN);
  const fine = ends === null || (limit !== null && (by === "power" ? ends >= limit * 0.5 && ends < limit : ends > limit && ends <= limit * 2));
  const show = (v: number | null) => (v === null ? "" : by === "power" ? `${v} W` : `${paceText(v)} /km`);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await ask("/api/welcome/effort", "PUT", { by, easy_to: ends, ...(by === "power" ? { ftp: power.dated ? null : watts } : { pace_s: seconds }) });
      go("Ready");
    } catch (error) {
      setProblem(sentence(error));
      setBusy(false);
    }
  };
  return (
    <form onSubmit={save}>
      <Title top={top}>How hard do you train?</Title>
      <p>We split your running into easy, moderate and hard. For that we need the hardest effort you could hold for about an hour, called your threshold.</p>
      <div className={styles.choices} role="radiogroup" aria-label="Measure effort by">
        <label data-on={by === "power" || undefined} data-off={!power.runs || undefined}>
          <input type="radio" name="by" checked={by === "power"} disabled={!power.runs} onChange={() => (setBy("power"), setEasy(""))} />
          <b>Power</b>
          <small>{power.runs ? `${power.runs === info.runs ? "All" : count(power.runs, "run")}${power.runs === info.runs ? " your runs have it" : power.runs === 1 ? " has it" : " have it"}. The best measure if your watch records it.` : "None of your runs have it, so go by pace."}</small>
        </label>
        <label data-on={by === "pace" || undefined}>
          <input type="radio" name="by" checked={by === "pace"} onChange={() => (setBy("pace"), setEasy(""))} />
          <b>Pace</b>
          <small>Works with any watch. Hills make it less exact.</small>
        </label>
      </div>
      {by === "power" ? (
        power.dated ? (
          <p>You already have an FTP set for different dates, so we&apos;ll keep using those. The latest is {power.ftp} W.</p>
        ) : (
          <label className={styles.field}>
            Your running FTP, in watts
            <input inputMode="numeric" value={ftp} onChange={(e) => setFtp(e.target.value)} maxLength={3} aria-describedby="ftp-help" />
            <small id="ftp-help">
              {power.ftp ? `Intervals.icu has ${power.ftp} W. ` : ""}
              {power.estimate && power.estimate !== power.ftp ? `Its estimate from your runs is ${power.estimate} W. ` : ""}
              Use your running figure, not your cycling one. You can come back and change it.
            </small>
          </label>
        )
      ) : (
        <label className={styles.field}>
          Your threshold pace, per km
          <input inputMode="text" placeholder={paces.races_s ? `${paceText(paces.races_s)}, from your races` : "4:30"} value={pace} onChange={(e) => setPace(e.target.value)} maxLength={5} aria-describedby="pace-help" />
          <small id="pace-help">
            {paces.races_s ? `Leave it empty and we'll work it out from your races: ${paceText(paces.races_s)} at the moment. ` : "Roughly your pace for a 15 km race, or a bit slower than for 10 km. "}
            {paces.intervals_s ? `Intervals.icu has ${paceText(paces.intervals_s)}.` : ""}
          </small>
        </label>
      )}
      <label className={styles.field}>
        Where your easy running ends
        <input inputMode={by === "power" ? "numeric" : "text"} placeholder={usual ? show(usual) : ""} value={easy} onChange={(e) => setEasy(e.target.value)} maxLength={5} aria-describedby="easy-help" />
        <small id="easy-help">{fine ? `The top of your zone 2, if you know it. Leave it empty to use ${usual ? `the usual ${show(usual)}` : "the usual share of your threshold"}.` : by === "power" ? "This has to be below your FTP." : "This has to be slower than your threshold pace."}</small>
      </label>
      {limit && fine && (
        <ul className={styles.zones} aria-label="Your zones">
          <li>
            <b>Easy</b> {by === "power" ? "up to" : "slower than"} {show(ends ?? usual)}
          </li>
          <li>
            <b>Moderate</b> {show(ends ?? usual)} to {show(limit)}
          </li>
          <li>
            <b>Hard</b> {by === "power" ? "above" : "faster than"} {show(limit)}
          </li>
        </ul>
      )}
      <div className={styles.buttons}>
        <button type="button" className={styles.back} onClick={() => go("Races")}>
          Back
        </button>
        <button className={styles.go} disabled={busy || !good || !fine}>
          Next
        </button>
      </div>
    </form>
  );
}

function Ready({ state, go, load, setProblem, top }: StepProps) {
  const [busy, setBusy] = useState(false);
  const { import: job, progress } = state;
  const failed = job?.status === "error";
  const working = job?.status === "running";
  const usable = progress.runs > 0 && !(working && job.stage === "activities");
  const [share, text] = howFar(state);
  const open = async () => {
    setBusy(true);
    try {
      await ask("/api/welcome/done", "POST");
      try {
        localStorage.removeItem(KEPT);
      } catch {}
      window.location.href = "/wrapped";
    } catch (e) {
      setProblem(sentence(e));
      setBusy(false);
    }
  };
  return (
    <>
      <Title top={top}>{failed ? "Nearly there" : working ? "Finishing off" : "You're all set"}</Title>
      {failed ? (
        <>
          <p>{job.error}</p>
          <button className={styles.link} onClick={() => ask("/api/welcome/import", "POST").then(load).catch((e) => setProblem(sentence(e)))}>
            Try again
          </button>
        </>
      ) : (
        <>
          <p>{text}</p>
          <div className={styles.bar}>
            <i style={{ "--share": share } as React.CSSProperties} />
          </div>
          {working && <p className={styles.small}>You can close this page and it carries on. If you open your year before it&apos;s finished, some routes and times will be missing at first.</p>}
        </>
      )}
      <div className={styles.buttons}>
        <button className={styles.back} onClick={() => go("Effort")}>
          Back
        </button>
        <button className={styles.go} onClick={open} disabled={busy || !usable}>
          {working ? "Open it now anyway" : "Open your year"}
        </button>
      </div>
    </>
  );
}
