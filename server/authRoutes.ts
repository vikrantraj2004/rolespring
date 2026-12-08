import express, { Router } from 'express';
import type { Request, RequestHandler, Response } from 'express';
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  PASSWORD_RESET_TTL_MINUTES,
  PASSWORD_RESET_TTL_MS,
  SESSION_COOKIE_NAME,
  clearSessionCookieHeader,
  computeSessionExpiry,
  createPrismaAuthStore,
  createRateLimiter,
  createRequireAuthMiddleware,
  dummyPasswordVerify,
  formatSessionCookieHeader,
  generateResetToken,
  generateSessionToken,
  hashPassword,
  hashResetToken,
  hashSessionToken,
  isValidEmail,
  normalizeEmail,
  parseCookies,
  requireSameOrigin,
  shouldUseSecureCookie,
  toPublicUser,
  validateNewPassword,
  verifyPassword,
} from './auth.js';
import type { AuthStore } from './auth.ts';
import { createEmailService, resolveAppBaseUrl } from './email.js';
import type { EmailService } from './email.ts';

export interface AuthRouterOptions {
  getStore?: () => AuthStore;
  getEmailService?: () => EmailService;
  appBaseUrl?: string;
  loginRateLimiter?: RequestHandler;
  registerRateLimiter?: RequestHandler;
  forgotPasswordRateLimiter?: RequestHandler;
  resetPasswordRateLimiter?: RequestHandler;
  now?: () => Date;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeOptionalStringList(value: unknown, maxItems = 50): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed.slice(0, 80));
    if (result.length >= maxItems) break;
  }
  return result;
}

function isPrismaUniqueEmailError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: unknown }).code === 'P2002'
  );
}

