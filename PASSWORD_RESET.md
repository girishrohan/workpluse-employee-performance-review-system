# WorkPulse — Forgot / Reset Password Guide

WorkPulse has a complete, one-time password reset flow for `admin`, `hr`, and
`employee` accounts. It uses the same libSQL/Turso database and pure-JS
`bcryptjs` hashing as the rest of the app, so there is no native compilation.

---

## What changed

### Files that implement the flow

| File | Purpose |
| --- | --- |
| `lib/auth/password-reset.ts` | Generates 256-bit random tokens, stores only SHA-256 hashes, expires/invalidates tokens, prints the local console link, and atomically redeems tokens. |
| `lib/auth/mailer.ts` | Resend (HTTP) and SMTP (`nodemailer`) delivery, app URL resolution, and HTML/text reset email with an explicit expiry notice. |
| `app/api/auth/forgot-password/route.ts` | `POST /api/auth/forgot-password`. Always returns the same neutral confirmation and never returns a token. |
| `app/api/auth/reset-password/route.ts` | `POST /api/auth/reset-password`. Validates the token and password, resets it, and clears the local session. |
| `app/auth/forgot-password/page.tsx` | Forgot-password page. |
| `app/auth/reset-password/page.tsx` | Reset-password page with `?token=...`. |
| `components/forgot-password-form.tsx` | Email form, neutral success alert, and local terminal-copy hint. |
| `components/reset-password-form.tsx` | New/confirm password fields, show/hide toggles, validation, success/error states. |
| `scripts/test-password-reset.mjs` | End-to-end smoke test that reads the token from the server log. |
| `PASSWORD_RESET.md` | This guide. |

### Related updates

| File | Change |
| --- | --- |
| `lib/db/client.ts` | Adds `password_changed_at` to `users`; creates/indexes `password_reset_tokens`; provides an atomic write transaction. |
| `lib/auth/types.ts` | Adds `User.password_changed_at` and `SessionPayload.passwordVersion`. |
| `lib/auth/user.ts` | Reads/writes the password version when creating or changing passwords. |
| `lib/auth/session.ts` | Builds session payloads with the current password version. |
| `lib/auth/dal.ts` | Rejects sessions whose password version is stale. |
| `app/api/auth/login/route.ts` | Uses the shared session builder. |
| `app/api/auth/register/route.ts` | Uses the shared session builder. |
| `app/api/auth/password/route.ts` | Reissues the current session after a normal password change. |
| `components/auth-form.tsx` | Adds the “Forgot password?” link on `/auth/login`. |
| `app/globals.css` | Styles the forgot link and alerts. |
| `.env.example` / `DEPLOYMENT.md` | Documents Resend, SMTP, app URL, and token lifetime settings. |
| `package.json` | Adds `nodemailer`, `@types/nodemailer`, and `npm run test:password-reset`. |

---

## Environment variables

Copy `.env.example` to `.env.local` for local development. Email delivery is
optional; without a provider, the exact reset URL is printed to the terminal.

| Variable | Required | Description |
| --- | --- | --- |
| `APP_URL` | Recommended in production | Canonical public URL used to build reset links, e.g. `https://workpulse.example.com`. Takes precedence over `NEXT_PUBLIC_URL`, `VERCEL_URL`, and the request origin. |
| `NEXT_PUBLIC_URL` | Optional | Fallback public URL. Existing deployments may already have this. |
| `PASSWORD_RESET_EXPIRES_MINUTES` | Optional | Token lifetime, 15–30 minutes. Default: `30`. Values outside the range are clamped. |
| `RESEND_API_KEY` | Email option | Enables Resend delivery via `https://api.resend.com/emails`. |
| `RESEND_FROM` | Recommended with Resend | Verified sender. Defaults to `WorkPulse <onboarding@resend.dev>` for local tests. |
| `SMTP_HOST` | Email option | Enables SMTP delivery through `nodemailer`. |
| `SMTP_PORT` | Optional | SMTP port. Default: `587`. |
| `SMTP_SECURE` | Optional | `true` for implicit TLS (usually port 465); `false` for STARTTLS. Defaults to `true` only when the port is 465. |
| `SMTP_USER` | Optional | SMTP username; also used as a sender fallback. Required by most providers. |
| `SMTP_PASS` / `SMTP_PASSWORD` | Optional | SMTP password/app password. Both names are accepted. |
| `SMTP_FROM` | Optional | Sender address, e.g. `WorkPulse <no-reply@example.com>`. Falls back to `EMAIL_FROM`, then `SMTP_USER`. |

If both `RESEND_API_KEY` and `SMTP_HOST` are set, Resend is used.

### Console/development fallback

The reset link is printed with `console.log` whenever either condition is true:

- `NODE_ENV !== 'production'` (even if email is configured locally), or
- no mailer is configured (`RESEND_API_KEY` and `SMTP_HOST` are both empty).

The API response is always the same generic success message. It never includes
`token`, `preview`, or `url`, so the browser cannot be used to enumerate accounts.

---

## How it works

1. `POST /api/auth/forgot-password` accepts an email. The response is always
   `200` with the same message whether the account exists or not.
2. For an existing active account, older unused tokens are invalidated and a
   new 32-byte cryptographically random token is created. Only its SHA-256 hash
   is stored in `password_reset_tokens` with an `expires_at` timestamp.
