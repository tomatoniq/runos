"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import Logo from "@/app/Logo";
import Mark from "@/app/Mark";

export default function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setLoading(true);
    setMessage("");

    try {
      const response = await fetch("/api/auth/password-reset/request", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email }),
      });

      const data = await response.json();

      if (!response.ok) {
        setMessage(data.detail || "Unable to process request.");
        return;
      }

      setMessage(
        "If an account exists for that email, a password reset link has been sent."
      );
    } catch (error) {
      console.error(error);
      setMessage("Unable to connect to Treximos.");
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

        <form onSubmit={handleSubmit} className="login-form">
          <h2>Reset your password</h2>

          <p className="password-hint">
            Enter your email address and we&apos;ll send you a password reset
            link.
          </p>

          <label htmlFor="email">Email</label>

          <input
            id="email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
            required
          />

          <button type="submit" disabled={loading}>
            {loading ? "Sending..." : "Send reset link"}
          </button>

          {message && (
            <p className="login-message" role="status">
              {message}
            </p>
          )}

          <Link href="/login" className="forgot-link">
            Back to sign in
          </Link>
        </form>
      </section>
    </main>
  );
}
