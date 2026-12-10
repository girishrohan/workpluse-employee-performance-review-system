# WorkPulse — Database & Deployment Guide

WorkPulse uses **libSQL / Turso** through `@libsql/client` for persistence and
`bcryptjs` (pure JavaScript) for password hashing. The dependency graph contains
**no native SQLite addon and no install-time compilation step**, so Vercel builds
do not require Python or native build tools.

| Concern            | Before                         | After                          |
| ------------------ | ------------------------------ | ------------------------------ |
| Database driver    | Native SQLite addons           | `@libsql/client` (prebuilt)    |
| Password hashing   | Native bcrypt                  | `bcryptjs` (pure JS)           |
| Production storage | Local SQLite file (ephemeral)  | Turso hosted libSQL (durable)  |
| Install scripts    | Native rebuilds                | None                           |

---

## 1. Local setup

```bash
# 1. Install dependencies (no native compilation)
npm install

# 2. Configure environment
cp .env.example .env
# then edit .env and set a strong AUTH_SECRET:
#   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

# 3. Run the app
npm run dev
# open http://localhost:3000/auth/login
```

For local development you do **not** need Turso. If `TURSO_DATABASE_URL` is
empty, the app uses a file-backed libSQL database at `DATABASE_PATH`
(default `./data/workpulse.db`). Schema migration and the default admin account
are created automatically on first request.

Accounts auto-seeded on first run:

| Role     | Email                     | Password               |
| -------- | ------------------------- | ---------------------- |
| Admin    | `admin@workpulse.local`   | `Admin@WorkPulse2024`  |
| HR       | `hr@workpulse.local`      | `Hr@WorkPulse2024`     |
| Employee | `employee@workpulse.local`| `Employee@WorkPulse2024`|
| Manager  | `manager.engineering@workpulse.local` | `Manager@WorkPulse2024` |

One seeded manager exists per demo department (`manager.engineering@…`,
`manager.marketing@…`, `manager.sales@…`, `manager.hr@…`, `manager.product@…`,
`manager.finance@…`, `manager.customer-success@…`, `manager.operations@…`), all
using the same `Manager@WorkPulse2024` password. Each manager is linked to an
employee record, and the rest of their department reports to that record.

> Change these passwords before exposing the app publicly. To skip the
> HR/employee/manager demo accounts entirely, set `SEED_DEMO_ACCOUNTS=false`.

The sign-in screen no longer shows quick-fill demo buttons. Use the credentials
above directly when testing locally.

---

## 2. Create a Turso database (production)

```bash
# Install the Turso CLI: https://docs.turso.tech/cli/installation
turso auth login

# Create the database
turso db create workpulse

# Get the connection URL (starts with libsql://)
turso db show workpulse --url

# Create an auth token
turso db tokens create workpulse
```

Copy the URL and token — you will add them as Vercel environment variables.

---

## 3. Vercel environment variables

In **Vercel → Project → Settings → Environment Variables**, add:

| Name                              | Value                                   | Environments |
| --------------------------------- | --------------------------------------- | ------------ |
| `AUTH_SECRET`                     | 32+ char random string                  | Production, Preview, Development |
| `TURSO_DATABASE_URL`              | `libsql://<db>-<org>.turso.io`          | Production, Preview, Development |
| `TURSO_AUTH_TOKEN`                | token from `turso db tokens create`     | Production, Preview, Development |
| `APP_URL`                         | `https://<your-app>.vercel.app`         | Production, Preview |
| `PASSWORD_RESET_EXPIRES_MINUTES`  | `30` (optional; 15–30)                  | Production, Preview, Development |
| `RESEND_API_KEY`                  | Resend API key for reset emails         | Production, Preview |
| `RESEND_FROM`                     | Verified sender for Resend              | Production, Preview |
| `SMTP_HOST`                       | SMTP hostname (alternative to Resend)    | Production, Preview |
| `SMTP_PORT`                       | `587` (or `465` with implicit TLS)      | Production, Preview |
| `SMTP_SECURE`                     | `false` or `true`                       | Production, Preview |
| `SMTP_USER` / `SMTP_PASS`         | SMTP credentials/app password            | Production, Preview |
| `SMTP_FROM`                       | `WorkPulse <no-reply@your-domain.com>`  | Production, Preview |

`SMTP_PASSWORD` is also accepted as an alias for `SMTP_PASS`. If both Resend and
SMTP are configured, Resend is used. Password reset links use `APP_URL`, then
`NEXT_PUBLIC_URL`, then `VERCEL_URL`. Without a mailer, the exact link is printed
to the server console; the API response is always generic and never exposes the
raw token. See [`PASSWORD_RESET.md`](./PASSWORD_RESET.md) for setup and test steps.

Notes:

- `AUTH_SECRET` is required (used by `iron-session` and JWT middleware). If it
  is missing, login will fail.
- In production the app **requires** `TURSO_DATABASE_URL`; it throws a clear
  error instead of silently writing to an ephemeral filesystem.
- Never commit real values. `.env*` files are git-ignored (`.env.example` is the
  template).

---

## 4. Deploy

```bash
# Commit the migration
git add package.json package-lock.json lib app components next.config.ts .env.example DEPLOYMENT.md
git commit -m "Migrate database layer to Turso/libSQL; replace bcrypt with bcryptjs"
git push
```

Vercel detects the `nextjs` framework (see `vercel.json`) and runs:

```
npm install   # no native compilation
next build    # already verified to compile cleanly
```

The first request after deploy auto-creates the schema and seeds the admin user
in your Turso database.

