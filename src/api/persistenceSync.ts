import { ApiClientError, apiClient } from './client.ts';
import type {
  CareerPredictionResponse,
  DashboardSummaryData,
  InterviewMessage,
  NlpOutput,
  PdfExtractionResponse,
  PersistedCareerRoadmap,
  PersistedInterviewSession,
  PersistedResumeAnalysis,
  ProfileUpdateRequest,
  ResumeFeedback,
  SaveResumeAnalysisRequest,
  User,
} from '../types.ts';

export type PersistenceClient = Pick<
  typeof apiClient,
  | 'getProfile'
  | 'updateProfile'
  | 'getDashboard'
  | 'listResumes'
  | 'saveResume'
  | 'getResume'
  | 'deleteResume'
  | 'listRoadmaps'
  | 'createRoadmap'
  | 'getRoadmap'
  | 'updateRoadmap'
  | 'deleteRoadmap'
  | 'listInterviews'
  | 'createInterview'
  | 'getInterview'
  | 'updateInterview'
>;

export function isUnauthorizedError(err: unknown): boolean {
  return err instanceof ApiClientError && err.status === 401;
}

export function formatPersistenceError(err: unknown, fallback: string): string {
  if (err instanceof ApiClientError && err.message) {
    return err.message;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}

export async function hydrateDashboardAndProfile(
  client: Pick<PersistenceClient, 'getDashboard' | 'getProfile'> = apiClient,
  signal?: AbortSignal
): Promise<{ profile: User; dashboard: DashboardSummaryData }> {
  const [profile, dashboard] = await Promise.all([
    client.getProfile(signal),
    client.getDashboard(signal),
  ]);
  return { profile, dashboard };
}

export async function persistProfilePatch(
  patch: ProfileUpdateRequest,
  client: Pick<PersistenceClient, 'updateProfile'> = apiClient,
  signal?: AbortSignal
): Promise<{ ok: boolean; profile?: User; unauthorized?: boolean; errorMessage?: string }> {
  try {
    const profile = await client.updateProfile(patch, signal);
    return { ok: true, profile };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw err;
    }
    if (isUnauthorizedError(err)) {
      return { ok: false, unauthorized: true, errorMessage: err.message };
    }
    return {
      ok: false,
      errorMessage: formatPersistenceError(err, 'Could not save profile changes.'),
    };
  }
}

export function buildResumeSavePayload(input: {
  targetRole: string;
  resumeText: string;
  uploadedPdf: PdfExtractionResponse | null;
  feedback: ResumeFeedback | null;
  nlpResult: NlpOutput | null;
  careerPrediction: CareerPredictionResponse | null;
}): SaveResumeAnalysisRequest | null {
  const trimmedText = input.resumeText.trim();
  const trimmedRole = input.targetRole.trim() || 'Software Engineer';
  if (!trimmedText) return null;

  // Do not create misleading saved records when no analysis output exists.
  if (!input.feedback && !input.nlpResult && !input.careerPrediction) {
    return null;
  }

  return {
    targetRole: trimmedRole,
    resumeText: trimmedText,
    pdfFilename: input.uploadedPdf ? input.uploadedPdf.filename : null,
    pdfPageCount: input.uploadedPdf ? input.uploadedPdf.page_count : null,
    pdfCharacterCount: input.uploadedPdf ? input.uploadedPdf.character_count : null,
    feedback: input.feedback ?? null,
    nlpResult: input.nlpResult ?? null,
    careerPrediction: input.careerPrediction ?? null,
  };
}

export function buildResumeSaveSignature(payload: SaveResumeAnalysisRequest): string {
  return JSON.stringify({
    targetRole: payload.targetRole.trim().toLowerCase(),
    resumeText: payload.resumeText.trim(),
    pdfFilename: payload.pdfFilename ?? null,
    pdfPageCount: payload.pdfPageCount ?? null,
    pdfCharacterCount: payload.pdfCharacterCount ?? null,
    feedback: payload.feedback ?? null,
    nlpResult: payload.nlpResult ?? null,
    careerPrediction: payload.careerPrediction ?? null,
  });
}

export async function saveResumeAnalysisIfChanged(
  payload: SaveResumeAnalysisRequest,
  lastSavedSignature: string | null,
  client: Pick<PersistenceClient, 'saveResume'> = apiClient
): Promise<{
  ok: boolean;
  skipped?: boolean;
  deduplicated?: boolean;
  signature: string;
  analysis?: PersistedResumeAnalysis;
  unauthorized?: boolean;
  errorMessage?: string;
}> {
  const signature = buildResumeSaveSignature(payload);
  if (lastSavedSignature === signature) {
    return {
      ok: true,
      skipped: true,
      deduplicated: true,
      signature,
    };
  }

  try {
    const res = await client.saveResume(payload);
    return {
      ok: true,
      skipped: false,
      deduplicated: res.deduplicated,
      signature,
      analysis: res.analysis,
    };
  } catch (err) {
    if (isUnauthorizedError(err)) {
      return {
        ok: false,
        signature,
        unauthorized: true,
        errorMessage: formatPersistenceError(err, 'Session expired.'),
      };
    }
    return {
      ok: false,
      signature,
      errorMessage: formatPersistenceError(err, 'Unable to save resume analysis.'),
    };
  }
}

export async function persistRoadmapCheckedActions(
  roadmapId: string,
  checkedActions: Record<string, boolean>,
  client: Pick<PersistenceClient, 'updateRoadmap'> = apiClient
): Promise<{
  ok: boolean;
  roadmap?: PersistedCareerRoadmap;
  unauthorized?: boolean;
  errorMessage?: string;
}> {
  try {
    const roadmap = await client.updateRoadmap(roadmapId, { checkedActions });
    return { ok: true, roadmap };
  } catch (err) {
    if (isUnauthorizedError(err)) {
      return {
        ok: false,
        unauthorized: true,
        errorMessage: formatPersistenceError(err, 'Session expired.'),
      };
    }
    return {
      ok: false,
      errorMessage: formatPersistenceError(err, 'Unable to save roadmap checklist progress.'),
    };
  }
}

export async function syncInterviewSessionUpdate(
  sessionId: string,
  update: {
    role?: string;
    currentQuestionIdx?: number;
    sessionActive?: boolean;
    messages?: InterviewMessage[];
  },
  client: Pick<PersistenceClient, 'updateInterview'> = apiClient
): Promise<{
  ok: boolean;
  session?: PersistedInterviewSession;
  unauthorized?: boolean;
  errorMessage?: string;
}> {
  try {
    const session = await client.updateInterview(sessionId, update);
    return { ok: true, session };
  } catch (err) {
    if (isUnauthorizedError(err)) {
      return {
        ok: false,
        unauthorized: true,
        errorMessage: formatPersistenceError(err, 'Session expired.'),
      };
    }
    return {
      ok: false,
      errorMessage: formatPersistenceError(err, 'Unable to save interview session.'),
    };
  }
}
