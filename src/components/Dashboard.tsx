import { useState, useEffect, useCallback, useRef, type FormEvent } from 'react';
import { motion } from 'motion/react';
import type {
  CareerPredictionResponse,
  DashboardSummaryData,
  NlpOutput,
  ProfileUpdateRequest,
  User,
} from '../types';
import { apiClient } from '../api/client';
import {
  formatPersistenceError,
  hydrateDashboardAndProfile,
  isUnauthorizedError,
  persistProfilePatch,
} from '../api/persistenceSync';
import RoadmapView from './RoadmapView';
import ResumeAnalyzer from './ResumeAnalyzer';
import InterviewPrep from './InterviewPrep';
import JobExplorer from './JobExplorer';
import { mergeLearningGoals, promoteAcquiredSkill } from './jobExplorerUtils';
import { mergeCandidateSkills } from './resumeAnalyzerUtils';
import Overview, { type TabType } from './Overview';
import { AlertCircle, CheckCircle2, Loader2, LogOut, RefreshCw, UserCheck, X } from 'lucide-react';

interface DashboardProps {
  user: User;
  onLogout: () => void | Promise<void>;
  onUserUpdated?: (user: User) => void;
  onSessionExpired?: () => void;
}

export default function Dashboard({
  user,
  onLogout,
  onUserUpdated,
  onSessionExpired,
}: DashboardProps) {
  const [activeTab, setActiveTab] = useState<TabType>('overview');
  const [targetRole, setTargetRole] = useState(user.targetRole || 'Software Engineer');
  const [experienceLevel, setExperienceLevel] = useState(user.experienceLevel || 'Beginner');
  const [skills, setSkills] = useState<string[]>(user.skills || []);
  const [learningGoals, setLearningGoals] = useState<string[]>(user.learningGoals || []);
  const [resumeNlpResult, setResumeNlpResult] = useState<NlpOutput | null>(null);
  const [resumeCareerPrediction, setResumeCareerPrediction] =
    useState<CareerPredictionResponse | null>(null);
  const [completedGoalsCount, setCompletedGoalsCount] = useState(user.completedGoalsCount ?? 0);
  const [practiceRuns, setPracticeRuns] = useState(user.practiceRuns ?? 0);

  const [dashboardSummary, setDashboardSummary] = useState<DashboardSummaryData | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(true);
  const [dashboardError, setDashboardError] = useState('');

  const [profileSaving, setProfileSaving] = useState(false);
  const [profileSaveError, setProfileSaveError] = useState('');
  const [pendingProfilePatch, setPendingProfilePatch] = useState<ProfileUpdateRequest | null>(null);

  const [profileEditorOpen, setProfileEditorOpen] = useState(false);
  const [editName, setEditName] = useState(user.name);
  const [editTargetRole, setEditTargetRole] = useState(user.targetRole || 'Software Engineer');
  const [editExperienceLevel, setEditExperienceLevel] = useState(
    user.experienceLevel || 'Beginner'
  );
  const [profileNotice, setProfileNotice] = useState('');

  const targetRoleDebounceRef = useRef<number | null>(null);
  const lastPersistedTargetRoleRef = useRef<string>(user.targetRole || 'Software Engineer');

  const applyHydratedDashboard = useCallback(
    (profile: User, dashboard: DashboardSummaryData) => {
      setDashboardSummary(dashboard);
      setTargetRole(profile.targetRole || 'Software Engineer');
      lastPersistedTargetRoleRef.current = profile.targetRole || 'Software Engineer';
      setExperienceLevel(profile.experienceLevel || 'Beginner');
      setSkills(profile.skills || []);
      setLearningGoals(profile.learningGoals || []);
      setEditName(profile.name);
      setEditTargetRole(profile.targetRole || 'Software Engineer');
      setEditExperienceLevel(profile.experienceLevel || 'Beginner');

      const latestCompleted =
        dashboard.roadmap.latest?.completedActions ?? profile.completedGoalsCount ?? 0;
      const latestPracticeRuns =
        dashboard.interviews.practiceRuns ?? profile.practiceRuns ?? 0;

      setCompletedGoalsCount(latestCompleted);
      setPracticeRuns(latestPracticeRuns);
      onUserUpdated?.(profile);
    },
    [onUserUpdated]
  );

  const loadDashboard = useCallback(
    async (signal?: AbortSignal) => {
      setDashboardLoading(true);
      setDashboardError('');
      try {
        const { profile, dashboard } = await hydrateDashboardAndProfile(apiClient, signal);
        if (!signal?.aborted) {
          applyHydratedDashboard(profile, dashboard);
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || signal?.aborted) return;
        if (isUnauthorizedError(err)) {
          onSessionExpired?.();
          return;
        }
        setDashboardError(
          formatPersistenceError(err, 'Unable to load your saved dashboard metrics right now.')
        );
      } finally {
        if (!signal?.aborted) {
          setDashboardLoading(false);
        }
      }
    },
    [applyHydratedDashboard, onSessionExpired]
  );

  const refreshDashboardSummary = useCallback(async () => {
    try {
      const summary = await apiClient.getDashboard();
      setDashboardSummary(summary);
      if (summary.roadmap.latest) {
        setCompletedGoalsCount(summary.roadmap.latest.completedActions);
      } else {
        setCompletedGoalsCount(summary.profile.completedGoalsCount ?? 0);
      }
      setPracticeRuns(summary.interviews.practiceRuns);
    } catch (err) {
      if (isUnauthorizedError(err)) {
        onSessionExpired?.();
      }
    }
  }, [onSessionExpired]);

  useEffect(() => {
    const controller = new AbortController();
    void loadDashboard(controller.signal);
    return () => {
      controller.abort();
      if (targetRoleDebounceRef.current !== null) {
        window.clearTimeout(targetRoleDebounceRef.current);
      }
    };
  }, [loadDashboard]);

  const saveProfilePatch = useCallback(
    async (patch: ProfileUpdateRequest) => {
      setProfileSaving(true);
      setProfileSaveError('');
      setPendingProfilePatch(patch);
      try {
        const res = await persistProfilePatch(patch, apiClient);
        if (!res.ok) {
          if (res.unauthorized) {
            onSessionExpired?.();
            return false;
          }
          setProfileSaveError(res.errorMessage || 'Could not save profile changes.');
          return false;
        }
        if (res.profile) {
          setPendingProfilePatch(null);
          onUserUpdated?.(res.profile);
          if (patch.targetRole !== undefined) {
            lastPersistedTargetRoleRef.current = res.profile.targetRole || patch.targetRole;
          }
          setEditName(res.profile.name);
          setEditTargetRole(res.profile.targetRole || 'Software Engineer');
          setEditExperienceLevel(res.profile.experienceLevel || 'Beginner');
        }
        return true;
      } finally {
        setProfileSaving(false);
      }
    },
    [onSessionExpired, onUserUpdated]
  );

  // Dynamic calculations based on active state
  const dynamicMatchLevel = Math.min(100, Math.max(50, 50 + skills.length * 7));

  const handleSetSkills: React.Dispatch<React.SetStateAction<string[]>> = (action) => {
    setSkills((prev) => {
      const next = typeof action === 'function' ? action(prev) : action;
      void saveProfilePatch({ skills: next });
      return next;
    });
  };

  const handleSetTargetRole: React.Dispatch<React.SetStateAction<string>> = (action) => {
    setTargetRole((prev) => {
      const next = typeof action === 'function' ? action(prev) : action;
      const trimmed = next.trim();
      setEditTargetRole(next);
      if (targetRoleDebounceRef.current !== null) {
        window.clearTimeout(targetRoleDebounceRef.current);
      }
      if (trimmed && trimmed !== lastPersistedTargetRoleRef.current) {
        targetRoleDebounceRef.current = window.setTimeout(() => {
          void saveProfilePatch({ targetRole: trimmed });
        }, 650);
      }
      return next;
    });
  };

  const handleExperienceLevelChange = (nextLevel: string) => {
    setExperienceLevel(nextLevel);
    setEditExperienceLevel(nextLevel);
    void saveProfilePatch({ experienceLevel: nextLevel });
  };

  const handleAddSkills = (newSkills: string[]) => {
    setSkills((prev) => {
      const next = mergeCandidateSkills(prev, newSkills).merged;
      void saveProfilePatch({ skills: next });
      return next;
    });
  };

  const handleAddLearningGoals = (targetSkills: string[]) => {
    setLearningGoals((prev) => {
      const next = mergeLearningGoals(skills, prev, targetSkills).mergedGoals;
      void saveProfilePatch({ learningGoals: next });
      return next;
    });
  };

  const handleMarkGoalAcquired = (skillName: string) => {
    const { nextSkills, nextGoals } = promoteAcquiredSkill(skills, learningGoals, skillName);
    setSkills(nextSkills);
    setLearningGoals(nextGoals);
    void saveProfilePatch({ skills: nextSkills, learningGoals: nextGoals });
  };

  const handleRemoveLearningGoal = (skillName: string) => {
    const key = skillName.trim().toLowerCase();
    setLearningGoals((prev) => {
      const next = prev.filter((g) => g.trim().toLowerCase() !== key);
      void saveProfilePatch({ learningGoals: next });
      return next;
    });
  };

  const handleSaveProfileEditor = async (e: FormEvent) => {
    e.preventDefault();
    setProfileNotice('');
    const trimmedName = editName.trim();
    const trimmedRole = editTargetRole.trim();
    if (!trimmedName || !trimmedRole) {
      setProfileSaveError('Name and target role cannot be empty.');
      return;
    }

    const ok = await saveProfilePatch({
      name: trimmedName,
      targetRole: trimmedRole,
      experienceLevel: editExperienceLevel,
    });
    if (ok) {
      setTargetRole(trimmedRole);
      setExperienceLevel(editExperienceLevel);
      setProfileNotice('Profile saved.');
    }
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
            <button
              type="button"
              onClick={() => {
                setProfileNotice('');
                setProfileEditorOpen((prev) => !prev);
              }}
              className="flex items-center gap-2 rounded-full pl-2 pr-1 py-1 hover:bg-white/40 cursor-pointer transition-colors"
              title="Edit profile preferences"
              aria-expanded={profileEditorOpen}
            >
              <span className="hidden sm:block text-sm font-medium">{user.name}</span>
              <span
                className="w-10 h-10 rounded-full bg-ink text-lime flex items-center justify-center text-sm font-semibold"
                title={user.email}
              >
                {initials}
              </span>
            </button>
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
        {profileEditorOpen && (
          <div className="glass p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-ink" />
                <h2 className="text-sm font-semibold">Profile settings</h2>
                <span className="text-xs text-ink-muted">({user.email})</span>
              </div>
              <button
                type="button"
                onClick={() => setProfileEditorOpen(false)}
                aria-label="Close profile settings"
                className="text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveProfileEditor} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
              <div>
                <label htmlFor="profile-edit-name" className="block text-xs text-ink-muted mb-1">
                  Full name
                </label>
                <input
                  id="profile-edit-name"
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-black/10 bg-white/80 text-sm outline-none"
                  required
                />
              </div>
              <div>
                <label htmlFor="profile-edit-role" className="block text-xs text-ink-muted mb-1">
                  Target role
                </label>
                <input
                  id="profile-edit-role"
                  type="text"
                  value={editTargetRole}
                  onChange={(e) => setEditTargetRole(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-black/10 bg-white/80 text-sm outline-none"
                  required
                />
              </div>
              <div>
                <label htmlFor="profile-edit-exp" className="block text-xs text-ink-muted mb-1">
                  Experience level
                </label>
                <select
                  id="profile-edit-exp"
                  value={editExperienceLevel}
                  onChange={(e) => setEditExperienceLevel(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-black/10 bg-white/80 text-sm outline-none cursor-pointer"
                >
                  <option value="Beginner">Beginner</option>
                  <option value="Intermediate">Intermediate</option>
                  <option value="Advanced">Advanced</option>
                </select>
              </div>
              <button
                type="submit"
                disabled={profileSaving}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-ink text-white text-sm font-medium hover:opacity-90 cursor-pointer disabled:opacity-50"
              >
                {profileSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Save profile</span>
              </button>
            </form>
            {profileNotice && !profileSaveError && (
              <p className="text-xs text-emerald-700 font-medium flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{profileNotice}</span>
              </p>
            )}
          </div>
        )}

        {(dashboardError || profileSaveError) && (
          <div
            role="alert"
            className="glass px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-700"
          >
            <div className="flex items-center gap-2 font-medium">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{profileSaveError || dashboardError}</span>
            </div>
            <div className="flex items-center gap-2">
              {profileSaveError && pendingProfilePatch && (
                <button
                  type="button"
                  onClick={() => void saveProfilePatch(pendingProfilePatch)}
                  disabled={profileSaving}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-rose-600 text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Retry save</span>
                </button>
              )}
              {dashboardError && (
                <button
                  type="button"
                  onClick={() => void loadDashboard()}
                  disabled={dashboardLoading}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-ink text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Retry</span>
                </button>
              )}
            </div>
          </div>
        )}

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
            hasResumeAnalysis={(dashboardSummary?.resumes.totalCount ?? 0) > 0 || resumeNlpResult !== null}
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
                setTargetRole={handleSetTargetRole}
                skills={skills}
                setSkills={handleSetSkills}
                initialExperienceLevel={experienceLevel}
                onExperienceLevelChange={handleExperienceLevelChange}
                learningGoals={learningGoals}
                onAddLearningGoals={handleAddLearningGoals}
                onMarkSkillAcquired={handleMarkGoalAcquired}
                onRemoveLearningGoal={handleRemoveLearningGoal}
                resumeNlpResult={resumeNlpResult}
                careerPrediction={resumeCareerPrediction}
                onCompletedTasksChange={(count) => setCompletedGoalsCount(count)}
                onRoadmapChanged={() => void refreshDashboardSummary()}
                onUnauthorized={onSessionExpired}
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
                onAnalysisSaved={() => void refreshDashboardSummary()}
                onUnauthorized={onSessionExpired}
              />
            )}
            {activeTab === 'interview' && (
              <InterviewPrep
                role={targetRole}
                onPracticeComplete={() => setPracticeRuns((prev) => prev + 1)}
                onSessionChanged={() => void refreshDashboardSummary()}
                onUnauthorized={onSessionExpired}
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
