import { useState, useEffect, useRef, type FormEvent } from 'react';
import { ShieldAlert, CheckCircle2, Loader2 } from 'lucide-react';
import type { User as UserType } from '../types';
import {
  getOAuthStartUrl,
  parseOAuthErrorFromSearch,
  submitAuthForm,
  type OAuthProvider,
} from '../api/authSession';
import AuthPageLayout from './AuthPageLayout';

interface LoginFormProps {
  onLoginSuccess: (user: UserType) => void;
  onNavigateForgotPassword: () => void;
}

function GoogleIcon() {
  return (
    <svg className="social-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M12 10.2v3.9h5.4c-.2 1.3-1.5 3.9-5.4 3.9-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.4 14.6 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12s4.3 9.5 9.5 9.5c5.5 0 9.1-3.8 9.1-9.2 0-.6-.1-1.1-.2-1.6H12z"
      />
      <path
        fill="#34A853"
        d="M3.6 7.4l3.2 2.3C7.7 7.6 9.7 6 12 6c1.9 0 3.1.8 3.8 1.5l2.6-2.5C16.7 3.4 14.6 2.5 12 2.5c-3.7 0-6.9 2.1-8.4 4.9z"
      />
      <path
        fill="#FBBC05"
        d="M12 21.5c2.5 0 4.6-.8 6.2-2.3l-2.9-2.4c-.8.6-1.9 1-3.3 1-3.8 0-5.1-2.6-5.4-3.8l-3.2 2.5c1.5 3 4.6 5 8.6 5z"
      />
      <path
        fill="#4285F4"
        d="M21.1 12.3c0-.6-.1-1.1-.2-1.6H12v3.9h5.4c-.3 1.2-1 2.2-2.1 2.9l2.9 2.4c1.7-1.6 2.9-4 2.9-7.6z"
      />
    </svg>
  );
}

function GitHubIcon() {
  return (
    <svg className="social-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path
        fillRule="evenodd"
        clipRule="evenodd"
        d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
      />
    </svg>
  );
}

