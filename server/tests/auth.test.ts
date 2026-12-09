import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import { PassThrough, Readable } from 'node:stream';
import express from 'express';
import type { Express } from 'express';
import { createAiClient } from '../aiClient.ts';
import {
  ARGON2ID_OPTIONS,
  PASSWORD_RESET_TTL_MS,
  SESSION_COOKIE_NAME,
  SESSION_TTL_DEFAULT_MS,
  SESSION_TTL_REMEMBER_MS,
  createRateLimiter,
  createRequireAuthMiddleware,
  hashPassword,
  hashResetToken,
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
import { buildPasswordResetEmailContent, resolveAppBaseUrl } from '../email.ts';
import type { EmailService, PasswordResetEmailPayload } from '../email.ts';
import {
  OAUTH_STATE_COOKIE_NAME,
  OAUTH_STATE_TTL_MS,
  computePkceCodeChallenge,
  constantTimeSha256Match,
} from '../oauth.ts';
import type { GoogleJwk, OAuthProvider } from '../oauth.ts';

function createInMemoryAuthStore() {
  const usersById = new Map<string, StoredUserRecord>();
  const usersByEmail = new Map<string, StoredUserRecord>();
  const sessionsByTokenHash = new Map<string, StoredSessionRecord>();
  const resetTokensByHash = new Map<
    string,
    { id: string; userId: string; tokenHash: string; expiresAt: Date; usedAt: Date | null }
  >();
  const oauthStatesByHash = new Map<
    string,
    {
      id: string;
      provider: OAuthProvider;
      stateHash: string;
      bindingHash: string;
      codeVerifier: string;
      nonce: string | null;
      expiresAt: Date;
      usedAt: Date | null;
    }
  >();
  const oauthAccountsByProviderId = new Map<
    string,
    {
      id: string;
      userId: string;
      provider: OAuthProvider;
      providerAccountId: string;
      email: string | null;
      avatarUrl: string | null;
    }
  >();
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

    async createPasswordResetToken(input) {
      const now = input.now ?? new Date();
      for (const existing of resetTokensByHash.values()) {
        if (existing.userId === input.userId && existing.usedAt === null) {
          existing.usedAt = now;
        }
      }
      seq += 1;
      const id = `prt_${seq}`;
      resetTokensByHash.set(input.tokenHash, {
        id,
        userId: input.userId,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        usedAt: null,
      });
      return { id };
    },

    async consumePasswordResetTokenAndResetPassword(input) {
      const record = resetTokensByHash.get(input.tokenHash);
      if (!record || record.usedAt !== null || record.expiresAt.getTime() <= input.now.getTime()) {
        return { ok: false, reason: 'invalid_or_expired' };
      }

      record.usedAt = input.now;
      const user = usersById.get(record.userId);
      if (!user) {
        return { ok: false, reason: 'invalid_or_expired' };
      }
      user.passwordHash = input.newPasswordHash;

      for (const other of resetTokensByHash.values()) {
        if (other.userId === record.userId && other.usedAt === null) {
          other.usedAt = input.now;
        }
      }

      for (const [sessionHash, session] of sessionsByTokenHash.entries()) {
        if (session.userId === record.userId) {
          sessionsByTokenHash.delete(sessionHash);
        }
      }

      return { ok: true, userId: record.userId };
    },

    async createOAuthState(input) {
      seq += 1;
      const id = `oas_${seq}`;
      oauthStatesByHash.set(input.stateHash, {
        id,
        provider: input.provider,
        stateHash: input.stateHash,
        bindingHash: input.bindingHash,
        codeVerifier: input.codeVerifier,
        nonce: input.nonce,
        expiresAt: input.expiresAt,
        usedAt: null,
      });
      return { id };
    },

    async consumeOAuthState(input) {
      const record = oauthStatesByHash.get(input.stateHash);
      if (
        !record ||
        record.provider !== input.provider ||
        record.usedAt !== null ||
        record.expiresAt.getTime() <= input.now.getTime() ||
        !constantTimeSha256Match(input.rawBinding, record.bindingHash)
      ) {
        return { ok: false, reason: 'invalid_or_expired' };
      }
      record.usedAt = input.now;
      return {
        ok: true,
        codeVerifier: record.codeVerifier,
        nonce: record.nonce,
      };
    },

    async findOrCreateOAuthUser(input) {
      const normalized = input.email.trim().toLowerCase();
      if (!input.emailVerified || !normalized) {
        return { ok: false, code: 'UNVERIFIED_EMAIL' };
      }

      const providerKey = `${input.provider}:${input.providerAccountId}`;
      const existingOAuth = oauthAccountsByProviderId.get(providerKey);
      if (existingOAuth) {
        const user = usersById.get(existingOAuth.userId)!;
        if (!user.avatarUrl && input.avatarUrl) {
          user.avatarUrl = input.avatarUrl;
        }
        const { passwordHash: _ph, ...publicUser } = user;
        return {
          ok: true,
          user: { ...publicUser, avatarUrl: user.avatarUrl ?? null } as AuthenticatedUser,
          linkedExistingUser: false,
          createdNewUser: false,
        };
      }

      const existingUser = usersByEmail.get(normalized);
      if (existingUser) {
        for (const acc of oauthAccountsByProviderId.values()) {
          if (acc.userId === existingUser.id && acc.provider === input.provider) {
            return { ok: false, code: 'UNAUTHORIZED_ACCOUNT_LINK' };
          }
        }
        seq += 1;
        oauthAccountsByProviderId.set(providerKey, {
          id: `oaa_${seq}`,
          userId: existingUser.id,
          provider: input.provider,
          providerAccountId: input.providerAccountId,
          email: normalized,
          avatarUrl: input.avatarUrl,
        });
        if (!existingUser.avatarUrl && input.avatarUrl) {
          existingUser.avatarUrl = input.avatarUrl;
        }
        const { passwordHash: _ph, ...publicUser } = existingUser;
        return {
          ok: true,
          user: { ...publicUser, avatarUrl: existingUser.avatarUrl ?? null } as AuthenticatedUser,
          linkedExistingUser: true,
          createdNewUser: false,
        };
      }

      seq += 1;
      const now = new Date();
      const newUser: StoredUserRecord = {
        id: `usr_${seq}`,
        name: input.name,
        email: normalized,
        avatarUrl: input.avatarUrl,
        passwordHash: null,
        targetRole: 'Software Engineer',
        experienceLevel: 'Beginner',
        skills: [],
        learningGoals: [],
        completedGoalsCount: 0,
        practiceRuns: 0,
        createdAt: now,
        updatedAt: now,
      };
      usersById.set(newUser.id, newUser);
      usersByEmail.set(newUser.email, newUser);
      oauthAccountsByProviderId.set(providerKey, {
        id: `oaa_${seq}`,
        userId: newUser.id,
        provider: input.provider,
        providerAccountId: input.providerAccountId,
        email: normalized,
        avatarUrl: input.avatarUrl,
      });
      const { passwordHash: _ph, ...publicUser } = newUser;
      return {
        ok: true,
        user: { ...publicUser, avatarUrl: newUser.avatarUrl ?? null } as AuthenticatedUser,
        linkedExistingUser: false,
        createdNewUser: true,
      };
    },
  };

  return {
    store,
    usersByEmail,
    sessionsByTokenHash,
    resetTokensByHash,
    oauthStatesByHash,
    oauthAccountsByProviderId,
  };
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

function extractCookieValueByName(
  setCookieHeader: string | string[] | undefined,
  cookieName: string
): string {
  const entries = Array.isArray(setCookieHeader)
    ? setCookieHeader
    : setCookieHeader
    ? [setCookieHeader]
    : [];
  for (const headerStr of entries) {
    const cookiePair = headerStr.split(';')[0];
    const parsed = parseCookies(cookiePair);
    if (parsed[cookieName]) {
      return parsed[cookieName];
    }
  }
  return '';
}

function extractSessionCookieValue(setCookieHeader: string | string[] | undefined): string {
  return extractCookieValueByName(setCookieHeader, SESSION_COOKIE_NAME);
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

test('Forgot password and reset password flow: anti-enumeration, hashed single-use tokens, expiration, session revocation, and rate limits', async () => {
  const { store, usersByEmail, sessionsByTokenHash, resetTokensByHash } = createInMemoryAuthStore();
  let fakeNow = new Date('2026-12-07T12:00:00.000Z');
  const sentEmails: PasswordResetEmailPayload[] = [];

  const mockEmailService: EmailService = {
    isConfigured: true,
    async sendPasswordResetEmail(payload) {
      sentEmails.push(payload);
      return { sent: true, mode: 'smtp' };
    },
  };

  const app = express();
  app.use(express.json());
  app.use(
    createAuthRouter({
      getStore: () => store,
      getEmailService: () => mockEmailService,
      appBaseUrl: 'https://rolespring.example.com',
      now: () => fakeNow,
      forgotPasswordRateLimiter: createRateLimiter({
        windowMs: 60_000,
        maxRequests: 5,
        keyPrefix: 'test_forgot',
      }),
      resetPasswordRateLimiter: createRateLimiter({
        windowMs: 60_000,
        maxRequests: 10,
        keyPrefix: 'test_reset',
      }),
    })
  );

  // 1. Register user and verify active session exists
  const regRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/register',
    body: {
      name: 'Maya Lin',
      email: 'maya@example.com',
      password: 'OldPassword123!',
    },
  });
  assert.equal(regRes.status, 201);
  const activeSessionToken = extractSessionCookieValue(regRes.headers['set-cookie']);
  assert.equal(sessionsByTokenHash.size, 1);

  // 2. Unknown email and known email return identical 200 responses (no enumeration)
  const unknownForgot = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/forgot-password',
    body: { email: 'nobody@example.com' },
  });
  assert.equal(unknownForgot.status, 200);
  assert.equal(sentEmails.length, 0);

  const invalidEmailForgot = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/forgot-password',
    body: { email: 'not-an-email' },
  });
  assert.equal(invalidEmailForgot.status, 400);

  const knownForgot = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/forgot-password',
    body: { email: '  MAYA@EXAMPLE.COM  ' },
  });
  assert.equal(knownForgot.status, 200);
  assert.deepEqual(knownForgot.body, unknownForgot.body);
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].to, 'maya@example.com');
  assert.match(sentEmails[0].resetUrl, /^https:\/\/rolespring\.example\.com\/reset-password\?token=/);

  const rawResetToken = new URL(sentEmails[0].resetUrl).searchParams.get('token') ?? '';
  assert.ok(rawResetToken.length >= 32);
  // Raw token is never stored; only SHA-256 hash is stored
  assert.equal(resetTokensByHash.has(rawResetToken), false);
  const storedReset = resetTokensByHash.get(hashResetToken(rawResetToken));
  assert.ok(storedReset);
  assert.equal(storedReset.usedAt, null);
  assert.equal(
    storedReset.expiresAt.getTime() - fakeNow.getTime(),
    PASSWORD_RESET_TTL_MS
  );

  // 3. Invalid token and short password are rejected
  const badTokenReset = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/reset-password',
    body: { token: 'invalid-token-value-12345', newPassword: 'NewStrongPassword1!' },
  });
  assert.equal(badTokenReset.status, 400);
  assert.equal(badTokenReset.body.code, 'INVALID_OR_EXPIRED_TOKEN');

  const shortPwReset = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/reset-password',
    body: { token: rawResetToken, newPassword: 'short' },
  });
  assert.equal(shortPwReset.status, 400);
  assert.equal(shortPwReset.body.code, 'VALIDATION_ERROR');

  // 4. Valid reset updates password (Argon2id), consumes token, revokes existing sessions, clears cookie
  const validReset = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/reset-password',
    headers: { cookie: `${SESSION_COOKIE_NAME}=${activeSessionToken}` },
    body: { token: rawResetToken, newPassword: 'NewStrongPassword1!' },
  });
  assert.equal(validReset.status, 200);
  assert.equal(validReset.body.success, true);
  assert.equal(sessionsByTokenHash.size, 0);
  assert.match(String(validReset.headers['set-cookie']), /Max-Age=0\b/);

  const updatedUser = usersByEmail.get('maya@example.com');
  assert.ok(updatedUser);
  assert.match(updatedUser.passwordHash, /^\$argon2id\$/);
  assert.equal(await verifyPassword(updatedUser.passwordHash, 'NewStrongPassword1!'), true);
  assert.equal(await verifyPassword(updatedUser.passwordHash, 'OldPassword123!'), false);

  // 5. Token reuse is rejected
  const reuseRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/reset-password',
    body: { token: rawResetToken, newPassword: 'AnotherPassword2!' },
  });
  assert.equal(reuseRes.status, 400);
  assert.equal(reuseRes.body.code, 'INVALID_OR_EXPIRED_TOKEN');

  // 6. Old password fails login, new password succeeds login
  const oldPwLogin = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/login',
    body: { email: 'maya@example.com', password: 'OldPassword123!' },
  });
  assert.equal(oldPwLogin.status, 401);

  const newPwLogin = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/login',
    body: { email: 'maya@example.com', password: 'NewStrongPassword1!' },
  });
  assert.equal(newPwLogin.status, 200);

  // 7. Expired reset token is rejected
  const secondForgot = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/forgot-password',
    body: { email: 'maya@example.com' },
  });
  assert.equal(secondForgot.status, 200);
  const secondToken = new URL(sentEmails[1].resetUrl).searchParams.get('token') ?? '';
  fakeNow = new Date(fakeNow.getTime() + PASSWORD_RESET_TTL_MS + 1000);
  const expiredReset = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/reset-password',
    body: { token: secondToken, newPassword: 'ExpiredTestPassword1!' },
  });
  assert.equal(expiredReset.status, 400);
  assert.equal(expiredReset.body.code, 'INVALID_OR_EXPIRED_TOKEN');

  // 8. Rate limiter enforces 429 on forgot-password
  for (let i = 0; i < 2; i++) {
    await dispatchExpress(app, {
      method: 'POST',
      url: '/api/auth/forgot-password',
      body: { email: 'nobody@example.com' },
    });
  }
  const rateLimitedForgot = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/forgot-password',
    body: { email: 'nobody@example.com' },
  });
  assert.equal(rateLimitedForgot.status, 429);
  assert.equal(rateLimitedForgot.body.code, 'RATE_LIMITED');
});

