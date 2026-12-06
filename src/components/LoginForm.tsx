import { useState, useEffect, useRef, FormEvent } from 'react';
import { ShieldAlert, CheckCircle2, Loader2 } from 'lucide-react';
import { User as UserType } from '../types';
import '../styles/loginPage.css';

interface LoginFormProps {
  onLoginSuccess: (user: UserType) => void;
}

const USERS_KEY = 'anshu_careerai_users';

const preconfiguredUser = {
  name: 'Anshu Namwal',
  email: 'anshu@careerai.dev',
  password: 'anshu123',
  targetRole: 'AI / ML Engineer',
  skills: ['React', 'TypeScript', 'Node.js', 'AWS', 'Communication'],
};

interface FeatureItem {
  id: string;
  title: string;
  note: string;
  aura: string;
}

const FEATURES: FeatureItem[] = [
  {
    id: 'resume',
    title: 'Resume analysis',
    note: 'Instant ATS and impact scoring',
    aura: 'rgba(255, 162, 74, 0.26)',
  },
  {
    id: 'gaps',
    title: 'Skill gap mapping',
    note: 'See exactly what stands between you and a role',
    aura: 'rgba(20, 181, 232, 0.22)',
  },
  {
    id: 'roadmap',
    title: 'Career roadmap and prediction',
    note: 'A step-by-step path built around your goal',
    aura: 'rgba(255, 122, 61, 0.26)',
  },
];

