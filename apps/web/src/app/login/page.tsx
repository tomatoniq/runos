"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import Logo from "@/app/Logo";
import Mark from "@/app/Mark";

type Mode = "login" | "register";

export default function LoginPage() {
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [invite, setInvite] = useState("");

  // /login?invite=CODE opens the sign-up form with the code filled in.
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get("invite");
    if (code) {
      setInvite(code);
      setMode("register");
    }
  }, []);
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
          ...(mode === "register" && { invite_code: invite }),
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        // A failed form check comes back as a list, not a sentence.
        setMessage(typeof data.detail === "string" ? data.detail : "Please check what you entered.");
        return;
      }

      if (mode === "register") {
        // Straight on to setting up, without typing it all again.
        const signedIn = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          body: JSON.stringify({ email, password }),
        }).catch(() => null);
        if (signedIn?.ok) {
          window.location.href = "/welcome";
          return;
        }
        setMessage("Your account is ready. You can sign in now.");
        setMode("login");
        setPassword("");
        return;
      }

      window.location.href = "/";
    } catch {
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

        <div className="auth-tabs">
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
        </div>

        <form className="login-form" onSubmit={handleSubmit}>
          <h2>{mode === "login" ? "Welcome back" : "Create your account"}</h2>

          {mode === "register" && (
            <>
              <label htmlFor="invite">Invite code</label>

              <input
                id="invite"
                type="text"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                placeholder="XXXX-XXXX-XXXX"
                value={invite}
                onChange={(event) => setInvite(event.target.value)}
                maxLength={40}
                required
              />
            </>
          )}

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
