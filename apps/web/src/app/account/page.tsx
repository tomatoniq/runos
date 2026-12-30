"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import Logo from "@/app/Logo";
import Mark from "@/app/Mark";

type User = {
  id: string;
  email: string;
  email_verified: boolean;
};

type Athlete = {
  athlete_id: string;
  display_name: string;
  timezone: string;
  role: string;
  membership_status: string;
};

type Connection = { connected: boolean; last_successful_sync_at?: string | null; last_error?: string | null };

function syncText(connection: Connection | null) {
  if (!connection) return "Couldn't check your connection";
  if (!connection.connected) return "Not connected";
  if (connection.last_error) return "Connected, but your last sync failed";
  const at = connection.last_successful_sync_at;
  if (!at) return "Connected";
  return `Connected, your runs last synced ${new Date(at).toLocaleString("en-AU", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}`;
}

export default function Account() {
  const [user, setUser] = useState<User | null>(null);
  const [athlete, setAthlete] = useState<Athlete | null>(null);
  const [connection, setConnection] = useState<Connection | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  useEffect(() => {
    async function loadDashboard() {
      try {
        const userResponse = await fetch("/api/auth/me", {
          credentials: "include",
        });

        if (!userResponse.ok) {
          window.location.href = "/login";
          return;
        }

        const userData = await userResponse.json();
        setUser(userData);

        const [athleteResponse, connectionResponse] = await Promise.all([
          fetch("/api/auth/athlete", { credentials: "include" }),
          fetch("/api/intervals/connection", { credentials: "include" }),
        ]);
        if (connectionResponse.ok) setConnection(await connectionResponse.json());

        if (!athleteResponse.ok) {
          setMessage("Your account doesn't have an athlete profile yet.");
          return;
        }

        const athleteData = await athleteResponse.json();
        setAthlete(athleteData);
      } catch {
        setMessage("Couldn't load your account. Please try again.");
      } finally {
        setLoading(false);
      }
    }

    loadDashboard();
  }, []);

  async function handleLogout() {
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "include",
      });
    } finally {
      window.location.href = "/login";
    }
  }

  if (loading) {
    return (
      <main className="dashboard-page">
        <div className="dashboard-loading">Loading Treximos...</div>
      </main>
    );
  }

  if (!user) {
    return null;
  }

  return (
    <main className="dashboard-page">
      <header className="dashboard-header">
        <div className="dashboard-brand">
          <div className="brand-mark"><Mark motion="drop" /></div>

          <div>
            <h1><Logo /></h1>
          </div>
        </div>

        <button
          type="button"
          className="logout-button"
          onClick={handleLogout}
        >
          Sign out
        </button>
      </header>

      <section className="dashboard-content account">
        <h2>{athlete?.display_name ?? "Account"}</h2>
        <p className="user-email">{user.email}</p>

        {message && <p className="dashboard-message">{message}</p>}

        <dl>
          <div>
            <dt>Your year in running</dt>
            <dd>
              <Link href="/wrapped">Open</Link>
            </dd>
          </div>
          <div>
            <dt>
              Intervals.icu
              <small>{syncText(connection)}</small>
            </dt>
            <dd>
              <Link href={connection?.connected === false ? "/welcome" : "/integrations/intervals"}>{connection?.connected === false ? "Connect" : "Manage"}</Link>
            </dd>
          </div>
          <div>
            <dt>
              Setting up
              <small>Your name, races, and power or pace</small>
            </dt>
            <dd>
              <Link href="/welcome">Open</Link>
            </dd>
          </div>
        </dl>
      </section>
    </main>
  );
}
