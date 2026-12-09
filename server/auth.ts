import crypto from 'node:crypto';
import { hash as argon2Hash, verify as argon2Verify } from '@node-rs/argon2';
import type { Algorithm } from '@node-rs/argon2';
import type { PrismaClient } from '@prisma/client';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { isProductionRuntime, isVercelRuntime } from './aiClient.js';
import { getPrisma } from './db.js';
import { constantTimeSha256Match } from './oauth.js';
import type { OAuthProvider } from './oauth.ts';

export const SESSION_COOKIE_NAME = 'rs_session';
export const SESSION_TTL_DEFAULT_MS = 24 * 60 * 60 * 1000; // 24 hours
export const SESSION_TTL_REMEMBER_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
export const PASSWORD_RESET_TTL_MINUTES = 20;
export const PASSWORD_RESET_TTL_MS = PASSWORD_RESET_TTL_MINUTES * 60 * 1000; // 20 minutes
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

// Argon2id algorithm enum value (2) avoids isolatedModules const-enum restrictions.
const ARGON2ID_ALGORITHM = 2 as Algorithm;

export const ARGON2ID_OPTIONS = {
  algorithm: ARGON2ID_ALGORITHM,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

// Precomputed dummy Argon2id hash (non-secret constant) used to equalize login latency when user is missing.
let dummyVerifyHashPromise: Promise<string> | null = null;
function getDummyVerifyHash(): Promise<string> {
  if (!dummyVerifyHashPromise) {
    dummyVerifyHashPromise = argon2Hash('rolespring-dummy-password', ARGON2ID_OPTIONS);
  }
  return dummyVerifyHashPromise;
}

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string | null;
  targetRole: string;
  experienceLevel: string;
  skills: string[];
  learningGoals: string[];
  completedGoalsCount: number;
  practiceRuns: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface StoredUserRecord extends AuthenticatedUser {
  passwordHash: string | null;
}

export interface StoredSessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  createdAt: Date;
  lastSeenAt: Date;
  user: StoredUserRecord;
}

export interface CreateUserWithSessionInput {
  name: string;
  email: string;
  passwordHash: string;
  targetRole: string;
  experienceLevel: string;
  skills: string[];
  learningGoals: string[];
  tokenHash: string;
  expiresAt: Date;
}

export interface AuthStore {
  findUserByEmail(email: string): Promise<StoredUserRecord | null>;
  createUserAndSession(input: CreateUserWithSessionInput): Promise<{
    user: AuthenticatedUser;
    sessionId: string;
  }>;
  createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<{ id: string }>;
  findSessionByTokenHash(tokenHash: string): Promise<StoredSessionRecord | null>;
  touchSession(sessionId: string, lastSeenAt: Date): Promise<void>;
  deleteSessionByTokenHash(tokenHash: string): Promise<void>;
  deleteExpiredSessions?(now?: Date): Promise<number>;
  createPasswordResetToken?(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
    now?: Date;
  }): Promise<{ id: string }>;
  consumePasswordResetTokenAndResetPassword?(input: {
    tokenHash: string;
    newPasswordHash: string;
    now: Date;
  }): Promise<{ ok: true; userId: string } | { ok: false; reason: 'invalid_or_expired' }>;
  deleteExpiredPasswordResetTokens?(now?: Date): Promise<number>;
  createOAuthState?(input: {
    provider: OAuthProvider;
    stateHash: string;
    bindingHash: string;
    codeVerifier: string;
    nonce: string | null;
    expiresAt: Date;
  }): Promise<{ id: string }>;
  consumeOAuthState?(input: {
    provider: OAuthProvider;
    stateHash: string;
    rawBinding: string;
    now: Date;
  }): Promise<
    | { ok: true; codeVerifier: string; nonce: string | null }
    | { ok: false; reason: 'invalid_or_expired' }
  >;
  findOrCreateOAuthUser?(input: {
    provider: OAuthProvider;
    providerAccountId: string;
    email: string;
    emailVerified: boolean;
    name: string;
    avatarUrl: string | null;
  }): Promise<
    | { ok: true; user: AuthenticatedUser; linkedExistingUser: boolean; createdNewUser: boolean }
    | { ok: false; code: 'UNAUTHORIZED_ACCOUNT_LINK' | 'UNVERIFIED_EMAIL' }
  >;
  deleteExpiredOAuthStates?(now?: Date): Promise<number>;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      authSessionId?: string;
    }
  }
}

