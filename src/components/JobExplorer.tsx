import { useState, useEffect, useMemo, useCallback } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { apiClient, ApiClientError, mergeUniqueJobs } from '../api/client';
import type {
  CareerCategoryInfo,
  ExperienceLevel,
  JobRecord,
  JobsMatchResponse,
  SkillMatchOutput,
} from '../types';
import {
  DEFAULT_CAREER_CATEGORIES,
  DEFAULT_SKILL_LABELS,
  EXPERIENCE_LEVEL_OPTIONS,
  JOB_MATCH_LIMITATION_NOTE,
  buildJobsMatchPayload,
  computeSkillPreview,
  formatCategoryName,
  formatExperienceLevel,
  formatRelatedSkillPair,
  getSkillDisplayName,
  mergeLearningGoals,
  summarizeCandidateProfileForMatching,
} from './jobExplorerUtils';
import {
  Sparkles,
  Building,
  MapPin,
  CheckCircle2,
  TrendingUp,
  Info,
  Search,
  Briefcase,
  Loader2,
  AlertCircle,
  ExternalLink,
  RotateCcw,
  Calendar,
  Layers,
  Target,
  AlertTriangle,
  GitBranch,
  BookOpen,
  X,
} from 'lucide-react';

const PAGE_SIZE = 20;
const INITIAL_MATCH_LIMIT = 20;
const MAX_MATCH_LIMIT = 50;

type ExplorerMode = 'catalogue' | 'matched';

interface JobExplorerProps {
  userSkills: string[];
  userTargetRole: string;
  learningGoals?: string[];
  onAddLearningGoals?: (targetSkills: string[]) => void;
  onMarkSkillAcquired?: (skillName: string) => void;
  onRemoveLearningGoal?: (skillName: string) => void;
}

interface DisplayedJobEntry {
  job: JobRecord;
  matchPercentage: number | null;
  rankingScore: number | null;
  matchedSkillIds: string[];
  missingSkillIds: string[];
  backendMatch: SkillMatchOutput | null;
}

