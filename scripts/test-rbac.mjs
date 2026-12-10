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
  manager: { email: 'manager.engineering@workpulse.local', password: 'Manager@WorkPulse2024' },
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

  const manager = await login(DEMO.manager);
  const managerBody = manager.data;
  check('manager signs in', manager.response.ok && managerBody.role === 'manager', JSON.stringify(managerBody));
  check('manager redirects to /dashboard', managerBody.redirectUrl === '/dashboard');
  check('manager receives session cookie', Boolean(manager.cookie));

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

  const managerUsers = await request('/api/admin/users', { cookie: manager.cookie });
  check('manager admin-users API → 403', managerUsers.status === 403, `status ${managerUsers.status}`);

  const managerSummary = await request('/api/manager/summary', { cookie: manager.cookie });
  const managerSummaryData = await managerSummary.json().catch(() => ({}));
  check('manager department summary → 200', managerSummary.status === 200, `status ${managerSummary.status}`);
  check(
    'manager summary is scoped to their department',
    managerSummaryData.department === 'Engineering' && Boolean(managerSummaryData.headcount),
    JSON.stringify(managerSummaryData).slice(0, 200)
  );

  const adminSummary = await request('/api/manager/summary', { cookie: admin.cookie });
  check('admin cannot read manager summary → 403', adminSummary.status === 403, `status ${adminSummary.status}`);

  const employeeWrite = await request('/api/workspace', {
    method: 'POST',
    cookie: employee.cookie,
    body: { action: 'create-employee', data: { employee_code: 'SHOULD-FAIL', full_name: 'Nope', department: 'QA' } },
  });
  check('employee cannot create employees → 403', employeeWrite.status === 403, `status ${employeeWrite.status}`);

  const managerWrite = await request('/api/workspace', {
    method: 'POST',
    cookie: manager.cookie,
    body: { action: 'create-employee', data: { employee_code: 'SHOULD-FAIL', full_name: 'Nope', department: 'QA' } },
  });
  check('manager cannot create employees → 403', managerWrite.status === 403, `status ${managerWrite.status}`);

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

  const managerScoped = await request('/api/workspace?type=employees', { cookie: manager.cookie });
  const managerScopedData = await managerScoped.json().catch(() => ({}));
  const managerCodes = (managerScopedData.employees ?? []).map((row) => row.employee_code);

  const adminDirectory = await request('/api/workspace?type=employees', { cookie: admin.cookie });
  const adminDirectoryData = await adminDirectory.json().catch(() => ({}));
  const allEmployees = adminDirectoryData.employees ?? [];
  const otherDepartmentEmployee = allEmployees.find(
    (row) => row.department && row.department !== 'Engineering'
  );

  check('manager directory request → 200', managerScoped.status === 200, `status ${managerScoped.status}`);
  check('manager sees their own department record', managerCodes.includes('WP-MGR-001'), managerCodes.join(', ').slice(0, 200));
  check(
    'manager directory contains only Engineering employees',
    (managerScopedData.employees ?? []).every((row) => row.department === 'Engineering'),
    JSON.stringify((managerScopedData.employees ?? []).find((row) => row.department !== 'Engineering') ?? null)
  );
  check(
    'manager cannot see another department',
    !otherDepartmentEmployee || !managerCodes.includes(otherDepartmentEmployee.employee_code),
    otherDepartmentEmployee ? `${otherDepartmentEmployee.employee_code} (${otherDepartmentEmployee.department})` : 'no other department seeded'
  );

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

  const managerEmployeesPage = await request('/employees', { cookie: manager.cookie, redirect: 'manual' });
  check('manager /employees → 200 department directory', managerEmployeesPage.status === 200, `status ${managerEmployeesPage.status}`);

  const employeeSettingsPage = await request('/settings', { cookie: employee.cookie, redirect: 'manual' });
  const settingsLocation = employeeSettingsPage.headers.get('location') || '';
  check('employee /settings → 200 account settings', employeeSettingsPage.status === 200 && !settingsLocation, `${employeeSettingsPage.status} ${settingsLocation}`);

  console.log('\nAttendance & leave authorization');
  const anonAttendance = await request('/api/attendance/my-records');
  check('anonymous attendance API → 401', anonAttendance.status === 401, `status ${anonAttendance.status}`);

  const adminCheckIn = await request('/api/attendance/check-in', {
    method: 'POST',
    cookie: admin.cookie,
    body: { faceVerified: true, confidence: 0.95 },
  });
  check('admin cannot face check-in → 403', adminCheckIn.status === 403, `status ${adminCheckIn.status}`);

  const noFaceCheckIn = await request('/api/attendance/check-in', {
    method: 'POST',
    cookie: employee.cookie,
    body: { faceVerified: false },
  });
  const noFaceBody = await noFaceCheckIn.json().catch(() => ({}));
  check(
    'check-in without face verification → 400 FACE_NOT_VERIFIED',
    noFaceCheckIn.status === 400 && noFaceBody.code === 'FACE_NOT_VERIFIED',
    `${noFaceCheckIn.status} ${JSON.stringify(noFaceBody)}`
  );

  const employeeCheckIn = await request('/api/attendance/check-in', {
    method: 'POST',
    cookie: employee.cookie,
    body: { faceVerified: true, confidence: 0.94 },
  });
  check(
    'employee face check-in accepted (200) or already marked (200)',
    employeeCheckIn.status === 200,
    `status ${employeeCheckIn.status}`
  );

  const employeeRecords = await request('/api/attendance/my-records', { cookie: employee.cookie });
  const employeeRecordData = await employeeRecords.json().catch(() => ({}));
  check('employee personal records → 200', employeeRecords.status === 200, `status ${employeeRecords.status}`);
  check(
    'personal records include the calendar payload',
    Array.isArray(employeeRecordData.records) && Array.isArray(employeeRecordData.balances),
    JSON.stringify(employeeRecordData).slice(0, 160)
  );

  const hrRecords = await request('/api/attendance/my-records', { cookie: hr.cookie });
  check('HR personal records → 200', hrRecords.status === 200, `status ${hrRecords.status}`);

  const managerRecords = await request('/api/attendance/my-records', { cookie: manager.cookie });
  check('manager personal records → 200', managerRecords.status === 200, `status ${managerRecords.status}`);

  const employeeTracker = await request('/api/attendance/admin-summary', { cookie: employee.cookie });
  check('employee cannot read org tracker → 403', employeeTracker.status === 403, `status ${employeeTracker.status}`);

  const hrTracker = await request('/api/attendance/admin-summary', { cookie: hr.cookie });
  check('HR cannot read org tracker → 403', hrTracker.status === 403, `status ${hrTracker.status}`);

  const managerTracker = await request('/api/attendance/admin-summary', { cookie: manager.cookie });
  check('manager cannot read org tracker → 403', managerTracker.status === 403, `status ${managerTracker.status}`);

  const adminTracker = await request('/api/attendance/admin-summary', { cookie: admin.cookie });
  const trackerData = await adminTracker.json().catch(() => ({}));
  check('admin org tracker → 200', adminTracker.status === 200, `status ${adminTracker.status}`);
  check(
    'tracker includes counts and roster',
    Boolean(trackerData.counts) && Array.isArray(trackerData.roster),
    JSON.stringify(trackerData).slice(0, 160)
  );

  const adminApply = await request('/api/leaves/apply', {
    method: 'POST',
    cookie: admin.cookie,
    body: { leaveType: 'Annual', startDate: '2030-01-07', endDate: '2030-01-08', reason: 'Admin should not apply.' },
  });
  check('admin cannot apply for leave → 403', adminApply.status === 403, `status ${adminApply.status}`);

  const future = new Date();
  future.setUTCDate(future.getUTCDate() + 150);
  while (future.getUTCDay() === 0 || future.getUTCDay() === 6) {
    future.setUTCDate(future.getUTCDate() + 1);
  }
  const futureDate = future.toISOString().slice(0, 10);

  const employeeApply = await request('/api/leaves/apply', {
    method: 'POST',
    cookie: employee.cookie,
    body: {
      leaveType: 'Casual',
      startDate: futureDate,
      endDate: futureDate,
      reason: 'RBAC smoke test leave request.',
    },
  });
  const employeeApplyData = await employeeApply.json().catch(() => ({}));
  check(
    'employee leave application accepted or already overlapping → 201/409',
    [201, 409].includes(employeeApply.status),
    `${employeeApply.status} ${JSON.stringify(employeeApplyData)}`
  );
  if (employeeApply.status === 201) {
    check(
      'new leave request starts as Pending',
      employeeApplyData.leave?.status === 'Pending',
      JSON.stringify(employeeApplyData.leave ?? {})
    );
  }

  const hrReview = await request('/api/leaves/review', {
    method: 'PATCH',
    cookie: hr.cookie,
    body: { leaveId: 'not-a-real-leave', status: 'Approved' },
  });
  check('HR cannot review leave → 403', hrReview.status === 403, `status ${hrReview.status}`);

  const managerReview = await request('/api/leaves/review', {
    method: 'PATCH',
    cookie: manager.cookie,
    body: { leaveId: 'not-a-real-leave', status: 'Approved' },
  });
  check('manager cannot review leave → 403', managerReview.status === 403, `status ${managerReview.status}`);

  const adminReview = await request('/api/leaves/review', {
    method: 'PATCH',
    cookie: admin.cookie,
    body: { leaveId: 'not-a-real-leave', status: 'Approved' },
  });
  check('admin review route reachable (404 for unknown id)', adminReview.status === 404, `status ${adminReview.status}`);

  const anonAttendancePage = await request('/attendance', { redirect: 'manual' });
  const attendanceLocation = anonAttendancePage.headers.get('location') || '';
  check(
    'anonymous /attendance → login redirect',
    [307, 308].includes(anonAttendancePage.status) && attendanceLocation.includes('/auth/login'),
    `${anonAttendancePage.status} ${attendanceLocation}`
  );

  const employeeAttendancePage = await request('/attendance', { cookie: employee.cookie, redirect: 'manual' });
  check('employee /attendance → 200', employeeAttendancePage.status === 200, `status ${employeeAttendancePage.status}`);

  const adminAttendancePage = await request('/attendance', { cookie: admin.cookie, redirect: 'manual' });
  check('admin /attendance → 200', adminAttendancePage.status === 200, `status ${adminAttendancePage.status}`);

  console.log('\nDepartment tasks');
  const anonTasksPage = await request('/tasks', { redirect: 'manual' });
  const tasksLocation = anonTasksPage.headers.get('location') || '';
  check(
    'anonymous /tasks → login redirect',
    [307, 308].includes(anonTasksPage.status) && tasksLocation.includes('/auth/login'),
    `${anonTasksPage.status} ${tasksLocation}`
  );

  const adminTasksPage = await request('/tasks', { cookie: admin.cookie, redirect: 'manual' });
  const adminTasksLocation = adminTasksPage.headers.get('location') || '';
  check(
    'admin /tasks → redirected away (module excluded)',
    [307, 308].includes(adminTasksPage.status) && !adminTasksLocation.includes('/tasks'),
    `${adminTasksPage.status} ${adminTasksLocation}`
  );

  const hrTasksPage = await request('/tasks', { cookie: hr.cookie, redirect: 'manual' });
  const hrTasksLocation = hrTasksPage.headers.get('location') || '';
  check(
    'HR /tasks → redirected away (module excluded)',
    [307, 308].includes(hrTasksPage.status) && !hrTasksLocation.includes('/tasks'),
    `${hrTasksPage.status} ${hrTasksLocation}`
  );

  const adminTasksList = await request('/api/tasks', { cookie: admin.cookie });
  check('admin tasks API → 403', adminTasksList.status === 403, `status ${adminTasksList.status}`);
  const hrTasksList = await request('/api/tasks', { cookie: hr.cookie });
  check('HR tasks API → 403', hrTasksList.status === 403, `status ${hrTasksList.status}`);

  const adminTaskCreate = await request('/api/tasks', {
    method: 'POST',
    cookie: admin.cookie,
    body: { title: 'Admin should not assign', due_date: '2030-01-01', assigned_to_user_id: 'x' },
  });
  check('admin cannot assign tasks → 403', adminTaskCreate.status === 403, `status ${adminTaskCreate.status}`);

  const hrTaskCreate = await request('/api/tasks', {
    method: 'POST',
    cookie: hr.cookie,
    body: { title: 'HR should not assign', due_date: '2030-01-01', assigned_to_user_id: 'x' },
  });
  check('HR cannot assign tasks → 403', hrTaskCreate.status === 403, `status ${hrTaskCreate.status}`);

  const assignees = await request('/api/tasks/assignees', { cookie: manager.cookie });
  const assigneesData = await assignees.json().catch(() => ({}));
  check('manager assignee list → 200', assignees.status === 200, `status ${assignees.status}`);
  check(
    'assignee list is scoped to the manager department',
    assigneesData.department === 'Engineering' && Array.isArray(assigneesData.assignees),
    JSON.stringify(assigneesData).slice(0, 200)
  );
  const engineeringAssignee = (assigneesData.assignees ?? []).find(
    (row) => row.email === DEMO.employee.email
  );
  check('department employee appears in assignee list', Boolean(engineeringAssignee), JSON.stringify(assigneesData.assignees ?? []).slice(0, 200));

  const adminAssignees = await request('/api/tasks/assignees', { cookie: admin.cookie });
  check('admin assignee list → 403', adminAssignees.status === 403, `status ${adminAssignees.status}`);

  const dueDate = new Date();
  dueDate.setUTCDate(dueDate.getUTCDate() + 14);
  const taskDueDate = dueDate.toISOString().slice(0, 10);

  const taskCreate = await request('/api/tasks', {
    method: 'POST',
    cookie: manager.cookie,
    body: {
      title: 'RBAC smoke test task',
      description: 'Created by scripts/test-rbac.mjs and removed at the end of the run.',
      assigned_to_user_id: engineeringAssignee?.id,
      due_date: taskDueDate,
      priority: 'medium',
    },
  });
  const taskCreateData = await taskCreate.json().catch(() => ({}));
  check(
    'manager assigns task to department employee → 201',
    taskCreate.status === 201 && taskCreateData.task?.status === 'pending',
    `${taskCreate.status} ${JSON.stringify(taskCreateData).slice(0, 200)}`
  );

  const outsideAssign = await request('/api/tasks', {
    method: 'POST',
    cookie: manager.cookie,
    body: { title: 'Outside department attempt', due_date: taskDueDate, assigned_to_user_id: 'not-a-user-id' },
  });
  check('manager cannot assign to a non-department user → 400', outsideAssign.status === 400, `status ${outsideAssign.status}`);

  const employeeTaskList = await request('/api/tasks', { cookie: employee.cookie });
  const employeeTaskData = await employeeTaskList.json().catch(() => ({}));
  const ownTask = (employeeTaskData.tasks ?? []).find((row) => row.title === 'RBAC smoke test task');
  check('employee task list → 200', employeeTaskList.status === 200, `status ${employeeTaskList.status}`);
  check('assigned task appears for the employee', Boolean(ownTask), JSON.stringify(employeeTaskData).slice(0, 200));

  const employeeStatus = await request(`/api/tasks/${ownTask?.id}`, {
    method: 'PATCH',
    cookie: employee.cookie,
    body: { status: 'in_progress' },
  });
  const employeeStatusData = await employeeStatus.json().catch(() => ({}));
  check(
    'employee starts the task → 200 in_progress',
    employeeStatus.status === 200 && employeeStatusData.task?.status === 'in_progress',
    `${employeeStatus.status} ${JSON.stringify(employeeStatusData).slice(0, 200)}`
  );

  const managerList = await request('/api/tasks', { cookie: manager.cookie });
  const managerListData = await managerList.json().catch(() => ({}));
  const managerTask = (managerListData.tasks ?? []).find((row) => row.title === 'RBAC smoke test task');
  check(
    'manager sees the in-progress update',
    managerList.status === 200 && managerTask?.status === 'in_progress',
    `${managerList.status} ${JSON.stringify(managerListData).slice(0, 200)}`
  );

  const employeeComplete = await request(`/api/tasks/${ownTask?.id}`, {
    method: 'PATCH',
    cookie: employee.cookie,
    body: { status: 'completed', employee_note: 'Completed by the RBAC smoke test.' },
  });
  const employeeCompleteData = await employeeComplete.json().catch(() => ({}));
  check(
    'employee completes the task with a note → 200',
    employeeComplete.status === 200 &&
      employeeCompleteData.task?.status === 'completed' &&
      Boolean(employeeCompleteData.task?.completedAt),
    `${employeeComplete.status} ${JSON.stringify(employeeCompleteData).slice(0, 240)}`
  );

  const employeeEditTitle = await request(`/api/tasks/${ownTask?.id}`, {
    method: 'PATCH',
    cookie: employee.cookie,
    body: { title: 'Employee should not rename tasks' },
  });
  check('employee cannot edit task fields → 403', employeeEditTitle.status === 403, `status ${employeeEditTitle.status}`);

  const employeeDelete = await request(`/api/tasks/${ownTask?.id}`, { method: 'DELETE', cookie: employee.cookie });
  check('employee cannot delete a task → 403', employeeDelete.status === 403, `status ${employeeDelete.status}`);

  const managerEdit = await request(`/api/tasks/${ownTask?.id}`, {
    method: 'PATCH',
    cookie: manager.cookie,
    body: { priority: 'high', due_date: taskDueDate },
  });
  const managerEditData = await managerEdit.json().catch(() => ({}));
  check(
    'manager can edit the task → 200 high priority',
    managerEdit.status === 200 && managerEditData.task?.priority === 'high',
    `${managerEdit.status} ${JSON.stringify(managerEditData).slice(0, 200)}`
  );

  const managerDelete = await request(`/api/tasks/${ownTask?.id}`, { method: 'DELETE', cookie: manager.cookie });
  check('manager deletes their own task → 200', managerDelete.status === 200, `status ${managerDelete.status}`);

  const otherManagerTaskPatch = await request(`/api/tasks/${ownTask?.id}`, {
    method: 'PATCH',
    cookie: manager.cookie,
    body: { status: 'in_progress' },
  });
  check('deleted task → 404', otherManagerTaskPatch.status === 404, `status ${otherManagerTaskPatch.status}`);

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
