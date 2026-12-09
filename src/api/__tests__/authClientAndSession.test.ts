import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ApiClientError,
  createFrontendApiClient,
  mapBackendUser,
} from '../client.ts';
import {
  INITIAL_AUTH_SESSION_STATE,
  evaluatePasswordStrength,
  getOAuthStartUrl,
  parseOAuthErrorFromSearch,
  performLogout,
  resolveAppAuthView,
  resolveAuthRouteFromLocation,
  restoreAuthSession,
  submitAuthForm,
  submitForgotPassword,
  submitResetPassword,
} from '../authSession.ts';
import type { BackendAuthUser } from '../../types.ts';

const BACKEND_USER: BackendAuthUser = {
  id: 'usr_123',
  name: 'Alex Rivera',
  email: 'alex@rolespring.com',
  targetRole: 'AI / ML Engineer',
  experienceLevel: 'Intermediate',
  skills: ['Python', 'PyTorch'],
  learningGoals: ['MLOps'],
  completedGoalsCount: 2,
  practiceRuns: 4,
  createdAt: '2026-12-06T10:00:00.000Z',
  updatedAt: '2026-12-06T10:30:00.000Z',
};

test('mapBackendUser maps backend user response cleanly to frontend User contract', () => {
  const mapped = mapBackendUser(BACKEND_USER);
  assert.equal(mapped.id, 'usr_123');
  assert.equal(mapped.name, 'Alex Rivera');
  assert.equal(mapped.email, 'alex@rolespring.com');
  assert.equal(mapped.targetRole, 'AI / ML Engineer');
  assert.deepEqual(mapped.skills, ['Python', 'PyTorch']);
  assert.deepEqual(mapped.learningGoals, ['MLOps']);
  assert.equal('passwordHash' in mapped, false);
});

