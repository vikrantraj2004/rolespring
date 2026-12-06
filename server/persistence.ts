import { Prisma } from '@prisma/client';
import type { PrismaClient } from '@prisma/client';
import { SAFE_USER_SELECT, toPublicUser } from './auth.js';
import type { AuthenticatedUser } from './auth.ts';
import { getPrisma } from './db.js';

export const DEFAULT_LIST_LIMIT = 20;
export const MAX_LIST_LIMIT = 50;

export const MAX_RESUME_TEXT_LENGTH = 100_000;
export const MAX_JSON_SECTION_BYTES = 150_000;
export const MAX_ROADMAP_JSON_BYTES = 200_000;
export const MAX_INTERVIEW_JSON_BYTES = 200_000;
export const MAX_CHECKED_ACTIONS_ENTRIES = 500;
export const MAX_ROADMAP_PHASES = 20;
export const MAX_INTERVIEW_MESSAGES = 200;

const FORBIDDEN_BINARY_KEYS = new Set([
  'pdfbuffer',
  'pdfbytes',
  'pdfbinary',
  'pdfbase64',
  'rawpdf',
  'filebuffer',
  'filebytes',
  'filedata',
  'binarydata',
  'buffer',
]);

export interface ProfileUpdateInput {
  name?: string;
  targetRole?: string;
  experienceLevel?: string;
  skills?: string[];
  learningGoals?: string[];
}

