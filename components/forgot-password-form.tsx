"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { AlertCircle, ArrowRight, CheckCircle2, Mail } from "lucide-react";

const ERROR_MESSAGES: Record<string, string> = {
  MISSING_FIELDS: "Enter your email address.",
  INVALID_JSON: "The reset request was malformed. Please try again.",
  INVALID_EMAIL: "Enter a valid email address.",
  UNEXPECTED_ERROR: "We couldn't process your request. Please try again.",
};

export function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    setMessage("");

    try {
      const response = await fetch("/api/auth/forgot-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok && !data.success) {
        setError(
          ERROR_MESSAGES[data.code] ||
            data.error ||
            "We couldn't process your request. Please try again."
        );
        return;
      }

      setMessage(
        data.message ||
          "If an account exists with that email, we have sent a reset link."
      );
    } catch {
      setError("We couldn't reach the reset service. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-aside" aria-hidden="true">
        <div className="auth-aside-top"><div className="brand-mark" aria-hidden="true" /><span>WorkPulse</span></div>
        <div className="auth-aside-content">
          <span className="eyebrow eyebrow-light">A better rhythm for growth</span>
          <h2>Performance is a conversation, not a score.</h2>
          <p>Bring reviews, progress, and people into focus — all in one thoughtful workspace.</p>
          <div className="auth-orbit"><span className="orbit-dot dot-one" /><span className="orbit-dot dot-two" /><span className="orbit-dot dot-three" /><div className="orbit-center">W</div></div>
        </div>
        <span className="auth-aside-foot">Thoughtful reviews. Stronger teams.</span>
      </div>
      <section className="auth-panel">
        <Link href="/" className="auth-panel-brand" aria-label="WorkPulse home"><span className="brand-mark" aria-hidden="true" /><span>WorkPulse</span></Link>
        <div className="auth-card">
          <p className="eyebrow">Account recovery</p>
          <h1>Reset your password.</h1>
          <p className="auth-copy">Enter the email address you use for WorkPulse. We’ll send a secure, one-time reset link if an account exists.</p>

          {error && (
            <div className="form-alert form-alert-error" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
          {message && (
            <div className="form-alert form-alert-success" role="status">
              <CheckCircle2 size={16} aria-hidden="true" />
              <span>{message}</span>
            </div>
          )}
          {message && process.env.NODE_ENV !== "production" && (
            <p className="auth-legal">
              Local development: copy the reset URL printed in the server terminal.
            </p>
          )}

          <form className="auth-form" onSubmit={handleSubmit}>
            <label className="field">
              <span>Email address</span>
              <span className="input-wrap">
                <Mail size={17} aria-hidden="true" />
                <input
                  name="email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@company.com"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  maxLength={254}
                  required
                />
              </span>
            </label>
            <button className="button button-primary button-full" type="submit" disabled={pending}>
              {pending ? "Sending link…" : "Send reset link"}
              <ArrowRight size={17} aria-hidden="true" />
            </button>
          </form>

          <p className="auth-switch">
            Remembered your password? <Link href="/auth/login">Back to sign in</Link>
          </p>
          <p className="auth-legal">Reset links expire in 15–30 minutes and can only be used once.</p>
        </div>
      </section>
    </main>
  );
}