test('API auth requests use relative /api/auth/* routes and include credentials', async () => {
  const calls: Array<{ url: string; method?: string; credentials?: RequestCredentials; body?: string }> = [];

  const client = createFrontendApiClient(async (input, init) => {
    calls.push({
      url: String(input),
      method: init?.method,
      credentials: init?.credentials,
      body: typeof init?.body === 'string' ? init.body : undefined,
    });

    if (String(input) === '/api/auth/logout') {
      return new Response(JSON.stringify({ success: true, message: 'Logged out.' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ success: true, user: BACKEND_USER }), {
      status: String(input) === '/api/auth/register' ? 201 : 200,
      headers: { 'content-type': 'application/json' },
    });
  });

  await client.register({
    name: 'Alex Rivera',
    email: 'alex@rolespring.com',
    password: 'StrongPassword!123',
    targetRole: 'AI / ML Engineer',
    rememberMe: true,
  });
  await client.login({
    email: 'alex@rolespring.com',
    password: 'StrongPassword!123',
    rememberMe: true,
  });
  await client.getCurrentUser();
  await client.logout();

  assert.equal(calls.length, 4);
  for (const call of calls) {
    assert.ok(call.url.startsWith('/api/auth/'), `Expected relative /api/auth/* path, got ${call.url}`);
    assert.equal(call.credentials, 'include', `${call.url} must include cookie credentials`);
  }
  assert.deepEqual(calls.map((c) => `${c.method} ${c.url}`), [
    'POST /api/auth/register',
    'POST /api/auth/login',
    'GET /api/auth/me',
    'POST /api/auth/logout',
  ]);
});

test('successful registration and duplicate email handling via submitAuthForm', async () => {
  const successClient = createFrontendApiClient(async (_input, init) => {
    const parsedBody = JSON.parse(String(init?.body));
    assert.equal(parsedBody.name, 'Alex Rivera');
    assert.equal(parsedBody.email, 'alex@rolespring.com');
    assert.equal(parsedBody.targetRole, 'AI / ML Engineer');
    assert.equal(parsedBody.rememberMe, true);
    assert.equal(init?.credentials, 'include');

    return new Response(JSON.stringify({ success: true, user: BACKEND_USER }), {
      status: 201,
      headers: { 'content-type': 'application/json' },
    });
  });

  const okRes = await submitAuthForm(
    {
      isLogin: false,
      name: '  Alex Rivera ',
      email: ' alex@rolespring.com ',
      password: 'StrongPassword!123',
      targetRole: 'AI / ML Engineer',
      rememberMe: true,
    },
    successClient
  );
  assert.equal(okRes.ok, true);
  assert.equal(okRes.user?.id, 'usr_123');

  // Duplicate email (409)
  const dupClient = createFrontendApiClient(async () =>
    new Response(
      JSON.stringify({
        success: false,
        code: 'EMAIL_EXISTS',
        message: 'An account with this email already exists.',
      }),
      { status: 409, headers: { 'content-type': 'application/json' } }
    )
  );

  const dupRes = await submitAuthForm(
    {
      isLogin: false,
      name: 'Alex Rivera',
      email: 'alex@rolespring.com',
      password: 'StrongPassword!123',
      targetRole: 'Software Engineer',
      rememberMe: true,
    },
    dupClient
  );
  assert.equal(dupRes.ok, false);
  assert.match(dupRes.errorMessage ?? '', /already exists/i);
});

test('successful login and failed login generic error handling via submitAuthForm', async () => {
  const okClient = createFrontendApiClient(async (_input, init) => {
    const parsedBody = JSON.parse(String(init?.body));
    assert.equal(parsedBody.email, 'alex@rolespring.com');
    assert.equal(parsedBody.rememberMe, false);
    assert.equal(init?.credentials, 'include');

    return new Response(JSON.stringify({ success: true, user: BACKEND_USER }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });

  const loginOk = await submitAuthForm(
    {
      isLogin: true,
      name: '',
      email: 'alex@rolespring.com',
      password: 'StrongPassword!123',
      targetRole: 'Software Engineer',
      rememberMe: false,
    },
    okClient
  );
  assert.equal(loginOk.ok, true);
  assert.equal(loginOk.user?.email, 'alex@rolespring.com');

  const failClient = createFrontendApiClient(async () =>
    new Response(
      JSON.stringify({
        success: false,
        code: 'INVALID_CREDENTIALS',
        message: 'Invalid email or password.',
      }),
      { status: 401, headers: { 'content-type': 'application/json' } }
    )
  );

  const loginFail = await submitAuthForm(
    {
      isLogin: true,
      name: '',
      email: 'alex@rolespring.com',
      password: 'WrongPassword',
      targetRole: 'Software Engineer',
      rememberMe: true,
    },
    failClient
  );
  assert.equal(loginFail.ok, false);
  assert.equal(loginFail.errorMessage, 'Invalid email or password.');
});

test('loading state prevents premature login rendering on startup', () => {
  assert.equal(INITIAL_AUTH_SESSION_STATE.status, 'checking');
  assert.equal(INITIAL_AUTH_SESSION_STATE.user, null);
  assert.equal(resolveAppAuthView(INITIAL_AUTH_SESSION_STATE), 'loading');
  assert.notEqual(resolveAppAuthView(INITIAL_AUTH_SESSION_STATE), 'login');
});

test('session restoration handles valid session (200), unauthenticated (401), network failure, and logout', async () => {
  // 1. Valid session restored
  const validClient = createFrontendApiClient(async (input, init) => {
    assert.equal(String(input), '/api/auth/me');
    assert.equal(init?.credentials, 'include');
    return new Response(JSON.stringify({ success: true, user: BACKEND_USER }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });

  const restored = await restoreAuthSession(validClient);
  assert.equal(restored.status, 'authenticated');
  assert.equal(restored.user?.id, 'usr_123');
  assert.equal(resolveAppAuthView(restored), 'dashboard');

  // 2. Unauthenticated 401 shows login view
  const unauthClient = createFrontendApiClient(async () =>
    new Response(
      JSON.stringify({
        success: false,
        code: 'UNAUTHORIZED',
        message: 'Authentication required.',
      }),
      { status: 401, headers: { 'content-type': 'application/json' } }
    )
  );

  const unauthState = await restoreAuthSession(unauthClient);
  assert.equal(unauthState.status, 'unauthenticated');
  assert.equal(unauthState.user, null);
  assert.equal(resolveAppAuthView(unauthState), 'login');

  // 3. Network failure preserves error state cleanly instead of assuming logged out or calling logout
  let logoutCalled = false;
  const failingClient = createFrontendApiClient(async (input) => {
    if (String(input) === '/api/auth/logout') {
      logoutCalled = true;
    }
    throw new TypeError('Failed to fetch');
  });

  const networkErrorState = await restoreAuthSession(failingClient);
  assert.equal(networkErrorState.status, 'error');
  assert.equal(networkErrorState.user, null);
  assert.ok(networkErrorState.errorMessage);
  assert.equal(resolveAppAuthView(networkErrorState), 'error');
  assert.equal(logoutCalled, false);

  // 4. Logout calls POST /api/auth/logout with credentials and clears authenticated state
  let logoutCreds: RequestCredentials | undefined;
  let logoutMethod: string | undefined;
  const logoutClient = createFrontendApiClient(async (input, init) => {
    assert.equal(String(input), '/api/auth/logout');
    logoutCreds = init?.credentials;
    logoutMethod = init?.method;
    return new Response(JSON.stringify({ success: true, message: 'Logged out.' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });

  const afterLogout = await performLogout(logoutClient);
  assert.equal(logoutMethod, 'POST');
  assert.equal(logoutCreds, 'include');
  assert.equal(afterLogout.status, 'unauthenticated');
  assert.equal(afterLogout.user, null);
  assert.equal(resolveAppAuthView(afterLogout), 'login');
});

test('auth route parsing, password strength evaluator, forgotPassword, and resetPassword helpers work cleanly', async () => {
  assert.deepEqual(resolveAuthRouteFromLocation('/'), { page: 'login', resetToken: '' });
  assert.deepEqual(resolveAuthRouteFromLocation('/forgot-password/'), {
    page: 'forgot-password',
    resetToken: '',
  });
  assert.deepEqual(resolveAuthRouteFromLocation('/reset-password', '?token=%20tok_123%20'), {
    page: 'reset-password',
    resetToken: 'tok_123',
  });

  assert.equal(evaluatePasswordStrength('short').score, 0);
  assert.equal(evaluatePasswordStrength('alllowercase').score, 2);
  assert.equal(evaluatePasswordStrength('StrongPass1!').score, 4);

  const clientCalls: Array<{ url: string; method?: string; body?: string }> = [];
  const mockClient = createFrontendApiClient(async (input, init) => {
    clientCalls.push({
      url: String(input),
      method: init?.method,
      body: typeof init?.body === 'string' ? init.body : undefined,
    });
    if (String(input) === '/api/auth/forgot-password') {
      return new Response(
        JSON.stringify({
          success: true,
          message: 'If an account with that email exists, a password reset link has been sent.',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify({
        success: true,
        message: 'Your password has been reset successfully.',
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  });

  const invalidEmailRes = await submitForgotPassword('bad-email', mockClient);
  assert.equal(invalidEmailRes.ok, false);
  assert.equal(clientCalls.length, 0);

  const forgotOk = await submitForgotPassword('  alex@rolespring.com ', mockClient);
  assert.equal(forgotOk.ok, true);
  assert.equal(clientCalls[0].url, '/api/auth/forgot-password');

  const mismatchReset = await submitResetPassword(
    { token: 'tok_123', newPassword: 'Password1!', confirmPassword: 'Password2!' },
    mockClient
  );
  assert.equal(mismatchReset.ok, false);
  assert.match(mismatchReset.errorMessage ?? '', /do not match/i);

  const resetOk = await submitResetPassword(
    { token: 'tok_123', newPassword: 'Password1!', confirmPassword: 'Password1!' },
    mockClient
  );
  assert.equal(resetOk.ok, true);
  assert.equal(clientCalls[1].url, '/api/auth/reset-password');
  assert.equal(JSON.parse(clientCalls[1].body ?? '{}').token, 'tok_123');
});

test('OAuth start URLs and OAuth callback error parsing work for Google and GitHub', () => {
  assert.equal(getOAuthStartUrl('google'), '/api/auth/oauth/google');
  assert.equal(getOAuthStartUrl('github'), '/api/auth/oauth/github');

  assert.equal(parseOAuthErrorFromSearch(''), null);
  assert.equal(parseOAuthErrorFromSearch('?foo=bar'), null);
  assert.match(
    parseOAuthErrorFromSearch('?oauth_error=cancelled&provider=google') ?? '',
    /Google sign-in was cancelled/i
  );
  assert.match(
    parseOAuthErrorFromSearch('?oauth_error=unverified_email&provider=github') ?? '',
    /GitHub account must have a verified email/i
  );
  assert.match(
    parseOAuthErrorFromSearch('?oauth_error=account_conflict&provider=github') ?? '',
    /already linked to a different GitHub account/i
  );
  assert.match(
    parseOAuthErrorFromSearch('?oauth_error=invalid_state&provider=google') ?? '',
    /Google sign-in session expired/i
  );
  assert.match(
    parseOAuthErrorFromSearch('?oauth_error=provider_not_configured&provider=google') ?? '',
    /not configured/i
  );
});
