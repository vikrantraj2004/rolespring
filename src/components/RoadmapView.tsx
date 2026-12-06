import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { apiClient, ApiClientError } from '../api/client';
import {
  formatPersistenceError,
  isUnauthorizedError,
  persistRoadmapCheckedActions,
} from '../api/persistenceSync';
import type {
  CareerPredictionResponse,
  CareerRoadmap,
  NlpOutput,
  PersistedCareerRoadmap,
  User,
} from '../types';
import { DEFAULT_SKILL_LABELS, mergeLearningGoals } from './jobExplorerUtils';
import { getCareerCategoryLabel } from './resumeAnalyzerUtils';
import {
  aggregateMarketSkillGaps,
  buildGenerateRoadmapPayload,
  buildOfflineFallbackRoadmap,
  buildRoadmapJobsMatchPayload,
  resolveTargetRoleCategory,
  type MarketSkillGapItem,
} from './roadmapUtils';
import {
  Compass,
  Calendar,
  Award,
  CheckSquare,
  ExternalLink,
  BookOpen,
  Loader2,
  PlayCircle,
  PlusCircle,
  Trash2,
  Target,
  Cpu,
  X,
  Info,
  History,
  AlertCircle,
  CloudCheck,
} from 'lucide-react';

interface RoadmapViewProps {
  user: User;
  targetRole: string;
  setTargetRole: (role: string) => void;
  skills: string[];
  setSkills: (skills: string[] | ((prev: string[]) => string[])) => void;
  initialExperienceLevel?: string;
  onExperienceLevelChange?: (level: string) => void;
  learningGoals?: string[];
  onAddLearningGoals?: (targetSkills: string[]) => void;
  onMarkSkillAcquired?: (skillName: string) => void;
  onRemoveLearningGoal?: (skillName: string) => void;
  resumeNlpResult?: NlpOutput | null;
  careerPrediction?: CareerPredictionResponse | null;
  onCompletedTasksChange?: (count: number) => void;
  onRoadmapChanged?: () => void;
  onUnauthorized?: () => void;
}