### Optional: seed demo data

Sign in as the admin, then call the seed endpoint once:

```bash
curl -X POST https://<your-app>.vercel.app/api/admin/seed \
  -H "Cookie: workpulse_session=<session-cookie>"
```

Or simply create employees / cycles / assessments from the UI.

---

## 5. How the data layer works

`lib/db/client.ts` exposes a small `DbAdapter` with the same
`get` / `all` / `run` / `exec` methods the app already used, backed by
`@libsql/client`. libSQL speaks the SQLite dialect, so existing SQL is
unchanged. `getDb()` is a cached singleton that:

1. connects to `TURSO_DATABASE_URL` (prod) or `file:...` (local),
2. runs `CREATE TABLE IF NOT EXISTS` migrations (including `workspace_settings`),
3. auto-seeds the admin plus the HR/employee demo accounts.

All API routes import the shared `getDb()` — there is no per-route native
SQLite connection anymore.

---

## 6. Roles, routes and API authorization

Authorization is enforced in three layers:

1. `proxy.ts` (Next.js 16's replacement for deprecated `middleware.ts`) performs
   a fast cookie/JWT check and role-based redirects.
2. `lib/auth/dal.ts` reloads the user from the database on every server render,
   so deactivated accounts and role changes take effect immediately.
3. Every protected Route Handler calls `requireApiUser(...)` from
   `lib/auth/api-guard.ts` and returns JSON `401` / `403`.

| Role | Pages | Data / actions |
| ---- | ----- | -------------- |
| Admin | `/dashboard`, `/cycles`, `/assessments`, `/profile`, `/settings` | Full workspace; users/roles/activation; settings; restore sample data |
| HR | `/dashboard`, `/employees`, `/cycles`, `/assessments`, `/profile`, `/settings` | Manage employees, cycles, assessments, feedback and workspace settings; **no** user/role or seed APIs |
| Manager | `/dashboard`, `/employees`, `/tasks`, `/cycles`, `/assessments`, `/profile`, `/settings` | Department-scoped directory, manager summary and department task assignment (manager ↔ employee only) |
| Employee | `/dashboard`, `/tasks`, `/cycles`, `/assessments`, `/profile` | Read own linked employee record, own review cycles and own assessments/feedback; view and update tasks assigned to them; no people directory, settings, user management or mutations |

Direct URL access is blocked: `/employees` and `/settings` redirect non-HR /
non-admin users, and the corresponding APIs return `403`. Employees who open
`/settings` are sent to `/profile`, where they can update their name and
password through `/api/auth/profile` and `/api/auth/password`.

Department tasks are deliberately limited to `manager` and `employee`: admin
and HR are redirected away from `/tasks` and receive `403` from every
`/api/tasks*` route. See [`docs/TASKS_MODULE.md`](docs/TASKS_MODULE.md) for the
task schema, email behavior and API.

Employee scoping comes from `users.employee_code` plus
`employees.manager_employee_id`. Admin/HR are workspace-wide; employees see
their own record and direct reports only. Admin can link a new account to an
employee record from **Settings → Users and roles**.

After sign-in, role-based redirects are:

| Role | Destination |
| ---- | ----------- |
| Admin | `/dashboard` |
| HR | `/employees` |
| Employee | `/dashboard` |

### Sign-up ("Start your workspace")

The form now asks for an explicit account type:

- **Team member** — default; creates an `employee` account and redirects to
  `/dashboard`.
- **Workspace owner** — only allowed when no administrator exists. With the
  seeded admin present it returns `409 ADMIN_ALREADY_EXISTS`.
- HR partners cannot self-register; `role: "hr"` returns `400 INVALID_ROLE`.
  An administrator creates/changes HR accounts in **Settings → Users and
  roles**.

For a true first-run bootstrap, set `SEED_DEFAULT_ADMIN=false` (and usually
`SEED_DEMO_ACCOUNTS=false`) before the first request, then use the Workspace
owner option.

The API returns `{ role, redirectUrl }`; the client routes from the
server-confirmed role and never assumes every sign-up is an admin.

The login API returns `{ error, code }` and `/auth/login` renders precise
notifications for `INVALID_CREDENTIALS`, `ACCOUNT_NOT_FOUND`,
`ACCOUNT_INACTIVE`, `ACCOUNT_NOT_CONFIGURED`, `DATABASE_UNAVAILABLE`,
`AUTH_SERVICE_ERROR`, `SESSION_ERROR`, `FORBIDDEN` and `MISSING_FIELDS`.

### Quick authorization test

With the app running:

```bash
npm run test:rbac
# or against a deployment:
BASE_URL=https://your-app.vercel.app npm run test:rbac
```

It verifies the three seeded logins, precise login errors, anonymous/employee
API denials, admin-only user management, HR write access, employee data scope,
direct-URL redirects, and explicit sign-up roles.

---

## 7. Troubleshooting

| Symptom | Fix |
| ------- | --- |
| `TURSO_DATABASE_URL is not configured` | Add the env vars in Vercel and redeploy. |
| Login returns 500 | Ensure `AUTH_SECRET` is set and the same across environments. |
| `LibsqlError: ... 401` | Regenerate the Turso token and update `TURSO_AUTH_TOKEN`. |
| Build still mentions a native SQLite driver | Delete `node_modules` and `package-lock.json`, then run `npm install` and commit the fresh lockfile. |

No native SQLite diagnostic scripts remain in the repository. Use the
`@libsql/client`-based helpers in `lib/db/client.ts` and `npm run test:rbac`
for verification.
