import { ApiClientError, apiClient } from './client.ts';
import type { User } from '../types.ts';

export type AuthStatus = 'checking' | 'authenticated' | 'unauthenticated' | 'error';

export interface AuthSessionState {
  status: AuthStatus;
  user: User | null;
  errorMessage: string | null;
}

export const INITIAL_AUTH_SESSION_STATE: AuthSessionState = {
  status: 'checking',
  user: null,
  errorMessage: null,
};

export type AppAuthView = 'loading' | 'error' | 'login' | 'dashboard';
export type AuthSubPage = 'login' | 'forgot-password' | 'reset-password';

export interface AuthRouteLocation {
  page: AuthSubPage;
  resetToken: string;
}

export function resolveAuthRouteFromLocation(
  pathname: string,
  search = ''
): AuthRouteLocation {
  const normalizedPath = pathname.replace(/\/+$/, '') || '/';
  if (normalizedPath === '/forgot-password') {
    return { page: 'forgot-password', resetToken: '' };
  }
  if (normalizedPath === '/reset-password') {
    const params = new URLSearchParams(search);
    const resetToken = (params.get('token') ?? '').trim();
    return { page: 'reset-password', resetToken };
  }
  return { page: 'login', resetToken: '' };
}

export function resolveAppAuthView(state: AuthSessionState): AppAuthView {
  if (state.status === 'checking') return 'loading';
  if (state.status === 'error') return 'error';
  if (state.status === 'authenticated' && state.user) return 'dashboard';
  return 'login';
}

export type AuthApiClient = Pick<
  typeof apiClient,
  'register' | 'login' | 'logout' | 'getCurrentUser' | 'forgotPassword' | 'resetPassword'
>;

export async function restoreAuthSession(
  client: Pick<AuthApiClient, 'getCurrentUser'> = apiClient,
  signal?: AbortSignal
): Promise<AuthSessionState> {
  try {
    const user = await client.getCurrentUser(signal);
    return {
      status: 'authenticated',
      user,
      errorMessage: null,
    };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw err;
    }

    if (err instanceof ApiClientError && err.status === 401) {
      return {
        status: 'unauthenticated',
        user: null,
        errorMessage: null,
      };
    }

    const fallbackMessage =
      err instanceof Error && err.message
        ? err.message
        : 'Unable to verify your session right now. Please retry.';

    return {
      status: 'error',
      user: null,
      errorMessage: fallbackMessage,
    };
  }
}

export async function performLogout(
  client: Pick<AuthApiClient, 'logout'> = apiClient
): Promise<AuthSessionState> {
  try {
    await client.logout();
  } catch (err) {
    console.error('Logout request failed:', err);
  }
  return {
    status: 'unauthenticated',
    user: null,
    errorMessage: null,
  };
}

export interface SubmitAuthFormInput {
  isLogin: boolean;
  name: string;
  email: string;
  password: string;
  targetRole: string;
  rememberMe: boolean;
}

export interface SubmitAuthFormResult {
  ok: boolean;
  user?: User;
  successMessage?: string;
  errorMessage?: string;
}

export function formatAuthErrorMessage(err: unknown, isLogin: boolean): string {
  if (err instanceof ApiClientError) {
    if (err.status === 409 || err.code === 'EMAIL_EXISTS') {
      return err.message || 'An account with this email already exists.';
    }
    if (err.status === 401 || err.code === 'INVALID_CREDENTIALS') {
      return err.message || 'Invalid email or password.';
    }
    if (err.status === 400 || err.status === 429) {
      return err.message;
    }
    if (err.status === 0 || err.code === 'NETWORK_ERROR') {
      return err.message;
    }
    return err.message || (isLogin ? 'Unable to sign in right now.' : 'Unable to register right now.');
  }

  if (err instanceof Error && err.message) {
    return err.message;
  }

  return 'Something went wrong. Please try again.';
}

export async function submitAuthForm(
  input: SubmitAuthFormInput,
  client: Pick<AuthApiClient, 'login' | 'register'> = apiClient
): Promise<SubmitAuthFormResult> {
  const trimmedEmail = input.email.trim();
  const trimmedName = input.name.trim();

  if (!trimmedEmail || !input.password) {
    return { ok: false, errorMessage: 'Please fill in all mandatory fields.' };
  }

  if (!input.isLogin && !trimmedName) {
    return { ok: false, errorMessage: 'Please specify your name.' };
  }

  if (!input.isLogin && input.password.length < 8) {
    return {
      ok: false,
      errorMessage: 'Password must be at least 8 characters long.',
    };
  }

  try {
    if (input.isLogin) {
      const user = await client.login({
        email: trimmedEmail,
        password: input.password,
        rememberMe: input.rememberMe,
      });
      return {
        ok: true,
        user,
        successMessage: 'Welcome back!',
      };
    }

    const user = await client.register({
      name: trimmedName,
      email: trimmedEmail,
      password: input.password,
      targetRole: input.targetRole,
      rememberMe: input.rememberMe,
    });
    return {
      ok: true,
      user,
      successMessage: 'Account registered successfully! Signing you in...',
    };
  } catch (err) {
    return {
      ok: false,
      errorMessage: formatAuthErrorMessage(err, input.isLogin),
    };
  }
}

