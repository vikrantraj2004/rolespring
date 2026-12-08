import { useState, useRef, type FormEvent } from 'react';
import { ArrowLeft, CheckCircle2, Loader2, Mail, ShieldAlert } from 'lucide-react';
import { isValidEmailAddress, submitForgotPassword } from '../api/authSession';
import AuthPageLayout from './AuthPageLayout';

interface ForgotPasswordFormProps {
  onBackToLogin: () => void;
}

export default function ForgotPasswordForm({ onBackToLogin }: ForgotPasswordFormProps) {
  const [email, setEmail] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  const submitBtnRef = useRef<HTMLButtonElement | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    if (!isValidEmailAddress(email)) {
      setError('Please enter a valid email address.');
      return;
    }

    setIsLoading(true);
    try {
      const result = await submitForgotPassword(email);
      if (!result.ok) {
        setError(result.errorMessage || 'Unable to send reset link. Please try again.');
        return;
      }
      setSuccessMsg(
        result.message ||
          'If an account with that email exists, a password reset link has been sent.'
      );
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

      <h2 id="cardHeading">Forgot password?</h2>
      <p className="signin-subtitle" id="cardSubheading">
        Enter the email associated with your account and we&apos;ll send you a secure reset link.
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

      <form id="forgotPasswordForm" onSubmit={handleSubmit} noValidate>
        <div className="field-group">
          <label className="field-label" htmlFor="forgot-email">
            Email address
          </label>
          <div className="input-wrap">
            <input
              className="field-input"
              id="forgot-email"
              type="email"
              autoComplete="email"
              placeholder="you@rolespring.com"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (error) setError('');
              }}
              required
            />
          </div>
        </div>

        <button
          className="btn-primary"
          id="forgot-submit-btn"
          ref={submitBtnRef}
          type="submit"
          disabled={isLoading}
        >
          {isLoading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Sending reset link...</span>
            </>
          ) : (
            <>
              <Mail className="w-4 h-4" />
              <span>Send Reset Link</span>
            </>
          )}
        </button>
      </form>

      {successMsg && (
        <p className="field-hint">
          Didn&apos;t see the email? Check your spam folder or try again in a few moments. Reset links expire after 20 minutes.
        </p>
      )}

      <p className="signup-prompt">
        Remembered your password?{' '}
        <button type="button" onClick={onBackToLogin}>
          Back to Login
        </button>
      </p>
    </AuthPageLayout>
  );
}