export default function LoginForm({
  onLoginSuccess,
  onNavigateForgotPassword,
}: LoginFormProps) {
  const [isLogin, setIsLogin] = useState(true);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [targetRole, setTargetRole] = useState('Software Engineer');
  const [rememberMe, setRememberMe] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [oauthLoadingProvider, setOauthLoadingProvider] = useState<OAuthProvider | null>(null);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const submitBtnRef = useRef<HTMLButtonElement | null>(null);
  const authBusy = isLoading || oauthLoadingProvider !== null;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const oauthError = parseOAuthErrorFromSearch(window.location.search);
    if (oauthError) {
      setError(oauthError);
      const url = new URL(window.location.href);
      url.searchParams.delete('oauth_error');
      url.searchParams.delete('provider');
      const cleaned = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState(null, '', cleaned || '/');
    }
  }, []);

  const setAuthMode = (mode: 'signin' | 'signup') => {
    if (authBusy) return;
    const nextIsLogin = mode === 'signin';
    setIsLogin(nextIsLogin);
    setError('');
    setSuccessMsg('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (authBusy) return;
    setError('');
    setSuccessMsg('');
    setIsLoading(true);

    try {
      const result = await submitAuthForm({
        isLogin,
        name,
        email,
        password,
        targetRole,
        rememberMe,
      });

      if (!result.ok || !result.user) {
        setError(result.errorMessage || 'Authentication failed. Please try again.');
        return;
      }

      setSuccessMsg(result.successMessage || 'Signed in successfully!');
      setPassword('');
      onLoginSuccess(result.user);
    } catch (err) {
      console.error(err);
      setError('Something went wrong. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleOAuthLogin = (provider: OAuthProvider) => {
    if (authBusy) return;
    setError('');
    setSuccessMsg('');
    setOauthLoadingProvider(provider);
    window.location.assign(getOAuthStartUrl(provider));
  };

  const handleUnsupportedAction = (message: string) => {
    if (authBusy) return;
    setError(message);
    setSuccessMsg('');
  };

  return (
    <AuthPageLayout primaryButtonRef={submitBtnRef}>
      {/* Interactive Auth Mode Toggle */}
      <div className="auth-switcher" role="tablist" aria-label="Authentication mode">
        <button
          type="button"
          id="tabSignIn"
          role="tab"
          aria-selected={isLogin}
          className={`auth-tab${isLogin ? ' is-active' : ''}`}
          disabled={authBusy}
          onClick={() => setAuthMode('signin')}
        >
          Sign in
        </button>
        <button
          type="button"
          id="tabSignUp"
          role="tab"
          aria-selected={!isLogin}
          className={`auth-tab${!isLogin ? ' is-active' : ''}`}
          disabled={authBusy}
          onClick={() => setAuthMode('signup')}
        >
          Create account
        </button>
      </div>

      <h2 id="cardHeading">{isLogin ? 'Welcome back' : 'Create account'}</h2>
      <p className="signin-subtitle" id="cardSubheading">
        {isLogin
          ? 'Sign in to continue your plan.'
          : 'Start building your personalized career roadmap.'}
      </p>

      {error && (
        <div className="auth-alert auth-alert-error" role="alert">
          <ShieldAlert className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {successMsg && (
        <div className="auth-alert auth-alert-success" role="status">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      <form id="loginForm" onSubmit={handleSubmit}>
        {!isLogin && (
          <>
            <div className="field-group" id="nameFieldGroup">
              <label className="field-label" htmlFor="reg-name">
                Full name
              </label>
              <div className="input-wrap">
                <input
                  className="field-input"
                  id="reg-name"
                  type="text"
                  placeholder="Alex Rivera"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={authBusy}
                />
              </div>
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="reg-role">
                Target role
              </label>
              <div className="input-wrap">
                <select
                  id="reg-role"
                  value={targetRole}
                  onChange={(e) => setTargetRole(e.target.value)}
                  className="field-input rs-select"
                  disabled={authBusy}
                >
                  <option value="Software Engineer">Software Engineer</option>
                  <option value="AI / ML Engineer">AI / ML Engineer</option>
                  <option value="Product Manager">Product Manager</option>
                  <option value="Data Analyst">Data Analyst</option>
                  <option value="UX/UI Designer">UX/UI Designer</option>
                  <option value="Consultant">Management Consultant</option>
                  <option value="Finance Associate">Finance Associate</option>
                </select>
              </div>
            </div>
          </>
        )}

        <div className="field-group">
          <label className="field-label" htmlFor="login-email">
            Email address
          </label>
          <div className="input-wrap">
            <input
              className="field-input"
              id="login-email"
              type="email"
              placeholder="you@rolespring.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={authBusy}
              required
            />
          </div>
        </div>

        <div className="field-group">
          <label className="field-label" htmlFor="login-pass">
            Password
          </label>
          <div className="input-wrap">
            <input
              className="field-input has-toggle"
              id="login-pass"
              type={showPassword ? 'text' : 'password'}
              placeholder="••••••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={authBusy}
              required
            />
            <button
              type="button"
              className="toggle-pw"
              id="togglePw"
              aria-label={showPassword ? 'Hide password' : 'Show password'}
              onClick={() => setShowPassword((prev) => !prev)}
            >
              {showPassword ? 'Hide' : 'Show'}
            </button>
          </div>
        </div>

        {isLogin && (
          <div className="form-row" id="rememberRow">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={rememberMe}
                onChange={(e) => setRememberMe(e.target.checked)}
                disabled={authBusy}
              />
              <span>Remember me</span>
            </label>
            <button
              type="button"
              className="forgot-link"
              disabled={authBusy}
              onClick={onNavigateForgotPassword}
            >
              Forgot password?
            </button>
          </div>
        )}

        <button
          className="btn-primary"
          id="auth-submit-btn"
          ref={submitBtnRef}
          type="submit"
          disabled={authBusy}
        >
          {isLoading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Processing request...</span>
            </>
          ) : (
            <span id="submitLabel">{isLogin ? 'Sign in' : 'Get started'}</span>
          )}
        </button>
      </form>

      <div className="divider">or continue with</div>

      <div className="social-row">
        <button
          type="button"
          id="oauth-google-btn"
          className="btn-social"
          aria-label="Continue with Google"
          disabled={authBusy}
          onClick={() => handleOAuthLogin('google')}
        >
          {oauthLoadingProvider === 'google' ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Google...</span>
            </>
          ) : (
            <>
              <GoogleIcon />
              <span>Google</span>
            </>
          )}
        </button>
        <button
          type="button"
          className="btn-social"
          aria-label="Continue with Apple"
          disabled={authBusy}
          onClick={() =>
            handleUnsupportedAction(
              'Apple SSO is not configured; please use Google, GitHub, or email and password.'
            )
          }
        >
          Apple
        </button>
        <button
          type="button"
          id="oauth-github-btn"
          className="btn-social"
          aria-label="Continue with GitHub"
          disabled={authBusy}
          onClick={() => handleOAuthLogin('github')}
        >
          {oauthLoadingProvider === 'github' ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>GitHub...</span>
            </>
          ) : (
            <>
              <GitHubIcon />
              <span>GitHub</span>
            </>
          )}
        </button>
      </div>

      <p className="signup-prompt" id="bottomPrompt">
        {isLogin ? 'New to RoleSpring? ' : 'Already have an account? '}
        <button
          type="button"
          id="toggle-auth-mode"
          disabled={authBusy}
          onClick={() => setAuthMode(isLogin ? 'signup' : 'signin')}
        >
          {isLogin ? 'Create an account' : 'Sign in'}
        </button>
      </p>
    </AuthPageLayout>
  );
}
