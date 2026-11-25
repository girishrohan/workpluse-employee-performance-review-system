# WorkPulse — Forgot / Reset Password Guide

This app now has a complete, one-time password reset flow for `admin`, `hr`,
and `employee` accounts. It uses the same libSQL/Turso database and pure-JS
`bcryptjs` hashing as the rest of the app, so there is no native compilation.

---

## What changed

### New files

| File | Purpose |
| --- | --- |
| `lib/auth/password-reset.ts` | Generates 256-bit random tokens; stores only SHA-256 hashes; expires, invalidates, and atomically redeems tokens. |
| `lib/auth/mailer.ts` | SMTP delivery via `nodemailer`, app URL resolution, and neutral HTML/text reset email. |
| `app/api/auth/forgot-password/route.ts` | `POST /api/auth/forgot-password`; always returns the same neutral confirmation. |
| `app/api/auth/reset-password/route.ts` | `POST /api/auth/reset-password`; validates the token and password, resets it, and clears the local session. |
| `app/auth/forgot-password/page.tsx` | Forgot-password page. |
| `app/auth/reset-password/page.tsx` | Reset-password page with `?token=...`. |
| `components/forgot-password-form.tsx` | Email form, neutral success state, and local dev preview link. |
| `components/reset-password-form.tsx` | New/confirm password fields, show-hide toggles, validation, success/error states. |
| `scripts/test-password-reset.mjs` | End-to-end smoke test for the reset flow. |
| `PASSWORD_RESET.md` | This guide. |

### Updated files

| File | Change |
| --- | --- |
| `lib/db/client.ts` | Adds `password_changed_at` to `users`, creates/indexes `password_reset_tokens`, and adds an atomic write-transaction helper. |
| `lib/auth/types.ts` | Adds `User.password_changed_at` and `SessionPayload.passwordVersion`. |
| `lib/auth/user.ts` | Reads/writes the password version when creating or changing passwords. |
| `lib/auth/session.ts` | Builds session payloads with the current password version. |
| `lib/auth/dal.ts` | Rejects sessions whose password version is stale. |
| `app/api/auth/login/route.ts` | Uses the shared session builder. |
| `app/api/auth/register/route.ts` | Uses the shared session builder. |
| `app/api/auth/password/route.ts` | Reissues the current session after a normal password change. |
| `components/auth-form.tsx` | Adds the “Forgot password?” link on `/auth/login`. |
| `app/globals.css` | Styles the forgot link, alerts, and dev preview panel. |
| `.env.example` | Documents `APP_URL`, token lifetime, and SMTP settings. |
| `package.json` | Adds `nodemailer`, `@types/nodemailer`, and `npm run test:password-reset`. |

---

## Environment variables

Copy `.env.example` to `.env` for local development. All reset-related values
are optional unless you want real email delivery.

| Variable | Required | Description |
| --- | --- | --- |
| `APP_URL` | Recommended in production | Canonical public URL used to build reset links, e.g. `https://workpulse.example.com`. Takes precedence over `NEXT_PUBLIC_URL` and `VERCEL_URL`. |
| `NEXT_PUBLIC_URL` | Optional | Fallback public URL. Existing deployments may already have this. |
| `PASSWORD_RESET_EXPIRES_MINUTES` | Optional | Token lifetime, 5–180 minutes. Default: `30`. |
| `SMTP_HOST` | For email delivery | SMTP server hostname. If empty, links are logged to the server console and a preview token is returned in development. |
| `SMTP_PORT` | Optional | SMTP port. Default: `587`. |
| `SMTP_SECURE` | Optional | `true` for implicit TLS (usually port 465); `false` for STARTTLS. Defaults to `true` only when port is 465. |
| `SMTP_USER` | Optional | SMTP username. Required by most providers. |
| `SMTP_PASSWORD` | Optional | SMTP password/app password. |
| `SMTP_FROM` | For email delivery | Sender address, e.g. `WorkPulse <no-reply@example.com>`. `EMAIL_FROM` or `SMTP_USER` are accepted fallbacks. |
| `PASSWORD_RESET_DISABLE_PREVIEW` | Optional | Set `true` to hide dev preview tokens even outside production. |

> In production (`NODE_ENV=production`) the API **never** returns the raw reset
> token, whether or not SMTP is configured. Configure SMTP and `APP_URL` before
> exposing the app publicly.

