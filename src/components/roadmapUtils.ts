import type {
  CareerCategoryId,
  CareerPredictionResponse,
  CareerRoadmap,
  GenerateRoadmapRequest,
  JobsMatchItem,
  JobsMatchRequest,
} from '../types.ts';
import {
  DEFAULT_CAREER_CATEGORIES,
  DEFAULT_SKILL_LABELS,
  buildJobsMatchPayload,
  getSkillDisplayName,
} from './jobExplorerUtils.ts';

const ROLE_CATEGORY_ALIASES: Record<string, CareerCategoryId> = {
  'software engineer': 'software_engineer',
  'software developer': 'software_engineer',
  'backend engineer': 'software_engineer',
  'backend developer': 'software_engineer',
  'frontend engineer': 'software_engineer',
  'frontend developer': 'software_engineer',
  'full stack developer': 'software_engineer',
  'full stack engineer': 'software_engineer',
  'fullstack developer': 'software_engineer',
  'fullstack engineer': 'software_engineer',
  'devops engineer': 'software_engineer',
  'sde': 'software_engineer',
  'ai / ml engineer': 'ai_ml_engineer',
  'ai/ml engineer': 'ai_ml_engineer',
  'ai engineer': 'ai_ml_engineer',
  'ml engineer': 'ai_ml_engineer',
  'machine learning engineer': 'ai_ml_engineer',
  'deep learning engineer': 'ai_ml_engineer',
  'product manager': 'product_manager',
  'product owner': 'product_manager',
  'technical product manager': 'product_manager',
  'data analyst': 'data_analyst',
  'data scientist': 'data_analyst',
  'business analyst': 'data_analyst',
  'bi analyst': 'data_analyst',
  'analytics engineer': 'data_analyst',
  'ux / ui designer': 'ux_ui_designer',
  'ux/ui designer': 'ux_ui_designer',
  'ui / ux designer': 'ux_ui_designer',
  'ui/ux designer': 'ux_ui_designer',
  'ux designer': 'ux_ui_designer',
  'ui designer': 'ux_ui_designer',
  'product designer': 'ux_ui_designer',
  'consultant': 'consultant',
  'management consultant': 'consultant',
  'strategy consultant': 'consultant',
  'it consultant': 'consultant',
  'finance associate': 'finance_associate',
  'financial analyst': 'finance_associate',
  'finance analyst': 'finance_associate',
  'accountant': 'finance_associate',
  'chartered accountant': 'finance_associate',
};

const VALID_CATEGORY_IDS = new Set<CareerCategoryId>(
  DEFAULT_CAREER_CATEGORIES.map((c) => c.career_category_id)
);

const BASIC_STOPWORDS = new Set([
  'and',
  'the',
  'for',
  'with',
  'senior',
  'junior',
  'lead',
  'entry',
  'level',
  'associate',
  'intern',
]);

const GENERIC_ROLE_NOUNS = new Set([
  'engineer',
  'developer',
  'manager',
  'analyst',
  'designer',
  'consultant',
  'specialist',
  'architect',
  'coordinator',
]);

/**
 * Safely maps a free-text UI target role to one of the 7 authoritative canonical
 * CareerCategoryId values, returning undefined when no safe mapping exists.
 */
export function resolveTargetRoleCategory(targetRole: string): CareerCategoryId | undefined {
  const cleaned = targetRole.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned) return undefined;

  if (VALID_CATEGORY_IDS.has(cleaned as CareerCategoryId)) {
    return cleaned as CareerCategoryId;
  }

  const slashNormalized = cleaned.replace(/\s*\/\s*/g, '/');
  for (const cat of DEFAULT_CAREER_CATEGORIES) {
    const display = cat.display_name.toLowerCase();
    if (display === cleaned || display === slashNormalized) {
      return cat.career_category_id;
    }
    if (cat.career_category_id.replace(/_/g, ' ') === cleaned) {
      return cat.career_category_id;
    }
  }

  return ROLE_CATEGORY_ALIASES[cleaned] ?? ROLE_CATEGORY_ALIASES[slashNormalized];
}

/**
 * Builds a valid POST /api/jobs/match payload for market-gap analysis using only
 * possessed candidateSkills (never learningGoals) and safely resolved category/query filters.
 */
export function buildRoadmapJobsMatchPayload(
  targetRole: string,
  candidateSkills: string[],
  limit = 20
): JobsMatchRequest {
  const resolvedCategory = resolveTargetRoleCategory(targetRole);
  const trimmedRole = targetRole.trim();

  return buildJobsMatchPayload({
    candidateSkills,
    category: resolvedCategory,
    q: !resolvedCategory && trimmedRole ? trimmedRole : undefined,
    limit,
  });
}