export interface ResumeAnalysisRecord {
  id: string;
  userId: string;
  targetRole: string;
  resumeText: string;
  pdfFilename: string | null;
  pdfPageCount: number | null;
  pdfCharacterCount: number | null;
  feedback: Record<string, unknown> | null;
  nlpResult: Record<string, unknown> | null;
  careerPrediction: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ResumeAnalysisListItem {
  id: string;
  userId: string;
  targetRole: string;
  resumePreview: string;
  resumeCharacterCount: number;
  pdfFilename: string | null;
  pdfPageCount: number | null;
  pdfCharacterCount: number | null;
  overallScore: number | null;
  impactScore: number | null;
  grammarRating: string | null;
  hasNlpResult: boolean;
  hasCareerPrediction: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateResumeAnalysisInput {
  targetRole: string;
  resumeText: string;
  pdfFilename: string | null;
  pdfPageCount: number | null;
  pdfCharacterCount: number | null;
  feedback: Record<string, unknown> | null;
  nlpResult: Record<string, unknown> | null;
  careerPrediction: Record<string, unknown> | null;
}

export interface RoadmapResourceRecord {
  title: string;
  type: string;
  url?: string;
}

export interface RoadmapPhaseRecord {
  phaseTitle: string;
  duration: string;
  description: string;
  skillsToLearn: string[];
  recommendedResources: RoadmapResourceRecord[];
  actionItems: string[];
}

export interface CareerRoadmapRecord {
  id: string;
  userId: string;
  role: string;
  overview: string;
  estimatedTime: string;
  difficulty: string;
  experienceLevel: string;
  phases: RoadmapPhaseRecord[];
  checkedActions: Record<string, boolean>;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateRoadmapInput {
  role: string;
  overview: string;
  estimatedTime: string;
  difficulty: string;
  experienceLevel: string;
  phases: RoadmapPhaseRecord[];
  checkedActions: Record<string, boolean>;
}

export interface UpdateRoadmapInput {
  role?: string;
  overview?: string;
  estimatedTime?: string;
  difficulty?: string;
  experienceLevel?: string;
  phases?: RoadmapPhaseRecord[];
  checkedActions?: Record<string, boolean>;
}

export interface InterviewFeedbackRecord {
  score: number;
  positives: string[];
  improvements: string[];
  sampleAnswer: string;
}

export interface InterviewMessageRecord {
  id: string;
  sender: 'interviewer' | 'user';
  text: string;
  timestamp: string;
  feedback?: InterviewFeedbackRecord;
}

export interface InterviewSessionRecord {
  id: string;
  userId: string;
  role: string;
  currentQuestionIdx: number;
  sessionActive: boolean;
  messages: InterviewMessageRecord[];
  createdAt: Date;
  updatedAt: Date;
}

export interface InterviewSessionListItem {
  id: string;
  userId: string;
  role: string;
  currentQuestionIdx: number;
  sessionActive: boolean;
  messageCount: number;
  feedbackCount: number;
  averageScore: number | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateInterviewSessionInput {
  role: string;
  currentQuestionIdx: number;
  sessionActive: boolean;
  messages: InterviewMessageRecord[];
}

export interface UpdateInterviewSessionInput {
  role?: string;
  currentQuestionIdx?: number;
  sessionActive?: boolean;
  messages?: InterviewMessageRecord[];
}

export interface RoadmapProgressMetrics {
  phaseCount: number;
  totalActions: number;
  completedActions: number;
  completedPhases: number;
  progressPercentage: number;
}

export interface DashboardSummary {
  profile: AuthenticatedUser;
  resumes: {
    totalCount: number;
    latest: {
      id: string;
      targetRole: string;
      pdfFilename: string | null;
      pdfPageCount: number | null;
      pdfCharacterCount: number | null;
      overallScore: number | null;
      impactScore: number | null;
      grammarRating: string | null;
      createdAt: Date;
      updatedAt: Date;
    } | null;
  };
  roadmap: {
    totalCount: number;
    latest: (RoadmapProgressMetrics & {
      id: string;
      role: string;
      estimatedTime: string;
      difficulty: string;
      experienceLevel: string;
      createdAt: Date;
      updatedAt: Date;
    }) | null;
  };
  interviews: {
    totalSessions: number;
    activeSessions: number;
    completedSessions: number;
    practiceRuns: number;
    latest: {
      id: string;
      role: string;
      currentQuestionIdx: number;
      sessionActive: boolean;
      createdAt: Date;
      updatedAt: Date;
    } | null;
  };
}

export interface PaginationOptions {
  limit: number;
  offset: number;
}

export interface PaginatedListResult<T> {
  items: T[];
  total: number;
  limit: number;
  offset: number;
}

export interface PersistenceStore {
  getProfile(userId: string): Promise<AuthenticatedUser | null>;
  updateProfile(userId: string, input: ProfileUpdateInput): Promise<AuthenticatedUser | null>;

  listResumeAnalyses(
    userId: string,
    pagination: PaginationOptions
  ): Promise<PaginatedListResult<ResumeAnalysisListItem>>;
  createOrDeduplicateResumeAnalysis(
    userId: string,
    input: CreateResumeAnalysisInput
  ): Promise<{ analysis: ResumeAnalysisRecord; deduplicated: boolean }>;
  getResumeAnalysisById(userId: string, id: string): Promise<ResumeAnalysisRecord | null>;
  deleteResumeAnalysisById(userId: string, id: string): Promise<boolean>;

  listRoadmaps(
    userId: string,
    pagination: PaginationOptions
  ): Promise<PaginatedListResult<CareerRoadmapRecord>>;
  createRoadmap(userId: string, input: CreateRoadmapInput): Promise<CareerRoadmapRecord>;
  getRoadmapById(userId: string, id: string): Promise<CareerRoadmapRecord | null>;
  updateRoadmapById(
    userId: string,
    id: string,
    input: UpdateRoadmapInput
  ): Promise<CareerRoadmapRecord | null>;
  deleteRoadmapById(userId: string, id: string): Promise<boolean>;

  listInterviewSessions(
    userId: string,
    pagination: PaginationOptions
  ): Promise<PaginatedListResult<InterviewSessionListItem>>;
  createInterviewSession(
    userId: string,
    input: CreateInterviewSessionInput
  ): Promise<InterviewSessionRecord>;
  getInterviewSessionById(userId: string, id: string): Promise<InterviewSessionRecord | null>;
  updateInterviewSessionById(
    userId: string,
    id: string,
    input: UpdateInterviewSessionInput
  ): Promise<InterviewSessionRecord | null>;

  getDashboardSummary(userId: string): Promise<DashboardSummary | null>;
}

export interface ValidationFailure {
  status: 400 | 413;
  code: string;
  message: string;
}

export interface ValidationResult<T> {
  value?: T;
  error?: ValidationFailure;
}

function okResult<T>(value: T): ValidationResult<T> {
  return { value };
}

function failResult<T = never>(
  status: 400 | 413,
  code: string,
  message: string
): ValidationResult<T> {
  return { error: { status, code, message } };
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function serializedByteLength(value: unknown): number {
  try {
    return Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8');
  } catch {
    return Number.POSITIVE_INFINITY;
  }
}

function validateStrictStringArray(
  value: unknown,
  fieldName: string,
  options: { maxItems: number; maxItemLength: number; deduplicate?: boolean }
): ValidationResult<string[]> {
  if (!Array.isArray(value)) {
    return failResult(400, 'VALIDATION_ERROR', `${fieldName} must be an array of strings.`);
  }
  if (value.length > options.maxItems) {
    return failResult(413, 'PAYLOAD_TOO_LARGE', `${fieldName} cannot exceed ${options.maxItems} items.`);
  }

  const seen = new Set<string>();
  const result: string[] = [];

  for (const rawItem of value) {
    if (typeof rawItem !== 'string') {
      return failResult(400, 'VALIDATION_ERROR', `All items in ${fieldName} must be strings.`);
    }
    const trimmed = rawItem.trim();
    if (!trimmed) continue;
    if (trimmed.length > options.maxItemLength) {
      return failResult(
        400,
        'VALIDATION_ERROR',
        `Each item in ${fieldName} must be at most ${options.maxItemLength} characters.`
      );
    }
    if (options.deduplicate) {
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
    }
    result.push(trimmed);
  }

  return okResult(result);
}

function validateNonEmptyString(
  value: unknown,
  fieldName: string,
  options: { minLength?: number; maxLength: number }
): ValidationResult<string> {
  if (typeof value !== 'string') {
    return failResult(400, 'VALIDATION_ERROR', `${fieldName} must be a non-empty string.`);
  }
  const trimmed = value.trim();
  const minLength = options.minLength ?? 1;
  if (trimmed.length < minLength) {
    return failResult(
      400,
      'VALIDATION_ERROR',
      `${fieldName} must be at least ${minLength} character(s).`
    );
  }
  if (trimmed.length > options.maxLength) {
    return failResult(
      trimmed.length > 50_000 ? 413 : 400,
      trimmed.length > 50_000 ? 'PAYLOAD_TOO_LARGE' : 'VALIDATION_ERROR',
      `${fieldName} must be at most ${options.maxLength} characters.`
    );
  }
  return okResult(trimmed);
}

export function validatePaginationQuery(query: Record<string, unknown>): ValidationResult<PaginationOptions> {
  let limit = DEFAULT_LIST_LIMIT;
  let offset = 0;

  if (query.limit !== undefined) {
    const raw = Array.isArray(query.limit) ? query.limit[0] : query.limit;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_LIST_LIMIT) {
      return failResult(
        400,
        'VALIDATION_ERROR',
        `limit must be an integer between 1 and ${MAX_LIST_LIMIT}.`
      );
    }
    limit = parsed;
  }

  if (query.offset !== undefined) {
    const raw = Array.isArray(query.offset) ? query.offset[0] : query.offset;
    const parsed = Number(raw);
    if (!Number.isInteger(parsed) || parsed < 0 || parsed > 100_000) {
      return failResult(400, 'VALIDATION_ERROR', 'offset must be a non-negative integer.');
    }
    offset = parsed;
  }

  return okResult({ limit, offset });
}

export function validateProfileUpdatePayload(body: unknown): ValidationResult<ProfileUpdateInput> {
  if (!isPlainObject(body)) {
    return failResult(400, 'INVALID_REQUEST_BODY', 'Request body must be a JSON object.');
  }

  if ('email' in body || 'password' in body || 'passwordHash' in body) {
    return failResult(
      400,
      'FORBIDDEN_FIELD',
      'Email and password cannot be updated through the profile endpoint.'
    );
  }

  const update: ProfileUpdateInput = {};

  if (body.name !== undefined) {
    const res = validateNonEmptyString(body.name, 'name', { maxLength: 100 });
    if (res.error) return { error: res.error };
    update.name = res.value;
  }

  if (body.targetRole !== undefined) {
    const res = validateNonEmptyString(body.targetRole, 'targetRole', { maxLength: 120 });
    if (res.error) return { error: res.error };
    update.targetRole = res.value;
  }

  if (body.experienceLevel !== undefined) {
    const res = validateNonEmptyString(body.experienceLevel, 'experienceLevel', { maxLength: 60 });
    if (res.error) return { error: res.error };
    update.experienceLevel = res.value;
  }

  if (body.skills !== undefined) {
    const res = validateStrictStringArray(body.skills, 'skills', {
      maxItems: 100,
      maxItemLength: 80,
      deduplicate: true,
    });
    if (res.error) return { error: res.error };
    update.skills = res.value;
  }

  if (body.learningGoals !== undefined) {
    const res = validateStrictStringArray(body.learningGoals, 'learningGoals', {
      maxItems: 100,
      maxItemLength: 120,
      deduplicate: true,
    });
    if (res.error) return { error: res.error };
    update.learningGoals = res.value;
  }

  if (Object.keys(update).length === 0) {
    return failResult(
      400,
      'VALIDATION_ERROR',
      'Provide at least one updatable profile field (name, targetRole, experienceLevel, skills, learningGoals).'
    );
  }

  return okResult(update);
}

function containsBinaryPdfPayload(body: Record<string, unknown>): boolean {
  for (const [key, val] of Object.entries(body)) {
    const normalizedKey = key.trim().toLowerCase();
    if (FORBIDDEN_BINARY_KEYS.has(normalizedKey) && val !== undefined && val !== null) {
      return true;
    }
    if (typeof val === 'string') {
      const head = val.slice(0, 64);
      if (head.startsWith('%PDF-') || head.toLowerCase().startsWith('data:application/pdf')) {
        return true;
      }
    }
  }
  return false;
}

function validateOptionalJsonObject(
  value: unknown,
  fieldName: string,
  maxBytes: number
): ValidationResult<Record<string, unknown> | null> {
  if (value === undefined || value === null) {
    return okResult(null);
  }
  if (!isPlainObject(value)) {
    return failResult(400, 'VALIDATION_ERROR', `${fieldName} must be a JSON object or null.`);
  }
  if (serializedByteLength(value) > maxBytes) {
    return failResult(
      413,
      'PAYLOAD_TOO_LARGE',
      `${fieldName} exceeds the maximum allowed size (${maxBytes} bytes).`
    );
  }
  return okResult(value);
}

export function validateResumeAnalysisPayload(
  body: unknown
): ValidationResult<CreateResumeAnalysisInput> {
  if (!isPlainObject(body)) {
    return failResult(400, 'INVALID_REQUEST_BODY', 'Request body must be a JSON object.');
  }

  if (containsBinaryPdfPayload(body)) {
    return failResult(
      400,
      'BINARY_PDF_NOT_ALLOWED',
      'PDF binary data cannot be stored. Submit extracted resume text and PDF metadata only.'
    );
  }

  const targetRoleRes = validateNonEmptyString(body.targetRole, 'targetRole', { maxLength: 120 });
  if (targetRoleRes.error) return { error: targetRoleRes.error };

  if (typeof body.resumeText !== 'string') {
    return failResult(400, 'VALIDATION_ERROR', 'resumeText must be a non-empty string.');
  }
  const trimmedResumeText = body.resumeText.trim();
  if (!trimmedResumeText) {
    return failResult(400, 'VALIDATION_ERROR', 'resumeText cannot be empty.');
  }
  if (trimmedResumeText.length > MAX_RESUME_TEXT_LENGTH) {
    return failResult(
      413,
      'PAYLOAD_TOO_LARGE',
      `resumeText cannot exceed ${MAX_RESUME_TEXT_LENGTH} characters.`
    );
  }

  let pdfFilename: string | null = null;
  if (body.pdfFilename !== undefined && body.pdfFilename !== null) {
    const filenameRes = validateNonEmptyString(body.pdfFilename, 'pdfFilename', { maxLength: 255 });
    if (filenameRes.error) return { error: filenameRes.error };
    pdfFilename = filenameRes.value;
  }

  let pdfPageCount: number | null = null;
  if (body.pdfPageCount !== undefined && body.pdfPageCount !== null) {
    if (
      typeof body.pdfPageCount !== 'number' ||
      !Number.isInteger(body.pdfPageCount) ||
      body.pdfPageCount < 1 ||
      body.pdfPageCount > 500
    ) {
      return failResult(400, 'VALIDATION_ERROR', 'pdfPageCount must be an integer between 1 and 500.');
    }
    pdfPageCount = body.pdfPageCount;
  }

  let pdfCharacterCount: number | null = null;
  if (body.pdfCharacterCount !== undefined && body.pdfCharacterCount !== null) {
    if (
      typeof body.pdfCharacterCount !== 'number' ||
      !Number.isInteger(body.pdfCharacterCount) ||
      body.pdfCharacterCount < 0 ||
      body.pdfCharacterCount > 500_000
    ) {
      return failResult(
        400,
        'VALIDATION_ERROR',
        'pdfCharacterCount must be an integer between 0 and 500000.'
      );
    }
    pdfCharacterCount = body.pdfCharacterCount;
  }

  const feedbackRes = validateOptionalJsonObject(body.feedback, 'feedback', MAX_JSON_SECTION_BYTES);
  if (feedbackRes.error) return { error: feedbackRes.error };
  if (feedbackRes.value) {
    const fb = feedbackRes.value;
    if (
      fb.overallScore !== undefined &&
      (typeof fb.overallScore !== 'number' ||
        !Number.isFinite(fb.overallScore) ||
        fb.overallScore < 0 ||
        fb.overallScore > 100)
    ) {
      return failResult(
        400,
        'VALIDATION_ERROR',
        'feedback.overallScore must be a number between 0 and 100.'
      );
    }
    if (
      fb.impactScore !== undefined &&
      (typeof fb.impactScore !== 'number' ||
        !Number.isFinite(fb.impactScore) ||
        fb.impactScore < 0 ||
        fb.impactScore > 100)
    ) {
      return failResult(
        400,
        'VALIDATION_ERROR',
        'feedback.impactScore must be a number between 0 and 100.'
      );
    }
    if (fb.improvedBulletPoints !== undefined && !Array.isArray(fb.improvedBulletPoints)) {
      return failResult(400, 'VALIDATION_ERROR', 'feedback.improvedBulletPoints must be an array.');
    }
    if (fb.suggestedKeywords !== undefined && !Array.isArray(fb.suggestedKeywords)) {
      return failResult(400, 'VALIDATION_ERROR', 'feedback.suggestedKeywords must be an array.');
    }
  }

  const nlpRes = validateOptionalJsonObject(body.nlpResult, 'nlpResult', MAX_JSON_SECTION_BYTES);
  if (nlpRes.error) return { error: nlpRes.error };
  if (nlpRes.value) {
    if (
      nlpRes.value.extracted_skills !== undefined &&
      !Array.isArray(nlpRes.value.extracted_skills)
    ) {
      return failResult(400, 'VALIDATION_ERROR', 'nlpResult.extracted_skills must be an array.');
    }
    if (nlpRes.value.unmapped_terms !== undefined && !Array.isArray(nlpRes.value.unmapped_terms)) {
      return failResult(400, 'VALIDATION_ERROR', 'nlpResult.unmapped_terms must be an array.');
    }
  }

  const careerRes = validateOptionalJsonObject(
    body.careerPrediction,
    'careerPrediction',
    MAX_JSON_SECTION_BYTES
  );
  if (careerRes.error) return { error: careerRes.error };
  if (
    careerRes.value &&
    careerRes.value.predictions !== undefined &&
    !Array.isArray(careerRes.value.predictions)
  ) {
    return failResult(400, 'VALIDATION_ERROR', 'careerPrediction.predictions must be an array.');
  }

  return okResult({
    targetRole: targetRoleRes.value!,
    resumeText: trimmedResumeText,
    pdfFilename,
    pdfPageCount,
    pdfCharacterCount,
    feedback: feedbackRes.value ?? null,
    nlpResult: nlpRes.value ?? null,
    careerPrediction: careerRes.value ?? null,
  });
}

export function canonicalizeJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${canonicalizeJson(obj[key])}`)
    .join(',')}}`;
}

export function isSameResumeAnalysisPayload(
  existing: Pick<
    ResumeAnalysisRecord,
    | 'targetRole'
    | 'resumeText'
    | 'pdfFilename'
    | 'pdfPageCount'
    | 'pdfCharacterCount'
    | 'feedback'
    | 'nlpResult'
    | 'careerPrediction'
  >,
  incoming: CreateResumeAnalysisInput
): boolean {
  return (
    existing.targetRole.trim().toLowerCase() === incoming.targetRole.trim().toLowerCase() &&
    existing.resumeText.trim() === incoming.resumeText.trim() &&
    (existing.pdfFilename ?? null) === (incoming.pdfFilename ?? null) &&
    (existing.pdfPageCount ?? null) === (incoming.pdfPageCount ?? null) &&
    (existing.pdfCharacterCount ?? null) === (incoming.pdfCharacterCount ?? null) &&
    canonicalizeJson(existing.feedback) === canonicalizeJson(incoming.feedback) &&
    canonicalizeJson(existing.nlpResult) === canonicalizeJson(incoming.nlpResult) &&
    canonicalizeJson(existing.careerPrediction) === canonicalizeJson(incoming.careerPrediction)
  );
}

function validateRoadmapPhases(value: unknown): ValidationResult<RoadmapPhaseRecord[]> {
  if (!Array.isArray(value) || value.length === 0) {
    return failResult(
      400,
      'VALIDATION_ERROR',
      'phases must be a non-empty array of roadmap phases.'
    );
  }
  if (value.length > MAX_ROADMAP_PHASES) {
    return failResult(
      413,
      'PAYLOAD_TOO_LARGE',
      `phases cannot exceed ${MAX_ROADMAP_PHASES} phases.`
    );
  }

  const normalizedPhases: RoadmapPhaseRecord[] = [];
  for (let idx = 0; idx < value.length; idx++) {
    const rawPhase = value[idx];
    if (!isPlainObject(rawPhase)) {
      return failResult(400, 'VALIDATION_ERROR', `phases[${idx}] must be an object.`);
    }

    const titleRes = validateNonEmptyString(rawPhase.phaseTitle, `phases[${idx}].phaseTitle`, {
      maxLength: 200,
    });
    if (titleRes.error) return { error: titleRes.error };

    const durationRes = validateNonEmptyString(rawPhase.duration, `phases[${idx}].duration`, {
      maxLength: 100,
    });
    if (durationRes.error) return { error: durationRes.error };

    if (typeof rawPhase.description !== 'string' || rawPhase.description.trim().length > 3000) {
      return failResult(
        400,
        'VALIDATION_ERROR',
        `phases[${idx}].description must be a string up to 3000 characters.`
      );
    }

    const skillsRes = validateStrictStringArray(
      rawPhase.skillsToLearn ?? [],
      `phases[${idx}].skillsToLearn`,
      { maxItems: 50, maxItemLength: 120, deduplicate: false }
    );
    if (skillsRes.error) return { error: skillsRes.error };

    if (!Array.isArray(rawPhase.recommendedResources)) {
      return failResult(
        400,
        'VALIDATION_ERROR',
        `phases[${idx}].recommendedResources must be an array.`
      );
    }
    if (rawPhase.recommendedResources.length > 30) {
      return failResult(
        413,
        'PAYLOAD_TOO_LARGE',
        `phases[${idx}].recommendedResources cannot exceed 30 items.`
      );
    }

    const resources: RoadmapResourceRecord[] = [];
    for (let rIdx = 0; rIdx < rawPhase.recommendedResources.length; rIdx++) {
      const rawResItem = rawPhase.recommendedResources[rIdx];
      if (!isPlainObject(rawResItem)) {
        return failResult(
          400,
          'VALIDATION_ERROR',
          `phases[${idx}].recommendedResources[${rIdx}] must be an object.`
        );
      }
      const resTitle = validateNonEmptyString(
        rawResItem.title,
        `phases[${idx}].recommendedResources[${rIdx}].title`,
        { maxLength: 200 }
      );
      if (resTitle.error) return { error: resTitle.error };

      const resType = validateNonEmptyString(
        rawResItem.type,
        `phases[${idx}].recommendedResources[${rIdx}].type`,
        { maxLength: 40 }
      );
      if (resType.error) return { error: resType.error };

      let url: string | undefined;
      if (rawResItem.url !== undefined && rawResItem.url !== null) {
        if (typeof rawResItem.url !== 'string' || rawResItem.url.trim().length > 500) {
          return failResult(
            400,
            'VALIDATION_ERROR',
            `phases[${idx}].recommendedResources[${rIdx}].url must be a string up to 500 characters.`
          );
        }
        const trimmedUrl = rawResItem.url.trim();
        if (trimmedUrl) {
          if (/^\s*javascript:/i.test(trimmedUrl)) {
            return failResult(400, 'VALIDATION_ERROR', 'Resource URL uses an unsafe protocol.');
          }
          url = trimmedUrl;
        }
      }

      resources.push({
        title: resTitle.value!,
        type: resType.value!,
        ...(url ? { url } : {}),
      });
    }

    const actionsRes = validateStrictStringArray(
      rawPhase.actionItems,
      `phases[${idx}].actionItems`,
      { maxItems: 50, maxItemLength: 500, deduplicate: false }
    );
    if (actionsRes.error) return { error: actionsRes.error };

    normalizedPhases.push({
      phaseTitle: titleRes.value!,
      duration: durationRes.value!,
      description: rawPhase.description.trim(),
      skillsToLearn: skillsRes.value!,
      recommendedResources: resources,
      actionItems: actionsRes.value!,
    });
  }

  return okResult(normalizedPhases);
}

function validateCheckedActionsMap(value: unknown): ValidationResult<Record<string, boolean>> {
  if (!isPlainObject(value)) {
    return failResult(
      400,
      'VALIDATION_ERROR',
      'checkedActions must be an object mapping action keys to booleans.'
    );
  }
  const entries = Object.entries(value);
  if (entries.length > MAX_CHECKED_ACTIONS_ENTRIES) {
    return failResult(
      413,
      'PAYLOAD_TOO_LARGE',
      `checkedActions cannot exceed ${MAX_CHECKED_ACTIONS_ENTRIES} entries.`
    );
  }

  const normalized: Record<string, boolean> = {};
  for (const [key, checked] of entries) {
    const trimmedKey = key.trim();
    if (!trimmedKey || trimmedKey.length > 64) {
      return failResult(
        400,
        'VALIDATION_ERROR',
        'checkedActions keys must be 1 to 64 characters.'
      );
    }
    if (typeof checked !== 'boolean') {
      return failResult(
        400,
        'VALIDATION_ERROR',
        `checkedActions["${trimmedKey}"] must be a boolean.`
      );
    }
    normalized[trimmedKey] = checked;
  }

  return okResult(normalized);
}

export function validateRoadmapCreatePayload(body: unknown): ValidationResult<CreateRoadmapInput> {
  if (!isPlainObject(body)) {
    return failResult(400, 'INVALID_REQUEST_BODY', 'Request body must be a JSON object.');
  }

  const roleRes = validateNonEmptyString(body.role, 'role', { maxLength: 120 });
  if (roleRes.error) return { error: roleRes.error };

  const overviewRes = validateNonEmptyString(body.overview, 'overview', { maxLength: 5000 });
  if (overviewRes.error) return { error: overviewRes.error };

  const estRes = validateNonEmptyString(body.estimatedTime, 'estimatedTime', { maxLength: 120 });
  if (estRes.error) return { error: estRes.error };

  const diffRes = validateNonEmptyString(body.difficulty, 'difficulty', { maxLength: 60 });
  if (diffRes.error) return { error: diffRes.error };

  let experienceLevel = 'Beginner';
  if (body.experienceLevel !== undefined) {
    const expRes = validateNonEmptyString(body.experienceLevel, 'experienceLevel', { maxLength: 60 });
    if (expRes.error) return { error: expRes.error };
    experienceLevel = expRes.value!;
  }

  const phasesRes = validateRoadmapPhases(body.phases);
  if (phasesRes.error) return { error: phasesRes.error };

  let checkedActions: Record<string, boolean> = {};
  if (body.checkedActions !== undefined) {
    const checkedRes = validateCheckedActionsMap(body.checkedActions);
    if (checkedRes.error) return { error: checkedRes.error };
    checkedActions = checkedRes.value!;
  }

  if (serializedByteLength({ phases: phasesRes.value, checkedActions }) > MAX_ROADMAP_JSON_BYTES) {
    return failResult(
      413,
      'PAYLOAD_TOO_LARGE',
      `Roadmap payload exceeds ${MAX_ROADMAP_JSON_BYTES} bytes.`
    );
  }

  return okResult({
    role: roleRes.value!,
    overview: overviewRes.value!,
    estimatedTime: estRes.value!,
    difficulty: diffRes.value!,
    experienceLevel,
    phases: phasesRes.value!,
    checkedActions,
  });
}

export function validateRoadmapUpdatePayload(body: unknown): ValidationResult<UpdateRoadmapInput> {
  if (!isPlainObject(body)) {
    return failResult(400, 'INVALID_REQUEST_BODY', 'Request body must be a JSON object.');
  }

  const update: UpdateRoadmapInput = {};

  if (body.role !== undefined) {
    const res = validateNonEmptyString(body.role, 'role', { maxLength: 120 });
    if (res.error) return { error: res.error };
    update.role = res.value;
  }
  if (body.overview !== undefined) {
    const res = validateNonEmptyString(body.overview, 'overview', { maxLength: 5000 });
    if (res.error) return { error: res.error };
    update.overview = res.value;
  }
  if (body.estimatedTime !== undefined) {
    const res = validateNonEmptyString(body.estimatedTime, 'estimatedTime', { maxLength: 120 });
    if (res.error) return { error: res.error };
    update.estimatedTime = res.value;
  }
  if (body.difficulty !== undefined) {
    const res = validateNonEmptyString(body.difficulty, 'difficulty', { maxLength: 60 });
    if (res.error) return { error: res.error };
    update.difficulty = res.value;
  }
  if (body.experienceLevel !== undefined) {
    const res = validateNonEmptyString(body.experienceLevel, 'experienceLevel', { maxLength: 60 });
    if (res.error) return { error: res.error };
    update.experienceLevel = res.value;
  }
  if (body.phases !== undefined) {
    const phasesRes = validateRoadmapPhases(body.phases);
    if (phasesRes.error) return { error: phasesRes.error };
    update.phases = phasesRes.value;
  }
  if (body.checkedActions !== undefined) {
    const checkedRes = validateCheckedActionsMap(body.checkedActions);
    if (checkedRes.error) return { error: checkedRes.error };
    update.checkedActions = checkedRes.value;
  }

  if (Object.keys(update).length === 0) {
    return failResult(400, 'VALIDATION_ERROR', 'Provide at least one roadmap field to update.');
  }

  if (
    serializedByteLength({
      phases: update.phases ?? null,
      checkedActions: update.checkedActions ?? null,
    }) > MAX_ROADMAP_JSON_BYTES
  ) {
    return failResult(
      413,
      'PAYLOAD_TOO_LARGE',
      `Roadmap payload exceeds ${MAX_ROADMAP_JSON_BYTES} bytes.`
    );
  }

  return okResult(update);
}

export function computeRoadmapProgress(
  rawPhases: unknown,
  rawCheckedActions: unknown
): RoadmapProgressMetrics {
  const phases = Array.isArray(rawPhases) ? rawPhases : [];
  const checkedMap = isPlainObject(rawCheckedActions) ? rawCheckedActions : {};

  let totalActions = 0;
  let completedActions = 0;
  let completedPhases = 0;

  phases.forEach((phase, pIdx) => {
    const actionItems =
      isPlainObject(phase) && Array.isArray(phase.actionItems) ? phase.actionItems : [];
    totalActions += actionItems.length;

    let phaseCompletedCount = 0;
    actionItems.forEach((_item, aIdx) => {
      if (checkedMap[`${pIdx}-${aIdx}`] === true) {
        completedActions += 1;
        phaseCompletedCount += 1;
      }
    });

    if (actionItems.length > 0 && phaseCompletedCount === actionItems.length) {
      completedPhases += 1;
    }
  });

  const progressPercentage =
    totalActions > 0 ? Math.round((completedActions / totalActions) * 100) : 0;

  return {
    phaseCount: phases.length,
    totalActions,
    completedActions,
    completedPhases,
    progressPercentage,
  };
}

function validateInterviewMessages(value: unknown): ValidationResult<InterviewMessageRecord[]> {
  if (!Array.isArray(value)) {
    return failResult(400, 'VALIDATION_ERROR', 'messages must be an array.');
  }
  if (value.length > MAX_INTERVIEW_MESSAGES) {
    return failResult(
      413,
      'PAYLOAD_TOO_LARGE',
      `messages cannot exceed ${MAX_INTERVIEW_MESSAGES} items.`
    );
  }

  const normalized: InterviewMessageRecord[] = [];
  for (let idx = 0; idx < value.length; idx++) {
    const rawMsg = value[idx];
    if (!isPlainObject(rawMsg)) {
      return failResult(400, 'VALIDATION_ERROR', `messages[${idx}] must be an object.`);
    }

    const idRes = validateNonEmptyString(rawMsg.id, `messages[${idx}].id`, { maxLength: 100 });
    if (idRes.error) return { error: idRes.error };

    if (rawMsg.sender !== 'interviewer' && rawMsg.sender !== 'user') {
      return failResult(
        400,
        'VALIDATION_ERROR',
        `messages[${idx}].sender must be "interviewer" or "user".`
      );
    }

    const textRes = validateNonEmptyString(rawMsg.text, `messages[${idx}].text`, { maxLength: 10_000 });
    if (textRes.error) return { error: textRes.error };

    const tsRes = validateNonEmptyString(rawMsg.timestamp, `messages[${idx}].timestamp`, {
      maxLength: 100,
    });
    if (tsRes.error) return { error: tsRes.error };

    let feedback: InterviewFeedbackRecord | undefined;
    if (rawMsg.feedback !== undefined && rawMsg.feedback !== null) {
      if (!isPlainObject(rawMsg.feedback)) {
        return failResult(400, 'VALIDATION_ERROR', `messages[${idx}].feedback must be an object.`);
      }
      const fb = rawMsg.feedback;
      if (typeof fb.score !== 'number' || !Number.isFinite(fb.score) || fb.score < 0 || fb.score > 10) {
        return failResult(
          400,
          'VALIDATION_ERROR',
          `messages[${idx}].feedback.score must be a number between 0 and 10.`
        );
      }
      const positivesRes = validateStrictStringArray(
        fb.positives ?? [],
        `messages[${idx}].feedback.positives`,
        { maxItems: 20, maxItemLength: 500 }
      );
      if (positivesRes.error) return { error: positivesRes.error };

      const improvementsRes = validateStrictStringArray(
        fb.improvements ?? [],
        `messages[${idx}].feedback.improvements`,
        { maxItems: 20, maxItemLength: 500 }
      );
      if (improvementsRes.error) return { error: improvementsRes.error };

      if (typeof fb.sampleAnswer !== 'string' || fb.sampleAnswer.length > 10_000) {
        return failResult(
          400,
          'VALIDATION_ERROR',
          `messages[${idx}].feedback.sampleAnswer must be a string up to 10000 characters.`
        );
      }

      feedback = {
        score: fb.score,
        positives: positivesRes.value!,
        improvements: improvementsRes.value!,
        sampleAnswer: fb.sampleAnswer.trim(),
      };
    }

    normalized.push({
      id: idRes.value!,
      sender: rawMsg.sender,
      text: textRes.value!,
      timestamp: tsRes.value!,
      ...(feedback ? { feedback } : {}),
    });
  }

  if (serializedByteLength(normalized) > MAX_INTERVIEW_JSON_BYTES) {
    return failResult(
      413,
      'PAYLOAD_TOO_LARGE',
      `messages payload exceeds ${MAX_INTERVIEW_JSON_BYTES} bytes.`
    );
  }

  return okResult(normalized);
}

export function validateInterviewCreatePayload(
  body: unknown
): ValidationResult<CreateInterviewSessionInput> {
  if (!isPlainObject(body)) {
    return failResult(400, 'INVALID_REQUEST_BODY', 'Request body must be a JSON object.');
  }

  const roleRes = validateNonEmptyString(body.role, 'role', { maxLength: 120 });
  if (roleRes.error) return { error: roleRes.error };

  let currentQuestionIdx = 0;
  if (body.currentQuestionIdx !== undefined) {
    if (
      typeof body.currentQuestionIdx !== 'number' ||
      !Number.isInteger(body.currentQuestionIdx) ||
      body.currentQuestionIdx < 0 ||
      body.currentQuestionIdx > 100
    ) {
      return failResult(
        400,
        'VALIDATION_ERROR',
        'currentQuestionIdx must be an integer between 0 and 100.'
      );
    }
    currentQuestionIdx = body.currentQuestionIdx;
  }

  let sessionActive = true;
  if (body.sessionActive !== undefined) {
    if (typeof body.sessionActive !== 'boolean') {
      return failResult(400, 'VALIDATION_ERROR', 'sessionActive must be a boolean.');
    }
    sessionActive = body.sessionActive;
  }

  const messagesRes = validateInterviewMessages(body.messages ?? []);
  if (messagesRes.error) return { error: messagesRes.error };

  return okResult({
    role: roleRes.value!,
    currentQuestionIdx,
    sessionActive,
    messages: messagesRes.value!,
  });
}

export function validateInterviewUpdatePayload(
  body: unknown
): ValidationResult<UpdateInterviewSessionInput> {
  if (!isPlainObject(body)) {
    return failResult(400, 'INVALID_REQUEST_BODY', 'Request body must be a JSON object.');
  }

  const update: UpdateInterviewSessionInput = {};

  if (body.role !== undefined) {
    const res = validateNonEmptyString(body.role, 'role', { maxLength: 120 });
    if (res.error) return { error: res.error };
    update.role = res.value;
  }

  if (body.currentQuestionIdx !== undefined) {
    if (
      typeof body.currentQuestionIdx !== 'number' ||
      !Number.isInteger(body.currentQuestionIdx) ||
      body.currentQuestionIdx < 0 ||
      body.currentQuestionIdx > 100
    ) {
      return failResult(
        400,
        'VALIDATION_ERROR',
        'currentQuestionIdx must be an integer between 0 and 100.'
      );
    }
    update.currentQuestionIdx = body.currentQuestionIdx;
  }

  if (body.sessionActive !== undefined) {
    if (typeof body.sessionActive !== 'boolean') {
      return failResult(400, 'VALIDATION_ERROR', 'sessionActive must be a boolean.');
    }
    update.sessionActive = body.sessionActive;
  }

  if (body.messages !== undefined) {
    const messagesRes = validateInterviewMessages(body.messages);
    if (messagesRes.error) return { error: messagesRes.error };
    update.messages = messagesRes.value;
  }

  if (Object.keys(update).length === 0) {
    return failResult(
      400,
      'VALIDATION_ERROR',
      'Provide at least one interview session field to update.'
    );
  }

  return okResult(update);
}

export function summarizeInterviewMessages(rawMessages: unknown): {
  messageCount: number;
  feedbackCount: number;
  averageScore: number | null;
} {
  const messages = Array.isArray(rawMessages) ? rawMessages : [];
  let feedbackCount = 0;
  let scoreSum = 0;

  for (const msg of messages) {
    if (isPlainObject(msg) && msg.sender === 'interviewer' && isPlainObject(msg.feedback)) {
      feedbackCount += 1;
      if (typeof msg.feedback.score === 'number' && Number.isFinite(msg.feedback.score)) {
        scoreSum += msg.feedback.score;
      }
    }
  }

  return {
    messageCount: messages.length,
    feedbackCount,
    averageScore: feedbackCount > 0 ? Number((scoreSum / feedbackCount).toFixed(1)) : null,
  };
}

export function toResumeAnalysisListItem(row: {
  id: string;
  userId: string;
  targetRole: string;
  resumeText: string;
  pdfFilename: string | null;
  pdfPageCount: number | null;
  pdfCharacterCount: number | null;
  feedback: unknown;
  nlpResult: unknown;
  careerPrediction: unknown;
  createdAt: Date;
  updatedAt: Date;
}): ResumeAnalysisListItem {
  const fb = isPlainObject(row.feedback) ? row.feedback : null;
  return {
    id: row.id,
    userId: row.userId,
    targetRole: row.targetRole,
    resumePreview:
      row.resumeText.length > 240 ? `${row.resumeText.slice(0, 240)}...` : row.resumeText,
    resumeCharacterCount: row.resumeText.length,
    pdfFilename: row.pdfFilename,
    pdfPageCount: row.pdfPageCount,
    pdfCharacterCount: row.pdfCharacterCount,
    overallScore: typeof fb?.overallScore === 'number' ? fb.overallScore : null,
    impactScore: typeof fb?.impactScore === 'number' ? fb.impactScore : null,
    grammarRating: typeof fb?.grammarRating === 'string' ? fb.grammarRating : null,
    hasNlpResult: row.nlpResult !== null && row.nlpResult !== undefined,
    hasCareerPrediction: row.careerPrediction !== null && row.careerPrediction !== undefined,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toNullableJsonInput(
  value: Record<string, unknown> | null
): Prisma.InputJsonValue | typeof Prisma.DbNull {
  if (value === null) return Prisma.DbNull;
  return value as Prisma.InputJsonValue;
}

function mapResumeAnalysisRecord(row: {
  id: string;
  userId: string;
  targetRole: string;
  resumeText: string;
  pdfFilename: string | null;
  pdfPageCount: number | null;
  pdfCharacterCount: number | null;
  feedback: unknown;
  nlpResult: unknown;
  careerPrediction: unknown;
  createdAt: Date;
  updatedAt: Date;
}): ResumeAnalysisRecord {
  return {
    id: row.id,
    userId: row.userId,
    targetRole: row.targetRole,
    resumeText: row.resumeText,
    pdfFilename: row.pdfFilename,
    pdfPageCount: row.pdfPageCount,
    pdfCharacterCount: row.pdfCharacterCount,
    feedback: isPlainObject(row.feedback) ? row.feedback : null,
    nlpResult: isPlainObject(row.nlpResult) ? row.nlpResult : null,
    careerPrediction: isPlainObject(row.careerPrediction) ? row.careerPrediction : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapRoadmapRecord(row: {
  id: string;
  userId: string;
  role: string;
  overview: string;
  estimatedTime: string;
  difficulty: string;
  experienceLevel: string;
  phases: unknown;
  checkedActions: unknown;
  createdAt: Date;
  updatedAt: Date;
}): CareerRoadmapRecord {
  return {
    id: row.id,
    userId: row.userId,
    role: row.role,
    overview: row.overview,
    estimatedTime: row.estimatedTime,
    difficulty: row.difficulty,
    experienceLevel: row.experienceLevel,
    phases: Array.isArray(row.phases) ? (row.phases as RoadmapPhaseRecord[]) : [],
    checkedActions: isPlainObject(row.checkedActions)
      ? (row.checkedActions as Record<string, boolean>)
      : {},
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapInterviewRecord(row: {
  id: string;
  userId: string;
  role: string;
  currentQuestionIdx: number;
  sessionActive: boolean;
  messages: unknown;
  createdAt: Date;
  updatedAt: Date;
}): InterviewSessionRecord {
  return {
    id: row.id,
    userId: row.userId,
    role: row.role,
    currentQuestionIdx: row.currentQuestionIdx,
    sessionActive: row.sessionActive,
    messages: Array.isArray(row.messages) ? (row.messages as InterviewMessageRecord[]) : [],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

async function syncUserCompletedGoalsCount(
  tx: Prisma.TransactionClient,
  userId: string
): Promise<void> {
  const latestRoadmap = await tx.careerRoadmap.findFirst({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    select: { phases: true, checkedActions: true },
  });
  const completedCount = latestRoadmap
    ? computeRoadmapProgress(latestRoadmap.phases, latestRoadmap.checkedActions).completedActions
    : 0;
  await tx.user.update({
    where: { id: userId },
    data: { completedGoalsCount: completedCount },
  });
}

export function createPrismaPersistenceStore(
  prisma: PrismaClient = getPrisma()
): PersistenceStore {
  return {
    async getProfile(userId: string): Promise<AuthenticatedUser | null> {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: SAFE_USER_SELECT,
      });
      return user ? toPublicUser(user) : null;
    },

    async updateProfile(userId: string, input: ProfileUpdateInput): Promise<AuthenticatedUser | null> {
      const existing = await prisma.user.findUnique({
        where: { id: userId },
        select: { id: true },
      });
      if (!existing) return null;

      const updated = await prisma.user.update({
        where: { id: userId },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.targetRole !== undefined ? { targetRole: input.targetRole } : {}),
          ...(input.experienceLevel !== undefined ? { experienceLevel: input.experienceLevel } : {}),
          ...(input.skills !== undefined ? { skills: input.skills } : {}),
          ...(input.learningGoals !== undefined ? { learningGoals: input.learningGoals } : {}),
        },
        select: SAFE_USER_SELECT,
      });
      return toPublicUser(updated);
    },

    async listResumeAnalyses(
      userId: string,
      pagination: PaginationOptions
    ): Promise<PaginatedListResult<ResumeAnalysisListItem>> {
      const [total, rows] = await Promise.all([
        prisma.resumeAnalysis.count({ where: { userId } }),
        prisma.resumeAnalysis.findMany({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          take: pagination.limit,
          skip: pagination.offset,
          select: {
            id: true,
            userId: true,
            targetRole: true,
            resumeText: true,
            pdfFilename: true,
            pdfPageCount: true,
            pdfCharacterCount: true,
            feedback: true,
            nlpResult: true,
            careerPrediction: true,
            createdAt: true,
            updatedAt: true,
          },
        }),
      ]);

      return {
        items: rows.map(toResumeAnalysisListItem),
        total,
        limit: pagination.limit,
        offset: pagination.offset,
      };
    },

    async createOrDeduplicateResumeAnalysis(
      userId: string,
      input: CreateResumeAnalysisInput
    ): Promise<{ analysis: ResumeAnalysisRecord; deduplicated: boolean }> {
      return prisma.$transaction(async (tx) => {
        const recentCandidates = await tx.resumeAnalysis.findMany({
          where: { userId, resumeText: input.resumeText },
          orderBy: { createdAt: 'desc' },
          take: 10,
        });

        for (const candidate of recentCandidates) {
          const mapped = mapResumeAnalysisRecord(candidate);
          if (isSameResumeAnalysisPayload(mapped, input)) {
            return { analysis: mapped, deduplicated: true };
          }
        }

        const created = await tx.resumeAnalysis.create({
          data: {
            userId,
            targetRole: input.targetRole,
            resumeText: input.resumeText,
            pdfFilename: input.pdfFilename,
            pdfPageCount: input.pdfPageCount,
            pdfCharacterCount: input.pdfCharacterCount,
            feedback: toNullableJsonInput(input.feedback),
            nlpResult: toNullableJsonInput(input.nlpResult),
            careerPrediction: toNullableJsonInput(input.careerPrediction),
          },
        });

        return { analysis: mapResumeAnalysisRecord(created), deduplicated: false };
      });
    },

    async getResumeAnalysisById(userId: string, id: string): Promise<ResumeAnalysisRecord | null> {
      const row = await prisma.resumeAnalysis.findFirst({
        where: { id, userId },
      });
      return row ? mapResumeAnalysisRecord(row) : null;
    },

    async deleteResumeAnalysisById(userId: string, id: string): Promise<boolean> {
      const result = await prisma.resumeAnalysis.deleteMany({
        where: { id, userId },
      });
      return result.count > 0;
    },

    async listRoadmaps(
      userId: string,
      pagination: PaginationOptions
    ): Promise<PaginatedListResult<CareerRoadmapRecord>> {
      const [total, rows] = await Promise.all([
        prisma.careerRoadmap.count({ where: { userId } }),
        prisma.careerRoadmap.findMany({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          take: pagination.limit,
          skip: pagination.offset,
        }),
      ]);

      return {
        items: rows.map(mapRoadmapRecord),
        total,
        limit: pagination.limit,
        offset: pagination.offset,
      };
    },

    async createRoadmap(userId: string, input: CreateRoadmapInput): Promise<CareerRoadmapRecord> {
      return prisma.$transaction(async (tx) => {
        const created = await tx.careerRoadmap.create({
          data: {
            userId,
            role: input.role,
            overview: input.overview,
            estimatedTime: input.estimatedTime,
            difficulty: input.difficulty,
            experienceLevel: input.experienceLevel,
            phases: input.phases as unknown as Prisma.InputJsonValue,
            checkedActions: input.checkedActions as unknown as Prisma.InputJsonValue,
          },
        });
        await syncUserCompletedGoalsCount(tx, userId);
        return mapRoadmapRecord(created);
      });
    },

    async getRoadmapById(userId: string, id: string): Promise<CareerRoadmapRecord | null> {
      const row = await prisma.careerRoadmap.findFirst({
        where: { id, userId },
      });
      return row ? mapRoadmapRecord(row) : null;
    },

    async updateRoadmapById(
      userId: string,
      id: string,
      input: UpdateRoadmapInput
    ): Promise<CareerRoadmapRecord | null> {
      return prisma.$transaction(async (tx) => {
        const existing = await tx.careerRoadmap.findFirst({
          where: { id, userId },
          select: { id: true },
        });
        if (!existing) return null;

        const updated = await tx.careerRoadmap.update({
          where: { id: existing.id },
          data: {
            ...(input.role !== undefined ? { role: input.role } : {}),
            ...(input.overview !== undefined ? { overview: input.overview } : {}),
            ...(input.estimatedTime !== undefined ? { estimatedTime: input.estimatedTime } : {}),
            ...(input.difficulty !== undefined ? { difficulty: input.difficulty } : {}),
            ...(input.experienceLevel !== undefined ? { experienceLevel: input.experienceLevel } : {}),
            ...(input.phases !== undefined
              ? { phases: input.phases as unknown as Prisma.InputJsonValue }
              : {}),
            ...(input.checkedActions !== undefined
              ? { checkedActions: input.checkedActions as unknown as Prisma.InputJsonValue }
              : {}),
          },
        });

        await syncUserCompletedGoalsCount(tx, userId);
        return mapRoadmapRecord(updated);
      });
    },

    async deleteRoadmapById(userId: string, id: string): Promise<boolean> {
      return prisma.$transaction(async (tx) => {
        const deleted = await tx.careerRoadmap.deleteMany({
          where: { id, userId },
        });
        if (deleted.count === 0) return false;
        await syncUserCompletedGoalsCount(tx, userId);
        return true;
      });
    },

    async listInterviewSessions(
      userId: string,
      pagination: PaginationOptions
    ): Promise<PaginatedListResult<InterviewSessionListItem>> {
      const [total, rows] = await Promise.all([
        prisma.interviewSession.count({ where: { userId } }),
        prisma.interviewSession.findMany({
          where: { userId },
          orderBy: { updatedAt: 'desc' },
          take: pagination.limit,
          skip: pagination.offset,
          select: {
            id: true,
            userId: true,
            role: true,
            currentQuestionIdx: true,
            sessionActive: true,
            messages: true,
            createdAt: true,
            updatedAt: true,
          },
        }),
      ]);

      return {
        items: rows.map((row) => {
          const stats = summarizeInterviewMessages(row.messages);
          return {
            id: row.id,
            userId: row.userId,
            role: row.role,
            currentQuestionIdx: row.currentQuestionIdx,
            sessionActive: row.sessionActive,
            messageCount: stats.messageCount,
            feedbackCount: stats.feedbackCount,
            averageScore: stats.averageScore,
            createdAt: row.createdAt,
            updatedAt: row.updatedAt,
          };
        }),
        total,
        limit: pagination.limit,
        offset: pagination.offset,
      };
    },

    async createInterviewSession(
      userId: string,
      input: CreateInterviewSessionInput
    ): Promise<InterviewSessionRecord> {
      return prisma.$transaction(async (tx) => {
        const created = await tx.interviewSession.create({
          data: {
            userId,
            role: input.role,
            currentQuestionIdx: input.currentQuestionIdx,
            sessionActive: input.sessionActive,
            messages: input.messages as unknown as Prisma.InputJsonValue,
          },
        });

        const { feedbackCount } = summarizeInterviewMessages(input.messages);
        if (feedbackCount > 0) {
          await tx.user.update({
            where: { id: userId },
            data: { practiceRuns: { increment: feedbackCount } },
          });
        }

        return mapInterviewRecord(created);
      });
    },

    async getInterviewSessionById(userId: string, id: string): Promise<InterviewSessionRecord | null> {
      const row = await prisma.interviewSession.findFirst({
        where: { id, userId },
      });
      return row ? mapInterviewRecord(row) : null;
    },

    async updateInterviewSessionById(
      userId: string,
      id: string,
      input: UpdateInterviewSessionInput
    ): Promise<InterviewSessionRecord | null> {
      return prisma.$transaction(async (tx) => {
        const existing = await tx.interviewSession.findFirst({
          where: { id, userId },
          select: { id: true, messages: true },
        });
        if (!existing) return null;

        const updated = await tx.interviewSession.update({
          where: { id: existing.id },
          data: {
            ...(input.role !== undefined ? { role: input.role } : {}),
            ...(input.currentQuestionIdx !== undefined
              ? { currentQuestionIdx: input.currentQuestionIdx }
              : {}),
            ...(input.sessionActive !== undefined ? { sessionActive: input.sessionActive } : {}),
            ...(input.messages !== undefined
              ? { messages: input.messages as unknown as Prisma.InputJsonValue }
              : {}),
          },
        });

        if (input.messages !== undefined) {
          const prevFeedbackCount = summarizeInterviewMessages(existing.messages).feedbackCount;
          const nextFeedbackCount = summarizeInterviewMessages(input.messages).feedbackCount;
          const delta = Math.max(0, nextFeedbackCount - prevFeedbackCount);
          if (delta > 0) {
            await tx.user.update({
              where: { id: userId },
              data: { practiceRuns: { increment: delta } },
            });
          }
        }

        return mapInterviewRecord(updated);
      });
    },

    async getDashboardSummary(userId: string): Promise<DashboardSummary | null> {
      const [
        user,
        resumeCount,
        latestResume,
        roadmapCount,
        latestRoadmap,
        totalInterviews,
        activeInterviews,
        latestInterview,
      ] = await Promise.all([
        prisma.user.findUnique({
          where: { id: userId },
          select: SAFE_USER_SELECT,
        }),
        prisma.resumeAnalysis.count({ where: { userId } }),
        prisma.resumeAnalysis.findFirst({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            targetRole: true,
            pdfFilename: true,
            pdfPageCount: true,
            pdfCharacterCount: true,
            feedback: true,
            createdAt: true,
            updatedAt: true,
          },
        }),
        prisma.careerRoadmap.count({ where: { userId } }),
        prisma.careerRoadmap.findFirst({
          where: { userId },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            role: true,
            estimatedTime: true,
            difficulty: true,
            experienceLevel: true,
            phases: true,
            checkedActions: true,
            createdAt: true,
            updatedAt: true,
          },
        }),
        prisma.interviewSession.count({ where: { userId } }),
        prisma.interviewSession.count({ where: { userId, sessionActive: true } }),
        prisma.interviewSession.findFirst({
          where: { userId },
          orderBy: { updatedAt: 'desc' },
          select: {
            id: true,
            role: true,
            currentQuestionIdx: true,
            sessionActive: true,
            createdAt: true,
            updatedAt: true,
          },
        }),
      ]);

      if (!user) return null;

      const latestResumeFeedback =
        latestResume && isPlainObject(latestResume.feedback) ? latestResume.feedback : null;

      const roadmapSummary = latestRoadmap
        ? {
            id: latestRoadmap.id,
            role: latestRoadmap.role,
            estimatedTime: latestRoadmap.estimatedTime,
            difficulty: latestRoadmap.difficulty,
            experienceLevel: latestRoadmap.experienceLevel,
            ...computeRoadmapProgress(latestRoadmap.phases, latestRoadmap.checkedActions),
            createdAt: latestRoadmap.createdAt,
            updatedAt: latestRoadmap.updatedAt,
          }
        : null;

      return {
        profile: toPublicUser(user),
        resumes: {
          totalCount: resumeCount,
          latest: latestResume
            ? {
                id: latestResume.id,
                targetRole: latestResume.targetRole,
                pdfFilename: latestResume.pdfFilename,
                pdfPageCount: latestResume.pdfPageCount,
                pdfCharacterCount: latestResume.pdfCharacterCount,
                overallScore:
                  typeof latestResumeFeedback?.overallScore === 'number'
                    ? latestResumeFeedback.overallScore
                    : null,
                impactScore:
                  typeof latestResumeFeedback?.impactScore === 'number'
                    ? latestResumeFeedback.impactScore
                    : null,
                grammarRating:
                  typeof latestResumeFeedback?.grammarRating === 'string'
                    ? latestResumeFeedback.grammarRating
                    : null,
                createdAt: latestResume.createdAt,
                updatedAt: latestResume.updatedAt,
              }
            : null,
        },
        roadmap: {
          totalCount: roadmapCount,
          latest: roadmapSummary,
        },
        interviews: {
          totalSessions: totalInterviews,
          activeSessions: activeInterviews,
          completedSessions: Math.max(0, totalInterviews - activeInterviews),
          practiceRuns: user.practiceRuns,
          latest: latestInterview,
        },
      };
    },
  };
}
