import type {
  CareerCategoryInfo,
  ExperienceLevel,
  JobsMatchRequest,
  RelatedSkillPair,
} from '../types.ts';

export const DEFAULT_CAREER_CATEGORIES: CareerCategoryInfo[] = [
  { career_category_id: 'software_engineer', display_name: 'Software Engineer' },
  { career_category_id: 'ai_ml_engineer', display_name: 'AI/ML Engineer' },
  { career_category_id: 'product_manager', display_name: 'Product Manager' },
  { career_category_id: 'data_analyst', display_name: 'Data Analyst' },
  { career_category_id: 'ux_ui_designer', display_name: 'UX/UI Designer' },
  { career_category_id: 'consultant', display_name: 'Consultant' },
  { career_category_id: 'finance_associate', display_name: 'Finance Associate' },
];

export const DEFAULT_SKILL_LABELS: Record<string, string> = {
  python: 'Python',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  sql: 'SQL',
  postgresql: 'PostgreSQL',
  machine_learning: 'Machine Learning',
  deep_learning: 'Deep Learning',
  data_visualization: 'Data Visualization',
  statistics: 'Statistics',
  react: 'React',
  node_js: 'Node.js',
  django: 'Django',
  excel: 'Microsoft Excel',
  power_bi: 'Power BI',
  communication: 'Communication',
  project_management: 'Project Management',
};

export const JOB_MATCH_LIMITATION_NOTE =
  'Matches reflect canonical skill overlap across the 906-record dataset (16-skill starter taxonomy, category imbalance, 0 ux_ui_designer training records, and some postings with unknown experience or no tagged skills). Results are informational, not guaranteed suitability.';

export const EXPERIENCE_LEVEL_OPTIONS: Array<{ value: ExperienceLevel; label: string }> = [
  { value: 'entry_level', label: 'Entry Level' },
  { value: 'junior', label: 'Junior' },
  { value: 'mid_level', label: 'Mid-Level' },
  { value: 'senior', label: 'Senior' },
  { value: 'lead', label: 'Lead' },
  { value: 'unknown', label: 'Unspecified' },
];

const EXPERIENCE_LABELS: Record<ExperienceLevel, string> = {
  entry_level: 'Entry Level',
  junior: 'Junior',
  mid_level: 'Mid-Level',
  senior: 'Senior',
  lead: 'Lead',
  unknown: 'Unspecified',
};

const SKILL_DISPLAY_ALIASES: Record<string, string[]> = {
  node_js: ['node.js', 'nodejs', 'node'],
  react: ['react', 'react.js', 'reactjs'],
  javascript: ['javascript', 'js'],
  typescript: ['typescript', 'ts'],
  postgresql: ['postgresql', 'postgres'],
  machine_learning: ['machine learning', 'ml'],
  deep_learning: ['deep learning', 'dl'],
  data_visualization: ['data visualization', 'data viz'],
  power_bi: ['power bi', 'powerbi'],
  excel: ['microsoft excel', 'excel', 'ms excel'],
  communication: ['communication', 'communication skills'],
  project_management: ['project management', 'project planning'],
};

export function formatExperienceLevel(level: ExperienceLevel | string): string {
  return EXPERIENCE_LABELS[level as ExperienceLevel] ?? 'Unspecified';
}

export function formatCategoryName(
  categoryId: string,
  categories: CareerCategoryInfo[] = DEFAULT_CAREER_CATEGORIES
): string {
  const found = categories.find((c) => c.career_category_id === categoryId);
  return found ? found.display_name : categoryId;
}

export function getSkillDisplayName(skillId: string, skillLabels: Record<string, string>): string {
  return skillLabels[skillId] || skillId;
}

export interface SkillPreviewResult {
  matchedSkillIds: string[];
  missingSkillIds: string[];
  matchPercentage: number | null;
}

/**
 * Lightweight Phase 3A preview comparing a user's current UI skills list
 * against canonical `job.required_skills` IDs (authoritative NLP skill matching
 * will replace this preview in Phase 3B via POST /api/jobs/match).
 */
