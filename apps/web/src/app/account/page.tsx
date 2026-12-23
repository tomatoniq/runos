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

export default function Account() {
  const [user, setUser] = useState<User | null>(null);
  const [athlete, setAthlete] = useState<Athlete | null>(null);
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

        const athleteResponse = await fetch("/api/auth/athlete", {
          credentials: "include",
        });

        if (!athleteResponse.ok) {
          setMessage("No athlete profile is linked to this account.");
          return;
        }

        const athleteData = await athleteResponse.json();
        setAthlete(athleteData);
      } catch {
        setMessage("Unable to load your account.");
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
            <span>Training management</span>
          </div>
        </div>

        <Link href="/wrapped" className="integration-link">
          ✨ Your year in running
        </Link>

        <button
          type="button"
          className="logout-button"
          onClick={handleLogout}
        >
          Sign out
        </button>
      </header>

      <section className="dashboard-content">
        <div className="dashboard-heading">
          <div>
            <p className="eyebrow">ATHLETE</p>
            <h2>
              {athlete
                ? `${athlete.display_name}'s training`
                : "Training overview"}
            </h2>
          </div>

          <div className="user-email">{user.email}</div>
        </div>

        {message && <p className="dashboard-message">{message}</p>}

        <div className="dashboard-grid">
          <article className="dashboard-card">
            <p className="card-label">TODAY</p>
            <h3>No workout scheduled</h3>
            <p>
              Your training calendar will appear here once your training plan
              is connected.
            </p>
          </article>

          <article className="dashboard-card">
            <p className="card-label">THIS WEEK</p>
            <h3>Training load</h3>
            <div className="metric-placeholder">—</div>
            <p>Connect Intervals.icu to populate training metrics.</p>
            <Link href="/integrations/intervals" className="integration-link">
              Manage Intervals.icu connection
            </Link>
          </article>

          <article className="dashboard-card">
            <p className="card-label">ATHLETE</p>
            <h3>{athlete?.display_name ?? "Not linked"}</h3>
            <p>
              Timezone:{" "}
              {athlete?.timezone ?? "Not available"}
            </p>
          </article>

          <article className="dashboard-card">
            <p className="card-label">STATUS</p>
            <h3>
              {athlete?.membership_status === "active"
                ? "Account ready"
                : "Profile unavailable"}
            </h3>
            <p>
              {athlete
                ? "Your athlete profile is connected and ready for training data."
                : "Your account does not currently have an active athlete profile."}
            </p>
          </article>
        </div>
      </section>
    </main>
  );
}
