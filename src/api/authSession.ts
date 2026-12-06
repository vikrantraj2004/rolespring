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

export function resolveAppAuthView(state: AuthSessionState): AppAuthView {
  if (state.status === 'checking') return 'loading';
  if (state.status === 'error') return 'error';
  if (state.status === 'authenticated' && state.user) return 'dashboard';
  return 'login';
}

export type AuthApiClient = Pick<
  typeof apiClient,
  'register' | 'login' | 'logout' | 'getCurrentUser'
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
