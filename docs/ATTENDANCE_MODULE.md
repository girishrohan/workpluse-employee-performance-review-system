# Attendance, Leave & Face-Cam Verification

WorkPulse now ships a complete attendance and leave module with strict
role-based access control. This document covers the data model, API contract,
permissions, face-verification flow, and a step-by-step local test script.

---

## 1. What was added

| Area | Location |
| --- | --- |
| Attendance + leave tables | `lib/db/client.ts` (`autoMigrateSchema`, `ensureAttendanceSampleData`) |
| Role helpers | `lib/auth/roles.ts` (`canMarkAttendance`, `canApplyLeave`, `canReviewLeave`, `canViewOrgAttendance`) |
| Shared types | `lib/attendance/types.ts` |
| Calendar/date helpers | `lib/attendance/time.ts` |
| Server logic | `lib/attendance/service.ts` |
| Error handling | `lib/attendance/http.ts` |
| APIs | `app/api/attendance/*`, `app/api/leaves/*` |
| Page | `app/(workspace)/attendance/page.tsx` |
| Components | `components/attendance/*` |
| Face model | `public/models/blaze_face_short_range.tflite` |
| MediaPipe runtime | `public/mediapipe/wasm/*` |
| Styles | `app/globals.css` → "ATTENDANCE, FACE CHECK-IN, CALENDAR AND LEAVE" |
| Tests | `scripts/test-rbac.mjs` (attendance/leave section) |

Nothing in the existing performance-review flows changed. The module reuses the
same `requireApiUser` / `requirePageRole` guards, `getDb()` libSQL adapter, SWR
fetching, and workspace shell.

---

## 2. Role permissions

| Capability | Admin | HR | Employee |
| --- | :---: | :---: | :---: |
| Face-cam check-in (self) | ❌ | ✅ | ✅ |
| Personal attendance calendar | ❌ (tracker instead) | ✅ | ✅ |
| Apply for leave | ❌ | ✅ | ✅ |
| Review / approve / reject leave | ✅ | ❌ | ❌ |
| Organization-wide attendance tracker | ✅ | ❌ | ❌ |

Rules are enforced in three places, not just the UI:

1. The page (`requirePageRole`) redirects unauthorized roles.
2. Every route handler calls `requireApiUser([...])` and returns `401`/`403`.
3. Service functions resolve the caller's own identity from the session, so a
   request can never read or write another person's records by changing IDs.
   Leave review is the only cross-person write, and it is admin-only.

Administrators see the tracker at `/attendance`; HR partners and employees see
the personal check-in, calendar, balances and leave form.

---

## 3. Data model

Both tables are created automatically by `autoMigrateSchema`. They are additive
and Vercel/libSQL-safe (plain SQLite dialect, no native modules).

### `attendance`

| Column | Type | Notes |
| --- | --- | --- |
| `attendance_id` | TEXT PK | UUID |
| `user_id` | TEXT | Session user; unique together with `work_date` |
| `employee_id` | TEXT | Nullable for accounts without an employee record (HR) |
| `employee_code`, `employee_name`, `department` | TEXT | Snapshot so history survives roster edits |
| `work_date` | TEXT | Office calendar day, `YYYY-MM-DD` |
| `check_in_at` | TEXT | `YYYY-MM-DDTHH:mm:00` (office wall clock) |
| `check_in_time` | TEXT | `HH:mm` |
| `status` | TEXT | `Present`, `Late`, `Absent`, `On Leave` |
| `verification_method` | TEXT | `face-cam` |
| `face_confidence` | REAL | Detection score from MediaPipe |
| `created_at` | TEXT | Defaults to `CURRENT_TIMESTAMP` |

Indexes: `work_date`, `employee_id`, `(user_id, work_date)`.

### `leave_requests`