test('Password reset email template includes branding, expiry, ignore warning, and open-redirect-safe base URL resolution', () => {
  const email = buildPasswordResetEmailContent({
    to: 'user@example.com',
    recipientName: '<script>alert(1)</script> Alex',
    resetUrl: 'https://rolespring.example.com/reset-password?token=abc123',
    expiresMinutes: 20,
  });

  assert.match(email.subject, /RoleSpring/);
  assert.match(email.html, /RoleSpring/);
  assert.match(email.html, /20 minutes/);
  assert.match(email.html, /safely ignore this email/i);
  assert.equal(email.html.includes('<script>'), false);
  assert.match(email.text, /https:\/\/rolespring\.example\.com\/reset-password\?token=abc123/);

  const prevAppUrl = process.env.APP_URL;
  const prevNodeEnv = process.env.NODE_ENV;
  try {
    process.env.APP_URL = 'https://rolespring-dusky.vercel.app/ignored-path';
    process.env.NODE_ENV = 'production';
    const spoofedReq = {
      headers: { host: 'evil-attacker.com', 'x-forwarded-host': 'evil-attacker.com' },
    } as any;
    assert.equal(resolveAppBaseUrl(spoofedReq), 'https://rolespring-dusky.vercel.app');

    delete process.env.APP_URL;
    delete process.env.VERCEL_URL;
    assert.equal(resolveAppBaseUrl(spoofedReq), '');
  } finally {
    if (prevAppUrl === undefined) delete process.env.APP_URL;
    else process.env.APP_URL = prevAppUrl;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
  }
});

