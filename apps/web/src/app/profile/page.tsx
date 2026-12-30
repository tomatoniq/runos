"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import Logo from "@/app/Logo";
import Mark from "@/app/Mark";

type Athlete = {
  athlete_id: string;
  display_name: string;
  timezone: string;
  role: string;
  membership_status: string;
};

export default function ProfilePage() {
  const [athlete, setAthlete] = useState<Athlete | null>(null);
  const [displayName, setDisplayName] = useState("");
  const [timezone, setTimezone] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    async function loadAthlete() {
      try {
        const response = await fetch("/api/auth/athlete", {
          credentials: "include",
        });

        if (!response.ok) {
          window.location.href = "/login";
          return;
        }

        const data: Athlete = await response.json();

        setAthlete(data);
        setDisplayName(data.display_name);
        setTimezone(data.timezone);
      } catch {
        setMessage("Couldn't load your profile. Please try again.");
      } finally {
        setLoading(false);
      }
    }

    loadAthlete();
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setSaving(true);
    setMessage("");

    try {
      const response = await fetch("/api/auth/athlete", {
        method: "PUT",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          display_name: displayName,
          timezone,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        setMessage(data.detail || "Couldn't save your profile. Please try again.");
        return;
      }

      setAthlete(data);
      setDisplayName(data.display_name);
      setTimezone(data.timezone);
      setMessage("Your profile is saved.");
    } catch {
      setMessage("Couldn't reach Treximos. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <main className="dashboard-page">
        <div className="dashboard-loading">Loading your profile…</div>
      </main>
    );
  }

  if (!athlete) {
    return (
      <main className="dashboard-page">
        <div className="dashboard-content">
          <p className="dashboard-message">
            {message || "You don't have an athlete profile yet."}
          </p>
          <Link href="/account" className="verification-button">
            Back to account
          </Link>
        </div>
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
          Dashboard
        </Link>
      </header>

      <section className="dashboard-content">
        <div className="dashboard-heading">
          <div>
            <p className="eyebrow">PROFILE</p>
            <h2>Your athlete profile</h2>
          </div>
        </div>

        <article className="dashboard-card profile-card">
          <form className="login-form" onSubmit={handleSubmit}>
            <label htmlFor="display-name">Display name</label>

            <input
              id="display-name"
              type="text"
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              maxLength={200}
              required
            />

            <label htmlFor="timezone">Timezone</label>

            <input
              id="timezone"
              type="text"
              value={timezone}
              onChange={(event) => setTimezone(event.target.value)}
              maxLength={64}
              required
            />

            <button type="submit" disabled={saving}>
              {saving ? "Saving..." : "Save profile"}
            </button>

            {message && <p className="login-message">{message}</p>}
          </form>
        </article>
      </section>
    </main>
  );
}
