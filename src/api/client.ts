/**
 * Centralized same-origin API client for Express backend endpoints.
 * Uses relative `/api/...` paths without hardcoded hostnames.
 */

import type {
  AiHealthResponse,
  AuthLoginRequest,
  AuthLogoutResponse,
  AuthRegisterRequest,
  AuthUserResponse,
  BackendAuthUser,
  CareerPredictionRequest,
  CareerPredictionResponse,
  DashboardSummaryData,
  ForgotPasswordRequest,
  ForgotPasswordResponse,
  GenerateRoadmapRequest,
  GenerateRoadmapResponse,
  JobRecord,
  JobsListResponse,
  JobsMatchRequest,
  JobsMatchResponse,
  JobsQueryParams,
  NlpInput,
  NlpOutput,
  NormalizeSkillsRequest,
  NormalizeSkillsResponse,
  PaginatedResponse,
  PdfExtractionResponse,
  PersistedCareerRoadmap,
  PersistedInterviewListItem,
  PersistedInterviewSession,
  PersistedResumeAnalysis,
  PersistedResumeListItem,
  ProfileResponse,
  ProfileUpdateRequest,
  ResetPasswordRequest,
  ResetPasswordResponse,
  SaveCareerRoadmapRequest,
  SaveInterviewSessionRequest,
  SaveResumeAnalysisRequest,
  SkillMatchOutput,
  SkillMatchRequest,
  UpdateCareerRoadmapRequest,
  UpdateInterviewSessionRequest,
  User,
} from '../types.ts';

export type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export class ApiClientError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(message: string, options: { status: number; code: string; details?: unknown }) {
    super(message);
    this.name = 'ApiClientError';
    this.status = options.status;
    this.code = options.code;
    this.details = options.details;
  }
}

export function buildJobsQueryString(params: JobsQueryParams = {}): string {
  const search = new URLSearchParams();
  if (params.category) search.set('category', params.category);
  if (params.experience_level) search.set('experience_level', params.experience_level);
  if (params.skill) search.set('skill', params.skill);
  if (params.location) search.set('location', params.location);
  if (params.q) search.set('q', params.q);
  if (params.limit !== undefined) search.set('limit', String(params.limit));
  if (params.offset !== undefined) search.set('offset', String(params.offset));
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

export function mergeUniqueJobs(existing: JobRecord[], incoming: JobRecord[]): JobRecord[] {
  const seen = new Set(existing.map((job) => job.job_id));
  const merged = [...existing];
  for (const job of incoming) {
    if (!seen.has(job.job_id)) {
      seen.add(job.job_id);
      merged.push(job);
    }
  }
  return merged;
}

export function mapBackendUser(raw: BackendAuthUser): User {
  return {
    id: raw.id,
    name: raw.name,
    email: raw.email,
    ...(raw.avatarUrl !== undefined ? { avatarUrl: raw.avatarUrl } : {}),
    targetRole: raw.targetRole || 'Software Engineer',
    experienceLevel: raw.experienceLevel || 'Beginner',
    skills: Array.isArray(raw.skills) ? [...raw.skills] : [],
    learningGoals: Array.isArray(raw.learningGoals) ? [...raw.learningGoals] : [],
    completedGoalsCount: typeof raw.completedGoalsCount === 'number' ? raw.completedGoalsCount : 0,
    practiceRuns: typeof raw.practiceRuns === 'number' ? raw.practiceRuns : 0,
    createdAt: raw.createdAt,
    ...(raw.updatedAt ? { updatedAt: raw.updatedAt } : {}),
  };
}

function buildPaginationQueryString(params: { limit?: number; offset?: number } = {}): string {
  const search = new URLSearchParams();
  if (params.limit !== undefined) search.set('limit', String(params.limit));
  if (params.offset !== undefined) search.set('offset', String(params.offset));
  const qs = search.toString();
  return qs ? `?${qs}` : '';
}

async function requestJson<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    signal?: AbortSignal;
    fetchFn?: FetchFn;
  } = {}
): Promise<T> {
  const fetchImpl = options.fetchFn ?? fetch;
  const method = options.method ?? 'GET';
  const hasJsonBody =
    (method === 'POST' || method === 'PATCH') && options.body !== undefined;

  let response: Response;
  try {
    response = await fetchImpl(path, {
      method,
      credentials: 'include',
      signal: options.signal,
      headers: {
        Accept: 'application/json',
        ...(hasJsonBody ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(hasJsonBody ? { body: JSON.stringify(options.body) } : {}),
    });
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw err;
    }
    throw new ApiClientError(
      'Unable to reach the server. Please verify the backend is running and try again.',
      { status: 0, code: 'NETWORK_ERROR' }
    );
  }

  const text = await response.text();
  let payload: any = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      throw new ApiClientError(
        `Server returned an unexpected non-JSON response (HTTP ${response.status}).`,
        { status: response.status, code: 'INVALID_RESPONSE' }
      );
    }
  }

  if (!response.ok) {
    const serverMessage =
      payload && typeof payload.message === 'string'
        ? payload.message
        : payload && typeof payload.detail === 'string'
        ? payload.detail
        : `Request failed with HTTP ${response.status}.`;
    const serverCode =
      payload && typeof payload.code === 'string' ? payload.code : `HTTP_${response.status}`;
    throw new ApiClientError(serverMessage, {
      status: response.status,
      code: serverCode,
      details: payload?.details,
    });
  }

  return payload as T;
}