export default function JobExplorer({
  userSkills,
  userTargetRole,
  learningGoals = [],
  onAddLearningGoals,
  onMarkSkillAcquired,
  onRemoveLearningGoal,
}: JobExplorerProps) {
  const [mode, setMode] = useState<ExplorerMode>('catalogue');

  // Filter inputs (search & location are debounced before hitting the backend)
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [locationInput, setLocationInput] = useState('');
  const [debouncedLocation, setDebouncedLocation] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedExperience, setSelectedExperience] = useState<ExperienceLevel | ''>('');
  const [selectedSkill, setSelectedSkill] = useState('');

  // General catalogue state from GET /api/jobs
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [totalJobs, setTotalJobs] = useState<number>(0);
  const [categories, setCategories] = useState<CareerCategoryInfo[]>(DEFAULT_CAREER_CATEGORIES);
  const [skillLabels, setSkillLabels] = useState<Record<string, string>>(DEFAULT_SKILL_LABELS);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);

  // Loading & error states (General Catalogue)
  const [loading, setLoading] = useState<boolean>(true);
  const [loadingMore, setLoadingMore] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [reloadNonce, setReloadNonce] = useState<number>(0);

  // Personalized matching state from POST /api/jobs/match
  const [matchLimit, setMatchLimit] = useState<number>(INITIAL_MATCH_LIMIT);
  const [matchResult, setMatchResult] = useState<JobsMatchResponse | null>(null);
  const [matchLoading, setMatchLoading] = useState<boolean>(false);
  const [matchError, setMatchError] = useState<string>('');
  const [matchNonce, setMatchNonce] = useState<number>(0);

  // Learning goals confirmation banner
  const [goalFeedback, setGoalFeedback] = useState('');

  // Debounce search and location text inputs
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedLocation(locationInput.trim());
    }, 300);
    return () => clearTimeout(timer);
  }, [locationInput]);

  // Reset match limit when filters or candidate skills change
  useEffect(() => {
    setMatchLimit(INITIAL_MATCH_LIMIT);
  }, [selectedCategory, selectedExperience, debouncedLocation, debouncedQuery, userSkills]);

  // Fetch General Catalogue (GET /api/jobs)
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');

    apiClient
      .getJobs(
        {
          category: selectedCategory || undefined,
          experience_level: selectedExperience || undefined,
          skill: selectedSkill || undefined,
          location: debouncedLocation || undefined,
          q: debouncedQuery || undefined,
          limit: PAGE_SIZE,
          offset: 0,
        },
        controller.signal
      )
      .then((res) => {
        setJobs(res.jobs);
        setTotalJobs(res.total);
        if (res.categories?.length) {
          setCategories(res.categories);
        }
        if (res.skill_labels) {
          setSkillLabels((prev) => ({ ...prev, ...res.skill_labels }));
        }
        if (mode === 'catalogue') {
          setSelectedJobId((prevId) => {
            if (prevId && res.jobs.some((j) => j.job_id === prevId)) {
              return prevId;
            }
            return res.jobs[0]?.job_id ?? null;
          });
        }
      })
      .catch((err: unknown) => {
        if ((err as any)?.name === 'AbortError') return;
        const message =
          err instanceof ApiClientError
            ? err.message
            : 'Unable to load job listings from the catalogue.';
        setError(message);
        setJobs([]);
        setTotalJobs(0);
        if (mode === 'catalogue') {
          setSelectedJobId(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [
    selectedCategory,
    selectedExperience,
    selectedSkill,
    debouncedLocation,
    debouncedQuery,
    reloadNonce,
  ]);

  // Fetch Personalized Matches (POST /api/jobs/match) when in matched mode
  useEffect(() => {
    if (mode !== 'matched') return;

    if (userSkills.length === 0) {
      setMatchResult(null);
      setMatchError('');
      setMatchLoading(false);
      return;
    }

    const controller = new AbortController();
    setMatchLoading(true);
    setMatchError('');

    const payload = buildJobsMatchPayload({
      candidateSkills: userSkills,
      category: selectedCategory || undefined,
      experienceLevel: selectedExperience || undefined,
      location: debouncedLocation || undefined,
      q: debouncedQuery || undefined,
      limit: matchLimit,
    });

    apiClient
      .matchJobs(payload, controller.signal)
      .then((res) => {
        setMatchResult(res);
        setSelectedJobId((prevId) => {
          if (prevId && res.matches.some((m) => m.job.job_id === prevId)) {
            return prevId;
          }
          return res.matches[0]?.job.job_id ?? null;
        });
      })
      .catch((err: unknown) => {
        if ((err as any)?.name === 'AbortError') return;
        const message =
          err instanceof ApiClientError
            ? err.message
            : 'Unable to run personalized job matching right now.';
        setMatchError(message);
        setMatchResult(null);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setMatchLoading(false);
        }
      });

    return () => controller.abort();
  }, [
    mode,
    userSkills,
    selectedCategory,
    selectedExperience,
    debouncedLocation,
    debouncedQuery,
    matchLimit,
    matchNonce,
  ]);

  const handleLoadMore = useCallback(async () => {
    if (loadingMore || loading || jobs.length >= totalJobs) return;
    setLoadingMore(true);
    setError('');

    try {
      const res = await apiClient.getJobs({
        category: selectedCategory || undefined,
        experience_level: selectedExperience || undefined,
        skill: selectedSkill || undefined,
        location: debouncedLocation || undefined,
        q: debouncedQuery || undefined,
        limit: PAGE_SIZE,
        offset: jobs.length,
      });

      setJobs((prev) => mergeUniqueJobs(prev, res.jobs));
      setTotalJobs(res.total);
      if (res.skill_labels) {
        setSkillLabels((prev) => ({ ...prev, ...res.skill_labels }));
      }
    } catch (err: unknown) {
      const message =
        err instanceof ApiClientError
          ? err.message
          : 'Failed to load additional job listings.';
      setError(message);
    } finally {
      setLoadingMore(false);
    }
  }, [
    loadingMore,
    loading,
    jobs.length,
    totalJobs,
    selectedCategory,
    selectedExperience,
    selectedSkill,
    debouncedLocation,
    debouncedQuery,
  ]);

  const handleRunPersonalizedMatch = () => {
    if (mode !== 'matched') {
      setMode('matched');
    } else {
      setMatchNonce((n) => n + 1);
    }
  };

  const handleResetFilters = () => {
    setSearchInput('');
    setDebouncedQuery('');
    setLocationInput('');
    setDebouncedLocation('');
    setSelectedCategory('');
    setSelectedExperience('');
    setSelectedSkill('');
  };

  const hasActiveFilters = Boolean(
    searchInput.trim() ||
      locationInput.trim() ||
      selectedCategory ||
      selectedExperience ||
      (mode === 'catalogue' && selectedSkill)
  );

  const skillFilterOptions = useMemo(() => {
    return Object.entries(skillLabels).sort((a, b) => String(a[1]).localeCompare(String(b[1])));
  }, [skillLabels]);

  const profileSummary = useMemo(() => {
    if (!matchResult) return null;
    return summarizeCandidateProfileForMatching(
      matchResult.candidate_profile,
      userSkills.length
    );
  }, [matchResult, userSkills.length]);

  const displayedEntries: DisplayedJobEntry[] = useMemo(() => {
    if (mode === 'matched') {
      if (!matchResult) return [];
      return matchResult.matches.map((item) => ({
        job: item.job,
        matchPercentage:
          item.job.required_skills.length > 0 ? item.skill_match.match_percentage : null,
        rankingScore: typeof item.ranking_score === 'number' ? item.ranking_score : null,
        matchedSkillIds: item.skill_match.matched_skills,
        missingSkillIds: item.skill_match.missing_skills,
        backendMatch: item.skill_match,
      }));
    }

    return jobs.map((job) => {
      const preview = computeSkillPreview(userSkills, job.required_skills, skillLabels);
      return {
        job,
        matchPercentage: preview.matchPercentage,
        rankingScore: null,
        matchedSkillIds: preview.matchedSkillIds,
        missingSkillIds: preview.missingSkillIds,
        backendMatch: null,
      };
    });
  }, [mode, matchResult, jobs, userSkills, skillLabels]);

  const selectedEntry = useMemo(() => {
    return (
      displayedEntries.find((item) => item.job.job_id === selectedJobId) ||
      displayedEntries[0] ||
      null
    );
  }, [displayedEntries, selectedJobId]);

  const handleAddToLearningGoals = (missingSkillIds: string[]) => {
    const displayNames = missingSkillIds.map((sid) => getSkillDisplayName(sid, skillLabels));
    const { addedGoals } = mergeLearningGoals(userSkills, learningGoals, displayNames);
    if (addedGoals.length === 0) {
      setGoalFeedback('Those missing skills are already in your Learning Goals.');
    } else {
      onAddLearningGoals?.(addedGoals);
      setGoalFeedback(
        `Added ${addedGoals.join(', ')} to Learning Goals (not added to possessed candidate skills).`
      );
    }
    setTimeout(() => {
      setGoalFeedback('');
    }, 3500);
  };

  const activeLoading = mode === 'matched' ? matchLoading : loading;
  const activeError = mode === 'matched' ? matchError : error;
  const remainingCatalogueJobs = Math.max(0, totalJobs - jobs.length);
  const canLoadMoreMatches =
    mode === 'matched' &&
    matchResult !== null &&
    matchLimit < MAX_MATCH_LIMIT &&
    matchResult.matches.length === matchLimit &&
    matchResult.total_candidates_evaluated > matchResult.matches.length;

  return (
    <div className="space-y-6">
      {/* Overview metrics */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-5 bg-gradient-to-br from-indigo-50 to-indigo-100 rounded-2xl border border-indigo-200 shadow-sm flex items-start gap-4">
          <div className="p-3 bg-indigo-600 text-white rounded-xl">
            <TrendingUp className="w-5 h-5" />
          </div>
          <div>
            <h4 className="text-xs font-extrabold text-indigo-950 uppercase tracking-wide">
              {mode === 'matched' ? 'Evaluated Scope' : 'Canonical Job Catalogue'}
            </h4>
            <span className="text-2xl font-black text-indigo-700">
              {mode === 'matched'
                ? matchLoading
                  ? '...'
                  : matchResult?.total_candidates_evaluated ?? 0
                : loading && totalJobs === 0
                ? '...'
                : totalJobs}
            </span>
            <p className="text-[10px] text-slate-500 font-semibold mt-1 uppercase tracking-wider">
              {mode === 'matched'
                ? 'Postings Scored Against Profile'
                : hasActiveFilters
                ? 'Matching Filtered Postings'
                : 'Curated Postings Available'}
            </p>
          </div>
        </div>

        <div className="p-5 bg-gradient-to-br from-emerald-50 to-emerald-100 rounded-2xl border border-emerald-200 shadow-sm flex items-start gap-4">
          <div className="p-3 bg-emerald-600 text-white rounded-xl">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h4 className="text-xs font-extrabold text-emerald-950 uppercase tracking-wide">
              {mode === 'matched' ? 'Personalized Matches' : 'Loaded In Explorer'}
            </h4>
            <span className="text-2xl font-black text-emerald-700">
              {mode === 'matched'
                ? matchResult
                  ? matchResult.matches.length
                  : 0
                : `${jobs.length}${totalJobs > 0 ? ` / ${totalJobs}` : ''}`}
            </span>
            <p className="text-[10px] text-slate-500 font-semibold mt-1 uppercase tracking-wider">
              {Object.keys(skillLabels).length || 16} Canonical Taxonomy Skills
            </p>
          </div>
        </div>

        <div className="p-5 bg-gradient-to-br from-purple-50 to-purple-100 rounded-2xl border border-purple-200 shadow-sm flex items-start gap-4">
          <div className="p-3 bg-purple-600 text-white rounded-xl">
            <Briefcase className="w-5 h-5" />
          </div>
          <div className="overflow-hidden">
            <h4 className="text-xs font-extrabold text-purple-950 uppercase tracking-wide">
              Your Target Profile
            </h4>
            <span className="text-sm font-black text-purple-700 block truncate mt-1">
              {userTargetRole}
            </span>
            <p className="text-[10px] text-slate-500 font-semibold uppercase tracking-wider">
              {userSkills.length} Profile Competencies
            </p>
          </div>
        </div>
      </div>

      {/* Mode Switcher & Personalized Matching Action */}
      <div className="p-4 bg-white rounded-2xl border border-slate-100 shadow-sm flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="flex bg-slate-100 p-1 rounded-xl">
          <button
            type="button"
            onClick={() => setMode('catalogue')}
            className={`flex-1 sm:flex-initial px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition-all ${
              mode === 'catalogue'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            General Job Catalogue
          </button>
          <button
            type="button"
            onClick={() => setMode('matched')}
            className={`flex-1 sm:flex-initial px-4 py-2 rounded-lg text-xs font-bold cursor-pointer transition-all ${
              mode === 'matched'
                ? 'bg-white text-indigo-700 shadow-sm'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            Personalized Matches
          </button>
        </div>

        <button
          type="button"
          onClick={handleRunPersonalizedMatch}
          disabled={matchLoading}
          className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold cursor-pointer shadow-sm shadow-indigo-600/10 disabled:opacity-60 transition-all"
        >
          {matchLoading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Matching Profile Skills...</span>
            </>
          ) : (
            <>
              <Target className="w-4 h-4" />
              <span>
                {mode === 'matched' ? 'Refresh Personalized Match' : 'Run Personalized Match'}
              </span>
            </>
          )}
        </button>
      </div>

      {/* Candidate Skills Summary Banner in Personalized Mode */}
      {mode === 'matched' &&
        (userSkills.length === 0 ? (
          <div className="p-4 bg-amber-50 border border-amber-200 rounded-2xl flex items-start gap-3 text-xs text-amber-900">
            <Info className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="font-bold">Add skills to unlock personalized matching</p>
              <p className="text-amber-800">
                Your profile currently has no skills listed. Add skills in{' '}
                <strong>AI Career Roadmap</strong> or extract and review skills from your resume in{' '}
                <strong>Holographic Resume Optimizer</strong>, then click{' '}
                <strong>Refresh Personalized Match</strong>.
              </p>
            </div>
          </div>
        ) : profileSummary ? (
          <div className="p-4 bg-white border border-slate-100 rounded-2xl shadow-sm space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400">
                Candidate Profile Used For Matching
              </span>
              <span className="text-[11px] font-semibold text-slate-500">
                Normalized {profileSummary.canonicalSkillIds.length} canonical skill(s) from{' '}
                {userSkills.length} profile skill(s)
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Recognized canonical skills */}
              <div className="p-3 bg-indigo-50/40 border border-indigo-100/70 rounded-xl space-y-1.5">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-indigo-700 block">
                  Recognized Canonical Skills ({profileSummary.canonicalSkillIds.length})
                </span>
                {profileSummary.canonicalSkillIds.length === 0 ? (
                  <p className="text-[11px] text-slate-500 italic">
                    No canonical taxonomy skills recognized from your current profile.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {profileSummary.canonicalSkillIds.map((sid) => (
                      <span
                        key={sid}
                        className="px-2 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-100 rounded-md text-[11px] font-bold"
                      >
                        {getSkillDisplayName(sid, skillLabels)}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Unmapped skills (preserved, never auto-converted) */}
              <div className="p-3 bg-amber-50/40 border border-amber-100/80 rounded-xl space-y-1.5">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-amber-800 block">
                  Unmapped Profile Skills ({profileSummary.unmappedSkills.length})
                </span>
                {profileSummary.unmappedSkills.length === 0 ? (
                  <p className="text-[11px] text-slate-500 italic">
                    All profile skills mapped to the canonical taxonomy.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {profileSummary.unmappedSkills.map((term) => (
                      <span
                        key={term}
                        className="px-2 py-0.5 bg-amber-50 text-amber-800 border border-amber-200 rounded-md text-[11px] font-semibold"
                        title="Outside the 16-skill canonical taxonomy; preserved as-is and never auto-converted into canonical matches"
                      >
                        {term}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {profileSummary.guidanceMessage && (
              <div className="p-3 bg-indigo-50/70 border border-indigo-200/80 rounded-xl flex items-start gap-2.5 text-[11px] text-indigo-900">
                <Info className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                <p className="font-medium leading-relaxed">{profileSummary.guidanceMessage}</p>
              </div>
            )}

            {profileSummary.unmappedSkills.length > 0 && (
              <p className="text-[11px] text-slate-500">
                Unmapped profile skills stay preserved separately and are never automatically
                converted into canonical matches; only the 16 canonical taxonomy skills contribute
                to backend match percentages.
              </p>
            )}
          </div>
        ) : null)}

      {/* Separate Learning Goals panel (never included in candidate_skills for job matching) */}
      {learningGoals.length > 0 && (
        <div className="p-4 bg-amber-50/50 border border-amber-200/80 rounded-2xl space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[10px] font-extrabold uppercase tracking-wider text-amber-800 flex items-center gap-1.5">
              <BookOpen className="w-3.5 h-3.5 text-amber-600" />
              <span>Learning Goals ({learningGoals.length}) — Target Skills</span>
            </span>
            <span className="text-[11px] font-semibold text-amber-800">
              Excluded from job matching until you confirm acquisition
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {learningGoals.map((goal) => (
              <div
                key={goal}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-amber-200 text-xs font-semibold text-slate-700 shadow-2xs"
              >
                <span>{goal}</span>
                {onMarkSkillAcquired && (
                  <button
                    type="button"
                    onClick={() => onMarkSkillAcquired(goal)}
                    className="px-1.5 py-0.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded text-[10px] font-bold cursor-pointer"
                    title="Confirm you have acquired this skill to move it into your candidate skills"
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
        </div>
      )}

      {/* Search and Backend Filters */}
      <div className="p-4 bg-white rounded-2xl border border-slate-100 shadow-sm space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <div className="relative md:col-span-5">
            <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
            <input
              type="text"
              aria-label="Search jobs"
              placeholder="Search titles, companies, skills, or descriptions..."
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="w-full pl-10 pr-4 py-2 text-xs rounded-xl border border-slate-200 focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 outline-none text-slate-800 bg-slate-50/50"
            />
          </div>

          <div className="relative md:col-span-3">
            <MapPin className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
            <input
              type="text"
              aria-label="Filter by location"
              placeholder="Location (e.g. Bengaluru, Mumbai)"
              value={locationInput}
              onChange={(e) => setLocationInput(e.target.value)}
              className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 outline-none text-slate-800 bg-slate-50/50"
            />
          </div>

          <div className="md:col-span-4 flex flex-wrap gap-2 justify-end">
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleResetFilters}
                className="flex items-center gap-1.5 px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-[11px] font-bold cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Filters</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
          <select
            aria-label="Filter by career category"
            value={selectedCategory}
            onChange={(e) => setSelectedCategory(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 outline-none text-xs font-semibold text-slate-700 bg-slate-50/50 cursor-pointer"
          >
            <option value="">All Career Categories</option>
            {categories.map((cat) => (
              <option key={cat.career_category_id} value={cat.career_category_id}>
                {cat.display_name}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by experience level"
            value={selectedExperience}
            onChange={(e) => setSelectedExperience(e.target.value as ExperienceLevel | '')}
            className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 outline-none text-xs font-semibold text-slate-700 bg-slate-50/50 cursor-pointer"
          >
            <option value="">All Experience Levels</option>
            {EXPERIENCE_LEVEL_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by required skill"
            value={selectedSkill}
            disabled={mode === 'matched'}
            onChange={(e) => setSelectedSkill(e.target.value)}
            title={
              mode === 'matched'
                ? 'Skill filter applies in General Job Catalogue mode; Personalized Match ranks against your profile skills.'
                : undefined
            }
            className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:ring-2 focus:ring-indigo-100 focus:border-indigo-500 outline-none text-xs font-semibold text-slate-700 bg-slate-50/50 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <option value="">
              {mode === 'matched' ? 'Ranked By Profile Skills' : 'All Canonical Skills'}
            </option>
            {skillFilterOptions.map(([skillId, label]) => (
              <option key={skillId} value={skillId}>
                {label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* API error banner */}
      {activeError && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-2xl flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-rose-800">
          <div className="flex items-center gap-2 font-semibold">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{activeError}</span>
          </div>
          <button
            type="button"
            onClick={() =>
              mode === 'matched' ? setMatchNonce((n) => n + 1) : setReloadNonce((n) => n + 1)
            }
            className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-[11px] font-bold cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left column - job listings */}
        <div className="lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs uppercase font-extrabold tracking-wider text-slate-400">
              {mode === 'matched' ? 'Personalized Ranked Matches' : 'Job Catalogue Listings'}
            </h4>
            {!activeLoading && (
              <span className="text-[11px] font-bold text-slate-500">
                {mode === 'matched'
                  ? `Showing ${displayedEntries.length} of ${
                      matchResult?.total_candidates_evaluated ?? 0
                    }`
                  : `Showing ${jobs.length} of ${totalJobs}`}
              </span>
            )}
          </div>

          <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
            {activeLoading ? (
              <div className="p-10 bg-white border border-slate-100 rounded-2xl flex flex-col items-center justify-center gap-2 text-xs text-slate-500 font-semibold">
                <Loader2 className="w-5 h-5 animate-spin text-indigo-600" />
                <span>
                  {mode === 'matched'
                    ? 'Ranking jobs against your profile skills...'
                    : 'Loading canonical job catalogue...'}
                </span>
              </div>
            ) : displayedEntries.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400 bg-white border border-slate-100 rounded-2xl space-y-3">
                <p>
                  {mode === 'matched' && userSkills.length === 0
                    ? 'Add skills to your profile to generate personalized job matches.'
                    : 'No job postings matched your active search or filter criteria.'}
                </p>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-lg font-bold text-[11px] cursor-pointer"
                  >
                    Clear All Filters
                  </button>
                )}
              </div>
            ) : (
              <>
                {displayedEntries.map(({ job, matchPercentage }) => {
                  const isSelected = selectedEntry?.job.job_id === job.job_id;
                  return (
                    <button
                      key={job.job_id}
                      type="button"
                      onClick={() => setSelectedJobId(job.job_id)}
                      className={`w-full p-4 rounded-2xl border text-left transition-all cursor-pointer block ${
                        isSelected
                          ? 'bg-white border-indigo-500 shadow-md shadow-indigo-500/5'
                          : 'bg-white/60 border-slate-100 hover:bg-white'
                      }`}
                    >
                      <div className="flex justify-between items-start gap-2">
                        <h5 className="font-extrabold text-slate-800 text-sm truncate leading-tight">
                          {job.title}
                        </h5>
                        {matchPercentage !== null ? (
                          <span
                            className={`text-[10px] font-black px-2 py-0.5 rounded-md shrink-0 ${
                              matchPercentage >= 80
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-100'
                                : matchPercentage >= 50
                                ? 'bg-amber-50 text-amber-700 border border-amber-100'
                                : 'bg-rose-50 text-rose-700 border border-rose-100'
                            }`}
                          >
                            {Math.round(matchPercentage)}% {mode === 'matched' ? 'Match' : 'Skill Overlap'}
                          </span>
                        ) : (
                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-md shrink-0 bg-slate-100 text-slate-500">
                            No Skills Tagged
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 text-xs text-slate-500 mt-1 font-semibold">
                        <Building className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate">{job.company || 'Company not specified'}</span>
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-slate-400 mt-3 border-t border-slate-100/50 pt-2 font-semibold gap-2">
                        <div className="flex items-center gap-1 overflow-hidden max-w-[180px]">
                          <MapPin className="w-3 h-3 shrink-0 text-slate-400" />
                          <span className="truncate">{job.location || 'Location not specified'}</span>
                        </div>
                        <div className="flex items-center gap-1 shrink-0 text-slate-500">
                          <Layers className="w-3 h-3 text-indigo-500" />
                          <span>{formatExperienceLevel(job.experience_level)}</span>
                        </div>
                      </div>
                    </button>
                  );
                })}

                {mode === 'catalogue' && remainingCatalogueJobs > 0 && (
                  <button
                    type="button"
                    onClick={handleLoadMore}
                    disabled={loadingMore}
                    className="w-full py-2.5 px-4 bg-white hover:bg-indigo-50 border border-indigo-200 text-indigo-700 rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors disabled:opacity-60"
                  >
                    {loadingMore ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Loading more jobs...</span>
                      </>
                    ) : (
                      <span>Load More Jobs ({remainingCatalogueJobs} remaining)</span>
                    )}
                  </button>
                )}

                {canLoadMoreMatches && (
                  <button
                    type="button"
                    onClick={() => setMatchLimit(MAX_MATCH_LIMIT)}
                    className="w-full py-2.5 px-4 bg-white hover:bg-indigo-50 border border-indigo-200 text-indigo-700 rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                  >
                    <span>Show Top {MAX_MATCH_LIMIT} Matches</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* Right column - selected job details & skill gaps */}
        <div className="lg:col-span-7">
          {selectedEntry ? (
            <div className="p-6 bg-white border border-slate-100 rounded-2xl shadow-sm space-y-4">
              <div className="border-b border-slate-50 pb-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] font-bold text-indigo-600 bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded-lg uppercase tracking-wider">
                    {formatCategoryName(selectedEntry.job.career_category_id, categories)}
                  </span>
                  {selectedEntry.job.source_url && (
                    <a
                      href={selectedEntry.job.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:text-indigo-800 hover:underline"
                    >
                      <span>View Original Posting</span>
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>

                <h4 className="text-xl font-extrabold text-slate-800">{selectedEntry.job.title}</h4>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 font-semibold">
                  <span className="flex items-center gap-1">
                    <Building className="w-3.5 h-3.5 text-slate-400" />
                    {selectedEntry.job.company || 'Company not specified'}
                  </span>
                  <span className="flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-slate-400" />
                    {selectedEntry.job.location || 'Location not specified'}
                  </span>
                  <span className="flex items-center gap-1">
                    <Briefcase className="w-3.5 h-3.5 text-indigo-500" />
                    {selectedEntry.job.employment_type || 'Employment type unspecified'}
                  </span>
                  <span className="flex items-center gap-1">
                    <Layers className="w-3.5 h-3.5 text-emerald-500" />
                    {formatExperienceLevel(selectedEntry.job.experience_level)}
                  </span>
                  <span className="flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-slate-400" />
                    Collected {selectedEntry.job.collected_at}
                  </span>
                </div>
              </div>

              {/* Description */}
              <div className="space-y-1.5">
                <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider block">
                  Position Description
                </span>
                <div className="max-h-64 overflow-y-auto pr-2 text-xs text-slate-600 leading-relaxed font-medium whitespace-pre-line">
                  {selectedEntry.job.description}
                </div>
              </div>

              {/* Skill Gap & Recommendations */}
              <div className="space-y-3 pt-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider">
                    {selectedEntry.backendMatch
                      ? 'Skill Gap Diagnostics & Recommendations'
                      : 'Canonical Taxonomy Skill Preview'}
                  </span>
                  {selectedEntry.backendMatch && (
                    <div className="flex items-center gap-2">
                      {selectedEntry.rankingScore !== null && (
                        <span
                          className="text-[10px] font-bold px-2 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-100 rounded"
                          title="Composite ranking score combining coverage, matched skill breadth, skill gaps, and technical specificity (separate from raw match_percentage)"
                        >
                          Rank Score {selectedEntry.rankingScore.toFixed(1)}
                        </span>
                      )}
                      <span className="text-[10px] font-mono text-slate-400">
                        {selectedEntry.backendMatch.matching_method}
                      </span>
                    </div>
                  )}
                </div>

                {selectedEntry.job.required_skills.length === 0 ? (
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-100 text-xs text-slate-500 font-medium">
                    No canonical taxonomy skills were tagged in this posting (the current starter
                    taxonomy tracks {Object.keys(skillLabels).length || 16} core skills).
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {/* Matched skills */}
                    <div className="p-3 bg-emerald-50/40 rounded-xl border border-emerald-100/50 space-y-2">
                      <span className="text-[10px] font-extrabold text-emerald-700 uppercase tracking-wider block">
                        Skills You Possess ({selectedEntry.matchedSkillIds.length})
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {selectedEntry.matchedSkillIds.length === 0 ? (
                          <span className="text-[11px] text-slate-400 font-semibold italic">
                            No direct canonical matches yet.
                          </span>
                        ) : (
                          selectedEntry.matchedSkillIds.map((skillId) => (
                            <span
                              key={skillId}
                              className="px-2 py-0.5 bg-emerald-50 text-emerald-800 rounded-md text-[10px] font-bold border border-emerald-100"
                            >
                              {getSkillDisplayName(skillId, skillLabels)}
                            </span>
                          ))
                        )}
                      </div>
                    </div>

                    {/* Missing skills (what to learn next) */}
                    <div className="p-3 bg-amber-50/40 rounded-xl border border-amber-100/50 space-y-2">
                      <span className="text-[10px] font-extrabold text-amber-700 uppercase tracking-wider block">
                        Skills To Learn Next ({selectedEntry.missingSkillIds.length})
                      </span>
                      <div className="flex flex-wrap gap-1">
                        {selectedEntry.missingSkillIds.length === 0 ? (
                          <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-100">
                            All Tagged Skills Matched!
                          </span>
                        ) : (
                          selectedEntry.missingSkillIds.map((skillId) => (
                            <span
                              key={skillId}
                              className="px-2 py-0.5 bg-amber-50 text-amber-800 rounded-md text-[10px] font-bold border border-amber-100"
                            >
                              {getSkillDisplayName(skillId, skillLabels)}
                            </span>
                          ))
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* Semantically Related / Transferable Skills from Backend */}
                {selectedEntry.backendMatch && selectedEntry.backendMatch.related_skills.length > 0 && (
                  <div className="p-3 bg-indigo-50/50 rounded-xl border border-indigo-100 space-y-1.5">
                    <span className="text-[10px] font-extrabold text-indigo-700 uppercase tracking-wider flex items-center gap-1.5">
                      <GitBranch className="w-3.5 h-3.5" />
                      <span>Related Transferable Skills (Not Counted In Match %)</span>
                    </span>
                    <ul className="space-y-1">
                      {selectedEntry.backendMatch.related_skills.map((pair, idx) => (
                        <li key={idx} className="text-xs text-indigo-900 font-semibold">
                          {formatRelatedSkillPair(pair, skillLabels)}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              {/* Add missing skills to separate Learning Goals */}
              {selectedEntry.job.required_skills.length > 0 &&
                (selectedEntry.missingSkillIds.length > 0 ? (
                  <div className="p-3 bg-slate-50 border border-slate-100 rounded-xl flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2 text-slate-600 font-semibold text-center sm:text-left">
                      <Info className="w-4 h-4 text-indigo-500 shrink-0" />
                      <span>
                        Save missing skills as Learning Goals without changing your current skill
                        match score.
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleAddToLearningGoals(selectedEntry.missingSkillIds)}
                      className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[10px] font-bold shrink-0 cursor-pointer shadow-sm shadow-indigo-600/10 active:scale-95 transition-all"
                    >
                      Add to Learning Goals
                    </button>
                  </div>
                ) : (
                  <div className="p-4 bg-emerald-50/40 border border-emerald-100/60 rounded-xl flex items-center gap-3 text-xs">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    <div className="text-emerald-950 font-semibold">
                      Your profile covers all tagged taxonomy skills for this posting.
                    </div>
                  </div>
                ))}

              <AnimatePresence>
                {goalFeedback && (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="p-3 bg-indigo-50 text-indigo-700 border border-indigo-100 rounded-xl text-xs font-semibold text-center"
                  >
                    {goalFeedback}
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Dataset & Matching Limitations Disclaimer */}
              <div className="p-3 bg-slate-50 border border-slate-100 rounded-xl flex items-start gap-2 text-[11px] text-slate-500">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0 mt-0.5" />
                <span>{JOB_MATCH_LIMITATION_NOTE}</span>
              </div>
            </div>
          ) : (
            <div className="h-48 border-2 border-dashed border-slate-200 rounded-2xl flex items-center justify-center text-xs text-slate-400">
              {activeLoading
                ? 'Evaluating job postings...'
                : 'Select a job posting to inspect details and skill gaps.'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
