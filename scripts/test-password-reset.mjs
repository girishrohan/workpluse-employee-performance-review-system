/**
 * End-to-end smoke test for the forgot/reset password flow.
 *
 * Requires a development server without SMTP configured, because the test
 * consumes the dev-only preview token returned by /api/auth/forgot-password.
 *
 *   npm run dev -- -p 3000
 *   npm run test:password-reset
 *   BASE_URL=http://localhost:3100 npm run test:password-reset
 */

const BASE_URL = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/+$/, '');
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const TEST_EMAIL = `reset-${suffix}@example.com`;
const ORIGINAL_PASSWORD = 'OriginalPassword123!';
const RESET_PASSWORD = 'ResetPassword456!';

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

async function request(path, { method = 'GET', body, cookie } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;

  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  });

  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text.slice(0, 300) };
  }

  return { status: response.status, data, cookie: cookieFrom(response) };
}

function login(email, password) {
  return request('/api/auth/login', {
    method: 'POST',
    body: { email, password },
  });
}

function forgot(email) {
  return request('/api/auth/forgot-password', {
    method: 'POST',
    body: { email },
  });
}

function reset(token, password, confirmPassword = password) {
  return request('/api/auth/reset-password', {
    method: 'POST',
    body: { token, password, confirmPassword },
  });
}

function previewToken(response) {
  return typeof response.data?.preview?.token === 'string' ? response.data.preview.token : '';
}

async function run() {
  console.log(`Password reset smoke test → ${BASE_URL}`);
  console.log(`Test account: ${TEST_EMAIL}\n`);

  const signup = await request('/api/auth/register', {
    method: 'POST',
    body: {
      name: 'Password Reset Tester',
      email: TEST_EMAIL,
      password: ORIGINAL_PASSWORD,
      role: 'employee',
    },
  });
  check('test account created', signup.status === 201, JSON.stringify(signup.data));
  check('sign-up issues a session', Boolean(signup.cookie));

  const originalLogin = await login(TEST_EMAIL, ORIGINAL_PASSWORD);
  const oldCookie = originalLogin.cookie;
  check('original password signs in', originalLogin.status === 200, JSON.stringify(originalLogin.data));
  check('original login issues a session', Boolean(oldCookie));

  const meBefore = await request('/api/auth/me', { cookie: oldCookie });
  check('session is valid before reset', meBefore.status === 200, JSON.stringify(meBefore.data));

  const unknownForgot = await forgot(`missing-${suffix}@example.com`);
  check('unknown email returns neutral 200', unknownForgot.status === 200 && unknownForgot.data.success === true, JSON.stringify(unknownForgot.data));

  const firstForgot = await forgot(TEST_EMAIL);
  check('known email returns neutral 200', firstForgot.status === 200 && firstForgot.data.success === true, JSON.stringify(firstForgot.data));
  check(
    'forgot-password messages are identical',
    unknownForgot.data.message === firstForgot.data.message,
    `${unknownForgot.data.message} | ${firstForgot.data.message}`
  );

  const firstToken = previewToken(firstForgot);
  check('dev preview token returned', Boolean(firstToken), JSON.stringify(firstForgot.data));
  if (!firstToken) {
    console.error('\nDev preview token unavailable. Ensure NODE_ENV !== production, SMTP_HOST is empty, and PASSWORD_RESET_DISABLE_PREVIEW is not true.');
    return;
  }

  const badToken = await reset('not-a-real-token', RESET_PASSWORD);
  check('invalid token rejected', badToken.status === 400 && badToken.data.code === 'INVALID_TOKEN', JSON.stringify(badToken.data));

  const mismatch = await reset(firstToken, RESET_PASSWORD, 'DifferentPassword456!');
  check('password mismatch rejected', mismatch.status === 400 && mismatch.data.code === 'PASSWORD_MISMATCH', JSON.stringify(mismatch.data));

  const firstStillValidAfterMismatch = await reset(firstToken, RESET_PASSWORD);
  check('token survives a validation error', firstStillValidAfterMismatch.status === 200, JSON.stringify(firstStillValidAfterMismatch.data));

  const staleSession = await request('/api/auth/me', { cookie: oldCookie });
  check('password reset invalidates existing session', staleSession.status === 401, JSON.stringify(staleSession.data));

  const oldPasswordLogin = await login(TEST_EMAIL, ORIGINAL_PASSWORD);
  check('old password no longer signs in', oldPasswordLogin.status === 401, JSON.stringify(oldPasswordLogin.data));

  const newPasswordLogin = await login(TEST_EMAIL, RESET_PASSWORD);
  check('new password signs in immediately', newPasswordLogin.status === 200, JSON.stringify(newPasswordLogin.data));
  check('new password preserves employee role', newPasswordLogin.data?.role === 'employee', JSON.stringify(newPasswordLogin.data));

  const reused = await reset(firstToken, ORIGINAL_PASSWORD);
  check('token cannot be reused', reused.status === 400 && reused.data.code === 'INVALID_TOKEN', JSON.stringify(reused.data));

  const secondForgot = await forgot(TEST_EMAIL);
  const secondToken = previewToken(secondForgot);
  check('re-request after reset returns a new token', Boolean(secondToken) && secondToken !== firstToken);

  const thirdForgot = await forgot(TEST_EMAIL);
  const thirdToken = previewToken(thirdForgot);
  check('another request returns a different token', Boolean(thirdToken) && thirdToken !== secondToken);

  const priorTokenInvalidated = await reset(secondToken, ORIGINAL_PASSWORD);
  check(
    'new request invalidates prior unused token',
    priorTokenInvalidated.status === 400 && priorTokenInvalidated.data.code === 'INVALID_TOKEN',
    JSON.stringify(priorTokenInvalidated.data)
  );

  const secondReset = await reset(thirdToken, ORIGINAL_PASSWORD);
  check('fresh token resets password again', secondReset.status === 200, JSON.stringify(secondReset.data));

  const finalLogin = await login(TEST_EMAIL, ORIGINAL_PASSWORD);
  check('final password signs in', finalLogin.status === 200, JSON.stringify(finalLogin.data));
}

run()
  .then(() => {
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed === 0 ? 0 : 1);
  })
  .catch((error) => {
    console.error('\nPassword reset smoke test crashed:', error);
    process.exit(1);
  });
