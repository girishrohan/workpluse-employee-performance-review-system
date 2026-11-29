"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, LockKeyhole, Mail, AlertCircle } from "lucide-react";
import { rolesForPath, roleRedirect, isUserRole } from "@/lib/auth/roles";

type AuthMode = "login" | "sign-up";

const LOGIN_ERROR_MESSAGES: Record<string, string> = {
  MISSING_FIELDS: "Enter both your email address and password.",
  INVALID_JSON: "The sign-in request was malformed. Please try again.",
  ACCOUNT_NOT_FOUND:
    "No account was found for that email address. Check the spelling or ask your administrator to invite you.",
  ACCOUNT_INACTIVE: "This account is inactive. Ask a workspace administrator to reactivate it.",
  ACCOUNT_NOT_CONFIGURED:
    "This account hasn't finished setup. Ask an administrator to reset its password.",
  INVALID_CREDENTIALS:
    "That email and password don't match. Check your credentials and try again.",
  DATABASE_UNAVAILABLE:
    "We can't reach the account database right now. Please try again in a moment.",
  AUTH_SERVICE_ERROR: "We couldn't verify your password right now. Please try again.",
  SESSION_ERROR: "We couldn't create your session. Please try again.",
  FORBIDDEN: "Your role does not have access to that page. You were redirected to your workspace.",
  UNEXPECTED_ERROR: "We couldn't sign you in right now. Please try again in a moment.",
};

const SIGNUP_ERROR_MESSAGES: Record<string, string> = {
  MISSING_FIELDS: "Enter your name, email address, and password.",
  INVALID_JSON: "The sign-up request was malformed. Please try again.",
  INVALID_EMAIL: "Please enter a valid email address.",
  WEAK_PASSWORD: "Password must be at least 8 characters long.",
  EMAIL_IN_USE: "An account with this email already exists. Try signing in instead.",
  INVALID_ROLE: "Choose either a team member account or, on a fresh install, a workspace owner account.",
  ADMIN_ALREADY_EXISTS:
    "This workspace already has an administrator. Ask them to create your account, or sign in instead.",
  DATABASE_UNAVAILABLE:
    "We can't reach the account database right now. Please try again in a moment.",
  UNEXPECTED_ERROR: "We couldn't create your account right now. Please try again in a moment.",
};

const DEMO_ACCOUNTS = [
  { label: "Admin", email: "admin@workpulse.local", password: "Admin@WorkPulse2024" },
  { label: "HR", email: "hr@workpulse.local", password: "Hr@WorkPulse2024" },
  { label: "Employee", email: "employee@workpulse.local", password: "Employee@WorkPulse2024" },
] as const;

const SHOW_DEMO_ACCOUNTS =
  process.env.NODE_ENV !== "production" &&
  process.env.NEXT_PUBLIC_SHOW_DEMO_ACCOUNTS !== "false";

function getAuthErrorMessage(code: string | undefined, message: string, isSignup: boolean): string {
  const messages = isSignup ? SIGNUP_ERROR_MESSAGES : LOGIN_ERROR_MESSAGES;
  if (code && messages[code]) return messages[code];

  const msg = message.toLowerCase();

  if (isSignup) {
    if (msg.includes("password")) return SIGNUP_ERROR_MESSAGES.WEAK_PASSWORD;
    if (msg.includes("already exists")) return SIGNUP_ERROR_MESSAGES.EMAIL_IN_USE;
    if (msg.includes("valid email")) return SIGNUP_ERROR_MESSAGES.INVALID_EMAIL;
    return SIGNUP_ERROR_MESSAGES.UNEXPECTED_ERROR;
  }

  if (msg.includes("invalid email or password") || msg.includes("do not match")) {
    return LOGIN_ERROR_MESSAGES.INVALID_CREDENTIALS;
  }
  if (msg.includes("inactive")) return LOGIN_ERROR_MESSAGES.ACCOUNT_INACTIVE;
  if (msg.includes("not found") || msg.includes("no account")) {
    return LOGIN_ERROR_MESSAGES.ACCOUNT_NOT_FOUND;
  }
  if (msg.includes("database") || msg.includes("unavailable")) {
    return LOGIN_ERROR_MESSAGES.DATABASE_UNAVAILABLE;
  }
  return "Sign-in is temporarily unavailable. Please try again in a moment or contact your administrator.";
}

const SAFE_DESTINATIONS = new Set([
  "/dashboard",
  "/employees",
  "/cycles",
  "/assessments",
  "/profile",
  "/settings",
]);

/**
 * Only known workspace pages can be used as post-auth destinations. The proxy
 * and page guards enforce access too; this avoids 404s, API redirects, and
 * redirect loops from a crafted `?next=` value.
 */
