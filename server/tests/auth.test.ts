import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough, Readable } from 'node:stream';
import express from 'express';
import type { Express } from 'express';
import { createAiClient } from '../aiClient.ts';
import {
  ARGON2ID_OPTIONS,
  SESSION_COOKIE_NAME,
  SESSION_TTL_DEFAULT_MS,
  SESSION_TTL_REMEMBER_MS,
  createRateLimiter,
  createRequireAuthMiddleware,
  hashPassword,
  hashSessionToken,
  parseCookies,
  verifyPassword,
} from '../auth.ts';
import type {
  AuthStore,
  AuthenticatedUser,
  CreateUserWithSessionInput,
  StoredSessionRecord,
  StoredUserRecord,
} from '../auth.ts';
import { createAuthRouter } from '../authRoutes.ts';
import { createExpressApp } from '../app.ts';

function createInMemoryAuthStore() {
  const usersById = new Map<string, StoredUserRecord>();
  const usersByEmail = new Map<string, StoredUserRecord>();
  const sessionsByTokenHash = new Map<string, StoredSessionRecord>();
  let seq = 0;

  const store: AuthStore = {
    async findUserByEmail(email: string) {
      return usersByEmail.get(email) ?? null;
    },

    async createUserAndSession(input: CreateUserWithSessionInput) {
      if (usersByEmail.has(input.email)) {
        const err = new Error('Unique constraint failed') as Error & { code: string };
        err.code = 'P2002';
        throw err;
      }
      seq += 1;
      const now = new Date();
      const storedUser: StoredUserRecord = {
        id: `usr_${seq}`,
        name: input.name,
        email: input.email,
        passwordHash: input.passwordHash,
        targetRole: input.targetRole,
        experienceLevel: input.experienceLevel,
        skills: [...input.skills],
        learningGoals: [...input.learningGoals],
        completedGoalsCount: 0,
        practiceRuns: 0,
        createdAt: now,
        updatedAt: now,
      };
      usersById.set(storedUser.id, storedUser);
      usersByEmail.set(storedUser.email, storedUser);

      const sessionId = `ses_${seq}`;
      const session: StoredSessionRecord = {
        id: sessionId,
        userId: storedUser.id,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        createdAt: now,
        lastSeenAt: now,
        user: storedUser,
      };
      sessionsByTokenHash.set(input.tokenHash, session);

      const { passwordHash: _ph, ...publicUser } = storedUser;
      return { user: publicUser as AuthenticatedUser, sessionId };
    },

    async createSession(input) {
      seq += 1;
      const user = usersById.get(input.userId);
      if (!user) throw new Error('User not found');
      const now = new Date();
      const id = `ses_${seq}`;
      sessionsByTokenHash.set(input.tokenHash, {
        id,
        userId: input.userId,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        createdAt: now,
        lastSeenAt: now,
        user,
      });
      return { id };
    },

    async findSessionByTokenHash(tokenHash: string) {
      return sessionsByTokenHash.get(tokenHash) ?? null;
    },

    async touchSession(sessionId: string, lastSeenAt: Date) {
      for (const session of sessionsByTokenHash.values()) {
        if (session.id === sessionId) {
          session.lastSeenAt = lastSeenAt;
        }
      }
    },

    async deleteSessionByTokenHash(tokenHash: string) {
      sessionsByTokenHash.delete(tokenHash);
    },
  };

  return { store, usersByEmail, sessionsByTokenHash };
}

