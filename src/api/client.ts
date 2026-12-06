/**
 * Centralized same-origin API client for Express backend endpoints.
 * Uses relative `/api/...` paths without hardcoded hostnames.
 */

import type {
  AiHealthResponse,
  CareerPredictionRequest,
  CareerPredictionResponse,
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
  PdfExtractionResponse,
  SkillMatchOutput,
  SkillMatchRequest,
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

async function requestJson<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST';
    body?: unknown;
    signal?: AbortSignal;
    fetchFn?: FetchFn;
  } = {}
): Promise<T> {
  const fetchImpl = options.fetchFn ?? fetch;
  const method = options.method ?? 'GET';

  let response: Response;
  try {
    response = await fetchImpl(path, {
      method,
      signal: options.signal,
      headers: {
        Accept: 'application/json',
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(method === 'POST' && options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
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
