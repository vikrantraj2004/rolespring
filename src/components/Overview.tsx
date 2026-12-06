import { motion } from 'motion/react';
import { ArrowUpRight, Compass, FileText, Laptop, Search } from 'lucide-react';

export type TabType = 'overview' | 'roadmap' | 'resume' | 'interview' | 'jobs';

interface OverviewProps {
  userName: string;
  targetRole: string;
  skills: string[];
  learningGoals: string[];
  matchLevel: number;
  completedGoalsCount: number;
  practiceRuns: number;
  hasResumeAnalysis: boolean;
  onNavigate: (tab: TabType) => void;
}

const short = (s: string) => (s.length > 14 ? `${s.slice(0, 13)}…` : s);

function CareerMap({
  targetRole,
  matchLevel,
  skills,
  goals,
}: {
  targetRole: string;
  matchLevel: number;
  skills: string[];
  goals: string[];
}) {
  const nodes = [
    ...skills.slice(0, 8).map((name) => ({ name, owned: true })),
    ...goals.slice(0, 8).map((name) => ({ name, owned: false })),
  ];
  const cx = 250;
  const cy = 180;
  const rx = 150;
  const ry = 105;

  return (
    <svg viewBox="0 0 500 350" className="w-full h-auto" role="img" aria-label={`Career map toward ${targetRole}`}>
      <g fill="none" stroke="#14160f" strokeOpacity="0.12">
        <ellipse cx={cx} cy={cy} rx={rx * 0.5} ry={ry * 0.5} />
        <ellipse cx={cx} cy={cy} rx={rx} ry={ry} />
        <ellipse cx={cx} cy={cy} rx={rx * 1.3} ry={ry * 1.3} strokeDasharray="3 5" />
      </g>
      <circle cx={cx} cy={cy} r="46" fill="#c6f432" opacity="0.35" className="rs-pulse" />

      {nodes.map((node, i) => {
        const a = (i / nodes.length) * Math.PI * 2 + 0.35;
        const x = cx + rx * Math.cos(a);
        const y = cy + ry * Math.sin(a);
        const c = Math.cos(a);
        const anchor = c > 0.25 ? 'start' : c < -0.25 ? 'end' : 'middle';
        const dx = anchor === 'start' ? 12 : anchor === 'end' ? -12 : 0;
        const dy = anchor === 'middle' ? (Math.sin(a) > 0 ? 24 : -14) : 4;
        const fill = node.owned ? '#4fd1a1' : '#e8894a';
        return (
          <g key={`${node.owned ? 'o' : 'g'}-${node.name}`}>
            <motion.line
              x1={cx}
              y1={cy}
              x2={x}
              y2={y}
              stroke="#14160f"
              strokeOpacity="0.25"
              strokeDasharray="4 4"
              initial={{ pathLength: 0 }}
              animate={{ pathLength: 1 }}
              transition={{ duration: 0.6, delay: i * 0.04 }}
            />
            <motion.g initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.3 + i * 0.05 }}>
              <circle cx={x} cy={y} r="7" fill={fill} />
              <text x={x + dx} y={y + dy} textAnchor={anchor} fontSize="11" fill="#14160f">
                {short(node.name)}
              </text>
              <title>{`${node.name} · ${node.owned ? 'skill you have' : 'learning goal'}`}</title>
            </motion.g>
          </g>
        );
      })}

      <line x1={cx} y1={cy} x2="440" y2="52" stroke="#14160f" strokeWidth="2" />
      <circle cx={cx} cy={cy} r="21" fill="#14160f" />
      <text x={cx} y={cy + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill="#c6f432">
        YOU
      </text>
      <circle cx="440" cy="52" r="26" fill="#c6f432" stroke="#14160f" strokeWidth="2" />
      <text x="440" y="57" textAnchor="middle" fontSize="13" fontWeight="700" fill="#14160f">
        {matchLevel}%
      </text>
      <text x="440" y="96" textAnchor="middle" fontSize="11" fill="#14160f">
        {short(targetRole)}
      </text>
    </svg>
  );
}

