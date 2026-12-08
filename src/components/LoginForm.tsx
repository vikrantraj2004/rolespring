import { useState, useRef, type FormEvent } from 'react';
import { ShieldAlert, CheckCircle2, Loader2 } from 'lucide-react';
import type { User as UserType } from '../types';
import { submitAuthForm } from '../api/authSession';
import AuthPageLayout from './AuthPageLayout';

interface LoginFormProps {
  onLoginSuccess: (user: UserType) => void;
  onNavigateForgotPassword: () => void;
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
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const submitBtnRef = useRef<HTMLButtonElement | null>(null);

  const setAuthMode = (mode: 'signin' | 'signup') => {
    const nextIsLogin = mode === 'signin';
    setIsLogin(nextIsLogin);
    setError('');
    setSuccessMsg('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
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

  const handleUnsupportedAction = (message: string) => {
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
              />
              <span>Remember me</span>
            </label>
            <button
              type="button"
              className="forgot-link"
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
          disabled={isLoading}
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
          className="btn-social"
          aria-label="Continue with Google"
          onClick={() =>
            handleUnsupportedAction(
              'Social SSO is not configured; please sign in with email and password.'
            )
          }
        >
          Google
        </button>
        <button
          type="button"
          className="btn-social"
          aria-label="Continue with Apple"
          onClick={() =>
            handleUnsupportedAction(
              'Social SSO is not configured; please sign in with email and password.'
            )
          }
        >
          Apple
        </button>
        <button
          type="button"
          className="btn-social"
          aria-label="Continue with GitHub"
          onClick={() =>
            handleUnsupportedAction(
              'Social SSO is not configured; please sign in with email and password.'
            )
          }
        >
          GitHub
        </button>
      </div>

      <p className="signup-prompt" id="bottomPrompt">
        {isLogin ? 'New to RoleSpring? ' : 'Already have an account? '}
        <button
          type="button"
          id="toggle-auth-mode"
          onClick={() => setAuthMode(isLogin ? 'signup' : 'signin')}
        >
          {isLogin ? 'Create an account' : 'Sign in'}
        </button>
      </p>
    </AuthPageLayout>
  );
}