function dispatchExpress(
  app: Express,
  options: {
    method: 'GET' | 'POST';
    url: string;
    body?: unknown;
    headers?: Record<string, string>;
  }
): Promise<{
  status: number;
  headers: Record<string, string | string[]>;
  body: any;
}> {
  return new Promise((resolve, reject) => {
    const rawPayload = options.body !== undefined ? JSON.stringify(options.body) : '';
    const mockSocket = Object.assign(new PassThrough(), { remoteAddress: '127.0.0.1' });

    const reqStream = new Readable({
      read() {
        if (rawPayload) this.push(rawPayload);
        this.push(null);
      },
    }) as any;
    reqStream.method = options.method;
    reqStream.url = options.url;
    reqStream.originalUrl = options.url;
    reqStream.headers = {
      host: 'localhost:3000',
      ...(rawPayload
        ? {
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(rawPayload)),
          }
        : {}),
      ...(options.headers ?? {}),
    };
    reqStream.socket = mockSocket;
    reqStream.connection = mockSocket;

    const chunks: Buffer[] = [];
    const outHeaders: Record<string, string | string[]> = {};
    const res = new EventEmitter() as any;
    res.statusCode = 200;
    res.locals = {};
    res.headersSent = false;

    res.setHeader = (name: string, value: string | string[]) => {
      outHeaders[name.toLowerCase()] = value;
    };
    res.getHeader = (name: string) => outHeaders[name.toLowerCase()];
    res.removeHeader = (name: string) => {
      delete outHeaders[name.toLowerCase()];
    };
    res.getHeaders = () => ({ ...outHeaders });
    res.writeHead = (code: number, headers?: Record<string, string>) => {
      res.statusCode = code;
      if (headers) {
        for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
      }
      return res;
    };
    res.write = (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    };
    res.end = (chunk?: Buffer | string) => {
      if (chunk !== undefined) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      res.headersSent = true;
      const text = Buffer.concat(chunks).toString('utf8');
      let parsed: any = text;
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = text;
        }
      }
      res.emit('finish');
      resolve({ status: res.statusCode, headers: outHeaders, body: parsed });
      return res;
    };

    (app as any)(reqStream, res, (err?: unknown) => {
      if (err) reject(err);
      else if (!res.headersSent) {
        res.statusCode = 404;
        res.end(JSON.stringify({ success: false, message: 'Not Found' }));
      }
    });
  });
}

function extractSessionCookieValue(setCookieHeader: string | string[] | undefined): string {
  const headerStr = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader ?? '';
  const cookiePair = headerStr.split(';')[0];
  const parsed = parseCookies(cookiePair);
  return parsed[SESSION_COOKIE_NAME] ?? '';
}