function createSignedGoogleJwt(options: {
  privateKey: crypto.KeyObject;
  kid: string;
  claims: Record<string, unknown>;
}): string {
  const headerB64 = Buffer.from(
    JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: options.kid })
  ).toString('base64url');
  const payloadB64 = Buffer.from(JSON.stringify(options.claims)).toString('base64url');
  const signature = crypto.sign(
    'RSA-SHA256',
    Buffer.from(`${headerB64}.${payloadB64}`, 'ascii'),
    options.privateKey
  );
  return `${headerB64}.${payloadB64}.${signature.toString('base64url')}`;
}

test('Google and GitHub OAuth flows: new/existing users, account linking, private/unverified emails, cancellation, CSRF/replay, logout, and existing auth preservation', async () => {
  const { store, usersByEmail, sessionsByTokenHash, oauthAccountsByProviderId } =
    createInMemoryAuthStore();
  let fakeNow = new Date('2026-12-09T12:00:00.000Z');

  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const publicJwk = publicKey.export({ format: 'jwk' }) as Record<string, unknown>;
  const googleJwk: GoogleJwk = {
    kid: 'google-test-kid-1',
    kty: 'RSA',
    alg: 'RS256',
    use: 'sig',
    n: String(publicJwk.n),
    e: String(publicJwk.e),
  };

  let googleMode: 'new_user' | 'existing_link' | 'unverified' | 'invalid_client' = 'new_user';
  let githubMode: 'new_private_email' | 'unverified_only' | 'conflict_sub' | 'invalid_client' =
    'new_private_email';
  let lastGoogleCodeChallenge = '';
  let lastGitHubCodeChallenge = '';
  let lastGoogleNonce = '';

  const oauthFetch = async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const bodyParams = new URLSearchParams(typeof init?.body === 'string' ? init.body : '');

    if (url === 'https://oauth2.googleapis.com/token') {
      if (googleMode === 'invalid_client') {
        return new Response(JSON.stringify({ error: 'invalid_client' }), { status: 401 });
      }
      const verifier = bodyParams.get('code_verifier') ?? '';
      assert.equal(computePkceCodeChallenge(verifier), lastGoogleCodeChallenge);

      const isLink = googleMode === 'existing_link';
      const idToken = createSignedGoogleJwt({
        privateKey,
        kid: googleJwk.kid,
        claims: {
          iss: 'https://accounts.google.com',
          aud: 'google-client-id-test',
          sub: isLink ? 'google-sub-linked' : 'google-sub-1',
          email: isLink ? 'pwuser@example.com' : 'google.new@example.com',
          email_verified: googleMode !== 'unverified',
          name: isLink ? 'PW User Google' : 'Grace Hopper',
          picture: 'https://lh3.googleusercontent.com/avatar.png',
          nonce: lastGoogleNonce,
          exp: Math.floor(fakeNow.getTime() / 1000) + 300,
        },
      });
      return new Response(
        JSON.stringify({ access_token: 'g_tok', id_token: idToken, token_type: 'Bearer' }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (url === 'https://github.com/login/oauth/access_token') {
      if (githubMode === 'invalid_client') {
        return new Response(
          JSON.stringify({ error: 'incorrect_client_credentials' }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      const verifier = bodyParams.get('code_verifier') ?? '';
      assert.equal(computePkceCodeChallenge(verifier), lastGitHubCodeChallenge);
      return new Response(
        JSON.stringify({ access_token: 'gh_tok', token_type: 'bearer', scope: 'read:user user:email' }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (url === 'https://api.github.com/user') {
      return new Response(
        JSON.stringify({
          id: githubMode === 'conflict_sub' ? 999999 : 123456,
          login: 'octocat',
          name: 'Ada Lovelace',
          email: null, // private email omitted from /user
          avatar_url: 'https://avatars.githubusercontent.com/u/123456?v=4',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (url === 'https://api.github.com/user/emails') {
      if (githubMode === 'unverified_only') {
        return new Response(
          JSON.stringify([{ email: 'unverified@example.com', primary: true, verified: false }]),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      const email =
        githubMode === 'conflict_sub' ? 'ada.private@example.com' : 'ada.private@example.com';
      return new Response(
        JSON.stringify([
          { email: 'unverified-secondary@example.com', primary: false, verified: false },
          { email, primary: true, verified: true },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    throw new Error(`Unexpected OAuth fetch URL in test: ${url}`);
  };

  const sentEmails: PasswordResetEmailPayload[] = [];
  const mockEmailService: EmailService = {
    isConfigured: true,
    async sendPasswordResetEmail(payload) {
      sentEmails.push(payload);
      return { sent: true, mode: 'smtp' };
    },
  };

  const app = createExpressApp({
    authStore: store,
    emailService: mockEmailService,
    appBaseUrl: 'https://rolespring.example.com',
    oauthConfig: {
      google: { clientId: 'google-client-id-test', clientSecret: 'google-secret-test' },
      github: { clientId: 'github-client-id-test', clientSecret: 'github-secret-test' },
    },
    oauthFetch,
    googleJwksKeys: [googleJwk],
    geminiApiKey: 'MY_GEMINI_API_KEY',
  });

  // Override `now` in a dedicated router too? `createExpressApp` uses real Date; keep fakeNow synchronized with real clock window.
  fakeNow = new Date();

  const startOAuth = async (provider: 'google' | 'github') => {
    const res = await dispatchExpress(app, {
      method: 'GET',
      url: `/api/auth/oauth/${provider}`,
    });
    assert.equal(res.status, 302);
    const location = String(res.headers.location);
    const authUrl = new URL(location);
    const state = authUrl.searchParams.get('state') ?? '';
    const codeChallenge = authUrl.searchParams.get('code_challenge') ?? '';
    const nonce = authUrl.searchParams.get('nonce') ?? '';
    const binding = extractCookieValueByName(res.headers['set-cookie'], OAUTH_STATE_COOKIE_NAME);
    assert.ok(state.length >= 32);
    assert.ok(codeChallenge.length >= 32);
    assert.ok(binding.length >= 32);
    if (provider === 'google') {
      lastGoogleCodeChallenge = codeChallenge;
      lastGoogleNonce = nonce;
    } else {
      lastGitHubCodeChallenge = codeChallenge;
    }
    return { state, binding };
  };

  // 1. New user signs in using Google
  googleMode = 'new_user';
  const g1 = await startOAuth('google');
  const g1Cb = await dispatchExpress(app, {
    method: 'GET',
    url: `/api/auth/oauth/google/callback?code=g_code_1&state=${encodeURIComponent(g1.state)}`,
    headers: { cookie: `${OAUTH_STATE_COOKIE_NAME}=${g1.binding}` },
  });
  assert.equal(g1Cb.status, 302);
  assert.equal(g1Cb.headers.location, 'https://rolespring.example.com/');
  const googleSessionToken = extractSessionCookieValue(g1Cb.headers['set-cookie']);
  assert.ok(googleSessionToken);
  const gUser = usersByEmail.get('google.new@example.com');
  assert.ok(gUser);
  assert.equal(gUser.passwordHash, null);
  assert.equal(gUser.avatarUrl, 'https://lh3.googleusercontent.com/avatar.png');
  assert.equal(oauthAccountsByProviderId.has('google:google-sub-1'), true);

  // OAuth-only user attempting password login receives generic 401
  const oauthPwLogin = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/login',
    body: { email: 'google.new@example.com', password: 'AnyPassword123!' },
  });
  assert.equal(oauthPwLogin.status, 401);

  // 2. Existing Google user signs in again (no duplicate User created)
  const userCountAfterGoogle1 = usersByEmail.size;
  const g2 = await startOAuth('google');
  const g2Cb = await dispatchExpress(app, {
    method: 'GET',
    url: `/api/auth/oauth/google/callback?code=g_code_2&state=${encodeURIComponent(g2.state)}`,
    headers: { cookie: `${OAUTH_STATE_COOKIE_NAME}=${g2.binding}` },
  });
  assert.equal(g2Cb.status, 302);
  assert.equal(g2Cb.headers.location, 'https://rolespring.example.com/');
  assert.equal(usersByEmail.size, userCountAfterGoogle1);

  // 8a. Replay attack with already-used OAuth state is rejected
  const replayCb = await dispatchExpress(app, {
    method: 'GET',
    url: `/api/auth/oauth/google/callback?code=g_code_2&state=${encodeURIComponent(g2.state)}`,
    headers: { cookie: `${OAUTH_STATE_COOKIE_NAME}=${g2.binding}` },
  });
  assert.equal(replayCb.status, 302);
  assert.match(String(replayCb.headers.location), /oauth_error=invalid_state/);

  // 3 & 6. New GitHub user with private email (null on /user, verified on /user/emails)
  githubMode = 'new_private_email';
  const gh1 = await startOAuth('github');
  const gh1Cb = await dispatchExpress(app, {
    method: 'GET',
    url: `/api/auth/oauth/github/callback?code=gh_code_1&state=${encodeURIComponent(gh1.state)}`,
    headers: { cookie: `${OAUTH_STATE_COOKIE_NAME}=${gh1.binding}` },
  });
  assert.equal(gh1Cb.status, 302);
  assert.equal(gh1Cb.headers.location, 'https://rolespring.example.com/');
  const ghSessionToken = extractSessionCookieValue(gh1Cb.headers['set-cookie']);
  assert.ok(ghSessionToken);
  const ghUser = usersByEmail.get('ada.private@example.com');
  assert.ok(ghUser);
  assert.equal(ghUser.name, 'Ada Lovelace');

  // 4. Existing GitHub user signs in again (no duplicate User)
  const userCountAfterGh1 = usersByEmail.size;
  const gh2 = await startOAuth('github');
  const gh2Cb = await dispatchExpress(app, {
    method: 'GET',
    url: `/api/auth/oauth/github/callback?code=gh_code_2&state=${encodeURIComponent(gh2.state)}`,
    headers: { cookie: `${OAUTH_STATE_COOKIE_NAME}=${gh2.binding}` },
  });
  assert.equal(gh2Cb.status, 302);
  assert.equal(gh2Cb.headers.location, 'https://rolespring.example.com/');
  assert.equal(usersByEmail.size, userCountAfterGh1);

  // 5. User cancels OAuth authorization
  const cancelStart = await startOAuth('github');
  const cancelCb = await dispatchExpress(app, {
    method: 'GET',
    url: `/api/auth/oauth/github/callback?error=access_denied&state=${encodeURIComponent(cancelStart.state)}`,
    headers: { cookie: `${OAUTH_STATE_COOKIE_NAME}=${cancelStart.binding}` },
  });
  assert.equal(cancelCb.status, 302);
  assert.match(String(cancelCb.headers.location), /oauth_error=cancelled&provider=github/);

  // 6b. Provider returns only unverified email -> rejected cleanly
  githubMode = 'unverified_only';
  const unvGh = await startOAuth('github');
  const unvGhCb = await dispatchExpress(app, {
    method: 'GET',
    url: `/api/auth/oauth/github/callback?code=gh_code_unv&state=${encodeURIComponent(unvGh.state)}`,
    headers: { cookie: `${OAUTH_STATE_COOKIE_NAME}=${unvGh.binding}` },
  });
  assert.equal(unvGhCb.status, 302);
  assert.match(String(unvGhCb.headers.location), /oauth_error=unverified_email/);
  assert.equal(usersByEmail.has('unverified@example.com'), false);

  googleMode = 'unverified';
  const unvG = await startOAuth('google');
  const unvGCb = await dispatchExpress(app, {
    method: 'GET',
    url: `/api/auth/oauth/google/callback?code=g_code_unv&state=${encodeURIComponent(unvG.state)}`,
    headers: { cookie: `${OAUTH_STATE_COOKIE_NAME}=${unvG.binding}` },
  });
  assert.equal(unvGCb.status, 302);
  assert.match(String(unvGCb.headers.location), /oauth_error=unverified_email/);

  // 7a. Existing email/password user links Google securely via verified email (no duplicate account)
  const regPwRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/register',
    body: {
      name: 'Password User',
      email: 'pwuser@example.com',
      password: 'PwUserPass123!',
    },
  });
  assert.equal(regPwRes.status, 201);
  const pwUserId = regPwRes.body.user.id;
  const userCountBeforeLink = usersByEmail.size;

  googleMode = 'existing_link';
  const linkStart = await startOAuth('google');
  const linkCb = await dispatchExpress(app, {
    method: 'GET',
    url: `/api/auth/oauth/google/callback?code=g_code_link&state=${encodeURIComponent(linkStart.state)}`,
    headers: { cookie: `${OAUTH_STATE_COOKIE_NAME}=${linkStart.binding}` },
  });
  assert.equal(linkCb.status, 302);
  assert.equal(linkCb.headers.location, 'https://rolespring.example.com/');
  assert.equal(usersByEmail.size, userCountBeforeLink);
  assert.equal(oauthAccountsByProviderId.get('google:google-sub-linked')?.userId, pwUserId);

  // 7b. Unauthorized account linking attempt (different GitHub sub for email already linked to GitHub)
  githubMode = 'conflict_sub';
  const conflictStart = await startOAuth('github');
  const conflictCb = await dispatchExpress(app, {
    method: 'GET',
    url: `/api/auth/oauth/github/callback?code=gh_conflict&state=${encodeURIComponent(conflictStart.state)}`,
    headers: { cookie: `${OAUTH_STATE_COOKIE_NAME}=${conflictStart.binding}` },
  });
  assert.equal(conflictCb.status, 302);
  assert.match(String(conflictCb.headers.location), /oauth_error=account_conflict/);

  // 8b. Invalid provider credentials and missing CSRF cookie
  googleMode = 'invalid_client';
  const badCredStart = await startOAuth('google');
  const badCredCb = await dispatchExpress(app, {
    method: 'GET',
    url: `/api/auth/oauth/google/callback?code=g_bad&state=${encodeURIComponent(badCredStart.state)}`,
    headers: { cookie: `${OAUTH_STATE_COOKIE_NAME}=${badCredStart.binding}` },
  });
  assert.equal(badCredCb.status, 302);
  assert.match(String(badCredCb.headers.location), /oauth_error=invalid_credentials/);

  const missingCookieStart = await startOAuth('github');
  const missingCookieCb = await dispatchExpress(app, {
    method: 'GET',
    url: `/api/auth/oauth/github/callback?code=gh_bad&state=${encodeURIComponent(missingCookieStart.state)}`,
  });
  assert.equal(missingCookieCb.status, 302);
  assert.match(String(missingCookieCb.headers.location), /oauth_error=invalid_state/);

  // 12. Protected routes remain protected without cookie and succeed with OAuth session cookie
  const unauthProfile = await dispatchExpress(app, { method: 'GET', url: '/api/auth/me' });
  assert.equal(unauthProfile.status, 401);

  const authMeGoogle = await dispatchExpress(app, {
    method: 'GET',
    url: '/api/auth/me',
    headers: { cookie: `${SESSION_COOKIE_NAME}=${googleSessionToken}` },
  });
  assert.equal(authMeGoogle.status, 200);
  assert.equal(authMeGoogle.body.user.email, 'google.new@example.com');

  // 9. OAuth user successfully logs out
  const logoutRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/logout',
    headers: { cookie: `${SESSION_COOKIE_NAME}=${googleSessionToken}` },
  });
  assert.equal(logoutRes.status, 200);
  assert.equal(sessionsByTokenHash.has(hashSessionToken(googleSessionToken)), false);
  const afterLogoutMe = await dispatchExpress(app, {
    method: 'GET',
    url: '/api/auth/me',
    headers: { cookie: `${SESSION_COOKIE_NAME}=${googleSessionToken}` },
  });
  assert.equal(afterLogoutMe.status, 401);

  // 10 & 11. Existing email/password login + forgot-password/reset-password still work
  const pwLogin = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/login',
    body: { email: 'pwuser@example.com', password: 'PwUserPass123!' },
  });
  assert.equal(pwLogin.status, 200);

  const forgotPw = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/forgot-password',
    body: { email: 'pwuser@example.com' },
  });
  assert.equal(forgotPw.status, 200);
  assert.equal(sentEmails.length, 1);
  const resetTok = new URL(sentEmails[0].resetUrl).searchParams.get('token') ?? '';
  const resetPw = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/reset-password',
    body: { token: resetTok, newPassword: 'NewPwUserPass456!' },
  });
  assert.equal(resetPw.status, 200);
  const newPwLogin = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/login',
    body: { email: 'pwuser@example.com', password: 'NewPwUserPass456!' },
  });
  assert.equal(newPwLogin.status, 200);

  // Also ensure expired OAuthState and unconfigured providers are rejected cleanly
  let expNow = new Date('2026-12-09T12:00:00.000Z');
  const expApp = express();
  expApp.use(
    createAuthRouter({
      getStore: () => store,
      appBaseUrl: 'https://rolespring.example.com',
      oauthConfig: {
        google: { clientId: 'gid', clientSecret: 'gsec' },
        github: null,
      },
      now: () => expNow,
    })
  );

  const unconfiguredRes = await dispatchExpress(expApp, {
    method: 'GET',
    url: '/api/auth/oauth/github',
  });
  assert.equal(unconfiguredRes.status, 302);
  assert.match(String(unconfiguredRes.headers.location), /oauth_error=provider_not_configured/);

  const expStart = await dispatchExpress(expApp, {
    method: 'GET',
    url: '/api/auth/oauth/google',
  });
  const expState = new URL(String(expStart.headers.location)).searchParams.get('state') ?? '';
  const expBinding = extractCookieValueByName(
    expStart.headers['set-cookie'],
    OAUTH_STATE_COOKIE_NAME
  );
  expNow = new Date(expNow.getTime() + OAUTH_STATE_TTL_MS + 1000);
  const expCallback = await dispatchExpress(expApp, {
    method: 'GET',
    url: `/api/auth/oauth/google/callback?code=any&state=${encodeURIComponent(expState)}`,
    headers: { cookie: `${OAUTH_STATE_COOKIE_NAME}=${expBinding}` },
  });
  assert.equal(expCallback.status, 302);
  assert.match(String(expCallback.headers.location), /oauth_error=invalid_state/);
});