---

## How it works

1. `POST /api/auth/forgot-password` accepts an email. The response is always
   the same neutral message and `200` status, whether the account exists or not.
2. For an existing active account, an old unused token is invalidated, a new
   32-byte cryptographically random token is created, and only its SHA-256 hash
   is stored in `password_reset_tokens` with a 30-minute expiry by default.
3. With SMTP configured, the raw token is emailed as a `/auth/reset-password?token=...`
   link. Locally without SMTP, the link is logged to the server console and
   returned as `preview.token`/`preview.url` for testing.
4. `POST /api/auth/reset-password` hashes the submitted token, checks that it
   exists, is unused, and is unexpired, then claims it and updates the password
   in one write transaction. A token can only be redeemed once.
5. `users.password_changed_at` is bumped, and every session cookie carries that
   version. The DAL rejects older sessions, so resetting a password signs the
   user out everywhere. The current browser cookie is cleared too.
6. The updated password works immediately for all roles; login still applies
   the existing admin/HR/employee redirects and RBAC.

---

## Test locally, end to end

### 1. Start the app in development

```powershell
npm install
npm run dev -- -p 3100
```

Leave `SMTP_HOST` empty so the dev preview token is available. Open
`http://localhost:3100/auth/login`.

### 2. Run the automated smoke test

```powershell
$env:BASE_URL = "http://localhost:3100"
npm run test:password-reset
```

Expected result: `31 passed, 0 failed` (or all checks pass). The test creates a
temporary employee account, verifies neutral forgot-password responses, resets
the password, confirms old sessions and old passwords stop working, verifies
the new password signs in with the `employee` role, and rejects token reuse.

### 3. Manual browser test

1. Go to `http://localhost:3100/auth/login`.
2. Click **Forgot password?** and enter `admin@workpulse.local` (or HR/employee).
3. Submit. The page shows the neutral confirmation.
4. Without SMTP, a **Local development preview** panel appears. Click
   **Open reset link**.
5. Enter a new password twice, toggle show/hide, and submit.
6. Confirm the success message and click **Back to sign in**.
7. Sign in with the new password. The role redirect should be unchanged:
   - admin → `/dashboard`
   - hr → `/employees`
   - employee → `/dashboard`
8. Return to `/auth/reset-password?token=<same-token>` and submit again. You
   should see “invalid or has already been used.”
9. Restart the dev server if seeded accounts were changed; seeding restores the
   documented default password only when the stored hash no longer matches the
   seed marker. For a completely clean local database, delete
   `data/workpulse.db` and restart.

### 4. Verify with SMTP configured

Set the SMTP variables and restart the server:

```powershell
$env:APP_URL = "http://localhost:3100"
$env:SMTP_HOST = "smtp.example.com"
$env:SMTP_PORT = "587"
$env:SMTP_SECURE = "false"
$env:SMTP_USER = "your-user"
$env:SMTP_PASSWORD = "your-app-password"
$env:SMTP_FROM = "WorkPulse <no-reply@example.com>"
npm run dev -- -p 3100
```

The dev preview panel should no longer appear; check the inbox for the reset
email and use the link exactly as above.

---

## Production deployment

1. Add `APP_URL`, `PASSWORD_RESET_EXPIRES_MINUTES` (optional), and the SMTP
   variables in **Vercel → Project → Settings → Environment Variables**.
2. Ensure the existing `AUTH_SECRET`, `TURSO_DATABASE_URL`, and
   `TURSO_AUTH_TOKEN` are set, then redeploy.
3. The first request runs the auto-migration: it adds `password_changed_at` and
   creates `password_reset_tokens`. Existing sessions are signed out once.
4. Smoke-test the deployed login page and a real emailed reset link. The API
   response never includes a token in production.

Troubleshooting:

| Symptom | Fix |
| --- | --- |
| No dev preview token | Confirm `NODE_ENV !== production`, `SMTP_HOST` is empty, and `PASSWORD_RESET_DISABLE_PREVIEW !== true`. |
| Reset link says invalid | The token was used, replaced by a newer request, expired, or the database row was removed. Request a new link. |
| Email not received | Verify SMTP credentials, from address, spam folder, and provider app-password requirements. Check server logs for `[Password Reset] Could not deliver reset email`. |
| User signed out unexpectedly | A password reset/change invalidates every older session by design. |