test('Argon2id hashes passwords with required parameters and verifies correctly', async () => {
  assert.equal(ARGON2ID_OPTIONS.memoryCost, 19456);
  assert.equal(ARGON2ID_OPTIONS.timeCost, 2);
  assert.equal(ARGON2ID_OPTIONS.parallelism, 1);

  const hashed = await hashPassword('CorrectHorseBattery99!');
  assert.match(hashed, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  assert.equal(hashed.includes('CorrectHorseBattery99!'), false);

  assert.equal(await verifyPassword(hashed, 'CorrectHorseBattery99!'), true);
  assert.equal(await verifyPassword(hashed, 'wrong-password'), false);
  assert.equal(await verifyPassword('malformed-hash', 'anything'), false);
});

test('Registration, duplicate rejection, login, anti-enumeration, /api/auth/me, and logout flow', async () => {
  const { store, usersByEmail, sessionsByTokenHash } = createInMemoryAuthStore();
  let fakeNow = new Date('2026-12-06T12:00:00.000Z');

  const app = express();
  app.use(express.json());
  app.use(
    createAuthRouter({
      getStore: () => store,
      now: () => fakeNow,
    })
  );

  // 1. Register new user (email normalized, Argon2id hashed, opaque token hashed in DB, HttpOnly cookie set)
  const regRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/register',
    body: {
      name: '  Alice Rivera  ',
      email: '  Alice.Rivera@Example.COM ',
      password: 'StrongPassword123!',
      targetRole: 'AI / ML Engineer',
      skills: ['Python', 'python', 'SQL'],
    },
  });

  assert.equal(regRes.status, 201);
  assert.equal(regRes.body.success, true);
  assert.equal(regRes.body.user.email, 'alice.rivera@example.com');
  assert.equal(regRes.body.user.name, 'Alice Rivera');
  assert.equal(regRes.body.user.targetRole, 'AI / ML Engineer');
  assert.deepEqual(regRes.body.user.skills, ['Python', 'SQL']);
  assert.equal('passwordHash' in regRes.body.user, false);
  assert.equal('password' in regRes.body.user, false);

  const storedUser = usersByEmail.get('alice.rivera@example.com');
  assert.ok(storedUser);
  assert.match(storedUser.passwordHash, /^\$argon2id\$/);
  assert.notEqual(storedUser.passwordHash, 'StrongPassword123!');

  const regSetCookie = String(regRes.headers['set-cookie']);
  assert.match(regSetCookie, /^rs_session=/);
  assert.match(regSetCookie, /HttpOnly/);
  assert.match(regSetCookie, /SameSite=Lax/);
  assert.match(regSetCookie, /Path=\//);
  assert.match(regSetCookie, /Max-Age=86400\b/);
  // Local HTTP request should not set Secure
  assert.equal(/\bSecure\b/.test(regSetCookie), false);

  const rawRegToken = extractSessionCookieValue(regRes.headers['set-cookie']);
  assert.ok(rawRegToken.length >= 32);
  // Raw token is never stored in DB; only SHA-256 hash is stored
  assert.equal(sessionsByTokenHash.has(rawRegToken), false);
  const regSession = sessionsByTokenHash.get(hashSessionToken(rawRegToken));
  assert.ok(regSession);
  assert.equal(
    regSession.expiresAt.getTime() - fakeNow.getTime(),
    SESSION_TTL_DEFAULT_MS
  );

  // 2. Duplicate registration rejected with 409
  const dupRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/register',
    body: {
      name: 'Alice Copy',
      email: 'alice.rivera@example.com',
      password: 'AnotherPassword123!',
    },
  });
  assert.equal(dupRes.status, 409);
  assert.equal(dupRes.body.code, 'EMAIL_EXISTS');

  // 3. /api/auth/me succeeds with valid cookie
  const meOk = await dispatchExpress(app, {
    method: 'GET',
    url: '/api/auth/me',
    headers: { cookie: `${SESSION_COOKIE_NAME}=${rawRegToken}` },
  });
  assert.equal(meOk.status, 200);
  assert.equal(meOk.body.user.email, 'alice.rivera@example.com');
  assert.equal('passwordHash' in meOk.body.user, false);

  // 4. /api/auth/me rejects missing or invalid session tokens with 401
  const meMissing = await dispatchExpress(app, { method: 'GET', url: '/api/auth/me' });
  assert.equal(meMissing.status, 401);

  const meInvalid = await dispatchExpress(app, {
    method: 'GET',
    url: '/api/auth/me',
    headers: { cookie: `${SESSION_COOKIE_NAME}=forged-invalid-token` },
  });
  assert.equal(meInvalid.status, 401);

  // 5. Wrong password and unknown email produce identical generic 401 responses (no enumeration)
  const wrongPwRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/login',
    body: { email: 'alice.rivera@example.com', password: 'WrongPassword123!' },
  });
  const unknownEmailRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/login',
    body: { email: 'nobody@example.com', password: 'WrongPassword123!' },
  });
  assert.equal(wrongPwRes.status, 401);
  assert.equal(unknownEmailRes.status, 401);
  assert.deepEqual(wrongPwRes.body, unknownEmailRes.body);
  assert.equal(wrongPwRes.body.message, 'Invalid email or password.');

  // 6. Login with rememberMe=true sets 14-day cookie and synchronized 14-day DB expiry
  const loginRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/login',
    body: {
      email: 'ALICE.RIVERA@EXAMPLE.COM',
      password: 'StrongPassword123!',
      rememberMe: true,
    },
  });
  assert.equal(loginRes.status, 200);
  assert.equal(loginRes.body.user.email, 'alice.rivera@example.com');
  const loginSetCookie = String(loginRes.headers['set-cookie']);
  assert.match(loginSetCookie, /Max-Age=1209600\b/);

  const rawLoginToken = extractSessionCookieValue(loginRes.headers['set-cookie']);
  const loginSession = sessionsByTokenHash.get(hashSessionToken(rawLoginToken));
  assert.ok(loginSession);
  assert.equal(
    loginSession.expiresAt.getTime() - fakeNow.getTime(),
    SESSION_TTL_REMEMBER_MS
  );

  // 7. Logout invalidates current DB session and clears cookie
  const logoutRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/logout',
    headers: { cookie: `${SESSION_COOKIE_NAME}=${rawLoginToken}` },
  });
  assert.equal(logoutRes.status, 200);
  assert.equal(logoutRes.body.success, true);
  assert.equal(sessionsByTokenHash.has(hashSessionToken(rawLoginToken)), false);
  const clearCookie = String(logoutRes.headers['set-cookie']);
  assert.match(clearCookie, /^rs_session=;/);
  assert.match(clearCookie, /Max-Age=0\b/);

  const meAfterLogout = await dispatchExpress(app, {
    method: 'GET',
    url: '/api/auth/me',
    headers: { cookie: `${SESSION_COOKIE_NAME}=${rawLoginToken}` },
  });
  assert.equal(meAfterLogout.status, 401);

  // 8. Expired session (original 24h registration session) is rejected and deleted when time advances
  fakeNow = new Date(fakeNow.getTime() + SESSION_TTL_DEFAULT_MS + 1000);
  const meExpired = await dispatchExpress(app, {
    method: 'GET',
    url: '/api/auth/me',
    headers: { cookie: `${SESSION_COOKIE_NAME}=${rawRegToken}` },
  });
  assert.equal(meExpired.status, 401);
  assert.equal(meExpired.body.code, 'SESSION_EXPIRED');
  assert.equal(sessionsByTokenHash.has(hashSessionToken(rawRegToken)), false);
  assert.match(String(meExpired.headers['set-cookie']), /Max-Age=0\b/);
});

