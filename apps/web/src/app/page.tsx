"use client";

import { useEffect, useState } from "react";

type User = {
  id: string;
  email: string;
  email_verified: boolean;
};

export default function Home() {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  useEffect(() => {
    async function loadUser() {
      try {
        const response = await fetch("/api/auth/me", {
          credentials: "include",
        });

        if (!response.ok) {
          window.location.href = "/login";
          return;
        }

        const data = await response.json();
        setUser(data);
      } catch {
        setMessage("Unable to load your account.");
      } finally {
        setLoading(false);
      }
    }

    loadUser();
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
        <div className="dashboard-loading">Loading Running OS...</div>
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
          <div className="brand-mark">RO</div>

          <div>
            <h1>Running OS</h1>
            <span>Training management</span>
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

      <section className="dashboard-content">
        <div className="dashboard-heading">
          <div>
            <p className="eyebrow">ATHLETE</p>
            <h2>Training overview</h2>
          </div>

          <div className="user-email">{user.email}</div>
        </div>

        {message && <p className="dashboard-message">{message}</p>}

        <div className="dashboard-grid">
          <article className="dashboard-card">
            <p className="card-label">TODAY</p>
            <h3>No workout scheduled</h3>
            <p>
              Your training calendar will appear here once your athlete
              profile is set up.
            </p>
          </article>

          <article className="dashboard-card">
            <p className="card-label">THIS WEEK</p>
            <h3>Training load</h3>
            <div className="metric-placeholder">—</div>
            <p>Connect Intervals.icu to populate training metrics.</p>
          </article>

          <article className="dashboard-card">
            <p className="card-label">NEXT</p>
            <h3>Upcoming workout</h3>
            <p>No upcoming workout has been planned yet.</p>
          </article>

          <article className="dashboard-card">
            <p className="card-label">STATUS</p>
            <h3>Account ready</h3>
            <p>Your Running OS account is authenticated and active.</p>
          </article>
        </div>
      </section>
    </main>
  );
}