export default function LoginForm({ onLoginSuccess }: LoginFormProps) {
  // Existing RoleSpring authentication state
  const [isLogin, setIsLogin] = useState(true);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [targetRole, setTargetRole] = useState('Software Engineer');
  const [rememberMe, setRememberMe] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  // Supplied UI state
  const [showPassword, setShowPassword] = useState(false);
  const [activeFeatureId, setActiveFeatureId] = useState<string>('resume');

  const pageRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLElement | null>(null);
  const submitBtnRef = useRef<HTMLButtonElement | null>(null);

  const activeFeature =
    FEATURES.find((f) => f.id === activeFeatureId) ?? FEATURES[0];

  // Pointer proximity, subtle parallax, 3D card tilt & specular sheen
  useEffect(() => {
    const pageEl = pageRef.current;
    if (!pageEl) return;

    pageEl.style.setProperty('--aura-color', activeFeature.aura);

    const handlePointerMove = (e: PointerEvent) => {
      const vw = window.innerWidth || 1;
      const vh = window.innerHeight || 1;
      const nx = e.clientX / vw - 0.5;
      const ny = e.clientY / vh - 0.5;

      pageEl.style.setProperty('--px', `${e.clientX}px`);
      pageEl.style.setProperty('--py', `${e.clientY}px`);
      pageEl.style.setProperty('--bg-x', `${(-nx * 16).toFixed(1)}px`);
      pageEl.style.setProperty('--bg-y', `${(-ny * 12).toFixed(1)}px`);

      const card = cardRef.current;
      if (card) {
        const rect = card.getBoundingClientRect();
        const cardCenterX = rect.left + rect.width / 2;
        const cardCenterY = rect.top + rect.height / 2;
        const dist = Math.hypot(e.clientX - cardCenterX, e.clientY - cardCenterY);

        if (dist < 440) {
          card.classList.add('is-engaged');
          const relX = (e.clientX - rect.left) / rect.width;
          const relY = (e.clientY - rect.top) / rect.height;
          const tiltY = Math.max(-6, Math.min(6, (relX - 0.5) * 10));
          const tiltX = Math.max(-6, Math.min(6, (0.5 - relY) * 10));

          card.style.setProperty('--tilt-x', `${tiltX.toFixed(2)}deg`);
          card.style.setProperty('--tilt-y', `${tiltY.toFixed(2)}deg`);
          card.style.setProperty('--card-mx', `${(relX * 100).toFixed(1)}%`);
          card.style.setProperty('--card-my', `${(relY * 100).toFixed(1)}%`);
          card.style.setProperty('--sheen-opacity', '0.88');
        } else {
          card.classList.remove('is-engaged');
          card.style.setProperty('--tilt-x', '0deg');
          card.style.setProperty('--tilt-y', '0deg');
          card.style.setProperty('--sheen-opacity', '0.45');
        }
      }

      const submitBtn = submitBtnRef.current;
      if (submitBtn) {
        const btnRect = submitBtn.getBoundingClientRect();
        const bx = e.clientX - (btnRect.left + btnRect.width / 2);
        const by = e.clientY - (btnRect.top + btnRect.height / 2);
        const bDist = Math.hypot(bx, by);
        if (bDist < 135) {
          submitBtn.style.setProperty('--btn-x', `${(bx * 0.08).toFixed(1)}px`);
          submitBtn.style.setProperty('--btn-y', `${(by * 0.12).toFixed(1)}px`);
        } else {
          submitBtn.style.setProperty('--btn-x', '0px');
          submitBtn.style.setProperty('--btn-y', '0px');
        }
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
    };
  }, [activeFeature.aura]);

  const setAuthMode = (mode: 'signin' | 'signup') => {
    const nextIsLogin = mode === 'signin';
    setIsLogin(nextIsLogin);
    setError('');
    setSuccessMsg('');
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    if (!email || !password) {
      setError('Please fill in all mandatory fields');
      return;
    }

    if (!isLogin && !name) {
      setError('Please specify your name');
      return;
    }

    setIsLoading(true);

    // Preserved demo auth logic stored in browser localStorage.
    setTimeout(() => {
      try {
        const usersStr = localStorage.getItem(USERS_KEY);
        const users: any[] = usersStr ? JSON.parse(usersStr) : [preconfiguredUser];

        if (isLogin) {
          const userObj = users.find((u) => u.email === email && u.password === password);
          if (!userObj) {
            setError('Invalid email or password');
            setIsLoading(false);
            return;
          }
          setSuccessMsg('Welcome back!');
          setTimeout(() => {
            const { password: _pw, ...publicUser } = userObj;
            onLoginSuccess(publicUser as UserType);
          }, 500);
        } else {
          const exists = users.find((u) => u.email === email);
          if (exists) {
            setError('An account with this email already exists');
            setIsLoading(false);
            return;
          }

          const newUser = {
            name,
            email,
            password,
            targetRole,
            skills: ['Communication', 'Problem Solving', 'Adaptability'],
          };
          users.push(newUser);
          localStorage.setItem(USERS_KEY, JSON.stringify(users));

          setSuccessMsg('Account registered successfully! Logging you in...');
          setTimeout(() => {
            const { password: _pw, ...publicUser } = newUser;
            onLoginSuccess(publicUser as UserType);
          }, 700);
        }
      } catch (err) {
        console.error(err);
        setError('Something went wrong. Please try again.');
        setIsLoading(false);
      }
    }, 500);
  };

  const handleUnsupportedAction = (message: string) => {
    setError(message);
    setSuccessMsg('');
  };

  return (
    <div ref={pageRef} className="rs-login-page">
      {/* Full-bleed artwork: pale sky, faint skyline, loop ribbons and the navy career road */}
      <svg
        className="scene-canvas"
        viewBox="0 0 1440 820"
        preserveAspectRatio="xMidYMid slice"
        aria-hidden="true"
      >
        <defs>
          <radialGradient id="summitSun" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FFFBE6" stopOpacity="0.95" />
            <stop offset="45%" stopColor="#FCEFC4" stopOpacity="0.5" />
            <stop offset="100%" stopColor="#FCEFC4" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Faint skyline */}
        <g fill="#12213C" opacity="0.14">
          <rect x="-10" y="690" width="70" height="140" />
          <rect x="80" y="640" width="70" height="190" />
          <rect x="170" y="720" width="60" height="110" />
          <rect x="1330" y="720" width="50" height="110" />
          <rect x="1390" y="660" width="60" height="170" />
        </g>

        {/* Soft light behind the summit */}
        <circle cx="800" cy="60" r="260" fill="url(#summitSun)" className="sun-flare" />

        {/* Ribbons: cyan loop, orange arc, rose sweep (they drift gently) */}
        <g className="ribbon-breathe">
          <path
            d="M 668 285 C 646 190, 700 104, 800 92 L 835 88"
            fill="none"
            stroke="#14B5E8"
            strokeWidth="40"
            strokeLinecap="round"
          />
          <path
            d="M 895 150 C 930 70, 1060 36, 1150 52 C 1235 66, 1295 98, 1335 138"
            fill="none"
            stroke="#FFA24A"
            strokeWidth="40"
            strokeLinecap="round"
          />
          <path
            d="M 1130 330 C 1240 300, 1340 262, 1460 208"
            fill="none"
            stroke="#E8607E"
            strokeWidth="46"
            strokeLinecap="round"
          />
        </g>

        {/* The career road: navy edge, blue surface, white dashes that keep moving */}
        <path
          d="M 180 812 C 350 750, 560 715, 660 645 C 745 585, 790 540, 765 490 C 740 440, 670 400, 668 340 C 668 270, 760 250, 800 190 C 825 150, 805 110, 790 78"
          fill="none"
          stroke="#12213C"
          strokeWidth="62"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M 180 812 C 350 750, 560 715, 660 645 C 745 585, 790 540, 765 490 C 740 440, 670 400, 668 340 C 668 270, 760 250, 800 190 C 825 150, 805 110, 790 78"
          fill="none"
          stroke="#3A5A80"
          strokeWidth="38"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M 180 812 C 350 750, 560 715, 660 645 C 745 585, 790 540, 765 490 C 740 440, 670 400, 668 340 C 668 270, 760 250, 800 190 C 825 150, 805 110, 790 78"
          fill="none"
          stroke="#FFFFFF"
          strokeWidth="2.5"
          className="dash-flow"
        />

        {/* Summit beacon */}
        <circle cx="790" cy="77" r="23" fill="#FFFFFF" />
        <circle cx="790" cy="77" r="10" fill="#FF7A3D" />
      </svg>

      {/* Interactive Pointer Aura */}
      <div className="pointer-aura" id="pointerAura" aria-hidden="true" />

      <div className="brand-lockup">
        <span className="brand-icon" aria-hidden="true">
          <span className="brand-dot" />
        </span>
        <span>RoleSpring</span>
      </div>

      {/* Left Hero Content */}
      <section className="hero-section">
        <p className="hero-kicker">AI-Powered Career Intelligence</p>
        <h1 className="hero-title">Discover your potential. Plan your next move.</h1>

        <ul className="feature-list" id="featureList">
          {FEATURES.map((f) => (
            <li
              key={f.id}
              className="feature-item"
              onMouseEnter={() => setActiveFeatureId(f.id)}
            >
              <span className="feature-dot" aria-hidden="true" />
              <span>
                <span className="feature-title">{f.title}</span>
                <span className="feature-note">{f.note}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      {/* Right Enhanced Frosted Glass Sign-In Card */}
      <div className="card-perspective">
        <main className="signin-card" id="signinCard" ref={cardRef}>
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
                  onClick={() =>
                    handleUnsupportedAction(
                      'Local demo auth uses email & password (demo: anshu@careerai.dev / anshu123).'
                    )
                  }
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
                <>
                  <span id="submitLabel">{isLogin ? 'Sign in' : 'Get started'}</span>
                </>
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
                  'Social SSO is not configured for local demo auth; please sign in with email and password.'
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
                  'Social SSO is not configured for local demo auth; please sign in with email and password.'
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
                  'Social SSO is not configured for local demo auth; please sign in with email and password.'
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
        </main>
      </div>
    </div>
  );
}