export function createAuthRouter(options: AuthRouterOptions = {}): Router {
  const router = express.Router();
  const getStore = options.getStore ?? (() => createPrismaAuthStore());
  const defaultEmailService = options.getEmailService ? null : createEmailService();
  const getEmailService = options.getEmailService ?? (() => defaultEmailService!);
  const nowFn = options.now ?? (() => new Date());

  const registerLimiter =
    options.registerRateLimiter ??
    createRateLimiter({
      windowMs: 15 * 60 * 1000,
      maxRequests: 10,
      keyPrefix: 'auth_register',
    });

  const loginLimiter =
    options.loginRateLimiter ??
    createRateLimiter({
      windowMs: 15 * 60 * 1000,
      maxRequests: 20,
      keyPrefix: 'auth_login',
    });

  const forgotPasswordLimiter =
    options.forgotPasswordRateLimiter ??
    createRateLimiter({
      windowMs: 15 * 60 * 1000,
      maxRequests: 5,
      keyPrefix: 'auth_forgot_password',
      message: 'Too many password reset requests. Please wait a few minutes and try again.',
    });

  const resetPasswordLimiter =
    options.resetPasswordRateLimiter ??
    createRateLimiter({
      windowMs: 15 * 60 * 1000,
      maxRequests: 10,
      keyPrefix: 'auth_reset_password',
      message: 'Too many password reset attempts. Please wait a few minutes and try again.',
    });

  const requireAuthMiddleware = createRequireAuthMiddleware({ getStore, now: nowFn });

  let lastExpiredCleanupAtMs = 0;
  const cleanupExpiredSessionsIfDue = (store: AuthStore, now: Date) => {
    if (now.getTime() - lastExpiredCleanupAtMs < 60 * 60 * 1000) return;
    lastExpiredCleanupAtMs = now.getTime();
    if (store.deleteExpiredSessions) {
      void store.deleteExpiredSessions(now).catch(() => undefined);
    }
    if (store.deleteExpiredPasswordResetTokens) {
      void store.deleteExpiredPasswordResetTokens(now).catch(() => undefined);
    }
  };

  router.post(
    '/api/auth/register',
    requireSameOrigin,
    registerLimiter,
    async (req: Request, res: Response) => {
      if (!isPlainObject(req.body)) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_REQUEST_BODY',
          message: 'Request body must be a JSON object.',
        });
      }

      const rawName = typeof req.body.name === 'string' ? req.body.name.trim() : '';
      const rawEmail = typeof req.body.email === 'string' ? req.body.email : '';
      const password = typeof req.body.password === 'string' ? req.body.password : '';
      const rememberMe = req.body.rememberMe === true;

      if (!rawName || rawName.length > 100) {
        return res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          message: 'Please provide a valid name (1 to 100 characters).',
        });
      }

      const email = normalizeEmail(rawEmail);
      if (!isValidEmail(email)) {
        return res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          message: 'Please provide a valid email address.',
        });
      }

      if (password.length < MIN_PASSWORD_LENGTH || password.length > MAX_PASSWORD_LENGTH) {
        return res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          message: `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`,
        });
      }

      const targetRole =
        typeof req.body.targetRole === 'string' && req.body.targetRole.trim()
          ? req.body.targetRole.trim().slice(0, 120)
          : 'Software Engineer';

      const experienceLevel =
        typeof req.body.experienceLevel === 'string' && req.body.experienceLevel.trim()
          ? req.body.experienceLevel.trim().slice(0, 60)
          : 'Beginner';

      const skills = normalizeOptionalStringList(req.body.skills);
      const learningGoals = normalizeOptionalStringList(req.body.learningGoals);

      try {
        const store = getStore();
        const existing = await store.findUserByEmail(email);
        if (existing) {
          return res.status(409).json({
            success: false,
            code: 'EMAIL_EXISTS',
            message: 'An account with this email already exists.',
          });
        }

        const now = nowFn();
        cleanupExpiredSessionsIfDue(store, now);
        const passwordHash = await hashPassword(password);
        const rawToken = generateSessionToken();
        const tokenHash = hashSessionToken(rawToken);
        const { expiresAt, maxAgeSeconds } = computeSessionExpiry(rememberMe, now);

        const { user } = await store.createUserAndSession({
          name: rawName,
          email,
          passwordHash,
          targetRole,
          experienceLevel,
          skills,
          learningGoals,
          tokenHash,
          expiresAt,
        });

        res.setHeader(
          'Set-Cookie',
          formatSessionCookieHeader(rawToken, maxAgeSeconds, {
            secure: shouldUseSecureCookie(req),
          })
        );

        return res.status(201).json({
          success: true,
          user: toPublicUser(user),
        });
      } catch (err) {
        if (isPrismaUniqueEmailError(err)) {
          return res.status(409).json({
            success: false,
            code: 'EMAIL_EXISTS',
            message: 'An account with this email already exists.',
          });
        }
        console.error(
          'Registration error:',
          err instanceof Error ? err.message : 'Unexpected registration failure'
        );
        return res.status(500).json({
          success: false,
          code: 'AUTH_INTERNAL_ERROR',
          message: 'Unable to register account right now.',
        });
      }
    }
  );

  router.post(
    '/api/auth/login',
    requireSameOrigin,
    loginLimiter,
    async (req: Request, res: Response) => {
      if (!isPlainObject(req.body)) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_REQUEST_BODY',
          message: 'Request body must be a JSON object.',
        });
      }

      const rawEmail = typeof req.body.email === 'string' ? req.body.email : '';
      const password = typeof req.body.password === 'string' ? req.body.password : '';
      const rememberMe = req.body.rememberMe === true;

      const email = normalizeEmail(rawEmail);
      if (!isValidEmail(email) || !password || password.length > MAX_PASSWORD_LENGTH) {
        return res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          message: 'Please provide a valid email address and password.',
        });
      }

      try {
        const store = getStore();
        const user = await store.findUserByEmail(email);

        if (!user) {
          await dummyPasswordVerify(password);
          return res.status(401).json({
            success: false,
            code: 'INVALID_CREDENTIALS',
            message: 'Invalid email or password.',
          });
        }

        const isMatch = await verifyPassword(user.passwordHash, password);
        if (!isMatch) {
          return res.status(401).json({
            success: false,
            code: 'INVALID_CREDENTIALS',
            message: 'Invalid email or password.',
          });
        }

        const now = nowFn();
        cleanupExpiredSessionsIfDue(store, now);
        const rawToken = generateSessionToken();
        const tokenHash = hashSessionToken(rawToken);
        const { expiresAt, maxAgeSeconds } = computeSessionExpiry(rememberMe, now);

        await store.createSession({
          userId: user.id,
          tokenHash,
          expiresAt,
        });

        res.setHeader(
          'Set-Cookie',
          formatSessionCookieHeader(rawToken, maxAgeSeconds, {
            secure: shouldUseSecureCookie(req),
          })
        );

        return res.status(200).json({
          success: true,
          user: toPublicUser(user),
        });
      } catch (err) {
        console.error(
          'Login error:',
          err instanceof Error ? err.message : 'Unexpected login failure'
        );
        return res.status(500).json({
          success: false,
          code: 'AUTH_INTERNAL_ERROR',
          message: 'Unable to sign in right now.',
        });
      }
    }
  );

  router.post(
    '/api/auth/logout',
    requireSameOrigin,
    async (req: Request, res: Response) => {
      try {
        const cookies = parseCookies(req.headers.cookie);
        const rawToken = cookies[SESSION_COOKIE_NAME]?.trim();
        if (rawToken) {
          const store = getStore();
          await store.deleteSessionByTokenHash(hashSessionToken(rawToken));
        }

        res.setHeader(
          'Set-Cookie',
          clearSessionCookieHeader({ secure: shouldUseSecureCookie(req) })
        );
        return res.status(200).json({
          success: true,
          message: 'Logged out successfully.',
        });
      } catch (err) {
        console.error(
          'Logout error:',
          err instanceof Error ? err.message : 'Unexpected logout failure'
        );
        res.setHeader(
          'Set-Cookie',
          clearSessionCookieHeader({ secure: shouldUseSecureCookie(req) })
        );
        return res.status(500).json({
          success: false,
          code: 'AUTH_INTERNAL_ERROR',
          message: 'Unable to complete logout.',
        });
      }
    }
  );

  router.post(
    '/api/auth/forgot-password',
    requireSameOrigin,
    forgotPasswordLimiter,
    async (req: Request, res: Response) => {
      if (!isPlainObject(req.body)) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_REQUEST_BODY',
          message: 'Request body must be a JSON object.',
        });
      }

      const rawEmail = typeof req.body.email === 'string' ? req.body.email : '';
      const email = normalizeEmail(rawEmail);
      if (!isValidEmail(email)) {
        return res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          message: 'Please provide a valid email address.',
        });
      }

      const genericSuccessMessage =
        'If an account with that email exists, a password reset link has been sent.';

      try {
        const store = getStore();
        const now = nowFn();
        cleanupExpiredSessionsIfDue(store, now);

        const user = await store.findUserByEmail(email);
        if (!user || !store.createPasswordResetToken) {
          // Perform lightweight work so missing accounts do not short-circuit noticeably earlier.
          hashResetToken(generateResetToken());
          return res.status(200).json({
            success: true,
            message: genericSuccessMessage,
          });
        }

        const appBaseUrl = resolveAppBaseUrl(req, options.appBaseUrl);
        if (!appBaseUrl) {
          console.error(
            'Password reset link skipped: APP_URL / VERCEL_URL is not configured in production.'
          );
          return res.status(200).json({
            success: true,
            message: genericSuccessMessage,
          });
        }

        const rawToken = generateResetToken();
        const tokenHash = hashResetToken(rawToken);
        const expiresAt = new Date(now.getTime() + PASSWORD_RESET_TTL_MS);

        await store.createPasswordResetToken({
          userId: user.id,
          tokenHash,
          expiresAt,
          now,
        });

        const resetUrl = `${appBaseUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;
        const emailService = getEmailService();
        try {
          await emailService.sendPasswordResetEmail({
            to: user.email,
            recipientName: user.name,
            resetUrl,
            expiresMinutes: PASSWORD_RESET_TTL_MINUTES,
          });
        } catch (emailErr) {
          // Never expose email delivery errors or account existence to the client.
          console.error(
            'Password reset email delivery failed:',
            emailErr instanceof Error ? emailErr.message : 'Unexpected email failure'
          );
        }

        return res.status(200).json({
          success: true,
          message: genericSuccessMessage,
        });
      } catch (err) {
        console.error(
          'Forgot password error:',
          err instanceof Error ? err.message : 'Unexpected forgot-password failure'
        );
        return res.status(500).json({
          success: false,
          code: 'AUTH_INTERNAL_ERROR',
          message: 'Unable to process password reset request right now.',
        });
      }
    }
  );

  router.post(
    '/api/auth/reset-password',
    requireSameOrigin,
    resetPasswordLimiter,
    async (req: Request, res: Response) => {
      if (!isPlainObject(req.body)) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_REQUEST_BODY',
          message: 'Request body must be a JSON object.',
        });
      }

      const rawToken = typeof req.body.token === 'string' ? req.body.token.trim() : '';
      const newPassword =
        typeof req.body.newPassword === 'string'
          ? req.body.newPassword
          : typeof req.body.password === 'string'
          ? req.body.password
          : '';

      if (!rawToken || rawToken.length < 16 || rawToken.length > 512 || /\s/.test(rawToken)) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_OR_EXPIRED_TOKEN',
          message: 'This password reset link is invalid or has expired. Please request a new one.',
        });
      }

      const passwordError = validateNewPassword(newPassword);
      if (passwordError) {
        return res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          message: passwordError,
        });
      }

      try {
        const store = getStore();
        if (!store.consumePasswordResetTokenAndResetPassword) {
          return res.status(500).json({
            success: false,
            code: 'AUTH_INTERNAL_ERROR',
            message: 'Password reset storage is not configured.',
          });
        }

        const now = nowFn();
        const tokenHash = hashResetToken(rawToken);
        const newPasswordHash = await hashPassword(newPassword);

        const result = await store.consumePasswordResetTokenAndResetPassword({
          tokenHash,
          newPasswordHash,
          now,
        });

        if (!result.ok) {
          return res.status(400).json({
            success: false,
            code: 'INVALID_OR_EXPIRED_TOKEN',
            message: 'This password reset link is invalid or has expired. Please request a new one.',
          });
        }

        res.setHeader(
          'Set-Cookie',
          clearSessionCookieHeader({ secure: shouldUseSecureCookie(req) })
        );

        return res.status(200).json({
          success: true,
          message: 'Your password has been reset successfully. You can now sign in with your new password.',
        });
      } catch (err) {
        console.error(
          'Reset password error:',
          err instanceof Error ? err.message : 'Unexpected reset-password failure'
        );
        return res.status(500).json({
          success: false,
          code: 'AUTH_INTERNAL_ERROR',
          message: 'Unable to reset password right now.',
        });
      }
    }
  );

  router.get('/api/auth/me', requireAuthMiddleware, (req: Request, res: Response) => {
    return res.status(200).json({
      success: true,
      user: req.user,
    });
  });

  return router;
}
