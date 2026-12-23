"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import Logo from "@/app/Logo";
import Mark from "@/app/Mark";

type Mode = "login" | "register";

// Sign-ups are closed. To reopen: set this to true and SIGNUPS_ENABLED=true for the API.
const SIGNUPS_OPEN: boolean = false;

export default function LoginPage() {
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setLoading(true);
    setMessage("");

    const endpoint =
      mode === "login" ? "/api/auth/login" : "/api/auth/register";

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        credentials: "include",
        body: JSON.stringify({
          email,
          password,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        setMessage(data.detail || "Something went wrong.");
        return;
      }

      if (mode === "register") {
        setMessage(
          "Account created. Check your email for the verification link."
        );
        setMode("login");
        setPassword("");
        return;
      }

      window.location.href = "/";
    } catch {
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

        {SIGNUPS_OPEN && <div className="auth-tabs">
          <button
            type="button"
            className={mode === "login" ? "active" : ""}
            onClick={() => {
              setMode("login");
              setMessage("");
            }}
          >
            Sign in
          </button>

          <button
            type="button"
            className={mode === "register" ? "active" : ""}
            onClick={() => {
              setMode("register");
              setMessage("");
            }}
          >
            Create account
          </button>
        </div>}

        <form className="login-form" onSubmit={handleSubmit}>
          <h2>{mode === "login" ? "Welcome back" : "Create your account"}</h2>

          <label htmlFor="email">Email</label>

          <input
            id="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            required
          />

          <label htmlFor="password">Password</label>

          <input
            id="password"
            type="password"
            autoComplete={
              mode === "login" ? "current-password" : "new-password"
            }
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            minLength={12}
            required
          />

          {mode === "register" && (
            <p className="password-hint">
              Use at least 12 characters.
            </p>
          )}

          <button type="submit" disabled={loading}>
            {loading
              ? "Please wait..."
              : mode === "login"
                ? "Sign in"
                : "Create account"}
          </button>

          {mode === "login" && (
            <Link href="/forgot-password" className="forgot-link">
              Forgot your password?
            </Link>
          )}

          {message && <p className="login-message">{message}</p>}
        </form>
      </section>
    </main>
  );
}
