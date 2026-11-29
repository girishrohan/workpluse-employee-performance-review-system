"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { AlertCircle, ArrowRight, CheckCircle2, Eye, EyeOff, LockKeyhole } from "lucide-react";

const ERROR_MESSAGES: Record<string, string> = {
  MISSING_FIELDS: "Enter a new password and confirm it.",
  INVALID_JSON: "The reset request was malformed. Please try again.",
  INVALID_TOKEN: "This reset link is invalid or has already been used. Request a new one.",
  EXPIRED_TOKEN: "This reset link has expired. Request a new one.",
  WEAK_PASSWORD: "Password must be at least 8 characters long.",
  PASSWORD_MISMATCH: "The passwords do not match.",
  DATABASE_UNAVAILABLE: "We cannot update your password right now. Please try again in a moment.",
  UNEXPECTED_ERROR: "We couldn't reset your password. Please try again.",
};

export function ResetPasswordForm() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setSuccess("");

    if (!token) {
      setError("This reset link is missing its token. Request a new one.");
      return;
    }
    if (password !== confirmPassword) {
      setError("The passwords do not match.");
      return;
    }

    setPending(true);
    try {
      const response = await fetch("/api/auth/reset-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password, confirmPassword }),
      });
      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(
          ERROR_MESSAGES[data.code] ||
            data.error ||
            "We couldn't reset your password. Please try again."
        );
        return;
      }

      setSuccess(
        data.message ||
          "Your password has been reset. You can now sign in with your new password."
      );
      setPassword("");
      setConfirmPassword("");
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
          <p className="eyebrow">Choose a new password</p>
          <h1>Secure your account.</h1>
          <p className="auth-copy">Use at least 8 characters. A mix of letters, numbers, and symbols is best.</p>

          {error && (
            <div className="form-alert form-alert-error" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
          {success && (
            <div className="form-alert form-alert-success" role="status">
              <CheckCircle2 size={16} aria-hidden="true" />
              <span>{success}</span>
            </div>
          )}

          <form className="auth-form" onSubmit={handleSubmit}>
            <label className="field">
              <span>New password</span>
              <span className="input-wrap">
                <LockKeyhole size={17} aria-hidden="true" />
                <input
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  minLength={8}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  disabled={!token || Boolean(success)}
                  required
                />
                <button
                  type="button"
                  className="eye-toggle"
                  aria-label={showPassword ? "Hide new password" : "Show new password"}
                  onClick={() => setShowPassword((value) => !value)}
                  disabled={!token || Boolean(success)}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </span>
            </label>
            <label className="field">
              <span>Confirm new password</span>
              <span className="input-wrap">
                <LockKeyhole size={17} aria-hidden="true" />
                <input
                  name="confirmPassword"
                  type={showConfirm ? "text" : "password"}
                  autoComplete="new-password"
                  placeholder="Repeat your new password"
                  minLength={8}
                  value={confirmPassword}
                  onChange={(event) => setConfirmPassword(event.target.value)}
                  disabled={!token || Boolean(success)}
                  required
                />
                <button
                  type="button"
                  className="eye-toggle"
                  aria-label={showConfirm ? "Hide confirmation" : "Show confirmation"}
                  onClick={() => setShowConfirm((value) => !value)}
                  disabled={!token || Boolean(success)}
                >
                  {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </span>
            </label>
            <button
              className="button button-primary button-full"
              type="submit"
              disabled={pending || !token || Boolean(success)}
            >
              {pending ? "Updating password…" : "Reset password"}
              <ArrowRight size={17} aria-hidden="true" />
            </button>
          </form>

          {!token && (
            <div className="form-alert form-alert-error" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>
                Missing or invalid reset link. <Link href="/auth/forgot-password">Request a new one</Link>.
              </span>
            </div>
          )}

          <p className="auth-switch">
            <Link href="/auth/login">Back to sign in</Link>
          </p>
          <p className="auth-legal">Reset links expire in 15–30 minutes and can only be used once.</p>
        </div>
      </section>
    </main>
  );
}