| Column | Type | Notes |
| --- | --- | --- |
| `leave_id` | TEXT PK | UUID |
| `user_id` | TEXT | Applicant |
| `employee_id`, `employee_code`, `employee_name`, `department` | TEXT | Snapshot |
| `leave_type` | TEXT | `Annual`, `Sick`, `Casual`, `Unpaid`, `Parental`, `Bereavement` |
| `start_date`, `end_date` | TEXT | Inclusive `YYYY-MM-DD` |
| `days` | INTEGER | Working days (Mon–Fri) in the range |
| `reason` | TEXT | 5–500 characters |
| `status` | TEXT | `Pending`, `Approved`, `Rejected`, `Cancelled` |
| `reviewed_by`, `reviewed_by_name`, `reviewer_note`, `reviewed_at` | TEXT | Admin review audit |
| `created_at`, `updated_at` | TEXT | Timestamps |

Indexes: `status`, `user_id`, `(start_date, end_date)`.

### Demo data

`ensureAttendanceSampleData` runs once when the attendance table is empty:

- 14 weekdays of check-ins for a spotlight roster (the canonical employee
  account is pinned first, so its personal calendar is populated).
- 14 weekdays of history for the canonical HR account (HR has no employee row).
- A full organization snapshot for the current day so the admin tracker shows
  realistic Present / Late / Absent / On Leave counts.
- Three leave requests: two pending and one approved that covers today.

The sample data is deterministic and is never re-seeded once attendance exists.

---

## 4. Business rules

- **Office clock.** The server decides the date/time using `WORKSPACE_TIMEZONE`
  (default `Asia/Kolkata`, falling back to `TZ`). The browser never controls
  which day a check-in belongs to.
- **Late cutoff.** `ATTENDANCE_LATE_AFTER` (default `09:15`, 24h `HH:mm`).
  Check-ins after the cutoff are stored as `Late`.
- **One check-in per day.** `UNIQUE (user_id, work_date)`. A repeat call returns
  the existing record with `alreadyMarked: true` (HTTP 200), never a duplicate.
- **Approved leave blocks check-in.** If the user has approved leave covering
  today, the API returns `409 ON_APPROVED_LEAVE`.
- **Face required.** The route rejects `faceVerified !== true` with
  `400 FACE_NOT_VERIFIED`. Face detection is a liveness gesture; authorization
  still comes from the signed session cookie.
- **Working days.** Leave `days` excludes Saturday and Sunday. A range with only
  weekends is rejected (`NO_WORKING_DAYS`).
- **Overlap and balance checks.** A new request cannot overlap an existing
  `Pending`/`Approved` request, cannot start in the past, is capped at 45 working
  days, and cannot exceed the yearly allowance for paid types:
  Annual 18, Sick 10, Casual 6, Bereavement 5. `Unpaid` and `Parental` are
  unlimited in this build.
- **Calendar statuses.** Attendance wins over leave; otherwise approved leave is
  shown as *On leave*, pending leave as *Requested*, past weekdays with no record
  as *Absent*, and future days stay neutral. Today without a record shows
  *Not marked*.

---

## 5. API reference

All endpoints require a signed-in session cookie. Unauthorized requests receive
JSON `{ "error": "...", "code": "..." }` with `401`/`403`.

### `POST /api/attendance/check-in`

Roles: `employee`, `hr`, `manager`.

```json
{ "faceVerified": true, "confidence": 0.94 }
```

`200` response:

```json
{
  "alreadyMarked": false,
  "record": {
    "id": "…",
    "employeeName": "Evan Brooks",
    "workDate": "2026-12-01",
    "checkInTime": "08:47",
    "status": "Present",
    "verificationMethod": "face-cam"
  },
  "timezone": "Asia/Kolkata",
  "lateAfter": "09:15",
  "message": "Checked in at 08:47 — present."
}
```

Errors: `400 FACE_NOT_VERIFIED`, `409 ON_APPROVED_LEAVE`, `403` for admin.

### `GET /api/attendance/my-records?month=YYYY-MM`

Roles: `employee`, `hr`, `manager`.

Returns `{ month, timezone, lateAfter, workDate, todayRecord, records, leaves,
balances, summary }`. `summary` contains `present`, `late`, `absent`, `onLeave`,
`notMarked`, `total`, `rate`.

### `GET /api/attendance/admin-summary?date=&department=&status=`

Role: `admin`.

