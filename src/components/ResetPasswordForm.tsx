import { useState, useRef, useMemo, type FormEvent } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  KeyRound,
  Loader2,
  ShieldAlert,
} from 'lucide-react';
import { evaluatePasswordStrength, submitResetPassword } from '../api/authSession';
import AuthPageLayout from './AuthPageLayout';

interface ResetPasswordFormProps {
  token: string;
  onBackToLogin: () => void;
  onRequestNewLink: () => void;
  onResetSuccess?: () => void;
}

export default function ResetPasswordForm({
  token,
  onBackToLogin,
  onRequestNewLink,
  onResetSuccess,
}: ResetPasswordFormProps) {
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const submitBtnRef = useRef<HTMLButtonElement | null>(null);

  const strength = useMemo(() => evaluatePasswordStrength(newPassword), [newPassword]);
  const passwordsMismatch =
    confirmPassword.length > 0 && newPassword !== confirmPassword;
  const hasToken = token.trim().length > 0;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    setIsLoading(true);
    try {
      const result = await submitResetPassword({
        token,
        newPassword,
        confirmPassword,
      });

      if (!result.ok) {
        setError(result.errorMessage || 'Unable to reset password. Please try again.');
        return;
      }

      setNewPassword('');
      setConfirmPassword('');
      setSuccessMsg(
        result.message ||
          'Your password has been reset successfully. You can now sign in with your new password.'
      );
      onResetSuccess?.();
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <AuthPageLayout primaryButtonRef={submitBtnRef}>
      <button
        type="button"
        className="rs-back-link"
        onClick={onBackToLogin}
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back to Login</span>
      </button>

      {!hasToken ? (
        <>
          <h2 id="cardHeading">Invalid reset link</h2>
          <p className="signin-subtitle" id="cardSubheading">
            This password reset link is missing a security token or is incomplete.
          </p>

          <div className="auth-alert auth-alert-error" role="alert">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>Please request a fresh password reset link to continue.</span>
          </div>

          <button
            type="button"
            className="btn-primary"
            ref={submitBtnRef}
            onClick={onRequestNewLink}
          >
            <span>Request New Reset Link</span>
          </button>

          <p className="signup-prompt">
            Ready to sign in?{' '}
            <button type="button" onClick={onBackToLogin}>
              Back to Login
            </button>
          </p>
        </>
      ) : successMsg ? (
        <>
          <h2 id="cardHeading">Password updated</h2>
          <p className="signin-subtitle" id="cardSubheading">
            Your RoleSpring account is secured with your new password.
          </p>

          <div className="auth-alert auth-alert-success" role="status">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>

          <button
            type="button"
            className="btn-primary"
            ref={submitBtnRef}
            onClick={onBackToLogin}
          >
            <span>Continue to Login</span>
          </button>
        </>
      ) : (
        <>
          <h2 id="cardHeading">Set new password</h2>
          <p className="signin-subtitle" id="cardSubheading">
            Choose a strong password for your RoleSpring account.
          </p>

          {error && (
            <div className="auth-alert auth-alert-error" role="alert">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form id="resetPasswordForm" onSubmit={handleSubmit} noValidate>
            <div className="field-group">
              <label className="field-label" htmlFor="reset-new-password">
                New password
              </label>
              <div className="input-wrap">
                <input
                  className="field-input has-toggle"
                  id="reset-new-password"
                  type={showNewPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  value={newPassword}
                  onChange={(e) => {
                    setNewPassword(e.target.value);
                    if (error) setError('');
                  }}
                  required
                />
                <button
                  type="button"
                  className="toggle-pw"
                  aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                  onClick={() => setShowNewPassword((prev) => !prev)}
                >
                  {showNewPassword ? 'Hide' : 'Show'}
                </button>
              </div>

              {newPassword.length > 0 && (
                <div className="pw-strength" aria-live="polite">
                  <div className="pw-strength-header">
                    <span>Password strength</span>
                    <span className={`pw-strength-label strength-${strength.score}`}>
                      {strength.label}
                    </span>
                  </div>
                  <div className="pw-strength-bars" aria-hidden="true">
                    {[1, 2, 3, 4].map((level) => (
                      <span
                        key={level}
                        className={`pw-strength-bar${
                          strength.score >= level ? ` is-filled strength-${strength.score}` : ''
                        }`}
                      />
                    ))}
                  </div>
                  <ul className="pw-strength-checks">
                    <li className={strength.checks.minLength ? 'is-met' : ''}>
                      <Check className="w-3 h-3" /> 8+ characters
                    </li>
                    <li className={strength.checks.hasUpper && strength.checks.hasLower ? 'is-met' : ''}>
                      <Check className="w-3 h-3" /> Upper &amp; lowercase
                    </li>
                    <li className={strength.checks.hasNumber ? 'is-met' : ''}>
                      <Check className="w-3 h-3" /> Number
                    </li>
                    <li className={strength.checks.hasSpecial ? 'is-met' : ''}>
                      <Check className="w-3 h-3" /> Symbol
                    </li>
                  </ul>
                </div>
              )}
            </div>

            <div className="field-group">
              <label className="field-label" htmlFor="reset-confirm-password">
                Confirm password
              </label>
              <div className="input-wrap">
                <input
                  className="field-input has-toggle"
                  id="reset-confirm-password"
                  type={showConfirmPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="Re-enter new password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (error) setError('');
                  }}
                  required
                />
                <button
                  type="button"
                  className="toggle-pw"
                  aria-label={
                    showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'
                  }
                  onClick={() => setShowConfirmPassword((prev) => !prev)}
                >
                  {showConfirmPassword ? 'Hide' : 'Show'}
                </button>
              </div>
              {passwordsMismatch && (
                <p className="field-validation-error" role="status">
                  Passwords do not match.
                </p>
              )}
            </div>

            <button
              className="btn-primary"
              id="reset-submit-btn"
              ref={submitBtnRef}
              type="submit"
              disabled={isLoading}
            >
              {isLoading ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Updating password...</span>
                </>
              ) : (
                <>
                  <KeyRound className="w-4 h-4" />
                  <span>Submit New Password</span>
                </>
              )}
            </button>
          </form>

          <p className="signup-prompt">
            Need a new link?{' '}
            <button type="button" onClick={onRequestNewLink}>
              Request reset email
            </button>
          </p>
        </>
      )}
    </AuthPageLayout>
  );
}
