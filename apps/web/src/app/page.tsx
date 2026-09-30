"use client";

import { FormEvent, useState } from "react";

const API_URL = "/api";

type Mode = "login" | "register";

export default function Home() {
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);

  function switchMode(nextMode: Mode) {
    setMode(nextMode);
    setMessage("");
    setPassword("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    setMessage("");
    setLoading(true);

    try {
      const endpoint =
        mode === "login" ? "/auth/login" : "/auth/register";

      const response = await fetch(`${API_URL}${endpoint}`, {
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
        if (Array.isArray(data.detail)) {
          setMessage(data.detail[0]?.msg || "Request failed.");
        } else {
          setMessage(data.detail || "Request failed.");
        }
        return;
      }

      if (mode === "register") {
        setMessage(
          "Account created. Check your email to verify your account."
        );
        setPassword("");
        return;
      }

      const meResponse = await fetch(`${API_URL}/auth/me`, {
        credentials: "include",
      });

      if (!meResponse.ok) {
        setMessage("Login succeeded, but the session could not be verified.");
        return;
      }

      const user = await meResponse.json();

      setMessage(`Logged in as ${user.email}`);
      setPassword("");
    } catch (error) {
      console.error(error);
      setMessage("Unable to connect to Running OS.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="login-page">
      <section className="login-card">
        <div className="brand">
          <div className="brand-mark">RO</div>

          <div>
            <h1>Running OS</h1>
            <p>Training management system</p>
          </div>
        </div>

        <div className="auth-tabs">
          <button
            type="button"
            className={mode === "login" ? "active" : ""}
            onClick={() => switchMode("login")}
          >
            Sign in
          </button>

          <button
            type="button"
            className={mode === "register" ? "active" : ""}
            onClick={() => switchMode("register")}
          >
            Create account
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          className="login-form"
          noValidate
        >
          <h2>
            {mode === "login" ? "Welcome back" : "Create your account"}
          </h2>

          <label htmlFor="email">Email</label>

          <input
            id="email"
            name="email"
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            autoComplete="email"
            required
          />

          <label htmlFor="password">Password</label>

          <input
            id="password"
            name="password"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete={
              mode === "login" ? "current-password" : "new-password"
            }
            minLength={12}
            required
          />

          {mode === "register" && (
            <p className="password-hint">
              Password must be at least 12 characters.
            </p>
          )}

          <button type="submit" disabled={loading}>
            {loading
              ? mode === "login"
                ? "Signing in..."
                : "Creating account..."
              : mode === "login"
                ? "Sign in"
                : "Create account"}
          </button>
          
          {mode === "login" && (
            <a href="/forgot-password" className="forgot-link">
              Forgot your password?
            </a>
          )}

          {message && (
            <p className="login-message" role="status">
              {message}
            </p>
          )}
        </form>
      </section>
    </main>
  );
}