test('requireAuth middleware attaches safe user identity and ignores forged client userId', async () => {
  const { store } = createInMemoryAuthStore();
  const app = express();
  app.use(express.json());
  app.use(createAuthRouter({ getStore: () => store }));

  const requireAuthMw = createRequireAuthMiddleware({ getStore: () => store });
  app.post('/api/test-protected', requireAuthMw, (req, res) => {
    res.json({
      authenticatedUserId: req.user?.id,
      hasPasswordHash: 'passwordHash' in (req.user ?? {}),
      sessionId: req.authSessionId,
    });
  });

  const regRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/register',
    body: {
      name: 'Bob Builder',
      email: 'bob@example.com',
      password: 'BobSecurePassword1!',
    },
  });
  const token = extractSessionCookieValue(regRes.headers['set-cookie']);

  const unauthRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/test-protected',
    body: { userId: 'usr_forged_attacker' },
  });
  assert.equal(unauthRes.status, 401);

  const authRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/test-protected',
    headers: { cookie: `${SESSION_COOKIE_NAME}=${token}` },
    body: { userId: 'usr_forged_attacker' },
  });
  assert.equal(authRes.status, 200);
  assert.equal(authRes.body.authenticatedUserId, regRes.body.user.id);
  assert.notEqual(authRes.body.authenticatedUserId, 'usr_forged_attacker');
  assert.equal(authRes.body.hasPasswordHash, false);
  assert.ok(authRes.body.sessionId);
});

test('Secure cookie flag is set in production HTTPS, cross-origin CSRF is blocked, rate limit triggers 429, and existing AI routes stay accessible', async () => {
  const { store } = createInMemoryAuthStore();
  const app = createExpressApp({
    authStore: store,
    geminiApiKey: 'MY_GEMINI_API_KEY',
    aiClient: createAiClient({
      baseUrl: 'http://ai.example.test',
      fetchImpl: async () =>
        new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    }),
  });

  // 1. HTTPS / Vercel sets Secure cookie attribute
  const httpsReg = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/register',
    headers: {
      host: 'rolespring.vercel.app',
      origin: 'https://rolespring.vercel.app',
      'x-forwarded-proto': 'https',
    },
    body: {
      name: 'Secure User',
      email: 'secure@example.com',
      password: 'SecurePassword99!',
    },
  });
  assert.equal(httpsReg.status, 201);
  assert.match(String(httpsReg.headers['set-cookie']), /\bSecure\b/);

  // 2. Cross-origin state-changing auth request is blocked with 403
  const csrfRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/login',
    headers: {
      host: 'rolespring.vercel.app',
      origin: 'https://attacker.example.com',
    },
    body: {
      email: 'secure@example.com',
      password: 'SecurePassword99!',
    },
  });
  assert.equal(csrfRes.status, 403);
  assert.equal(csrfRes.body.code, 'FORBIDDEN_ORIGIN');

  // 3. Rate limiter returns 429 after threshold
  const rlApp = express();
  rlApp.use(express.json());
  rlApp.use(
    createAuthRouter({
      getStore: () => store,
      loginRateLimiter: createRateLimiter({
        windowMs: 60_000,
        maxRequests: 2,
        keyPrefix: 'test_login',
      }),
    })
  );
  for (let i = 0; i < 2; i++) {
    const r = await dispatchExpress(rlApp, {
      method: 'POST',
      url: '/api/auth/login',
      body: { email: 'secure@example.com', password: 'WrongPassword!' },
    });
    assert.equal(r.status, 401);
  }
  const limitedRes = await dispatchExpress(rlApp, {
    method: 'POST',
    url: '/api/auth/login',
    body: { email: 'secure@example.com', password: 'WrongPassword!' },
  });
  assert.equal(limitedRes.status, 429);
  assert.equal(limitedRes.body.code, 'RATE_LIMITED');
  assert.ok(limitedRes.headers['retry-after']);

  // 4. Existing AI & jobs endpoints remain unprotected in Phase 3B
  const aiHealthRes = await dispatchExpress(app, {
    method: 'GET',
    url: '/api/ai/health',
  });
  assert.equal(aiHealthRes.status, 200);
});
