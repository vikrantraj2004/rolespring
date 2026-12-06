import { useState } from 'react';
import { motion } from 'motion/react';
import type { CareerPredictionResponse, NlpOutput, User } from '../types';
import RoadmapView from './RoadmapView';
import ResumeAnalyzer from './ResumeAnalyzer';
import InterviewPrep from './InterviewPrep';
import JobExplorer from './JobExplorer';
import { mergeLearningGoals, promoteAcquiredSkill } from './jobExplorerUtils';
import { mergeCandidateSkills } from './resumeAnalyzerUtils';
import Overview, { type TabType } from './Overview';
import { LogOut } from 'lucide-react';

interface DashboardProps {
  user: User;
  onLogout: () => void;
}

export default function Dashboard({ user, onLogout }: DashboardProps) {
  const [activeTab, setActiveTab] = useState<TabType>('overview');
  const [targetRole, setTargetRole] = useState(user.targetRole || 'Software Engineer');
  const [skills, setSkills] = useState<string[]>(user.skills || []);
  const [learningGoals, setLearningGoals] = useState<string[]>([]);
  const [resumeNlpResult, setResumeNlpResult] = useState<NlpOutput | null>(null);
  const [resumeCareerPrediction, setResumeCareerPrediction] =
    useState<CareerPredictionResponse | null>(null);
  const [completedGoalsCount, setCompletedGoalsCount] = useState(3);
  const [practiceRuns, setPracticeRuns] = useState(2);

  // Dynamic calculations based on active state
  const dynamicMatchLevel = Math.min(100, Math.max(50, 50 + skills.length * 7));

  const handleAddSkills = (newSkills: string[]) => {
    setSkills((prev) => mergeCandidateSkills(prev, newSkills).merged);
  };

  const handleAddLearningGoals = (targetSkills: string[]) => {
    setLearningGoals((prev) => mergeLearningGoals(skills, prev, targetSkills).mergedGoals);
  };

  const handleMarkGoalAcquired = (skillName: string) => {
    const { nextSkills, nextGoals } = promoteAcquiredSkill(skills, learningGoals, skillName);
    setSkills(nextSkills);
    setLearningGoals(nextGoals);
  };

  const handleRemoveLearningGoal = (skillName: string) => {
    const key = skillName.trim().toLowerCase();
    setLearningGoals((prev) => prev.filter((g) => g.trim().toLowerCase() !== key));
  };

  const tabs: { id: TabType; label: string }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'roadmap', label: 'Roadmap' },
    { id: 'resume', label: 'Resume' },
    { id: 'interview', label: 'Mock Prep' },
    { id: 'jobs', label: 'Job Matcher' },
  ];

  const initials = user.name
    .split(' ')
    .map((n) => n[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const stats = [
    { label: 'Target career', value: targetRole, small: true, bar: null as number | null },
    { label: 'Match level', value: `${dynamicMatchLevel}%`, small: false, bar: dynamicMatchLevel },
    { label: 'Completed roadmap phases', value: String(completedGoalsCount), small: false, bar: null },
    { label: 'Interview practice runs', value: String(practiceRuns), small: false, bar: null },
  ];

  return (
    <div className="rs-dash min-h-screen flex flex-col">
      <header className="sticky top-0 z-40">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 shrink-0">
            <span
              aria-hidden="true"
              className="w-7 h-7 rounded-[9px] bg-ink flex items-center justify-center"
            >
              <span className="w-3.5 h-3.5 rounded-[5px] border-[3px] border-lime" />
            </span>
            <h1 className="text-lg font-semibold tracking-tight">RoleSpring</h1>
          </div>

          <nav
            className="glass !rounded-full p-1.5 flex gap-0.5 overflow-x-auto max-w-[60vw] sm:max-w-none"
            aria-label="Main navigation"
          >
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setActiveTab(t.id)}
                aria-current={activeTab === t.id ? 'page' : undefined}
                className={`px-4 py-2 rounded-full text-sm whitespace-nowrap cursor-pointer transition-colors ${
                  activeTab === t.id
                    ? 'bg-white text-ink font-medium shadow-sm'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                {t.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden sm:block text-sm font-medium">{user.name}</span>
            <span
              className="w-10 h-10 rounded-full bg-ink text-lime flex items-center justify-center text-sm font-semibold"
              title={user.email}
            >
              {initials}
            </span>
            <button
              id="dashboard-logout-btn"
              onClick={onLogout}
              className="glass !rounded-full w-10 h-10 flex items-center justify-center text-ink-muted hover:text-red-600 cursor-pointer transition-colors"
              title="Logout session"
              aria-label="Log out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 pt-2 pb-10 space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-4 px-1">
          {stats.map((s) => (
            <div key={s.label} className="min-w-0">
              <div
                className={`${s.small ? 'text-xl pt-2' : 'text-3xl'} font-medium tracking-tight truncate`}
                title={s.value}
              >
                {s.value}
              </div>
              <div className="text-xs text-ink-muted mt-1">{s.label}</div>
              {s.bar !== null && (
                <div className="h-1.5 rounded-full bg-black/10 mt-2 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-lime transition-[width] duration-700"
                    style={{ width: `${s.bar}%` }}
                  />
                </div>
              )}
            </div>
          ))}
        </div>

        {activeTab === 'overview' && (
          <Overview
            userName={user.name}
            targetRole={targetRole}
            skills={skills}
            learningGoals={learningGoals}
            matchLevel={dynamicMatchLevel}
            completedGoalsCount={completedGoalsCount}
            practiceRuns={practiceRuns}
            hasResumeAnalysis={resumeNlpResult !== null}
            onNavigate={setActiveTab}
          />
        )}

        {activeTab !== 'overview' && (
          <motion.div
            key={activeTab}
            className="rs-view"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25 }}
          >
            {activeTab === 'roadmap' && (
              <RoadmapView
                user={user}
                targetRole={targetRole}
                setTargetRole={setTargetRole}
                skills={skills}
                setSkills={setSkills}
                learningGoals={learningGoals}
                onAddLearningGoals={handleAddLearningGoals}
                onMarkSkillAcquired={handleMarkGoalAcquired}
                onRemoveLearningGoal={handleRemoveLearningGoal}
                resumeNlpResult={resumeNlpResult}
                careerPrediction={resumeCareerPrediction}
                onCompletedTasksChange={(count) => setCompletedGoalsCount(count)}
              />
            )}
            {activeTab === 'resume' && (
              <ResumeAnalyzer
                targetRole={targetRole}
                candidateSkills={skills}
                onAddSkills={handleAddSkills}
                initialNlpResult={resumeNlpResult}
                initialCareerResult={resumeCareerPrediction}
                onNlpResultChange={setResumeNlpResult}
                onCareerResultChange={setResumeCareerPrediction}
              />
            )}
            {activeTab === 'interview' && (
              <InterviewPrep
                role={targetRole}
                onPracticeComplete={() => setPracticeRuns((prev) => prev + 1)}
              />
            )}
            {activeTab === 'jobs' && (
              <JobExplorer
                userSkills={skills}
                userTargetRole={targetRole}
                learningGoals={learningGoals}
                onAddLearningGoals={handleAddLearningGoals}
                onMarkSkillAcquired={handleMarkGoalAcquired}
                onRemoveLearningGoal={handleRemoveLearningGoal}
              />
            )}
          </motion.div>
        )}
      </main>

      <footer className="py-6">
        <div className="max-w-7xl mx-auto px-4 text-center text-xs text-ink-muted">
          RoleSpring · Discover your potential. Plan your next move.
        </div>
      </footer>
    </div>
  );
}