export const SAFE_USER_SELECT = {
  id: true,
  name: true,
  email: true,
  avatarUrl: true,
  targetRole: true,
  experienceLevel: true,
  skills: true,
  learningGoals: true,
  completedGoalsCount: true,
  practiceRuns: true,
  createdAt: true,
  updatedAt: true,
} as const;

export function toPublicUser(user: AuthenticatedUser | StoredUserRecord): AuthenticatedUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    avatarUrl: user.avatarUrl ?? null,
    targetRole: user.targetRole,
    experienceLevel: user.experienceLevel,
    skills: Array.isArray(user.skills) ? [...user.skills] : [],
    learningGoals: Array.isArray(user.learningGoals) ? [...user.learningGoals] : [],
    completedGoalsCount: user.completedGoalsCount,
    practiceRuns: user.practiceRuns,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export function normalizeEmail(rawEmail: string): string {
  return rawEmail.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  if (!email || email.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export async function hashPassword(plainPassword: string): Promise<string> {
  return argon2Hash(plainPassword, ARGON2ID_OPTIONS);
}

export async function verifyPassword(
  passwordHash: string | null | undefined,
  plainPassword: string
): Promise<boolean> {
  if (!passwordHash || !plainPassword) return false;
  try {
    return await argon2Verify(passwordHash, plainPassword);
  } catch {
    return false;
  }
}

export async function dummyPasswordVerify(plainPassword: string): Promise<void> {
  try {
    const dummyHash = await getDummyVerifyHash();
    await argon2Verify(dummyHash, plainPassword || 'fallback');
  } catch {
    // Ignore errors in timing-equalization fallback
  }
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export const generateResetToken = generateSessionToken;
export const hashResetToken = hashSessionToken;

export function validateNewPassword(password: unknown): string | null {
  if (typeof password !== 'string') {
    return `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`;
  }
  if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
    return `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`;
  }
  if (!password.trim()) {
    return 'Password cannot consist only of whitespace.';
  }
  return null;
}

export function computeSessionExpiry(
  rememberMe: boolean,
  now: Date = new Date()
): { expiresAt: Date; maxAgeSeconds: number } {
  const ttlMs = rememberMe ? SESSION_TTL_REMEMBER_MS : SESSION_TTL_DEFAULT_MS;
  return {
    expiresAt: new Date(now.getTime() + ttlMs),
    maxAgeSeconds: Math.floor(ttlMs / 1000),
  };
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  if (!cookieHeader) return {};
  const result: Record<string, string> = {};
  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    const rawVal = part.slice(eqIndex + 1).trim();
    if (!key) continue;
    try {
      result[key] = decodeURIComponent(rawVal);
    } catch {
      result[key] = rawVal;
    }
  }
  return result;
}

export function isLocalHostname(hostname: string | undefined): boolean {
  if (!hostname) return false;
  const hostOnly = hostname.split(':')[0].trim().toLowerCase();
  return hostOnly === 'localhost' || hostOnly === '127.0.0.1' || hostOnly === '::1';
}

export function shouldUseSecureCookie(req?: Request): boolean {
  if (isVercelRuntime()) return true;
  if (req?.secure) return true;
  const forwardedProto = String(req?.headers['x-forwarded-proto'] ?? '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (forwardedProto === 'https') return true;
  if (isProductionRuntime()) {
    const hostHeader = String(req?.headers['x-forwarded-host'] ?? req?.headers.host ?? '');
    if (hostHeader && !isLocalHostname(hostHeader)) {
      return true;
    }
  }
  return false;
}

export function formatSessionCookieHeader(
  rawToken: string,
  maxAgeSeconds: number,
  options: { secure?: boolean } = {}
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

export function clearSessionCookieHeader(options: { secure?: boolean } = {}): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

const PRISMA_TX_OPTIONS = {
  maxWait: 15_000,
  timeout: 20_000,
} as const;

export function createPrismaAuthStore(prisma: PrismaClient = getPrisma()): AuthStore {
  return {
    async findUserByEmail(email: string): Promise<StoredUserRecord | null> {
      return prisma.user.findUnique({
        where: { email },
      });
    },

    async createUserAndSession(input: CreateUserWithSessionInput) {
      return prisma.$transaction(async (tx) => {
        const createdUser = await tx.user.create({
          data: {
            name: input.name,
            email: input.email,
            passwordHash: input.passwordHash,
            targetRole: input.targetRole,
            experienceLevel: input.experienceLevel,
            skills: input.skills,
            learningGoals: input.learningGoals,
          },
          select: SAFE_USER_SELECT,
        });

        const createdSession = await tx.session.create({
          data: {
            userId: createdUser.id,
            tokenHash: input.tokenHash,
            expiresAt: input.expiresAt,
          },
          select: { id: true },
        });

        return {
          user: toPublicUser(createdUser),
          sessionId: createdSession.id,
        };
      }, PRISMA_TX_OPTIONS);
    },

    async createSession(input) {
      return prisma.session.create({
        data: {
          userId: input.userId,
          tokenHash: input.tokenHash,
          expiresAt: input.expiresAt,
        },
        select: { id: true },
      });
    },

    async findSessionByTokenHash(tokenHash: string): Promise<StoredSessionRecord | null> {
      return prisma.session.findUnique({
        where: { tokenHash },
        include: { user: true },
      });
    },

    async touchSession(sessionId: string, lastSeenAt: Date): Promise<void> {
      await prisma.session.update({
        where: { id: sessionId },
        data: { lastSeenAt },
      });
    },

    async deleteSessionByTokenHash(tokenHash: string): Promise<void> {
      await prisma.session.deleteMany({
        where: { tokenHash },
      });
    },

    async deleteExpiredSessions(now: Date = new Date()): Promise<number> {
      const result = await prisma.session.deleteMany({
        where: {
          expiresAt: {
            lte: now,
          },
        },
      });
      return result.count;
    },

    async createPasswordResetToken(input) {
      const now = input.now ?? new Date();
      return prisma.$transaction(async (tx) => {
        // Invalidate any prior unused reset tokens for this user so only the latest link is valid.
        await tx.passwordResetToken.updateMany({
          where: {
            userId: input.userId,
            usedAt: null,
          },
          data: {
            usedAt: now,
          },
        });

        return tx.passwordResetToken.create({
          data: {
            userId: input.userId,
            tokenHash: input.tokenHash,
            expiresAt: input.expiresAt,
          },
          select: { id: true },
        });
      }, PRISMA_TX_OPTIONS);
    },

    async consumePasswordResetTokenAndResetPassword(input) {
      // Pre-check outside transaction so invalid tokens exit fast and warm up the pg.Pool connection.
      const record = await prisma.passwordResetToken.findUnique({
        where: { tokenHash: input.tokenHash },
        select: {
          id: true,
          userId: true,
          expiresAt: true,
          usedAt: true,
        },
      });

      if (!record || record.usedAt !== null || record.expiresAt.getTime() <= input.now.getTime()) {
        return { ok: false, reason: 'invalid_or_expired' } as const;
      }

      return prisma.$transaction(async (tx) => {
        // Atomic single-use claim prevents concurrent reset attempts from reusing the token.
        const claimed = await tx.passwordResetToken.updateMany({
          where: {
            id: record.id,
            usedAt: null,
            expiresAt: { gt: input.now },
          },
          data: {
            usedAt: input.now,
          },
        });

        if (claimed.count !== 1) {
          return { ok: false, reason: 'invalid_or_expired' } as const;
        }

        await tx.user.update({
          where: { id: record.userId },
          data: { passwordHash: input.newPasswordHash },
        });

        await tx.passwordResetToken.updateMany({
          where: {
            userId: record.userId,
            usedAt: null,
          },
          data: {
            usedAt: input.now,
          },
        });

        // Revoke all existing sessions so stolen/old sessions cannot persist after password reset.
        await tx.session.deleteMany({
          where: { userId: record.userId },
        });

        return { ok: true, userId: record.userId } as const;
      }, PRISMA_TX_OPTIONS);
    },

    async deleteExpiredPasswordResetTokens(now: Date = new Date()): Promise<number> {
      const result = await prisma.passwordResetToken.deleteMany({
        where: {
          expiresAt: {
            lte: now,
          },
        },
      });
      return result.count;
    },

    async createOAuthState(input) {
      return prisma.oAuthState.create({
        data: {
          provider: input.provider,
          stateHash: input.stateHash,
          bindingHash: input.bindingHash,
          codeVerifier: input.codeVerifier,
          nonce: input.nonce,
          expiresAt: input.expiresAt,
        },
        select: { id: true },
      });
    },

    async consumeOAuthState(input) {
      const record = await prisma.oAuthState.findUnique({
        where: { stateHash: input.stateHash },
        select: {
          id: true,
          provider: true,
          bindingHash: true,
          codeVerifier: true,
          nonce: true,
          expiresAt: true,
          usedAt: true,
        },
      });

      if (
        !record ||
        record.provider !== input.provider ||
        record.usedAt !== null ||
        record.expiresAt.getTime() <= input.now.getTime() ||
        !constantTimeSha256Match(input.rawBinding, record.bindingHash)
      ) {
        return { ok: false, reason: 'invalid_or_expired' } as const;
      }

      return prisma.$transaction(async (tx) => {
        const claimed = await tx.oAuthState.updateMany({
          where: {
            id: record.id,
            provider: input.provider,
            usedAt: null,
            expiresAt: { gt: input.now },
          },
          data: {
            usedAt: input.now,
          },
        });

        if (claimed.count !== 1) {
          return { ok: false, reason: 'invalid_or_expired' } as const;
        }

        return {
          ok: true,
          codeVerifier: record.codeVerifier,
          nonce: record.nonce,
        } as const;
      }, PRISMA_TX_OPTIONS);
    },

    async findOrCreateOAuthUser(input) {
      const normalizedEmail = normalizeEmail(input.email);
      if (!input.emailVerified || !isValidEmail(normalizedEmail)) {
        return { ok: false, code: 'UNVERIFIED_EMAIL' } as const;
      }

      return prisma.$transaction(async (tx) => {
        // 1. Existing linked OAuth account takes precedence.
        const existingOAuth = await tx.oAuthAccount.findUnique({
          where: {
            provider_providerAccountId: {
              provider: input.provider,
              providerAccountId: input.providerAccountId,
            },
          },
          include: {
            user: true,
          },
        });

        if (existingOAuth) {
          if (
            existingOAuth.email !== normalizedEmail ||
            (input.avatarUrl && existingOAuth.avatarUrl !== input.avatarUrl)
          ) {
            await tx.oAuthAccount.update({
              where: { id: existingOAuth.id },
              data: {
                email: normalizedEmail,
                ...(input.avatarUrl ? { avatarUrl: input.avatarUrl } : {}),
              },
            });
          }

          let userRecord = existingOAuth.user;
          if (!userRecord.avatarUrl && input.avatarUrl) {
            userRecord = await tx.user.update({
              where: { id: userRecord.id },
              data: { avatarUrl: input.avatarUrl },
            });
          }

          return {
            ok: true,
            user: toPublicUser(userRecord),
            linkedExistingUser: false,
            createdNewUser: false,
          } as const;
        }

        // 2. Match existing user solely by provider-verified email.
        const existingUser = await tx.user.findUnique({
          where: { email: normalizedEmail },
          include: {
            oauthAccounts: {
              where: { provider: input.provider },
              select: { id: true, providerAccountId: true },
            },
          },
        });

        if (existingUser) {
          // Reject if this user already linked a different account for the same provider.
          if (existingUser.oauthAccounts.length > 0) {
            return { ok: false, code: 'UNAUTHORIZED_ACCOUNT_LINK' } as const;
          }

          await tx.oAuthAccount.create({
            data: {
              userId: existingUser.id,
              provider: input.provider,
              providerAccountId: input.providerAccountId,
              email: normalizedEmail,
              avatarUrl: input.avatarUrl,
            },
          });

          let updatedUser = existingUser;
          if (!existingUser.avatarUrl && input.avatarUrl) {
            updatedUser = await tx.user.update({
              where: { id: existingUser.id },
              data: { avatarUrl: input.avatarUrl },
              include: {
                oauthAccounts: {
                  where: { provider: input.provider },
                  select: { id: true, providerAccountId: true },
                },
              },
            });
          }

          return {
            ok: true,
            user: toPublicUser(updatedUser),
            linkedExistingUser: true,
            createdNewUser: false,
          } as const;
        }

        // 3. Create new OAuth user (passwordHash remains null) + linked OAuthAccount atomically.
        const createdUser = await tx.user.create({
          data: {
            name: input.name,
            email: normalizedEmail,
            passwordHash: null,
            avatarUrl: input.avatarUrl,
            oauthAccounts: {
              create: {
                provider: input.provider,
                providerAccountId: input.providerAccountId,
                email: normalizedEmail,
                avatarUrl: input.avatarUrl,
              },
            },
          },
          select: SAFE_USER_SELECT,
        });

        return {
          ok: true,
          user: toPublicUser(createdUser),
          linkedExistingUser: false,
          createdNewUser: true,
        } as const;
      }, PRISMA_TX_OPTIONS);
    },

    async deleteExpiredOAuthStates(now: Date = new Date()): Promise<number> {
      const result = await prisma.oAuthState.deleteMany({
        where: {
          expiresAt: {
            lte: now,
          },
        },
      });
      return result.count;
    },
  };
}

export interface RateLimiterOptions {
  windowMs: number;
  maxRequests: number;
  keyPrefix?: string;
  keyGenerator?: (req: Request) => string;
  message?: string;
}

export function extractClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  const firstHop = Array.isArray(forwarded)
    ? forwarded[0]
    : typeof forwarded === 'string'
    ? forwarded.split(',')[0]
    : undefined;
  return firstHop?.trim() || req.socket?.remoteAddress || 'unknown';
}

export function createRateLimiter(options: RateLimiterOptions): RequestHandler {
  const hits = new Map<string, { count: number; resetAt: number }>();
  const prefix = options.keyPrefix ?? 'rl';
  const keyGenerator = options.keyGenerator ?? ((req: Request) => extractClientIp(req));
  const limitMessage =
    options.message ??
    'Too many authentication attempts. Please wait a moment and try again.';

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    // Opportunistic pruning prevents unbounded map growth in warm serverless instances.
    if (hits.size > 500) {
      for (const [k, entry] of hits.entries()) {
        if (entry.resetAt <= now) hits.delete(k);
      }
    }

    const key = `${prefix}:${keyGenerator(req)}`;
    const existing = hits.get(key);
    if (!existing || existing.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + options.windowMs });
      return next();
    }

    if (existing.count >= options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        success: false,
        code: 'RATE_LIMITED',
        message: limitMessage,
      });
    }

    existing.count += 1;
    return next();
  };
}