function getSafeDestination(rawNext: string | null, role: unknown): string {
  const fallback = isUserRole(role) ? roleRedirect(role) : "/dashboard";
  if (!rawNext || !rawNext.startsWith("/") || rawNext.startsWith("//") || /[\\\r\n]/.test(rawNext)) {
    return fallback;
  }

  const pathname = rawNext.split("?")[0];
  if (!SAFE_DESTINATIONS.has(pathname)) return fallback;

  const allowedRoles = rolesForPath(pathname);
  if (allowedRoles && isUserRole(role) && !allowedRoles.includes(role)) {
    return fallback;
  }
  return rawNext;
}

export function AuthForm({ mode }: { mode: AuthMode }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [urlErrorDismissed, setUrlErrorDismissed] = useState(false);
  const isSignup = mode === "sign-up";

  const urlError = searchParams.get("error");
  const urlMessage = searchParams.get("message");
  const displayError =
    error ||
    (!urlErrorDismissed && urlError
      ? urlMessage || "We couldn't sign you in. Please try again."
      : "");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    setUrlErrorDismissed(true);

    const form = new FormData(event.currentTarget);
    const endpoint = isSignup ? "/api/auth/register" : "/api/auth/login";
    const body: Record<string, string> = { email: email.trim(), password };

    if (isSignup) {
      body.name = String(form.get("name") ?? "").trim();
      body.role = String(form.get("role") ?? "employee");
    }

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        setError(
          getAuthErrorMessage(
            typeof data.code === "string" ? data.code : undefined,
            data.error || "Authentication failed",
            isSignup
          )
        );
        return;
      }

      // Login honors a safe `next`; sign-up always uses the server-confirmed
      // role so a new account cannot land in an admin-only page.
      const destination = isSignup
        ? getSafeDestination(
            typeof data.redirectUrl === "string" ? data.redirectUrl : null,
            data.role
          )
        : getSafeDestination(searchParams.get("next"), data.role ?? data.user?.role);

      router.push(destination);
      router.refresh();
    } catch {
      setError("We couldn't reach the sign-in service. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  function fillDemoAccount(account: (typeof DEMO_ACCOUNTS)[number]) {
    setEmail(account.email);
    setPassword(account.password);
    setError("");
    setUrlErrorDismissed(true);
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
          <p className="eyebrow">{isSignup ? "Start your workspace" : "Welcome back"}</p>
          <h1>{isSignup ? "Make room for growth." : "Good to see you."}</h1>
          <p className="auth-copy">{isSignup ? "Create your private performance workspace." : "Sign in to continue to your workspace."}</p>

          {displayError && (
            <div className="form-alert form-alert-error" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{displayError}</span>
            </div>
          )}

          <form className="auth-form" onSubmit={handleSubmit}>
            {isSignup && <label className="field"><span>Your name</span><input name="name" autoComplete="name" placeholder="Jordan Lee" required /></label>}
            {isSignup && (
              <label className="field">
                <span>Create account as</span>
                <select name="role" defaultValue="employee">
                  <option value="employee">Team member — view my own reviews</option>
                  <option value="admin">Workspace owner — first administrator only</option>
                </select>
                <small className="field-hint">
                  HR partners are assigned by an administrator. Workspace owner setup is only
                  available when no administrator exists yet.
                </small>
              </label>
            )}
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
                  required
                />
              </span>
            </label>
            <label className="field">
              <span>Password</span>
              <span className="input-wrap">
                <LockKeyhole size={17} aria-hidden="true" />
                <input
                  name="password"
                  type={showPassword ? "text" : "password"}
                  autoComplete={isSignup ? "new-password" : "current-password"}
                  placeholder={isSignup ? "At least 8 characters" : "Enter your password"}
                  minLength={8}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  required
                />
                <button type="button" className="eye-toggle" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword(!showPassword)}>
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </span>
            </label>
            {!isSignup && (
              <div className="auth-forgot-row">
                <Link href="/auth/forgot-password">Forgot password?</Link>
              </div>
            )}
            <button className="button button-primary button-full" type="submit" disabled={pending}>{pending ? "Please wait…" : isSignup ? "Create account" : "Sign in"}<ArrowRight size={17} aria-hidden="true" /></button>
          </form>

          {!isSignup && SHOW_DEMO_ACCOUNTS && (
            <div className="demo-accounts">
              <p>Try a seeded demo account</p>
              <div className="demo-account-grid">
                {DEMO_ACCOUNTS.map((account) => (
                  <button
                    key={account.email}
                    className="demo-account"
                    type="button"
                    onClick={() => fillDemoAccount(account)}
                  >
                    <strong>{account.label}</strong>
                    <span>{account.email}</span>
                  </button>
                ))}
              </div>
              <small>Available only in local development. Use named accounts in production.</small>
            </div>
          )}

          <p className="auth-switch">{isSignup ? "Already have an account?" : "New to WorkPulse?"} <Link href={isSignup ? "/auth/login" : "/auth/sign-up"}>{isSignup ? "Sign in" : "Create an account"}</Link></p>
          <p className="auth-legal">Your workspace is private to your account. Ask an administrator if you need access.</p>
        </div>
      </section>
    </main>
  );
}