export default function Overview({
  userName,
  targetRole,
  skills,
  learningGoals,
  matchLevel,
  completedGoalsCount,
  practiceRuns,
  hasResumeAnalysis,
  onNavigate,
}: OverviewProps) {
  const firstName = userName.split(' ')[0] || userName;

  const steps: { tab: TabType; title: string; note: string; tone: string; icon: typeof Compass }[] = [
    learningGoals.length === 0
      ? { tab: 'jobs', title: 'Find your skill gaps', note: 'Match jobs and queue learning goals', tone: 'bg-[#d4f5e4]', icon: Search }
      : { tab: 'roadmap', title: 'Build your pathway', note: `${learningGoals.length} learning goal${learningGoals.length === 1 ? '' : 's'} queued`, tone: 'bg-[#d4f5e4]', icon: Compass },
    hasResumeAnalysis
      ? { tab: 'resume', title: 'Review resume insights', note: 'Your analysis is ready', tone: 'bg-[#f1f8c4]', icon: FileText }
      : { tab: 'resume', title: 'Analyze your resume', note: 'Add skills and see career predictions', tone: 'bg-[#f1f8c4]', icon: FileText },
    { tab: 'roadmap', title: 'Continue roadmap', note: `${completedGoalsCount} phase${completedGoalsCount === 1 ? '' : 's'} completed`, tone: 'bg-[#d6eefa]', icon: Compass },
    { tab: 'interview', title: 'Practice an interview', note: `${practiceRuns} practice run${practiceRuns === 1 ? '' : 's'} so far`, tone: 'bg-white/60', icon: Laptop },
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      <aside className="lg:col-span-3 space-y-3" aria-label="Next steps">
        <h2 className="text-base font-semibold px-1">Next steps</h2>
        {steps.map((s, i) => (
          <motion.button
            key={s.title}
            type="button"
            onClick={() => onNavigate(s.tab)}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.06 }}
            whileHover={{ y: -2 }}
            className={`${s.tone} w-full text-left rounded-2xl p-4 cursor-pointer border border-white/70 flex items-start justify-between gap-3`}
          >
            <span>
              <span className="block text-sm font-semibold">{s.title}</span>
              <span className="block text-xs text-ink-muted mt-0.5">{s.note}</span>
            </span>
            <s.icon className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          </motion.button>
        ))}
      </aside>

      <section className="lg:col-span-9 grid grid-cols-1 md:grid-cols-12 gap-6">
        <div className="glass md:col-span-7 p-5">
          <h2 className="text-base font-semibold">Career map</h2>
          <p className="text-xs text-ink-muted">
            {firstName}, your skills and goals around your target
          </p>
          {skills.length + learningGoals.length === 0 ? (
            <p className="text-sm text-ink-muted py-16 text-center">
              Add skills in your roadmap to start building your map.
            </p>
          ) : (
            <CareerMap targetRole={targetRole} matchLevel={matchLevel} skills={skills} goals={learningGoals} />
          )}
          <p className="text-xs text-ink-muted flex items-center gap-4">
            <span><span className="inline-block w-2 h-2 rounded-full bg-mint mr-1.5" />Skills you have</span>
            <span><span className="inline-block w-2 h-2 rounded-full bg-gap mr-1.5" />Learning goals</span>
          </p>
        </div>

        <div className="md:col-span-5 space-y-6">
          <div className="glass p-5">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold">Skills</h2>
              <button type="button" onClick={() => onNavigate('roadmap')} className="text-xs font-semibold inline-flex items-center gap-1 cursor-pointer">
                Manage <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
              </button>
            </div>
            <p className="text-xs text-ink-muted mt-1 mb-3">{skills.length} owned · {learningGoals.length} to learn</p>
            <div className="flex flex-wrap gap-2">
              {skills.length === 0 && learningGoals.length === 0 && (
                <span className="text-xs text-ink-muted">Nothing here yet.</span>
              )}
              {skills.map((s) => (
                <span key={`s-${s}`} className="text-xs rounded-full px-3 py-1 bg-emerald-100 text-emerald-700 font-medium">{s}</span>
              ))}
              {learningGoals.map((g) => (
                <span key={`g-${g}`} className="text-xs rounded-full px-3 py-1 bg-amber-100 text-amber-700 font-medium">{g}</span>
              ))}
            </div>
          </div>

          <div className="glass p-5">
            <h2 className="text-base font-semibold">Match level</h2>
            <p className="text-xs text-ink-muted mt-1">For {targetRole}</p>
            <div className="text-4xl font-medium tracking-tight mt-2">{matchLevel}%</div>
            <div className="h-1.5 rounded-full bg-black/10 mt-3 overflow-hidden">
              <motion.div
                className="h-full rounded-full bg-lime"
                initial={{ width: 0 }}
                animate={{ width: `${matchLevel}%` }}
                transition={{ duration: 0.8, ease: 'easeOut' }}
              />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