export function isValidEmailAddress(email: string): boolean {
  const trimmed = email.trim();
  if (!trimmed || trimmed.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed);
}

export interface PasswordStrengthReport {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Too short' | 'Weak' | 'Fair' | 'Good' | 'Strong';
  checks: {
    minLength: boolean;
    hasLower: boolean;
    hasUpper: boolean;
    hasNumber: boolean;
    hasSpecial: boolean;
  };
}

export function evaluatePasswordStrength(password: string): PasswordStrengthReport {
  const checks = {
    minLength: password.length >= 8,
    hasLower: /[a-z]/.test(password),
    hasUpper: /[A-Z]/.test(password),
    hasNumber: /\d/.test(password),
    hasSpecial: /[^A-Za-z0-9]/.test(password),
  };

  if (!checks.minLength) {
    return { score: 0, label: 'Too short', checks };
  }

  const varietyCount =
    Number(checks.hasLower) +
    Number(checks.hasUpper) +
    Number(checks.hasNumber) +
    Number(checks.hasSpecial);
  const lengthBonus = password.length >= 12 ? 1 : 0;
  const rawScore = Math.min(4, Math.max(1, varietyCount + lengthBonus - (varietyCount === 1 ? 0 : 0)));

  if (rawScore <= 1) {
    return { score: 1, label: 'Weak', checks };
  }
  if (rawScore === 2) {
    return { score: 2, label: 'Fair', checks };
  }
  if (rawScore === 3) {
    return { score: 3, label: 'Good', checks };
  }
  return { score: 4, label: 'Strong', checks };
}

export interface PasswordResetActionResult {
  ok: boolean;
  message?: string;
  errorMessage?: string;
}

export async function submitForgotPassword(
  email: string,
  client: Pick<AuthApiClient, 'forgotPassword'> = apiClient
): Promise<PasswordResetActionResult> {
  const trimmedEmail = email.trim();
  if (!isValidEmailAddress(trimmedEmail)) {
    return {
      ok: false,
      errorMessage: 'Please enter a valid email address.',
    };
  }

  try {
    const res = await client.forgotPassword({ email: trimmedEmail });
    return {
      ok: true,
      message:
        res.message ||
        'If an account with that email exists, a password reset link has been sent.',
    };
  } catch (err) {
    return {
      ok: false,
      errorMessage: formatAuthErrorMessage(err, true),
    };
  }
}

export type OAuthProvider = 'google' | 'github';

export function getOAuthStartUrl(provider: OAuthProvider): string {
  return `/api/auth/oauth/${provider}`;
}

function formatOAuthProviderLabel(rawProvider: string | null): string {
  const normalized = rawProvider?.trim().toLowerCase();
  if (normalized === 'google') return 'Google';
  if (normalized === 'github') return 'GitHub';
  return 'OAuth';
}

export function parseOAuthErrorFromSearch(search: string): string | null {
  if (!search) return null;
  const params = new URLSearchParams(search);
  const code = params.get('oauth_error')?.trim().toLowerCase();
  if (!code) return null;

  const providerLabel = formatOAuthProviderLabel(params.get('provider'));
  switch (code) {
    case 'cancelled':
      return `${providerLabel} sign-in was cancelled. You can try again or sign in with email and password.`;
    case 'provider_not_configured':
      return `${providerLabel} sign-in is not configured on the server yet. Please sign in with email and password.`;
    case 'invalid_state':
      return `Your ${providerLabel} sign-in session expired or could not be verified. Please try again.`;
    case 'invalid_credentials':
      return `${providerLabel} sign-in failed because the provider credentials are invalid or expired.`;
    case 'unverified_email':
      return `Your ${providerLabel} account must have a verified email address to sign in.`;
    case 'account_conflict':
      return `This email is already linked to a different ${providerLabel} account.`;
    case 'server_misconfigured':
      return `${providerLabel} sign-in is temporarily unavailable due to server configuration.`;
    default:
      return `Unable to complete ${providerLabel} sign-in right now. Please try again.`;
  }
}

export async function submitResetPassword(
  input: { token: string; newPassword: string; confirmPassword: string },
  client: Pick<AuthApiClient, 'resetPassword'> = apiClient
): Promise<PasswordResetActionResult> {
  const trimmedToken = input.token.trim();
  if (!trimmedToken) {
    return {
      ok: false,
      errorMessage: 'Your reset link is missing or invalid. Please request a new one.',
    };
  }

  if (input.newPassword.length < 8 || input.newPassword.length > 128) {
    return {
      ok: false,
      errorMessage: 'Password must be between 8 and 128 characters long.',
    };
  }

  if (!input.newPassword.trim()) {
    return {
      ok: false,
      errorMessage: 'Password cannot consist only of whitespace.',
    };
  }

  if (input.newPassword !== input.confirmPassword) {
    return {
      ok: false,
      errorMessage: 'Passwords do not match. Please re-enter both fields.',
    };
  }

  try {
    const res = await client.resetPassword({
      token: trimmedToken,
      newPassword: input.newPassword,
    });
    return {
      ok: true,
      message:
        res.message ||
        'Your password has been reset successfully. You can now sign in with your new password.',
    };
  } catch (err) {
    return {
      ok: false,
      errorMessage: formatAuthErrorMessage(err, true),
    };
  }
}
