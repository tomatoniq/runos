"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import Logo from "@/app/Logo";
import Mark from "@/app/Mark";

export default function ResetPasswordPage() {
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("token");

    if (value) {
      setToken(value);
    } else {
      setMessage("Your password reset link is incomplete. Open it again from your email.");
    }
  }, []);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setMessage("");
    setLoading(true);

    try {
      const response = await fetch("/api/auth/password-reset/confirm", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          token,
          new_password: password,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        setMessage(data.detail || "Couldn't reset your password. Please try again.");
        return;
      }

      setSuccess(true);
      setPassword("");
      setMessage("Your password has been changed.");
    } catch (error) {
      console.error(error);
      setMessage("Couldn't reach Treximos. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="login-page">
      <section className="login-card">
        <div className="brand">
          <div className="brand-mark"><Mark motion="drop" /></div>

          <div>
            <h1><Logo /></h1>
            <p>Training management system</p>
          </div>
        </div>

        {!success ? (
          <form onSubmit={handleSubmit} className="login-form">
            <h2>Choose a new password</h2>

            <label htmlFor="password">New password</label>

            <input
              id="password"
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="new-password"
              minLength={12}
              required
            />

            <p className="password-hint">
              Your password needs at least 12 characters.
            </p>

            <button type="submit" disabled={loading || !token}>
              {loading ? "Changing your password…" : "Change password"}
            </button>

            {message && (
              <p className="login-message" role="status">
                {message}
              </p>
            )}
          </form>
        ) : (
          <div className="verification-content">
            <h2>Your password is changed</h2>

            <p className="login-message">{message}</p>

            <Link href="/login" className="verification-button">
              Back to sign in
            </Link>
          </div>
        )}
      </section>
    </main>
  );
}