Returns `{ date, timezone, lateAfter, counts, departments, roster, leaves,
leaveSummary }`. Counts are computed after the department filter; the `status`
filter only narrows the returned roster.

### `GET /api/leaves?status=`

Roles: all. Admins receive the organization queue (max 200, pending first).
HR/employees/managers receive only their own requests. Also returns yearly balances.

### `POST /api/leaves/apply`

Roles: `employee`, `hr`, `manager`.

```json
{
  "leaveType": "Annual",
  "startDate": "2026-12-15",
  "endDate": "2026-12-16",
  "reason": "Family celebration out of town."
}
```

`201` returns `{ leave, message }` with `status: "Pending"`. Validation errors
use `400`/`409` and a specific `code`.

### `PATCH /api/leaves/review`

Role: `admin`.

```json
{ "leaveId": "…", "status": "Rejected", "note": "Team coverage is too thin that week." }
```

`status` must be `Approved` or `Rejected`; a rejection requires a note of at
least 3 characters. Already-reviewed requests return `409 ALREADY_REVIEWED`.

---

## 6. Face-cam flow

1. The employee presses **Start face check-in**. The browser requests camera
   permission (`getUserMedia`, front camera) and shows a circular preview.
2. `@mediapipe/tasks-vision` loads from `public/mediapipe/wasm` and the BlazeFace
   short-range model from `public/models/blaze_face_short_range.tflite`.
3. `detectForVideo` runs on the local video stream. No frames are uploaded.
4. When exactly one face is present, a green progress ring fills over 2.4
   seconds. Moving out of frame pauses and decays the ring.
5. At 100% the camera stops, a green tick animates, and the client calls
   `POST /api/attendance/check-in` with `{ faceVerified: true, confidence }`.
6. The server resolves the session identity, applies the office date and late
   cutoff, rejects duplicates/approved leave, inserts the row, and returns it.
7. The UI swaps to the verified state and revalidates the calendar.

The MediaPipe runtime is served locally (≈30 MB under `public/mediapipe/wasm`),
so the demo works offline. It is copied from
`node_modules/@mediapipe/tasks-vision/wasm`; re-copy it after upgrading the
package:

```powershell
Copy-Item node_modules/@mediapipe/tasks-vision/wasm public/mediapipe/wasm -Recurse -Force
```

---

## 7. Local setup

```powershell
npm install
npm run dev
```

Open `http://localhost:3000` (or whichever port your dev server prints).

Seeded accounts:

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@workpulse.local` | `Admin@WorkPulse2024` |
| HR | `hr@workpulse.local` | `Hr@WorkPulse2024` |
| Employee | `employee@workpulse.local` | `Employee@WorkPulse2024` |

Camera access requires `localhost` or HTTPS. `http://localhost:3000` is treated
as a secure context by Chrome, Edge, Firefox and Safari.

Optional environment overrides (`.env.local`):

```bash
WORKSPACE_TIMEZONE=Asia/Kolkata
ATTENDANCE_LATE_AFTER=09:15
```

---

## 8. Step-by-step manual test

### A. Employee — face check-in and calendar

1. Sign in as `employee@workpulse.local`.
2. Open **Attendance** in the sidebar.
3. Confirm the page shows today's date, office timezone and the late cutoff.
4. If the demo has already checked in today, the card shows the green tick and
   the check-in time. Otherwise press **Start face check-in**.
5. Allow camera access, keep one face in the circle, and hold still. The ring
   should fill green; a tick appears and the request completes.
6. Press **Refresh**. Today's status pill becomes *Present* (or *Late* after the
   cutoff), and today's cell in the calendar is green/amber with the time.
7. Use the calendar arrows to move to the previous month; seeded history shows
   present, late and absent days.
8. In **Apply for leave**, pick a future weekday, choose a type, enter a reason,
   and submit. The request appears in **Leave history** as *Pending*, and the
   balance's pending count increases.
9. Submit an overlapping range and confirm the API returns a clear "already
   covered" message. Submit a weekend-only range and confirm the working-day
   validation blocks it.

### B. HR — personal attendance and leave