3. With Resend/SMTP configured, the raw token is emailed as an
   `/auth/reset-password?token=...` link. The HTML and text email both state the
   exact expiry window. Without a mailer, the same URL is printed in the server
   terminal.
4. The success alert always reads: “If an account exists with that email, we
   have sent a reset link.” Locally, a hint tells the developer to copy the URL
   from the terminal.
5. `POST /api/auth/reset-password` hashes the submitted token, checks that it
   exists, is unused, and is unexpired, then claims it and updates the password
   in one write transaction. A token can only be redeemed once.
6. `users.password_changed_at` is bumped, and every session cookie carries that
   version. The DAL rejects older sessions, so resetting signs the user out
   everywhere. The current browser cookie is cleared too.
7. The updated password works immediately for all roles; login still applies
   the existing admin/HR/employee redirects and RBAC.

---

## Test locally, end to end

### 1. Start the app with a terminal log

Use port `3100` if `3000` is occupied. Redirect output so the test can read the
`console.log` link:

```powershell
npm install
$env:BASE_URL = "http://localhost:3100"
$env:RESET_LOG_FILE = "$env:TEMP\workpulse-dev.log"
npm run dev -- -p 3100 *> $env:RESET_LOG_FILE
```

Leave `RESEND_API_KEY` and `SMTP_HOST` empty. Open
`http://localhost:3100/auth/login`.

### 2. Submit the form and copy the link from the terminal

1. Click **Forgot password?** on `/auth/login`.
2. Enter `admin@workpulse.local`, `hr@workpulse.local`, or
   `employee@workpulse.local`, then click **Send reset link**.
3. The page shows the neutral success alert.
4. In the terminal running `npm run dev`, find:

   ```text
   [Password Reset] Reset link (copy this URL into your browser):
   http://localhost:3000/auth/reset-password?token=<raw-token>
   [Password Reset] This link expires in 30 minutes and can be used once.
   ```

   If `APP_URL` is not set, the URL defaults to `http://localhost:3000`. Open it
   on port `3000`, or set `APP_URL=http://localhost:3100` before starting the
   server to get the same port as the dev server.

5. Enter a new password twice, use the show/hide toggles, and submit.
6. Return to `/auth/login` and sign in with the new password. Role redirects are
   unchanged: admin → `/dashboard`, HR → `/employees`, employee → `/dashboard`.
7. Reopen the same reset link and submit again. It must report that the token is
   invalid or already used.

To restore seeded local passwords, delete `data/workpulse.db` and restart the
dev server. Defaults are `Admin@WorkPulse2024`, `Hr@WorkPulse2024`, and
`Employee@WorkPulse2024`.

### 3. Run the automated smoke test

In a second terminal, using the same `RESET_LOG_FILE`:

```powershell
$env:BASE_URL = "http://localhost:3100"
$env:RESET_LOG_FILE = "$env:TEMP\workpulse-dev.log"
npm run test:password-reset
```

The test creates a temporary employee account, verifies neutral responses,
reads each token from the server log, resets the password, confirms old sessions
and old passwords stop working, verifies the new password signs in with the
`employee` role, and rejects token reuse. All checks should pass.

### 4. Verify real email delivery

Resend example:

```powershell
$env:APP_URL = "http://localhost:3100"
$env:RESEND_API_KEY = "re_..."
$env:RESEND_FROM = "WorkPulse <no-reply@your-verified-domain.com>"
npm run dev -- -p 3100
```

SMTP example:

```powershell
$env:APP_URL = "http://localhost:3100"
$env:SMTP_HOST = "smtp.example.com"
$env:SMTP_PORT = "587"
$env:SMTP_SECURE = "false"
$env:SMTP_USER = "your-user"
$env:SMTP_PASS = "your-app-password"
$env:SMTP_FROM = "WorkPulse <no-reply@example.com>"
npm run dev -- -p 3100
```

Submit the forgot-password form. In development the link is still printed to
the terminal, and the email should arrive in the inbox. Check spam and the
server log for `[Password Reset] Could not deliver reset email` if it does not.

---

## Production deployment

1. Add `APP_URL`, `PASSWORD_RESET_EXPIRES_MINUTES` (optional), and either
   Resend or SMTP variables in **Vercel → Project → Settings → Environment
   Variables**.
2. Ensure `AUTH_SECRET`, `TURSO_DATABASE_URL`, and `TURSO_AUTH_TOKEN` are set,
   then redeploy.
3. The first request runs the auto-migration: it adds `password_changed_at` and
   creates `password_reset_tokens`. Existing sessions are signed out once.
4. Smoke-test the deployed login page and a real emailed reset link. The API
   response never includes a token in any environment.

Troubleshooting:

| Symptom | Fix |
| --- | --- |
| No link in the terminal | Confirm the dev server output is redirected to `RESET_LOG_FILE`, and enter an existing active email. Unknown addresses intentionally print nothing. |
| Reset link says invalid | The token was used, replaced by a newer request, expired, or the database row was removed. Request a new link. |
| Email not received | Verify the provider key/credentials, sender domain, spam folder, and server logs. Resend requires a verified `RESEND_FROM` in production. |
| User signed out unexpectedly | A password reset/change invalidates every older session by design. |