function extractOriginHost(rawHeader: string | undefined): string | null {
  if (!rawHeader) return null;
  try {
    return new URL(rawHeader).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Validates Origin/Referer headers on browser state-changing requests to prevent CSRF.
 * Allows requests with matching Host/X-Forwarded-Host (or local dev loopback origins)
 * as well as non-browser calls that omit Origin and Referer.
 */
export function requireSameOrigin(req: Request, res: Response, next: NextFunction): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    next();
    return;
  }

  const originHeader =
    typeof req.headers.origin === 'string' ? req.headers.origin : undefined;
  const refererHeader =
    typeof req.headers.referer === 'string' ? req.headers.referer : undefined;

  const sourceHeader = originHeader ?? refererHeader;
  if (!sourceHeader) {
    next();
    return;
  }

  const sourceHost = extractOriginHost(sourceHeader);
  if (!sourceHost) {
    res.status(403).json({
      success: false,
      code: 'FORBIDDEN_ORIGIN',
      message: 'Invalid request origin.',
    });
    return;
  }

  const forwardedHost = String(req.headers['x-forwarded-host'] ?? '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  const hostHeader = String(req.headers.host ?? '')
    .trim()
    .toLowerCase();

  const allowedHosts = new Set<string>();
  if (forwardedHost) allowedHosts.add(forwardedHost);
  if (hostHeader) allowedHosts.add(hostHeader);
  const appUrl = process.env.APP_URL?.trim();
  if (appUrl) {
    const appHost = extractOriginHost(appUrl);
    if (appHost) allowedHosts.add(appHost);
  }
  const vercelUrl = process.env.VERCEL_URL?.trim();
  if (vercelUrl) {
    allowedHosts.add(vercelUrl.toLowerCase());
  }

  if (allowedHosts.has(sourceHost)) {
    next();
    return;
  }

  // In local non-production dev, allow localhost/127.0.0.1 origin mismatches across dev ports.
  if (!isProductionRuntime() && isLocalHostname(sourceHost)) {
    const targetHost = forwardedHost || hostHeader;
    if (!targetHost || isLocalHostname(targetHost)) {
      next();
      return;
    }
  }

  res.status(403).json({
    success: false,
    code: 'FORBIDDEN_ORIGIN',
    message: 'Cross-origin authentication requests are not permitted.',
  });
}

export interface RequireAuthOptions {
  getStore?: () => AuthStore;
  now?: () => Date;
}

export function createRequireAuthMiddleware(options: RequireAuthOptions = {}): RequestHandler {
  const getStore = options.getStore ?? (() => createPrismaAuthStore());
  const nowFn = options.now ?? (() => new Date());

  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const cookies = parseCookies(req.headers.cookie);
      const rawToken = cookies[SESSION_COOKIE_NAME]?.trim();
      if (!rawToken) {
        return res.status(401).json({
          success: false,
          code: 'UNAUTHORIZED',
          message: 'Authentication required.',
        });
      }

      const tokenHash = hashSessionToken(rawToken);
      const store = getStore();
      const session = await store.findSessionByTokenHash(tokenHash);

      if (!session) {
        return res.status(401).json({
          success: false,
          code: 'UNAUTHORIZED',
          message: 'Invalid or expired session.',
        });
      }

      const now = nowFn();
      if (session.expiresAt.getTime() <= now.getTime()) {
        await store.deleteSessionByTokenHash(tokenHash).catch(() => undefined);
        res.setHeader(
          'Set-Cookie',
          clearSessionCookieHeader({ secure: shouldUseSecureCookie(req) })
        );
        return res.status(401).json({
          success: false,
          code: 'SESSION_EXPIRED',
          message: 'Session has expired. Please sign in again.',
        });
      }

      req.user = toPublicUser(session.user);
      req.authSessionId = session.id;

      // Throttle lastSeenAt writes (only update if > 5 minutes stale).
      if (now.getTime() - session.lastSeenAt.getTime() > 5 * 60 * 1000) {
        void store.touchSession(session.id, now).catch(() => undefined);
      }

      return next();
    } catch (err) {
      console.error('Authentication check failed:', err instanceof Error ? err.message : 'Unknown error');
      return res.status(500).json({
        success: false,
        code: 'AUTH_INTERNAL_ERROR',
        message: 'Unable to verify authentication session.',
      });
    }
  };
}

export const requireAuth: RequestHandler = createRequireAuthMiddleware();