export interface MarketSkillGapItem {
  skillId: string;
  displayName: string;
  frequency: number;
  alreadyInGoals: boolean;
}

function extractRoleKeywords(targetRole: string): string[] {
  const tokens = targetRole
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !BASIC_STOPWORDS.has(t));

  const specificTokens = tokens.filter((t) => !GENERIC_ROLE_NOUNS.has(t));
  return specificTokens.length > 0 ? specificTokens : tokens;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isMatchRelevantToRole(
  item: JobsMatchItem,
  resolvedCategory: CareerCategoryId | undefined,
  roleKeywords: string[]
): boolean {
  if (resolvedCategory) {
    return item.job.career_category_id === resolvedCategory;
  }
  if (roleKeywords.length === 0) {
    return false;
  }
  const haystack = `${item.job.title} ${item.job.description}`.toLowerCase();
  return roleKeywords.some((kw) => new RegExp(`\\b${escapeRegExp(kw)}\\b`, 'i').test(haystack));
}

/**
 * Aggregates missing canonical skills strictly from matched jobs relevant to the
 * selected target role, excluding skills already possessed by the candidate.
 */
export function aggregateMarketSkillGaps(options: {
  matches: JobsMatchItem[];
  targetRole: string;
  candidateSkills: string[];
  learningGoals?: string[];
  skillLabels?: Record<string, string>;
  maxSkills?: number;
}): { gaps: MarketSkillGapItem[]; relevantJobCount: number } {
  const labels = options.skillLabels ?? DEFAULT_SKILL_LABELS;
  const maxSkills = options.maxSkills ?? 8;
  const resolvedCategory = resolveTargetRoleCategory(options.targetRole);
  const roleKeywords = extractRoleKeywords(options.targetRole);

  const relevantMatches = options.matches.filter((item) =>
    isMatchRelevantToRole(item, resolvedCategory, roleKeywords)
  );

  if (relevantMatches.length === 0) {
    return { gaps: [], relevantJobCount: 0 };
  }

  const possessedKeys = new Set(
    options.candidateSkills.map((s) => s.trim().toLowerCase()).filter(Boolean)
  );
  const goalKeys = new Set(
    (options.learningGoals ?? []).map((g) => g.trim().toLowerCase()).filter(Boolean)
  );

  const counts = new Map<string, number>();
  for (const item of relevantMatches) {
    for (const skillId of item.skill_match.missing_skills) {
      const displayName = getSkillDisplayName(skillId, labels);
      if (
        possessedKeys.has(skillId.toLowerCase()) ||
        possessedKeys.has(displayName.toLowerCase())
      ) {
        continue;
      }
      counts.set(skillId, (counts.get(skillId) ?? 0) + 1);
    }
  }

  const gaps = Array.from(counts.entries())
    .map(([skillId, frequency]) => {
      const displayName = getSkillDisplayName(skillId, labels);
      const alreadyInGoals =
        goalKeys.has(skillId.toLowerCase()) || goalKeys.has(displayName.toLowerCase());
      return { skillId, displayName, frequency, alreadyInGoals };
    })
    .sort((a, b) => b.frequency - a.frequency || a.displayName.localeCompare(b.displayName))
    .slice(0, maxSkills);

  return { gaps, relevantJobCount: relevantMatches.length };
}

