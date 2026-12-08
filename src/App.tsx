import { useState, useEffect, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Loader2, RefreshCw, WifiOff } from 'lucide-react';
import LoginForm from './components/LoginForm';
import ForgotPasswordForm from './components/ForgotPasswordForm';
import ResetPasswordForm from './components/ResetPasswordForm';
import Dashboard from './components/Dashboard';
import type { User } from './types';
import { apiClient } from './api/client';
import {
  INITIAL_AUTH_SESSION_STATE,
  performLogout,
  resolveAppAuthView,
  resolveAuthRouteFromLocation,
  restoreAuthSession,
  type AuthRouteLocation,
  type AuthSessionState,
} from './api/authSession';

function getCurrentAuthRoute(): AuthRouteLocation {
  if (typeof window === 'undefined') {
    return { page: 'login', resetToken: '' };
  }
  return resolveAuthRouteFromLocation(window.location.pathname, window.location.search);
}

export default function App() {
  const [sessionState, setSessionState] = useState<AuthSessionState>(
    INITIAL_AUTH_SESSION_STATE
  );
  const [authRoute, setAuthRoute] = useState<AuthRouteLocation>(getCurrentAuthRoute);

  const navigateAuthRoute = useCallback((path: '/' | '/login' | '/forgot-password') => {
    if (typeof window !== 'undefined' && window.location.pathname !== path) {
      window.history.pushState(null, '', path);
    }
    setAuthRoute(resolveAuthRouteFromLocation(path, ''));
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      setAuthRoute(getCurrentAuthRoute());
    };
    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  const checkSession = useCallback(async (signal?: AbortSignal) => {
    setSessionState({ status: 'checking', user: null, errorMessage: null });
    try {
      const nextState = await restoreAuthSession(apiClient, signal);
      if (!signal?.aborted) {
        setSessionState(nextState);
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || signal?.aborted) {
        return;
      }
      setSessionState({
        status: 'error',
        user: null,
        errorMessage: 'Unable to verify your session right now. Please retry.',
      });
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void checkSession(controller.signal);
    return () => {
      controller.abort();
    };
  }, [checkSession]);

  const handleLoginSuccess = (loggedInUser: User) => {
    navigateAuthRoute('/');
    setSessionState({
      status: 'authenticated',
      user: loggedInUser,
      errorMessage: null,
    });
  };

  const handleUserUpdated = useCallback((updatedUser: User) => {
    setSessionState((prev) =>
      prev.status === 'authenticated'
        ? { ...prev, user: updatedUser }
        : prev
    );
  }, []);

  const handleSessionExpired = useCallback(() => {
    setSessionState({
      status: 'unauthenticated',
      user: null,
      errorMessage: null,
    });
  }, []);

  const handleLogout = async () => {
    const nextState = await performLogout(apiClient);
    navigateAuthRoute('/');
    setSessionState(nextState);
  };

  const activeView = resolveAppAuthView(sessionState);
  const isResetPasswordRoute = authRoute.page === 'reset-password';

  return (
    <div id="app-container" className="min-h-screen bg-slate-50 text-slate-800 antialiased selection:bg-indigo-500 selection:text-white">
      <AnimatePresence mode="wait">
        {isResetPasswordRoute ? (
          <motion.div
            key="reset-password-view"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="min-h-screen"
          >
            <ResetPasswordForm
              token={authRoute.resetToken}
              onBackToLogin={() => navigateAuthRoute('/login')}
              onRequestNewLink={() => navigateAuthRoute('/forgot-password')}
              onResetSuccess={handleSessionExpired}
            />
          </motion.div>
        ) : activeView === 'loading' ? (
          <motion.div
            key="session-loading-view"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="min-h-screen flex items-center justify-center px-4"
            role="status"
            aria-live="polite"
          >
            <div className="flex flex-col items-center gap-3 text-slate-600">
              <Loader2 className="w-7 h-7 animate-spin text-slate-800" />
              <p className="text-sm font-medium">Restoring your session...</p>
            </div>
          </motion.div>
        ) : activeView === 'error' ? (
          <motion.div
            key="session-error-view"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="min-h-screen flex items-center justify-center px-4"
          >
            <div className="max-w-md w-full rounded-2xl border border-slate-200 bg-white p-6 shadow-sm text-center space-y-4">
              <div className="mx-auto w-11 h-11 rounded-full bg-amber-50 text-amber-600 flex items-center justify-center">
                <WifiOff className="w-5 h-5" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-semibold text-slate-900">
                  Connection issue
                </h2>
                <p className="text-sm text-slate-600">
                  {sessionState.errorMessage ||
                    'We could not verify your session because the server is temporarily unreachable.'}
                </p>
              </div>
              <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-1">
                <button
                  type="button"
                  onClick={() => void checkSession()}
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800 cursor-pointer transition-colors"
                >
                  <RefreshCw className="w-4 h-4" />
                  Retry session check
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setSessionState({
                      status: 'unauthenticated',
                      user: null,
                      errorMessage: null,
                    })
                  }
                  className="inline-flex items-center justify-center rounded-full border border-slate-200 px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-100 cursor-pointer transition-colors"
                >
                  Go to sign in
                </button>
              </div>
            </div>
          </motion.div>
        ) : activeView === 'login' && authRoute.page === 'forgot-password' ? (
          <motion.div
            key="forgot-password-view"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="min-h-screen"
          >
            <ForgotPasswordForm
              onBackToLogin={() => navigateAuthRoute('/login')}
            />
          </motion.div>
        ) : activeView === 'login' ? (
          <motion.div
            key="login-view"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="min-h-screen"
          >
            <LoginForm
              onLoginSuccess={handleLoginSuccess}
              onNavigateForgotPassword={() => navigateAuthRoute('/forgot-password')}
            />
          </motion.div>
        ) : activeView === 'dashboard' && sessionState.user ? (
          <motion.div
            key="dashboard-view"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
          >
            <Dashboard
              key={sessionState.user.id}
              user={sessionState.user}
              onLogout={handleLogout}
              onUserUpdated={handleUserUpdated}
              onSessionExpired={handleSessionExpired}
            />
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
