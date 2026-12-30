"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import Logo from "@/app/Logo";
import Mark from "@/app/Mark";

type Status = "verifying" | "success" | "error";

export default function VerifyEmailPage() {
  const [status, setStatus] = useState<Status>("verifying");
  const [message, setMessage] = useState("Verifying your email...");

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get("token");

    if (!token) {
      setStatus("error");
      setMessage("Your verification link is incomplete. Open it again from your email.");
      return;
    }

    async function verify() {
      try {
        const response = await fetch("/api/auth/verify-email", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ token }),
        });

        const data = await response.json();

        if (!response.ok) {
          setStatus("error");
          setMessage(data.detail || "Couldn't verify your email. Please try again.");
          return;
        }

        setStatus("success");
        setMessage(
          "Your email has been verified. You can now sign in."
        );
      } catch (error) {
        console.error(error);
        setStatus("error");
        setMessage("Couldn't reach Treximos. Check your connection and try again.");
      }
    }

    verify();
  }, []);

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

        <div className="verification-content">
          <h2>
            {status === "verifying"
              ? "Verifying your email"
              : status === "success"
                ? "Your email is verified"
                : "Your email couldn't be verified"}
          </h2>

          <p className="login-message">{message}</p>

          {status !== "verifying" && (
            <Link href="/login" className="verification-button">
              Back to sign in
            </Link>
          )}
        </div>
      </section>
    </main>
  );
}