1. Sign in as `hr@workpulse.local` and open **Attendance**.
2. The same personal view is available: face check-in, calendar, balances and
   leave form. HR cannot open the admin tracker.
3. Call the admin endpoint directly (for example through the browser console):
   `fetch('/api/attendance/admin-summary').then(r => r.status)` → `403`.

### C. Admin — organization tracker and review

1. Sign in as `admin@workpulse.local` and open **Attendance**.
2. Confirm the four metric cards (Present, Late, Absent, On leave) and the daily
   roster populated from the demo data.
3. Change the date, department and status filters; the roster and counts update.
   Search by name or employee ID, and page through the roster 25 people at a time.
4. In **Review requests**, open the **Pending** tab.
5. Approve a request. A success notice appears, the row status becomes
   *Approved*, and the pending count decreases.
6. Reject another request. The dialog requires a note; submit it and confirm the
   status and reviewer note.
7. Confirm there is no check-in card and no leave form anywhere for the admin.
8. From the browser console, call
   `fetch('/api/leaves/apply', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ leaveType: 'Annual', startDate: '2030-01-07', endDate: '2030-01-08', reason: 'Admin should not apply.' }) }).then(r => r.status)`
   → `403`.

### D. Duplicate and unauthorized checks

1. As the employee, run the check-in twice in a row. The second call returns
   `200` with `alreadyMarked: true` and the same record.
2. Sign out and request `/api/attendance/my-records` → `401`.
3. As the employee, request `/api/attendance/admin-summary` → `403`.

---

## 9. Automated tests

With the dev server running:

```powershell
$env:BASE_URL="http://localhost:3000"; npm run test:rbac
```

The suite now covers:

- anonymous attendance API → `401`
- admin check-in → `403`
- check-in without face verification → `400 FACE_NOT_VERIFIED`
- employee/HR personal records → `200`
- employee/HR org tracker → `403`
- admin tracker → `200` with counts and roster
- admin leave application → `403`
- employee leave application → `201` (or `409` on a repeat run)
- HR leave review → `403`
- admin review route reachable → `404` for an unknown id
- anonymous `/attendance` → login redirect; employee/admin `/attendance` → `200`

Expected result on a clean run: **50 passed, 0 failed**.

Also run:

```powershell
npx tsc --noEmit
npx eslint "components/attendance" "app/api/attendance" "app/api/leaves" "lib/attendance"
npm run build
```

---

## 10. Troubleshooting

| Symptom | Fix |
| --- | --- |
| "Camera access was blocked" | Allow camera permission for the site; use `localhost` or HTTPS. |
| "No camera was found" | Connect a webcam and retry; some Windows privacy settings disable camera access for desktop apps. |
| Camera opens but the ring never fills | Improve lighting, keep one face in frame, and stay 40–70 cm from the lens. The first load also downloads the 230 KB model and the MediaPipe runtime. |
| "Setting up the camera…" never finishes | After 20 seconds the card switches to a retry state with a permission hint. Allow camera access (or open the app directly instead of inside an embedded preview) and press **Try again**. |
| `404` for the model or wasm | Confirm `public/models/blaze_face_short_range.tflite` and `public/mediapipe/wasm/` exist and are served from the app root. |
| Check-in says "You are on approved leave today" | An approved leave covers today; use another demo account or adjust the leave dates in the database. |
| Dates or late status look off | Set `WORKSPACE_TIMEZONE` to your office timezone and restart the server. |
| Attendance empty after a fresh deploy | Vercel's filesystem is ephemeral; connect `TURSO_DATABASE_URL`/`TURSO_AUTH_TOKEN` for durable storage. The bundled DB seeds `/tmp` on first boot. |

---

## 11. Vercel notes

- No native compilation is added; everything uses the existing libSQL adapter.
- The model and MediaPipe runtime are static files under `public/`, served by
  the CDN. No extra build step is required.
- Set `WORKSPACE_TIMEZONE` (and optionally `ATTENDANCE_LATE_AFTER`) in the Vercel
  project environment variables.
- Use Turso for durable attendance/leave data; `/tmp` is per-instance and is
  reset on cold starts.