export default function RoadmapView({ 
  user, 
  targetRole, 
  setTargetRole, 
  skills, 
  setSkills,
  initialExperienceLevel,
  onExperienceLevelChange,
  learningGoals = [],
  onAddLearningGoals,
  onMarkSkillAcquired,
  onRemoveLearningGoal,
  resumeNlpResult = null,
  careerPrediction = null,
  onCompletedTasksChange,
  onRoadmapChanged,
  onUnauthorized,
}: RoadmapViewProps) {
  const [newSkill, setNewSkill] = useState('');
  const [experience, setExperience] = useState(
    initialExperienceLevel || user.experienceLevel || 'Beginner'
  );
  const [roadmap, setRoadmap] = useState<CareerRoadmap | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [checkedActions, setCheckedActions] = useState<Record<string, boolean>>({});

  // Persisted roadmap history & save states
  const [savedRoadmaps, setSavedRoadmaps] = useState<PersistedCareerRoadmap[]>([]);
  const [savedRoadmapsLoading, setSavedRoadmapsLoading] = useState(false);
  const [activeRoadmapId, setActiveRoadmapId] = useState<string | null>(null);
  const [savingRoadmap, setSavingRoadmap] = useState(false);
  const [roadmapSaveNotice, setRoadmapSaveNotice] = useState('');
  const [roadmapSaveError, setRoadmapSaveError] = useState('');
  const [pendingCheckedRetry, setPendingCheckedRetry] = useState<{
    roadmapId: string;
    checkedActions: Record<string, boolean>;
  } | null>(null);

  const isMountedRef = useRef(true);
  const checkedSaveSeqRef = useRef(0);
  const fallbackTimerRef = useRef<number | null>(null);

  // Progressive enhancement: market-gap intelligence from Python AI job matcher
  const [marketGaps, setMarketGaps] = useState<MarketSkillGapItem[]>([]);
  const [relevantJobsCount, setRelevantJobsCount] = useState(0);
  const [canonicalSkills, setCanonicalSkills] = useState<string[]>([]);
  const [marketLoading, setMarketLoading] = useState(false);
  const [marketNote, setMarketNote] = useState('');

  const applyPersistedRoadmap = useCallback((record: PersistedCareerRoadmap) => {
    setActiveRoadmapId(record.id);
    setRoadmap({
      role: record.role,
      overview: record.overview,
      estimatedTime: record.estimatedTime,
      difficulty:
        record.difficulty === 'Beginner' ||
        record.difficulty === 'Intermediate' ||
        record.difficulty === 'Advanced'
          ? record.difficulty
          : 'Beginner',
      phases: record.phases,
    });
    setCheckedActions(record.checkedActions ?? {});
    if (record.experienceLevel) {
      setExperience(record.experienceLevel);
    }
    setRoadmapSaveError('');
    setPendingCheckedRetry(null);
  }, []);

  const loadSavedRoadmaps = useCallback(
    async (signal?: AbortSignal) => {
      setSavedRoadmapsLoading(true);
      try {
        const res = await apiClient.listRoadmaps({ limit: 20, offset: 0 }, signal);
        if (signal?.aborted || !isMountedRef.current) return;
        setSavedRoadmaps(res.items);
        if (res.items.length > 0 && !activeRoadmapId) {
          applyPersistedRoadmap(res.items[0]);
          setRoadmapSaveNotice('Restored saved roadmap');
        }
      } catch (err: any) {
        if (err?.name === 'AbortError' || signal?.aborted) return;
        if (isUnauthorizedError(err)) {
          onUnauthorized?.();
          return;
        }
        setRoadmapSaveError(
          formatPersistenceError(err, 'Unable to load saved roadmaps right now.')
        );
      } finally {
        if (!signal?.aborted && isMountedRef.current) {
          setSavedRoadmapsLoading(false);
        }
      }
    },
    [activeRoadmapId, applyPersistedRoadmap, onUnauthorized]
  );

  useEffect(() => {
    isMountedRef.current = true;
    const controller = new AbortController();
    void loadSavedRoadmaps(controller.signal);
    return () => {
      isMountedRef.current = false;
      controller.abort();
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
      }
    };
    // Run once on mount (React StrictMode aborts first invocation cleanly).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleAddSkill = () => {
    if (newSkill.trim() && !skills.includes(newSkill.trim())) {
      setSkills(prev => [...prev, newSkill.trim()]);
      setNewSkill('');
    }
  };

  const handleRemoveSkill = (index: number) => {
    setSkills(prev => prev.filter((_, i) => i !== index));
  };

  // Keep parent completed count in sync once a roadmap is loaded
  useEffect(() => {
    if (onCompletedTasksChange && roadmap) {
      let count = 0;
      roadmap.phases.forEach((_, pIdx) => {
        _.actionItems.forEach((_, aIdx) => {
          if (checkedActions[`${pIdx}-${aIdx}`]) count++;
        });
      });
      onCompletedTasksChange(count);
    }
  }, [checkedActions, roadmap, onCompletedTasksChange]);

  // Fetch optional role-relevant market gaps using ONLY possessed skills (never learningGoals)
  useEffect(() => {
    const trimmedRole = targetRole.trim();
    if (!trimmedRole) {
      setMarketGaps([]);
      setRelevantJobsCount(0);
      setMarketNote('');
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setMarketLoading(true);
      setMarketNote('');

      const payload = buildRoadmapJobsMatchPayload(trimmedRole, skills, 20);
      apiClient
        .matchJobs(payload, controller.signal)
        .then((res) => {
          setCanonicalSkills(res.candidate_profile.canonical_skill_ids);
          const { gaps, relevantJobCount } = aggregateMarketSkillGaps({
            matches: res.matches,
            targetRole: trimmedRole,
            candidateSkills: skills,
            learningGoals,
            skillLabels: DEFAULT_SKILL_LABELS,
            maxSkills: 6,
          });
          setMarketGaps(gaps);
          setRelevantJobsCount(relevantJobCount);
          if (relevantJobCount === 0) {
            setMarketNote(
              'No close canonical job postings matched this custom role title; Gemini will still tailor your roadmap using your profile and Learning Goals.'
            );
          }
        })
        .catch((err: unknown) => {
          if ((err as any)?.name === 'AbortError') return;
          setMarketGaps([]);
          setRelevantJobsCount(0);
          const message =
            err instanceof ApiClientError && err.status === 503
              ? 'Python AI market-gap insights are temporarily unavailable; roadmap generation remains active.'
              : 'Market-gap service unavailable offline; roadmap generation remains fully active.';
          setMarketNote(message);
        })
        .finally(() => {
          setMarketLoading(false);
        });
    }, 250);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [targetRole, skills, learningGoals]);

  const possessedOrGoalKeys = useMemo(() => {
    return new Set(
      [...skills, ...learningGoals].map((item) => item.trim().toLowerCase()).filter(Boolean)
    );
  }, [skills, learningGoals]);

  const topPredictedCategory = careerPrediction?.predictions?.[0] ?? null;
  const topPredictedLabel = topPredictedCategory
    ? getCareerCategoryLabel(topPredictedCategory.career_category_id)
    : null;
  const resolvedRoleCategory = useMemo(() => resolveTargetRoleCategory(targetRole), [targetRole]);
  const predictionDiffersFromTarget = Boolean(
    topPredictedCategory &&
      resolvedRoleCategory !== topPredictedCategory.career_category_id
  );

  const handleQueueSkillToGoals = (skillName: string) => {
    const { addedGoals } = mergeLearningGoals(skills, learningGoals, [skillName]);
    if (addedGoals.length > 0) {
      onAddLearningGoals?.(addedGoals);
    }
  };

  const saveGeneratedRoadmap = async (generated: CareerRoadmap, expLevel: string) => {
    setSavingRoadmap(true);
    setRoadmapSaveError('');
    setRoadmapSaveNotice('');
    try {
      const saved = await apiClient.createRoadmap({
        role: generated.role,
        overview: generated.overview,
        estimatedTime: generated.estimatedTime,
        difficulty: generated.difficulty,
        experienceLevel: expLevel,
        phases: generated.phases,
        checkedActions: {},
      });
      if (!isMountedRef.current) return;
      setActiveRoadmapId(saved.id);
      setSavedRoadmaps((prev) => [saved, ...prev.filter((item) => item.id !== saved.id)]);
      setRoadmapSaveNotice('Roadmap saved to your account');
      onRoadmapChanged?.();
    } catch (err) {
      if (!isMountedRef.current) return;
      if (isUnauthorizedError(err)) {
        onUnauthorized?.();
        return;
      }
      setRoadmapSaveError(
        formatPersistenceError(err, 'Generated roadmap could not be saved right now.')
      );
    } finally {
      if (isMountedRef.current) {
        setSavingRoadmap(false);
      }
    }
  };

  const handleGenerateRoadmap = async () => {
    setLoading(true);
    setError('');
    setRoadmap(null);
    setActiveRoadmapId(null);
    setCheckedActions({});
    setRoadmapSaveNotice('');
    setRoadmapSaveError('');

    const marketMissingSkills = marketGaps.map((g) => g.displayName);
    const payload = buildGenerateRoadmapPayload({
      role: targetRole,
      currentSkills: skills,
      experienceLevel: experience,
      learningGoals,
      marketMissingSkills,
      canonicalSkills,
      careerPrediction,
    });

    try {
      const data = await apiClient.generateRoadmap(payload);
      if (!isMountedRef.current) return;
      setRoadmap(data.roadmap);
      void saveGeneratedRoadmap(data.roadmap, experience);
    } catch (err: any) {
      console.error(err);
      setError('Could not connect to Gemini API. Utilizing Anshu CareerAI Offline Roadmap Engine...');

      // Fallback tailored to possessed skills, active learningGoals, and market gaps
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
      }
      fallbackTimerRef.current = window.setTimeout(() => {
        if (!isMountedRef.current) return;
        const fallback = buildOfflineFallbackRoadmap({
          role: targetRole,
          currentSkills: skills,
          experienceLevel: experience,
          learningGoals,
          marketMissingSkills,
        });
        setRoadmap(fallback);
        void saveGeneratedRoadmap(fallback, experience);
      }, 1000);
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  };

  const persistCheckedUpdate = async (
    roadmapId: string,
    nextChecked: Record<string, boolean>
  ) => {
    checkedSaveSeqRef.current += 1;
    const seq = checkedSaveSeqRef.current;
    setSavingRoadmap(true);
    setRoadmapSaveError('');
    setPendingCheckedRetry({ roadmapId, checkedActions: nextChecked });

    const res = await persistRoadmapCheckedActions(roadmapId, nextChecked, apiClient);
    if (!isMountedRef.current) return;

    if (!res.ok) {
      if (res.unauthorized) {
        onUnauthorized?.();
        return;
      }
      if (seq === checkedSaveSeqRef.current) {
        setRoadmapSaveError(res.errorMessage || 'Unable to save checklist progress.');
        setSavingRoadmap(false);
      }
      return;
    }

    if (seq === checkedSaveSeqRef.current) {
      setPendingCheckedRetry(null);
      setRoadmapSaveNotice('Progress saved');
      if (res.roadmap) {
        setSavedRoadmaps((prev) =>
          prev.map((item) => (item.id === res.roadmap!.id ? res.roadmap! : item))
        );
      }
      setSavingRoadmap(false);
      onRoadmapChanged?.();
    }
  };

  const toggleAction = (phaseIdx: number, actionIdx: number) => {
    const key = `${phaseIdx}-${actionIdx}`;
    const nextChecked = {
      ...checkedActions,
      [key]: !checkedActions[key],
    };
    setCheckedActions(nextChecked);
    if (activeRoadmapId) {
      void persistCheckedUpdate(activeRoadmapId, nextChecked);
    }
  };

  const handleLoadSavedRoadmap = async (id: string) => {
    setRoadmapSaveError('');
    try {
      const fetched = await apiClient.getRoadmap(id);
      if (!isMountedRef.current) return;
      applyPersistedRoadmap(fetched);
      setRoadmapSaveNotice('Loaded saved roadmap');
    } catch (err) {
      if (isUnauthorizedError(err)) {
        onUnauthorized?.();
        return;
      }
      setRoadmapSaveError(formatPersistenceError(err, 'Unable to load selected roadmap.'));
    }
  };

  const handleDeleteSavedRoadmap = async (id: string) => {
    setRoadmapSaveError('');
    try {
      await apiClient.deleteRoadmap(id);
      if (!isMountedRef.current) return;
      const remaining = savedRoadmaps.filter((item) => item.id !== id);
      setSavedRoadmaps(remaining);
      if (activeRoadmapId === id) {
        if (remaining.length > 0) {
          applyPersistedRoadmap(remaining[0]);
        } else {
          setActiveRoadmapId(null);
          setRoadmap(null);
          setCheckedActions({});
          onCompletedTasksChange?.(0);
        }
      }
      onRoadmapChanged?.();
    } catch (err) {
      if (isUnauthorizedError(err)) {
        onUnauthorized?.();
        return;
      }
      setRoadmapSaveError(formatPersistenceError(err, 'Unable to delete roadmap.'));
    }
  };

  const getCompletedCount = () => {
    if (!roadmap) return 0;
    let count = 0;
    roadmap.phases.forEach((_, pIdx) => {
      _.actionItems.forEach((_, aIdx) => {
        if (checkedActions[`${pIdx}-${aIdx}`]) count++;
      });
    });
    return count;
  };

  const getTotalActions = () => {
    if (!roadmap) return 0;
    let total = 0;
    roadmap.phases.forEach(p => {
      total += p.actionItems.length;
    });
    return total;
  };

  const completionPercent = roadmap && getTotalActions() > 0 
    ? Math.round((getCompletedCount() / getTotalActions()) * 100) 
    : 0;

  return (
    <div className="space-y-6">
      {/* Selection Control Panel */}
      <div className="p-6 bg-white rounded-2xl border border-slate-100 shadow-sm space-y-4">
        <h3 className="text-lg font-bold text-slate-800 flex items-center gap-2">
          <Compass className="w-5 h-5 text-indigo-500" />
          <span>Tailor Your Career Roadmap Engine</span>
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="space-y-1">
            <label htmlFor="target-role-select" className="text-xs font-semibold text-slate-500">Target Career Goal</label>
            <input
              id="target-role-select"
              type="text"
              value={targetRole}
              onChange={(e) => setTargetRole(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 outline-none text-sm text-slate-700 bg-slate-50/50"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="experience-select" className="text-xs font-semibold text-slate-500">Experience Base</label>
            <select
              id="experience-select"
              value={experience}
              onChange={(e) => {
                const nextLevel = e.target.value;
                setExperience(nextLevel);
                onExperienceLevelChange?.(nextLevel);
              }}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 outline-none text-sm text-slate-700 bg-slate-50/50 cursor-pointer"
            >
              <option value="Beginner">Beginner (Zero Knowledge)</option>
              <option value="Intermediate">Intermediate (Basic Foundations)</option>
              <option value="Advanced">Advanced (Up-skilling / Pivoting)</option>
            </select>
          </div>

          <div className="space-y-1">
            <label htmlFor="add-skill-input" className="text-xs font-semibold text-slate-500">Add Pre-Existing Skill</label>
            <div className="flex gap-2">
              <input
                id="add-skill-input"
                type="text"
                placeholder="Python, React..."
                value={newSkill}
                onChange={(e) => setNewSkill(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleAddSkill()}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 outline-none text-sm text-slate-700 bg-slate-50/50"
              />
              <button
                onClick={handleAddSkill}
                className="px-3 rounded-xl bg-indigo-50 hover:bg-indigo-100 text-indigo-600 transition-colors cursor-pointer"
              >
                <PlusCircle className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>

        {/* Current Skills Tags */}
        {skills.length > 0 && (
          <div className="space-y-1 pt-2">
            <span className="text-xs font-semibold text-slate-500">
              Your Declared Competencies (Possessed Skills):
            </span>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {skills.map((skill, index) => (
                <span
                  key={index}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 text-xs font-medium border border-indigo-100"
                >
                  {skill}
                  <button
                    onClick={() => handleRemoveSkill(index)}
                    className="text-indigo-400 hover:text-indigo-600 focus:outline-none cursor-pointer"
                    aria-label={`Remove possessed skill ${skill}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}

        {/* Separate Target Learning Goals Panel */}
        <div className="p-3.5 bg-amber-50/50 border border-amber-200/80 rounded-xl space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-extrabold uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
              <Target className="w-3.5 h-3.5 text-amber-600" />
              <span>Learning Goals ({learningGoals.length}) — Priority Targets</span>
            </span>
            <span className="text-[11px] font-semibold text-amber-800">
              Separate from possessed skills until you click Mark Acquired
            </span>
          </div>
          {learningGoals.length === 0 ? (
            <p className="text-xs text-amber-800/80">
              No target learning goals queued yet. Add missing skills below or from Industry Job Matcher.
            </p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {learningGoals.map((goal) => (
                <div
                  key={goal}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-amber-200 text-xs font-semibold text-slate-700"
                >
                  <span>{goal}</span>
                  {onMarkSkillAcquired && (
                    <button
                      type="button"
                      onClick={() => onMarkSkillAcquired(goal)}
                      className="px-1.5 py-0.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded text-[10px] font-bold cursor-pointer"
                      title="Promote this learning goal into your possessed skills"
                    >
                      Mark Acquired
                    </button>
                  )}
                  {onRemoveLearningGoal && (
                    <button
                      type="button"
                      onClick={() => onRemoveLearningGoal(goal)}
                      aria-label={`Remove ${goal} from learning goals`}
                      className="text-slate-400 hover:text-rose-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Optional Market Skill Gaps & Lifted Resume Career Context */}
        {(topPredictedLabel || resumeNlpResult || marketLoading || marketGaps.length > 0 || marketNote) && (
          <div className="p-3.5 bg-slate-50 border border-slate-200/80 rounded-xl space-y-2.5">
            {topPredictedCategory && topPredictedLabel && (
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200/70">
                <div className="flex items-center gap-2 text-xs text-slate-700">
                  <Cpu className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
                  <span>
                    Resume SVM Prediction: <strong>{topPredictedLabel}</strong> (score{' '}
                    {topPredictedCategory.score.toFixed(2)})
                    {resumeNlpResult
                      ? ` • ${resumeNlpResult.extracted_skills.length} canonical resume skill(s)`
                      : ''}
                  </span>
                </div>
                {predictionDiffersFromTarget && (
                  <button
                    type="button"
                    onClick={() => setTargetRole(topPredictedLabel)}
                    className="px-2 py-0.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 rounded-md text-[11px] font-bold cursor-pointer"
                  >
                    Align Role to {topPredictedLabel}
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-600 flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5 text-indigo-500" />
                <span>
                  Market Skill Gaps for {targetRole || 'Target Role'}
                  {relevantJobsCount > 0 ? ` (${relevantJobsCount} matched roles)` : ''}
                </span>
              </span>
              {marketLoading && (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  Scanning catalogue...
                </span>
              )}
            </div>

            {marketGaps.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {marketGaps.map((gap) => (
                  <div
                    key={gap.skillId}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700"
                  >
                    <span>
                      {gap.displayName}{' '}
                      <span className="text-[10px] text-slate-400">({gap.frequency})</span>
                    </span>
                    {onAddLearningGoals && (
                      <button
                        type="button"
                        disabled={gap.alreadyInGoals}
                        onClick={() => handleQueueSkillToGoals(gap.displayName)}
                        className="px-1.5 py-0.5 bg-amber-50 hover:bg-amber-100 disabled:bg-slate-100 disabled:text-slate-400 text-amber-800 border border-amber-200 disabled:border-slate-200 rounded text-[10px] font-bold cursor-pointer disabled:cursor-default"
                      >
                        {gap.alreadyInGoals ? 'In Goals' : '+ Learning Goal'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}

            {marketNote && <p className="text-[11px] text-slate-500">{marketNote}</p>}
          </div>
        )}

        <button
          onClick={handleGenerateRoadmap}
          disabled={loading}
          className="w-full mt-2 flex items-center justify-center gap-2 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-sm transition-all shadow-md shadow-indigo-600/10 cursor-pointer disabled:opacity-50"
        >
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Analyzing Market Triggers & Mapping Path...</span>
            </>
          ) : (
            <>
              <Compass className="w-4 h-4" />
              <span>Generate AI Pathway Now</span>
            </>
          )}
        </button>

        {(savingRoadmap || roadmapSaveNotice || roadmapSaveError) && (
          <div className="pt-1">
            {savingRoadmap && (
              <p className="text-xs text-slate-500 flex items-center gap-1.5 font-medium">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-500" />
                <span>Saving roadmap progress...</span>
              </p>
            )}
            {!savingRoadmap && roadmapSaveNotice && !roadmapSaveError && (
              <p className="text-xs text-emerald-700 flex items-center gap-1.5 font-medium">
                <CloudCheck className="w-3.5 h-3.5 text-emerald-600" />
                <span>{roadmapSaveNotice}</span>
              </p>
            )}
            {roadmapSaveError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-between gap-2 text-xs text-rose-700 font-semibold">
                <div className="flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{roadmapSaveError}</span>
                </div>
                {pendingCheckedRetry && (
                  <button
                    type="button"
                    onClick={() =>
                      void persistCheckedUpdate(
                        pendingCheckedRetry.roadmapId,
                        pendingCheckedRetry.checkedActions
                      )
                    }
                    className="px-2.5 py-1 bg-rose-600 text-white rounded-lg text-[10px] font-bold cursor-pointer shrink-0"
                  >
                    Retry Save
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Saved Roadmaps History */}
      {(savedRoadmapsLoading || savedRoadmaps.length > 0) && (
        <div className="p-5 bg-white rounded-2xl border border-slate-100 shadow-sm space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
              <History className="w-4 h-4 text-indigo-500" />
              <span>Saved Roadmaps ({savedRoadmaps.length})</span>
            </h4>
            {savedRoadmapsLoading && <Loader2 className="w-3.5 h-3.5 animate-spin text-slate-400" />}
          </div>
          {savedRoadmaps.length > 0 && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {savedRoadmaps.slice(0, 6).map((item) => {
                const isActive = item.id === activeRoadmapId;
                return (
                  <div
                    key={item.id}
                    className={`flex items-center justify-between gap-3 p-3 rounded-xl border text-xs ${
                      isActive
                        ? 'bg-indigo-50/50 border-indigo-200'
                        : 'bg-slate-50/50 border-slate-100'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => void handleLoadSavedRoadmap(item.id)}
                      className="text-left min-w-0 flex-1 cursor-pointer space-y-0.5"
                    >
                      <div className="font-bold text-slate-800 truncate">{item.role}</div>
                      <p className="text-[11px] text-slate-500 truncate">
                        {item.difficulty} · {item.estimatedTime} · {new Date(item.createdAt).toLocaleDateString()}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteSavedRoadmap(item.id)}
                      aria-label={`Delete saved roadmap for ${item.role}`}
                      className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="p-3 bg-indigo-50 border border-indigo-100 text-indigo-700 rounded-xl text-xs font-medium text-center">
          {error}
        </div>
      )}

      {/* Roadmap Output */}
      {roadmap && (
        <div className="space-y-6">
          {/* Header Card */}
          <div className="p-6 bg-slate-900 text-white rounded-2xl shadow-md border border-slate-800 space-y-3 relative overflow-hidden">
            <div className="absolute right-0 top-0 w-32 h-32 bg-indigo-600/20 blur-2xl rounded-full" />
            <div className="absolute left-1/3 bottom-0 w-24 h-24 bg-emerald-600/10 blur-2xl rounded-full" />

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 relative z-10">
              <div className="space-y-1">
                <span className="text-xs uppercase tracking-wider font-extrabold text-emerald-400">Personalized Blueprint</span>
                <h4 className="text-2xl font-black">{roadmap.role} Master Road</h4>
              </div>
              <div className="flex gap-4">
                <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs font-semibold">
                  <Calendar className="w-4 h-4 text-emerald-400" />
                  <span>{roadmap.estimatedTime}</span>
                </div>
                <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 border border-white/10 text-xs font-semibold">
                  <Award className="w-4 h-4 text-indigo-400" />
                  <span>{roadmap.difficulty}</span>
                </div>
              </div>
            </div>
            <p className="text-slate-300 text-sm max-w-2xl relative z-10 leading-relaxed">
              {roadmap.overview}
            </p>

            {/* Dynamic Progress Slider */}
            {getTotalActions() > 0 && (
              <div className="pt-4 border-t border-white/5 space-y-2 relative z-10">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-400 font-medium">Core Milestone Checklist Progress</span>
                  <span className="text-emerald-400 font-bold">{completionPercent}% Complete</span>
                </div>
                <div className="w-full bg-white/10 h-2 rounded-full overflow-hidden">
                  <div 
                    className="bg-emerald-400 h-full transition-all duration-500 rounded-full"
                    style={{ width: `${completionPercent}%` }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Timeline Phases */}
          <div className="space-y-6 relative pl-4 sm:pl-6 border-l border-slate-100">
            {roadmap.phases.map((phase, pIdx) => (
              <div key={pIdx} className="relative space-y-3">
                {/* Visual Timeline Node */}
                <div className="absolute -left-[27px] sm:-left-[35px] top-1 flex items-center justify-center w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-white border-2 border-indigo-500 shadow-sm text-indigo-600 font-extrabold text-xs">
                  {pIdx + 1}
                </div>

                <div className="p-6 bg-white rounded-2xl border border-slate-100 shadow-sm space-y-4">
                  {/* Phase Title Area */}
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-50 pb-3">
                    <h5 className="font-extrabold text-slate-800 text-base flex items-center gap-2">
                      <span>{phase.phaseTitle}</span>
                    </h5>
                    <span className="inline-block px-2.5 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-extrabold uppercase shrink-0 self-start sm:self-center">
                      {phase.duration}
                    </span>
                  </div>

                  <p className="text-slate-500 text-sm leading-relaxed">{phase.description}</p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                    {/* Skills Area */}
                    <div className="space-y-2">
                      <h6 className="text-xs uppercase font-extrabold tracking-wider text-slate-400 flex items-center gap-1">
                        <Award className="w-3.5 h-3.5 text-indigo-500" />
                        <span>Competencies Targeted</span>
                      </h6>
                      <div className="flex flex-wrap gap-1.5">
                        {phase.skillsToLearn.map((s, idx) => {
                          const canQueue =
                            Boolean(onAddLearningGoals) &&
                            !possessedOrGoalKeys.has(s.trim().toLowerCase());
                          return (
                            <span
                              key={idx}
                              className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-50 text-slate-600 text-xs font-medium border border-slate-100"
                            >
                              <span>{s}</span>
                              {canQueue && (
                                <button
                                  type="button"
                                  onClick={() => handleQueueSkillToGoals(s)}
                                  className="px-1 py-0.25 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded text-[10px] font-bold cursor-pointer"
                                  title="Add to Learning Goals (separate from possessed skills)"
                                >
                                  + Goal
                                </button>
                              )}
                            </span>
                          );
                        })}
                      </div>
                    </div>

                    {/* Resources Area */}
                    <div className="space-y-2">
                      <h6 className="text-xs uppercase font-extrabold tracking-wider text-slate-400 flex items-center gap-1">
                        <BookOpen className="w-3.5 h-3.5 text-indigo-500" />
                        <span>Recommended Pipeline</span>
                      </h6>
                      <ul className="space-y-1.5">
                        {phase.recommendedResources.map((res, idx) => (
                          <li key={idx} className="flex items-center gap-2 text-xs font-semibold text-slate-600">
                            {res.type === 'course' ? (
                              <PlayCircle className="w-4 h-4 text-indigo-500 shrink-0" />
                            ) : (
                              <BookOpen className="w-4 h-4 text-indigo-500 shrink-0" />
                            )}
                            <a
                              href={res.url || '#'}
                              className="hover:text-indigo-600 transition-colors flex items-center gap-1"
                            >
                              <span>{res.title}</span>
                              <ExternalLink className="w-3 h-3 text-slate-400" />
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {/* Checklist Section */}
                  <div className="space-y-2.5 pt-3 border-t border-slate-50">
                    <h6 className="text-xs uppercase font-extrabold tracking-wider text-slate-400 flex items-center gap-1">
                      <CheckSquare className="w-3.5 h-3.5 text-indigo-500" />
                      <span>Phase Tasks Checklist</span>
                    </h6>
                    <div className="grid grid-cols-1 gap-2">
                      {phase.actionItems.map((item, aIdx) => {
                        const checkedKey = `${pIdx}-${aIdx}`;
                        const isChecked = !!checkedActions[checkedKey];
                        return (
                          <button
                            key={aIdx}
                            onClick={() => toggleAction(pIdx, aIdx)}
                            className={`flex items-start gap-3 p-2.5 rounded-xl border text-left text-xs font-semibold transition-all cursor-pointer ${
                              isChecked
                                ? 'bg-emerald-50/50 border-emerald-100 text-slate-500 line-through decoration-slate-300'
                                : 'bg-slate-50/20 border-slate-100 text-slate-700 hover:bg-slate-50/50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={() => {}} // Controlled by button click
                              className="mt-0.5 accent-emerald-500 pointer-events-none shrink-0"
                            />
                            <span>{item}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