function cleanUniqueList(values: string[] | undefined): string[] {
  if (!values) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

/**
 * Builds the POST /api/ai/roadmap request keeping possessed currentSkills and
 * target learningGoals/marketMissingSkills strictly separate.
 */
export function buildGenerateRoadmapPayload(options: {
  role: string;
  currentSkills: string[];
  experienceLevel: string;
  learningGoals?: string[];
  marketMissingSkills?: string[];
  canonicalSkills?: string[];
  careerPrediction?: CareerPredictionResponse | null;
}): GenerateRoadmapRequest {
  const safeCurrent = cleanUniqueList(options.currentSkills);
  const currentSet = new Set(safeCurrent.map((s) => s.toLowerCase()));
  const safeGoals = cleanUniqueList(options.learningGoals).filter(
    (g) => !currentSet.has(g.toLowerCase())
  );
  const safeMarket = cleanUniqueList(options.marketMissingSkills).filter(
    (m) => !currentSet.has(m.toLowerCase())
  );
  const safeCanonical = cleanUniqueList(options.canonicalSkills);

  return {
    role: options.role.trim() || 'Software Engineer',
    currentSkills: safeCurrent,
    experienceLevel: options.experienceLevel || 'Beginner',
    ...(safeGoals.length > 0 ? { learningGoals: safeGoals } : {}),
    ...(safeMarket.length > 0 ? { marketMissingSkills: safeMarket } : {}),
    ...(safeCanonical.length > 0 ? { canonicalSkills: safeCanonical } : {}),
    ...(options.careerPrediction ? { careerPrediction: options.careerPrediction } : {}),
  };
}

/**
 * Generates an offline fallback roadmap tailored to possessed currentSkills,
 * active learningGoals, and marketMissingSkills when Gemini is unavailable.
 */
export function buildOfflineFallbackRoadmap(options: {
  role: string;
  currentSkills: string[];
  experienceLevel: string;
  learningGoals?: string[];
  marketMissingSkills?: string[];
}): CareerRoadmap {
  const safeRole = options.role.trim() || 'Software Engineer';
  const possessed = cleanUniqueList(options.currentSkills);
  const possessedKeys = new Set(possessed.map((s) => s.toLowerCase()));

  const priorityTargets = cleanUniqueList([
    ...(options.learningGoals ?? []),
    ...(options.marketMissingSkills ?? []),
  ]).filter((s) => !possessedKeys.has(s.toLowerCase()));

  const phase1Targets =
    priorityTargets.slice(0, 3).length > 0
      ? priorityTargets.slice(0, 3)
      : ['Core Language Mechanics', 'Version Control & Testing', 'System Fundamentals'];

  const phase2Targets =
    priorityTargets.slice(3, 6).length > 0
      ? priorityTargets.slice(3, 6)
      : ['Production API & Data Workflows', 'Automated Testing Frameworks', 'Performance Profiling'];

  const difficulty: CareerRoadmap['difficulty'] =
    options.experienceLevel === 'Intermediate' || options.experienceLevel === 'Advanced'
      ? options.experienceLevel
      : 'Beginner';

  const possessedSummary =
    possessed.length > 0
      ? `Builds directly upon your ${possessed.length} possessed skill(s) (${possessed.slice(0, 4).join(', ')}${possessed.length > 4 ? ', ...' : ''})`
      : 'Starts from foundational engineering skills';
  const goalsSummary =
    priorityTargets.length > 0
      ? ` and prioritizes your target skill gaps (${priorityTargets.slice(0, 4).join(', ')}).`
      : ' and closes common role requirements.';

  return {
    role: safeRole,
    overview: `Tailored offline roadmap for ${safeRole}. ${possessedSummary}${goalsSummary}`,
    estimatedTime: difficulty === 'Beginner' ? '9 - 12 Months' : '4 - 6 Months',
    difficulty,
    phases: [
      {
        phaseTitle: 'Phase 1: Priority Skill Foundations & Target Gaps',
        duration: 'Weeks 1-6',
        description:
          priorityTargets.length > 0
            ? `Close immediate priority gaps (${phase1Targets.join(', ')}) while reinforcing your existing stack.`
            : 'Consolidate core fundamentals, toolchains, and environment configuration.',
        skillsToLearn: phase1Targets,
        recommendedResources: [
          { title: `${safeRole} Core Foundations Pathway`, type: 'course', url: '#' },
          { title: 'Systematic Engineering Design Patterns', type: 'book', url: '#' },
        ],
        actionItems: [
          `Complete hands-on drills covering ${phase1Targets[0]}`,
          'Set up local development workflows, debuggers, and automated checks',
          'Mark completed Learning Goals as Acquired once verified in a project',
        ],
      },
      {
        phaseTitle: 'Phase 2: Applied Architecture & Market Readiness',
        duration: 'Weeks 7-14',
        description:
          'Combine existing strengths with newly acquired skills in end-to-end production-style builds.',
        skillsToLearn: phase2Targets,
        recommendedResources: [
          { title: 'High-Performance Systems & Testing Guide', type: 'article', url: '#' },
          { title: `Applied ${safeRole} Project Workshop`, type: 'course', url: '#' },
        ],
        actionItems: [
          `Build a scoped portfolio deliverable demonstrating ${phase2Targets[0]}`,
          'Write automated unit and integration tests for core user flows',
          'Benchmark latency and reliability under realistic inputs',
        ],
      },
      {
        phaseTitle: 'Phase 3: Deployment, Portfolio Polish & Interview Prep',
        duration: 'Weeks 15-20',
        description:
          'Package work cleanly, audit role alignment in Industry Job Matcher, and complete targeted mock prep.',
        skillsToLearn: ['System Design Tradeoffs', 'Production Observability', 'Technical Communication'],
        recommendedResources: [
          { title: `${safeRole} Interview & Architecture Playbook`, type: 'course', url: '#' },
        ],
        actionItems: [
          'Document architecture decisions and measurable impact on your resume',
          'Re-run Industry Job Matcher after marking acquired skills to verify fit improvement',
          'Complete 3 structured mock interviews in Mock Prep Room',
        ],
      },
    ],
  };
}