export function computeSkillPreview(
  userSkills: string[],
  requiredSkillIds: string[],
  skillLabels: Record<string, string>
): SkillPreviewResult {
  if (requiredSkillIds.length === 0) {
    return {
      matchedSkillIds: [],
      missingSkillIds: [],
      matchPercentage: null,
    };
  }

  const normalizedUser = new Set(userSkills.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const matchedSkillIds: string[] = [];
  const missingSkillIds: string[] = [];

  for (const sid of requiredSkillIds) {
    const label = (skillLabels[sid] ?? sid).toLowerCase();
    const aliases = SKILL_DISPLAY_ALIASES[sid] ?? [];
    const isMatched =
      normalizedUser.has(sid.toLowerCase()) ||
      normalizedUser.has(label) ||
      aliases.some((alias) => normalizedUser.has(alias));

    if (isMatched) {
      matchedSkillIds.push(sid);
    } else {
      missingSkillIds.push(sid);
    }
  }

  const matchPercentage = Math.round((matchedSkillIds.length / requiredSkillIds.length) * 100);
  return { matchedSkillIds, missingSkillIds, matchPercentage };
}

export function buildJobsMatchPayload(options: {
  candidateSkills: string[];
  category?: string;
  experienceLevel?: ExperienceLevel | '';
  location?: string;
  q?: string;
  limit?: number;
}): JobsMatchRequest {
  const cleanedSkills = options.candidateSkills.map((s) => s.trim()).filter(Boolean);
  const clampedLimit = Math.min(50, Math.max(1, Math.trunc(options.limit ?? 20)));

  return {
    candidate_skills: cleanedSkills,
    ...(options.category ? { category: options.category } : {}),
    ...(options.experienceLevel ? { experience_level: options.experienceLevel } : {}),
    ...(options.location?.trim() ? { location: options.location.trim() } : {}),
    ...(options.q?.trim() ? { q: options.q.trim() } : {}),
    limit: clampedLimit,
    include_semantic_relations: true,
    predict_career: false,
    language: 'en',
  };
}

export function formatRelatedSkillPair(
  pair: RelatedSkillPair,
  skillLabels: Record<string, string>
): string {
  const cand = getSkillDisplayName(pair.candidate_skill_id, skillLabels);
  const req = getSkillDisplayName(pair.required_skill_id, skillLabels);
  return `${cand} → ${req} (similarity ${pair.similarity_score.toFixed(2)})`;
}

/**
 * Adds missing job skills to a separate learning-goals list without modifying
 * or duplicating the candidate's possessed skills.
 */
export function mergeLearningGoals(
  candidateSkills: string[],
  existingGoals: string[],
  incomingMissingSkills: string[]
): { mergedGoals: string[]; addedGoals: string[] } {
  const possessed = new Set(candidateSkills.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const seenGoals = new Set(existingGoals.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const mergedGoals = [...existingGoals];
  const addedGoals: string[] = [];

  for (const raw of incomingMissingSkills) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (possessed.has(key) || seenGoals.has(key)) continue;
    seenGoals.add(key);
    mergedGoals.push(trimmed);
    addedGoals.push(trimmed);
  }

  return { mergedGoals, addedGoals };
}

/**
 * Promotes a skill from learningGoals into candidateSkills only after explicit
 * user confirmation that the skill has been acquired.
 */
export function promoteAcquiredSkill(
  candidateSkills: string[],
  existingGoals: string[],
  acquiredSkill: string
): { nextSkills: string[]; nextGoals: string[] } {
  const trimmed = acquiredSkill.trim();
  if (!trimmed) {
    return { nextSkills: [...candidateSkills], nextGoals: [...existingGoals] };
  }
  const key = trimmed.toLowerCase();
  const nextGoals = existingGoals.filter((g) => g.trim().toLowerCase() !== key);
  const alreadyPossessed = candidateSkills.some((s) => s.trim().toLowerCase() === key);
  const nextSkills = alreadyPossessed ? [...candidateSkills] : [...candidateSkills, trimmed];
  return { nextSkills, nextGoals };
}

const GENERIC_SOFT_SKILL_IDS = new Set(['communication']);

export interface CandidateProfileSummary {
  canonicalSkillIds: string[];
  unmappedSkills: string[];
  totalProfileSkills: number;
  hasLowCanonicalCoverage: boolean;
  onlyGenericSoftSkills: boolean;
  guidanceMessage: string | null;
}

/**
 * Summarizes recognized canonical skills vs unmapped profile skills and returns
 * explanatory guidance when few canonical skills are available for matching.
 */
export function summarizeCandidateProfileForMatching(
  profile: { canonical_skill_ids: string[]; unmapped_skills: string[] },
  totalProfileSkills: number
): CandidateProfileSummary {
  const canonicalSkillIds = profile.canonical_skill_ids;
  const unmappedSkills = profile.unmapped_skills;
  const canonicalCount = canonicalSkillIds.length;
  const onlyGenericSoftSkills =
    canonicalCount > 0 && canonicalSkillIds.every((sid) => GENERIC_SOFT_SKILL_IDS.has(sid));
  const hasLowCanonicalCoverage = canonicalCount <= 2 || onlyGenericSoftSkills;

  let guidanceMessage: string | null = null;
  if (canonicalCount === 0 && totalProfileSkills > 0) {
    guidanceMessage =
      'None of your current profile skills map to the 16 canonical taxonomy skills used for matching. Unmapped skills remain preserved as-is and are never auto-converted. Review resume-extracted skills in Holographic Resume Optimizer or update your profile skills in AI Career Roadmap.';
  } else if (onlyGenericSoftSkills) {
    guidanceMessage =
      'Only generic soft-skill coverage (Communication) is recognized from your current profile for automated matching, so rankings surface technical roles with concrete skills to build next. Review resume-extracted skills in Holographic Resume Optimizer or add technical skills in AI Career Roadmap.';
  } else if (canonicalCount > 0 && canonicalCount <= 2) {
    guidanceMessage = `Only ${canonicalCount} canonical taxonomy skill${
      canonicalCount === 1 ? ' is' : 's are'
    } recognized for automated matching. Review your resume-extracted skills in Holographic Resume Optimizer or update your profile skills in AI Career Roadmap to improve recommendation precision.`;
  }

  return {
    canonicalSkillIds,
    unmappedSkills,
    totalProfileSkills,
    hasLowCanonicalCoverage,
    onlyGenericSoftSkills,
    guidanceMessage,
  };
}
