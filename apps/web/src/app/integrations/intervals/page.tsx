"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import Logo from "@/app/Logo";
import Mark from "@/app/Mark";

type Connection = {
  connected: boolean;
  can_use_key?: boolean;
  can_connect?: boolean;
  intervals_athlete_id?: string | null;
  athlete_name?: string | null;
  status?: string | null;
  last_sync_at?: string | null;
  last_successful_sync_at?: string | null;
  last_error?: string | null;
};

type ConnectResult = {
  connected: boolean;
  intervals_athlete_id: string;
  athlete_name?: string | null;
  status: string;
};

type ApiError = {
  detail?: unknown;
};

async function readJson<T>(response: Response): Promise<T | null> {
  try {
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

function formatTimestamp(value?: string | null): string {
  if (!value) {
    return "Not available";
  }

  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Not available" : date.toLocaleString();
}

export default function IntervalsIntegrationPage() {
  const [connection, setConnection] = useState<Connection | null>(null);
  const [athleteId, setAthleteId] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [pageError, setPageError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;

    async function loadConnection() {
      try {
        const response = await fetch("/api/intervals/connection", {
          credentials: "include",
        });

        if (response.status === 401) {
          if (active) {
            setPageError("Your session has expired. Please sign in again.");
          }
          window.location.assign("/login");
          return;
        }

        if (response.status === 404) {
          const error = await readJson<ApiError>(response);
          if (active) {
            setPageError(
              error?.detail === "No active athlete membership found."
                ? "Your account doesn't have an athlete profile yet."
                : "Couldn't load your Intervals.icu connection.",
            );
          }
          return;
        }

        if (response.status === 502) {
          if (active) {
            setPageError("Intervals.icu isn't available right now. Please try again shortly.");
          }
          return;
        }

        if (!response.ok) {
          if (active) {
            setPageError("Couldn't load your Intervals.icu connection.");
          }
          return;
        }

        const data = await readJson<Connection>(response);
        if (!data) {
          if (active) {
            setPageError("Something went wrong checking your connection. Please try again.");
          }
          return;
        }

        if (active) {
          setConnection(data);
          if (data.intervals_athlete_id) {
            setAthleteId(data.intervals_athlete_id);
          }
        }
      } catch {
        if (active) {
          setPageError("Couldn't reach Treximos. Check your connection and try again.");
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    loadConnection();
    return () => {
      active = false;
    };
  }, []);

  async function handleConnect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setConnecting(true);
    setMessage("");

    try {
      const response = await fetch("/api/intervals/connect", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          intervals_athlete_id: athleteId,
          api_key: apiKey,
        }),
      });
      const data = await readJson<ConnectResult & ApiError>(response);

      if (
        response.status === 401 &&
        (data?.detail === "Authentication required." ||
          data?.detail === "Invalid or expired session.")
      ) {
        window.location.assign("/login");
        return;
      }

      if (!response.ok || !data) {
        if (response.status === 400 || response.status === 401) {
          setMessage("Intervals.icu didn't accept your athlete ID or API key.");
        } else if (response.status === 422) {
          setMessage("Check that you typed your athlete ID and API key correctly.");
        } else if (response.status === 502) {
          setMessage("Intervals.icu isn't available right now. Please try again shortly.");
        } else {
          setMessage("Couldn't save your connection. Please try again.");
        }
        return;
      }

      setConnection({ ...connection, ...data });
      setApiKey("");
      setMessage("Your Intervals.icu account is connected.");
    } catch {
      setMessage("Couldn't reach Treximos. Check your connection and try again.");
    } finally {
      setConnecting(false);
    }
  }

  async function handleDisconnect() {
    if (!window.confirm("Disconnect your Intervals.icu account?")) {
      return;
    }

    setDisconnecting(true);
    setMessage("");

    try {
      const response = await fetch("/api/intervals/connection", {
        method: "DELETE",
        credentials: "include",
      });

      if (response.status === 401) {
        window.location.assign("/login");
        return;
      }

      if (!response.ok) {
        setMessage("Couldn't disconnect your Intervals.icu account. Please try again.");
        return;
      }

      const now = await fetch("/api/intervals/connection", { credentials: "include" }).catch(() => null);
      setConnection((now?.ok && (await readJson<Connection>(now))) || { connected: false });
      setAthleteId("");
      setApiKey("");
      setMessage("Your Intervals.icu account is disconnected.");
    } catch {
      setMessage("Couldn't reach Treximos. Check your connection and try again.");
    } finally {
      setDisconnecting(false);
    }
  }

  if (loading) {
    return (
      <main className="dashboard-page">
        <div className="dashboard-loading">Loading your connection…</div>
      </main>
    );
  }

  return (
    <main className="dashboard-page">
      <header className="dashboard-header">
        <div className="dashboard-brand">
          <div className="brand-mark"><Mark motion="drop" /></div>
          <div>
            <h1><Logo /></h1>
            <span>Training management</span>
          </div>
        </div>
        <Link href="/account" className="logout-button">
          Back to account
        </Link>
      </header>

      <section className="dashboard-content">
        <div className="dashboard-heading">
          <div>
            <p className="eyebrow">INTEGRATIONS</p>
            <h2>Intervals.icu</h2>
          </div>
        </div>

        {pageError ? (
          <p className="dashboard-message" role="alert">
            {pageError}
          </p>
        ) : connection?.connected ? (
          <article className="dashboard-card integration-card">
            <p className="card-label">CONNECTED</p>
            <h3>Your Intervals.icu account is connected</h3>
            <dl className="integration-details">
              <div>
                <dt>Athlete ID</dt>
                <dd>{connection.intervals_athlete_id || "Not available"}</dd>
              </div>
              {connection.athlete_name && (
                <div>
                  <dt>Athlete name</dt>
                  <dd>{connection.athlete_name}</dd>
                </div>
              )}
              <div>
                <dt>Connection status</dt>
                <dd>{connection.status || "Unknown"}</dd>
              </div>
              <div>
                <dt>Last successful sync</dt>
                <dd>{formatTimestamp(connection.last_successful_sync_at)}</dd>
              </div>
              <div>
                <dt>Last sync</dt>
                <dd>{formatTimestamp(connection.last_sync_at)}</dd>
              </div>
              {connection.last_error && (
                <div className="integration-error">
                  <dt>Last error</dt>
                  <dd>{connection.last_error}</dd>
                </div>
              )}
            </dl>
            <div className="integration-actions">
              <button
                type="button"
                className="integration-disconnect-button"
                onClick={handleDisconnect}
                disabled={disconnecting}
              >
                {disconnecting ? "Disconnecting..." : "Disconnect"}
              </button>
            </div>
            {message && <p className="login-message" role="status">{message}</p>}
          </article>
        ) : (
          <article className="dashboard-card integration-card">
            <h3>Connect your Intervals.icu account</h3>
            {connection?.can_connect ? (
              <>
                <p>You&apos;ll go to Intervals.icu to say yes, and come straight back.</p>
                <a href="/api/intervals/oauth/start" className="verification-button">Connect Intervals.icu</a>
              </>
            ) : (
              !connection?.can_use_key && <p>Connecting isn&apos;t open just yet. Please come back soon.</p>
            )}
            {connection?.can_use_key && (
            <>
            <p>
              Use your Intervals.icu athlete ID and personal API key to connect
              your training data.
            </p>
            <form className="login-form integration-form" onSubmit={handleConnect}>
              <label htmlFor="intervals-athlete-id">Intervals.icu Athlete ID</label>
              <input
                id="intervals-athlete-id"
                type="text"
                value={athleteId}
                onChange={(event) => setAthleteId(event.target.value)}
                autoComplete="off"
                required
              />

              <label htmlFor="intervals-api-key">Intervals.icu API Key</label>
              <input
                id="intervals-api-key"
                type="password"
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                autoComplete="off"
                required
              />

              <button type="submit" disabled={connecting}>
                {connecting ? "Connecting..." : "Connect Intervals.icu"}
              </button>
            </form>
            </>
            )}
            {message && <p className="login-message" role="alert">{message}</p>}
          </article>
        )}
      </section>
    </main>
  );
}
