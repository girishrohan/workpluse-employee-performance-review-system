#!/usr/bin/env node
/**
 * Quick end-to-end authorization smoke test.
 *
 * Start the app first (npm run dev), then run:
 *   node scripts/test-rbac.mjs
 *   BASE_URL=https://your-app.vercel.app node scripts/test-rbac.mjs
 *
 * Uses only the seeded demo accounts and one throwaway sign-up.
 */

const BASE_URL = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');
const DEMO = {
  admin: { email: 'admin@workpulse.local', password: 'Admin@WorkPulse2024' },
  hr: { email: 'hr@workpulse.local', password: 'Hr@WorkPulse2024' },
  employee: { email: 'employee@workpulse.local', password: 'Employee@WorkPulse2024' },
};

let passed = 0;
let failed = 0;

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${name}`);
  } else {
    failed += 1;
    console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

function cookieFrom(response) {
  const raw = response.headers.get('set-cookie') || '';
  const match = raw.match(/workpulse_session=([^;]+)/);
  return match ? `workpulse_session=${match[1]}` : '';
}

async function request(path, { method = 'GET', cookie, body, redirect = 'follow' } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers['content-type'] = 'application/json';
  return fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect,
  });
}

async function login(account) {
  const response = await request('/api/auth/login', { method: 'POST', body: account });
  const data = await response.json().catch(() => ({}));
  return { response, data, cookie: cookieFrom(response) };
}

async function main() {
  console.log(`WorkPulse RBAC smoke test → ${BASE_URL}\n`);

  console.log('Seeded accounts');
  const admin = await login(DEMO.admin);
  const adminBody = admin.data;
  check('admin signs in', admin.response.ok && adminBody.role === 'admin', JSON.stringify(adminBody));
  check('admin redirects to /dashboard', adminBody.redirectUrl === '/dashboard');
  check('admin receives session cookie', Boolean(admin.cookie));

  const hr = await login(DEMO.hr);
  const hrBody = hr.data;
  check('HR signs in', hr.response.ok && hrBody.role === 'hr', JSON.stringify(hrBody));
  check('HR redirects to /employees', hrBody.redirectUrl === '/employees');
  check('HR receives session cookie', Boolean(hr.cookie));

  const employee = await login(DEMO.employee);
  const employeeBody = employee.data;
  check('employee signs in', employee.response.ok && employeeBody.role === 'employee', JSON.stringify(employeeBody));
  check('employee redirects to /dashboard', employeeBody.redirectUrl === '/dashboard');
  check('employee receives session cookie', Boolean(employee.cookie));

  console.log('\nLogin error handling');
  const wrong = await login({ ...DEMO.employee, password: 'not-the-password' });
  check('wrong password → 401 INVALID_CREDENTIALS', wrong.response.status === 401 && wrong.data.code === 'INVALID_CREDENTIALS', JSON.stringify(wrong.data));
  const missing = await login({ email: 'nobody@example.com', password: 'Whatever123!' });
  check('missing account → 404 ACCOUNT_NOT_FOUND', missing.response.status === 404 && missing.data.code === 'ACCOUNT_NOT_FOUND', JSON.stringify(missing.data));

  console.log('\nAPI authorization');
  const anonymous = await request('/api/workspace?type=employees');
  check('anonymous workspace API → 401', anonymous.status === 401, `status ${anonymous.status}`);

  const employeeUsers = await request('/api/admin/users', { cookie: employee.cookie });
  check('employee admin-users API → 403', employeeUsers.status === 403, `status ${employeeUsers.status}`);
  const hrUsers = await request('/api/admin/users', { cookie: hr.cookie });
  check('HR admin-users API → 403', hrUsers.status === 403, `status ${hrUsers.status}`);
  const adminUsers = await request('/api/admin/users', { cookie: admin.cookie });
  check('admin admin-users API → 200', adminUsers.status === 200, `status ${adminUsers.status}`);

  const employeeWrite = await request('/api/workspace', {
    method: 'POST',
    cookie: employee.cookie,
    body: { action: 'create-employee', data: { employee_code: 'SHOULD-FAIL', full_name: 'Nope', department: 'QA' } },
  });
  check('employee cannot create employees → 403', employeeWrite.status === 403, `status ${employeeWrite.status}`);

  const hrSeed = await request('/api/workspace', {
    method: 'POST',
    cookie: hr.cookie,
    body: { action: 'seed' },
  });
  check('HR cannot restore sample data → 403', hrSeed.status === 403, `status ${hrSeed.status}`);

  const hrWriteReachable = await request('/api/workspace', {
    method: 'POST',
    cookie: hr.cookie,
    body: { action: 'not-a-real-action' },
  });
  check('HR write endpoint reachable (400, not 403)', hrWriteReachable.status === 400, `status ${hrWriteReachable.status}`);

  console.log('\nEmployee data scope');
  const scoped = await request('/api/workspace?type=employees', { cookie: employee.cookie });
  const scopedData = await scoped.json().catch(() => ({}));
  const employeeCodes = (scopedData.employees ?? []).map((row) => row.employee_code);
  check('employee directory request → 200', scoped.status === 200, `status ${scoped.status}`);
  check('employee sees own employee record', employeeCodes.includes('WP-DEMO-001'), employeeCodes.join(', '));
  check('employee cannot see other demo employees', !employeeCodes.includes('EMP001'), employeeCodes.join(', '));

  const employeeAssessments = await request('/api/workspace?type=assessments', { cookie: employee.cookie });
  const assessmentData = await employeeAssessments.json().catch(() => ({}));
  const leakedAssessment = (assessmentData.assessments ?? []).find(
    (row) => !employeeCodes.includes(String(row.employee_id))
  );
  check('employee assessments are scoped to their employee IDs', !leakedAssessment, JSON.stringify(leakedAssessment ?? null));

  const employeeSettingsWrite = await request('/api/settings', {
    method: 'PUT',
    cookie: employee.cookie,
    body: { workspaceName: 'Hacked', defaultCycleWeeks: 4, reminderLeadDays: 2, kpis: [{ id: 'a', name: 'Only', weight: 100 }] },
  });
  check('employee cannot change workspace settings → 403', employeeSettingsWrite.status === 403, `status ${employeeSettingsWrite.status}`);

  console.log('\nDirect URL guards');
  const anonDashboard = await request('/dashboard', { redirect: 'manual' });
  const anonLocation = anonDashboard.headers.get('location') || '';
  check('anonymous /dashboard → login with next', [307, 308].includes(anonDashboard.status) && anonLocation.includes('/auth/login') && anonLocation.includes('next='), `${anonDashboard.status} ${anonLocation}`);

  const employeeEmployeesPage = await request('/employees', { cookie: employee.cookie, redirect: 'manual' });
  const employeesLocation = employeeEmployeesPage.headers.get('location') || '';
  check('employee /employees → redirected away', [307, 308].includes(employeeEmployeesPage.status) && !employeesLocation.includes('/employees'), `${employeeEmployeesPage.status} ${employeesLocation}`);

  const employeeSettingsPage = await request('/settings', { cookie: employee.cookie, redirect: 'manual' });
  const settingsLocation = employeeSettingsPage.headers.get('location') || '';
  check('employee /settings → /profile', [307, 308].includes(employeeSettingsPage.status) && settingsLocation.includes('/profile'), `${employeeSettingsPage.status} ${settingsLocation}`);

  console.log('\nSign-up roles');
  const suffix = Date.now().toString(36);
  const newEmployeeEmail = `rbac-${suffix}@example.com`;
  const signup = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'RBAC Tester', email: newEmployeeEmail, password: 'TestPassword123!', role: 'employee' },
  });
  const signupData = await signup.json().catch(() => ({}));
  check('explicit employee sign-up → 201', signup.status === 201 && signupData.role === 'employee', JSON.stringify(signupData));
  check('employee sign-up returns role redirect', signupData.redirectUrl === '/dashboard', JSON.stringify(signupData));
  check('employee sign-up receives session cookie', Boolean(cookieFrom(signup)));

  const selfAdmin = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Sneaky Admin', email: `admin-${suffix}@example.com`, password: 'TestPassword123!', role: 'admin' },
  });
  const selfAdminData = await selfAdmin.json().catch(() => ({}));
  check('self-assigned admin rejected', selfAdmin.status === 409 && selfAdminData.code === 'ADMIN_ALREADY_EXISTS', JSON.stringify(selfAdminData));

  const selfHr = await request('/api/auth/register', {
    method: 'POST',
    body: { name: 'Sneaky HR', email: `hr-${suffix}@example.com`, password: 'TestPassword123!', role: 'hr' },
  });
  const selfHrData = await selfHr.json().catch(() => ({}));
  check('self-assigned HR rejected', selfHr.status === 400 && selfHrData.code === 'INVALID_ROLE', JSON.stringify(selfHrData));

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error('\nRBAC smoke test crashed:', error);
  process.exitCode = 1;
});
