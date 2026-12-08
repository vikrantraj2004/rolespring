import { useState, useEffect, useRef, type ReactNode, type RefObject } from 'react';
import '../styles/loginPage.css';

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

interface AuthPageLayoutProps {
  children: ReactNode;
  primaryButtonRef?: RefObject<HTMLButtonElement | null>;
}

/**
 * Shared RoleSpring authentication shell (road-motif SVG canvas, pointer aura,
 * 3D frosted-glass card, brand lockup, and left hero section) used across Sign-In,
 * Forgot Password, and Reset Password views.
 */
export default function AuthPageLayout({ children, primaryButtonRef }: AuthPageLayoutProps) {
  const [activeFeatureId, setActiveFeatureId] = useState<string>('resume');

  const pageRef = useRef<HTMLDivElement | null>(null);
  const cardRef = useRef<HTMLElement | null>(null);

  const activeFeature = FEATURES.find((f) => f.id === activeFeatureId) ?? FEATURES[0];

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

      const submitBtn = primaryButtonRef?.current;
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
  }, [activeFeature.aura, primaryButtonRef]);

  return (
    <div ref={pageRef} className="rs-login-page">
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

        <g fill="#12213C" opacity="0.14">
          <rect x="-10" y="690" width="70" height="140" />
          <rect x="80" y="640" width="70" height="190" />
          <rect x="170" y="720" width="60" height="110" />
          <rect x="1330" y="720" width="50" height="110" />
          <rect x="1390" y="660" width="60" height="170" />
        </g>

        <circle cx="800" cy="60" r="260" fill="url(#summitSun)" className="sun-flare" />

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

        <circle cx="790" cy="77" r="23" fill="#FFFFFF" />
        <circle cx="790" cy="77" r="10" fill="#FF7A3D" />
      </svg>

      <div className="pointer-aura" id="pointerAura" aria-hidden="true" />

      <div className="brand-lockup">
        <span className="brand-icon" aria-hidden="true">
          <span className="brand-dot" />
        </span>
        <span>RoleSpring</span>
      </div>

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

      <div className="card-perspective">
        <main className="signin-card" id="signinCard" ref={cardRef}>
          {children}
        </main>
      </div>
    </div>
  );
}