export function createFrontendApiClient(fetchFn?: FetchFn) {
  return {
    async register(payload: AuthRegisterRequest, signal?: AbortSignal): Promise<User> {
      const data = await requestJson<AuthUserResponse>('/api/auth/register', {
        method: 'POST',
        body: payload,
        signal,
        fetchFn,
      });
      if (!data?.user) {
        throw new ApiClientError('Server returned an unexpected registration response.', {
          status: 500,
          code: 'INVALID_RESPONSE',
        });
      }
      return mapBackendUser(data.user);
    },

    async login(payload: AuthLoginRequest, signal?: AbortSignal): Promise<User> {
      const data = await requestJson<AuthUserResponse>('/api/auth/login', {
        method: 'POST',
        body: payload,
        signal,
        fetchFn,
      });
      if (!data?.user) {
        throw new ApiClientError('Server returned an unexpected login response.', {
          status: 500,
          code: 'INVALID_RESPONSE',
        });
      }
      return mapBackendUser(data.user);
    },

    async logout(signal?: AbortSignal): Promise<AuthLogoutResponse> {
      return requestJson<AuthLogoutResponse>('/api/auth/logout', {
        method: 'POST',
        signal,
        fetchFn,
      });
    },

    async forgotPassword(
      payload: ForgotPasswordRequest,
      signal?: AbortSignal
    ): Promise<ForgotPasswordResponse> {
      return requestJson<ForgotPasswordResponse>('/api/auth/forgot-password', {
        method: 'POST',
        body: payload,
        signal,
        fetchFn,
      });
    },

    async resetPassword(
      payload: ResetPasswordRequest,
      signal?: AbortSignal
    ): Promise<ResetPasswordResponse> {
      return requestJson<ResetPasswordResponse>('/api/auth/reset-password', {
        method: 'POST',
        body: payload,
        signal,
        fetchFn,
      });
    },

    async getCurrentUser(signal?: AbortSignal): Promise<User> {
      const data = await requestJson<AuthUserResponse>('/api/auth/me', {
        method: 'GET',
        signal,
        fetchFn,
      });
      if (!data?.user) {
        throw new ApiClientError('Server returned an unexpected session response.', {
          status: 500,
          code: 'INVALID_RESPONSE',
        });
      }
      return mapBackendUser(data.user);
    },

    async getProfile(signal?: AbortSignal): Promise<User> {
      const data = await requestJson<ProfileResponse>('/api/profile', {
        method: 'GET',
        signal,
        fetchFn,
      });
      if (!data?.profile) {
        throw new ApiClientError('Server returned an unexpected profile response.', {
          status: 500,
          code: 'INVALID_RESPONSE',
        });
      }
      return mapBackendUser(data.profile);
    },

    async updateProfile(payload: ProfileUpdateRequest, signal?: AbortSignal): Promise<User> {
      const data = await requestJson<ProfileResponse>('/api/profile', {
        method: 'PATCH',
        body: payload,
        signal,
        fetchFn,
      });
      if (!data?.profile) {
        throw new ApiClientError('Server returned an unexpected profile update response.', {
          status: 500,
          code: 'INVALID_RESPONSE',
        });
      }
      return mapBackendUser(data.profile);
    },

    async getDashboard(signal?: AbortSignal): Promise<DashboardSummaryData> {
      const data = await requestJson<{ success: boolean; dashboard: DashboardSummaryData }>(
        '/api/dashboard',
        {
          method: 'GET',
          signal,
          fetchFn,
        }
      );
      if (!data?.dashboard) {
        throw new ApiClientError('Server returned an unexpected dashboard response.', {
          status: 500,
          code: 'INVALID_RESPONSE',
        });
      }
      return data.dashboard;
    },

    listResumes(
      params: { limit?: number; offset?: number } = {},
      signal?: AbortSignal
    ): Promise<PaginatedResponse<PersistedResumeListItem>> {
      const qs = buildPaginationQueryString(params);
      return requestJson<PaginatedResponse<PersistedResumeListItem>>(`/api/resumes${qs}`, {
        method: 'GET',
        signal,
        fetchFn,
      });
    },

    async saveResume(
      payload: SaveResumeAnalysisRequest,
      signal?: AbortSignal
    ): Promise<{ analysis: PersistedResumeAnalysis; deduplicated: boolean }> {
      const data = await requestJson<{
        success: boolean;
        deduplicated?: boolean;
        analysis: PersistedResumeAnalysis;
      }>('/api/resumes', {
        method: 'POST',
        body: payload,
        signal,
        fetchFn,
      });
      if (!data?.analysis) {
        throw new ApiClientError('Server returned an unexpected resume save response.', {
          status: 500,
          code: 'INVALID_RESPONSE',
        });
      }
      return {
        analysis: data.analysis,
        deduplicated: Boolean(data.deduplicated),
      };
    },

    async getResume(id: string, signal?: AbortSignal): Promise<PersistedResumeAnalysis> {
      const data = await requestJson<{ success: boolean; analysis: PersistedResumeAnalysis }>(
        `/api/resumes/${encodeURIComponent(id)}`,
        {
          method: 'GET',
          signal,
          fetchFn,
        }
      );
      if (!data?.analysis) {
        throw new ApiClientError('Server returned an unexpected resume response.', {
          status: 500,
          code: 'INVALID_RESPONSE',
        });
      }
      return data.analysis;
    },

    deleteResume(id: string, signal?: AbortSignal): Promise<{ success: boolean; deletedId: string }> {
      return requestJson<{ success: boolean; deletedId: string }>(
        `/api/resumes/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
          signal,
          fetchFn,
        }
      );
    },

    listRoadmaps(
      params: { limit?: number; offset?: number } = {},
      signal?: AbortSignal
    ): Promise<PaginatedResponse<PersistedCareerRoadmap>> {
      const qs = buildPaginationQueryString(params);
      return requestJson<PaginatedResponse<PersistedCareerRoadmap>>(`/api/roadmaps${qs}`, {
        method: 'GET',
        signal,
        fetchFn,
      });
    },

    async createRoadmap(
      payload: SaveCareerRoadmapRequest,
      signal?: AbortSignal
    ): Promise<PersistedCareerRoadmap> {
      const data = await requestJson<{ success: boolean; roadmap: PersistedCareerRoadmap }>(
        '/api/roadmaps',
        {
          method: 'POST',
          body: payload,
          signal,
          fetchFn,
        }
      );
      if (!data?.roadmap) {
        throw new ApiClientError('Server returned an unexpected roadmap save response.', {
          status: 500,
          code: 'INVALID_RESPONSE',
        });
      }
      return data.roadmap;
    },

    async getRoadmap(id: string, signal?: AbortSignal): Promise<PersistedCareerRoadmap> {
      const data = await requestJson<{ success: boolean; roadmap: PersistedCareerRoadmap }>(
        `/api/roadmaps/${encodeURIComponent(id)}`,
        {
          method: 'GET',
          signal,
          fetchFn,
        }
      );
      if (!data?.roadmap) {
        throw new ApiClientError('Server returned an unexpected roadmap response.', {
          status: 500,
          code: 'INVALID_RESPONSE',
        });
      }
      return data.roadmap;
    },

    async updateRoadmap(
      id: string,
      payload: UpdateCareerRoadmapRequest,
      signal?: AbortSignal
    ): Promise<PersistedCareerRoadmap> {
      const data = await requestJson<{ success: boolean; roadmap: PersistedCareerRoadmap }>(
        `/api/roadmaps/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          body: payload,
          signal,
          fetchFn,
        }
      );
      if (!data?.roadmap) {
        throw new ApiClientError('Server returned an unexpected roadmap update response.', {
          status: 500,
          code: 'INVALID_RESPONSE',
        });
      }
      return data.roadmap;
    },

    deleteRoadmap(id: string, signal?: AbortSignal): Promise<{ success: boolean; deletedId: string }> {
      return requestJson<{ success: boolean; deletedId: string }>(
        `/api/roadmaps/${encodeURIComponent(id)}`,
        {
          method: 'DELETE',
          signal,
          fetchFn,
        }
      );
    },

    listInterviews(
      params: { limit?: number; offset?: number } = {},
      signal?: AbortSignal
    ): Promise<PaginatedResponse<PersistedInterviewListItem>> {
      const qs = buildPaginationQueryString(params);
      return requestJson<PaginatedResponse<PersistedInterviewListItem>>(`/api/interviews${qs}`, {
        method: 'GET',
        signal,
        fetchFn,
      });
    },

    async createInterview(
      payload: SaveInterviewSessionRequest,
      signal?: AbortSignal
    ): Promise<PersistedInterviewSession> {
      const data = await requestJson<{ success: boolean; session: PersistedInterviewSession }>(
        '/api/interviews',
        {
          method: 'POST',
          body: payload,
          signal,
          fetchFn,
        }
      );
      if (!data?.session) {
        throw new ApiClientError('Server returned an unexpected interview save response.', {
          status: 500,
          code: 'INVALID_RESPONSE',
        });
      }
      return data.session;
    },

    async getInterview(id: string, signal?: AbortSignal): Promise<PersistedInterviewSession> {
      const data = await requestJson<{ success: boolean; session: PersistedInterviewSession }>(
        `/api/interviews/${encodeURIComponent(id)}`,
        {
          method: 'GET',
          signal,
          fetchFn,
        }
      );
      if (!data?.session) {
        throw new ApiClientError('Server returned an unexpected interview response.', {
          status: 500,
          code: 'INVALID_RESPONSE',
        });
      }
      return data.session;
    },

    async updateInterview(
      id: string,
      payload: UpdateInterviewSessionRequest,
      signal?: AbortSignal
    ): Promise<PersistedInterviewSession> {
      const data = await requestJson<{ success: boolean; session: PersistedInterviewSession }>(
        `/api/interviews/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          body: payload,
          signal,
          fetchFn,
        }
      );
      if (!data?.session) {
        throw new ApiClientError('Server returned an unexpected interview update response.', {
          status: 500,
          code: 'INVALID_RESPONSE',
        });
      }
      return data.session;
    },

    getAiHealth(signal?: AbortSignal): Promise<AiHealthResponse> {
      return requestJson<AiHealthResponse>('/api/ai/health', { method: 'GET', signal, fetchFn });
    },

    getJobs(params: JobsQueryParams = {}, signal?: AbortSignal): Promise<JobsListResponse> {
      const qs = buildJobsQueryString(params);
      return requestJson<JobsListResponse>(`/api/jobs${qs}`, { method: 'GET', signal, fetchFn });
    },

    extractSkills(payload: NlpInput, signal?: AbortSignal): Promise<NlpOutput> {
      return requestJson<NlpOutput>('/api/ai/nlp/extract-skills', {
        method: 'POST',
        body: payload,
        signal,
        fetchFn,
      });
    },

    normalizeSkills(
      payload: NormalizeSkillsRequest,
      signal?: AbortSignal
    ): Promise<NormalizeSkillsResponse> {
      return requestJson<NormalizeSkillsResponse>('/api/ai/nlp/normalize-skills', {
        method: 'POST',
        body: payload,
        signal,
        fetchFn,
      });
    },

    matchSkills(
      payload: SkillMatchRequest,
      options: { includeUnmapped?: boolean; signal?: AbortSignal } = {}
    ): Promise<SkillMatchOutput> {
      const qs = options.includeUnmapped !== undefined ? `?include_unmapped=${options.includeUnmapped}` : '';
      return requestJson<SkillMatchOutput>(`/api/ai/nlp/match-skills${qs}`, {
        method: 'POST',
        body: payload,
        signal: options.signal,
        fetchFn,
      });
    },

    predictCareer(
      payload: CareerPredictionRequest,
      options: { modelType?: 'svm' | 'traditional' | 'naive_bayes' | 'bilstm'; signal?: AbortSignal } = {}
    ): Promise<CareerPredictionResponse> {
      const qs = options.modelType ? `?model_type=${encodeURIComponent(options.modelType)}` : '';
      return requestJson<CareerPredictionResponse>(`/api/ai/career/predict${qs}`, {
        method: 'POST',
        body: payload,
        signal: options.signal,
        fetchFn,
      });
    },

    matchJobs(payload: JobsMatchRequest, signal?: AbortSignal): Promise<JobsMatchResponse> {
      return requestJson<JobsMatchResponse>('/api/jobs/match', {
        method: 'POST',
        body: payload,
        signal,
        fetchFn,
      });
    },

    generateRoadmap(
      payload: GenerateRoadmapRequest,
      signal?: AbortSignal
    ): Promise<GenerateRoadmapResponse> {
      return requestJson<GenerateRoadmapResponse>('/api/ai/roadmap', {
        method: 'POST',
        body: payload,
        signal,
        fetchFn,
      });
    },

    async extractResumePdf(
      file: Blob,
      options: { filename?: string; signal?: AbortSignal } = {}
    ): Promise<PdfExtractionResponse> {
      const fetchImpl = fetchFn ?? fetch;
      const formData = new FormData();
      const resolvedName =
        options.filename ??
        (typeof File !== 'undefined' && file instanceof File && file.name ? file.name : 'resume.pdf');
      formData.append('file', file, resolvedName);

      let response: Response;
      try {
        response = await fetchImpl('/api/ai/resume/extract-pdf', {
          method: 'POST',
          credentials: 'include',
          signal: options.signal,
          headers: {
            Accept: 'application/json',
          },
          body: formData,
        });
      } catch (err: any) {
        if (err?.name === 'AbortError') {
          throw err;
        }
        throw new ApiClientError(
          'Unable to reach the server. Please verify the backend is running and try again.',
          { status: 0, code: 'NETWORK_ERROR' }
        );
      }

      const text = await response.text();
      let payload: any = null;
      if (text) {
        try {
          payload = JSON.parse(text);
        } catch {
          if (response.status === 413) {
            throw new ApiClientError(
              'PDF file exceeds the server upload size limit (4 MB on hosted deployments).',
              { status: 413, code: 'PDF_TOO_LARGE' }
            );
          }
          throw new ApiClientError(
            `Server returned an unexpected non-JSON response (HTTP ${response.status}).`,
            { status: response.status, code: 'INVALID_RESPONSE' }
          );
        }
      } else if (response.status === 413) {
        throw new ApiClientError(
          'PDF file exceeds the server upload size limit (4 MB on hosted deployments).',
          { status: 413, code: 'PDF_TOO_LARGE' }
        );
      }

      if (!response.ok) {
        const serverMessage =
          payload && typeof payload.message === 'string'
            ? payload.message
            : payload && typeof payload.detail === 'string'
            ? payload.detail
            : `PDF upload failed with HTTP ${response.status}.`;
        const serverCode =
          payload && typeof payload.code === 'string' ? payload.code : `HTTP_${response.status}`;
        throw new ApiClientError(serverMessage, {
          status: response.status,
          code: serverCode,
          details: payload?.details,
        });
      }

      return payload as PdfExtractionResponse;
    },
  };
}

export const apiClient = createFrontendApiClient();
