/**
 * Server-to-server HTTP client for the Python FastAPI AI service.
 * Keeps FastAPI URLs, timeouts, and error sanitization centralized on the backend.
 */

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export interface AiClientConfig {
  baseUrl?: string;
  timeoutMs?: number;
  apiKey?: string;
  fetchImpl?: FetchLike;
}

export interface AiClientSuccess<T = unknown> {
  ok: true;
  status: number;
  data: T;
  headers: Record<string, string>;
}

export interface AiClientFailure {
  ok: false;
  status: number;
  code:
    | 'AI_SERVICE_UNAVAILABLE'
    | 'AI_SERVICE_TIMEOUT'
    | 'AI_SERVICE_BAD_GATEWAY'
    | 'AI_SERVICE_ERROR'
    | 'AI_VALIDATION_ERROR'
    | 'AI_PAYLOAD_TOO_LARGE'
    | 'AI_BAD_REQUEST';
  message: string;
  details?: unknown;
}

export type AiClientResult<T = unknown> = AiClientSuccess<T> | AiClientFailure;

export const DEFAULT_AI_SERVICE_URL = 'http://127.0.0.1:8000';
export const DEFAULT_AI_SERVICE_TIMEOUT_MS = 15000;
export const DEFAULT_MAX_PDF_BYTES = 5 * 1024 * 1024;
export const VERCEL_MAX_PDF_BYTES = 4 * 1024 * 1024;

export function isVercelRuntime(): boolean {
  const flag = process.env.VERCEL?.trim().toLowerCase();
  return flag === '1' || flag === 'true';
}

export function isProductionRuntime(): boolean {
  return isVercelRuntime() || process.env.NODE_ENV?.trim().toLowerCase() === 'production';
}

export function resolveMaxPdfBytes(override?: number): number {
  const onVercel = isVercelRuntime();
  const platformDefault = onVercel ? VERCEL_MAX_PDF_BYTES : DEFAULT_MAX_PDF_BYTES;

  let resolved = platformDefault;
  if (typeof override === 'number' && Number.isFinite(override) && override >= 1024) {
    resolved = Math.trunc(override);
  } else {
    const envRaw = process.env.ROLESPRING_MAX_PDF_BYTES;
    if (envRaw) {
      const parsed = Number(envRaw);
      if (Number.isFinite(parsed) && parsed >= 1024) {
        resolved = Math.trunc(parsed);
      }
    }
  }

  // Vercel Serverless Functions cap request payloads at 4.5 MB total; keep headroom for multipart boundaries.
  return onVercel ? Math.min(resolved, VERCEL_MAX_PDF_BYTES) : resolved;
}

const FORWARDED_RESPONSE_HEADERS = [
  'x-unmapped-candidate-skills',
  'x-unmapped-required-skills',
] as const;

const SENSITIVE_TEXT_PATTERN =
  /(?:traceback \(most recent call last\)|file "[^"]+"|[a-z]:\\[^\s]+|\/(?:usr|var|home|app|opt|tmp)\/[^\s]+|\.py", line \d+)/i;

function resolveBaseUrl(override?: string): string {
  if (override !== undefined) {
    const trimmed = override.trim();
    return (trimmed || DEFAULT_AI_SERVICE_URL).replace(/\/+$/, '');
  }
  const envUrl = process.env.AI_SERVICE_URL?.trim();
  if (envUrl) {
    return envUrl.replace(/\/+$/, '');
  }
  // Never fall back to localhost in production/Vercel deployments.
  if (isProductionRuntime()) {
    return '';
  }
  return DEFAULT_AI_SERVICE_URL;
}

function resolveApiKey(override?: string): string | undefined {
  const candidate = (override ?? process.env.AI_SERVICE_API_KEY ?? '').trim();
  return candidate || undefined;
}

function resolveTimeoutMs(override?: number): number {
  if (typeof override === 'number' && Number.isFinite(override) && override > 0) {
    return override;
  }
  const envRaw = process.env.AI_SERVICE_TIMEOUT_MS;
  if (envRaw) {
    const parsed = Number(envRaw);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return DEFAULT_AI_SERVICE_TIMEOUT_MS;
}

function sanitizeValue(value: unknown): unknown {
  if (typeof value === 'string') {
    if (SENSITIVE_TEXT_PATTERN.test(value) || value.includes('\n')) {
      return 'Invalid or rejected request payload.';
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(sanitizeValue);
  }
  if (value && typeof value === 'object') {
    const clean: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (key === 'traceback' || key === 'stack') continue;
      clean[key] = sanitizeValue(val);
    }
    return clean;
  }
  return value;
}

function buildQueryString(query?: Record<string, string | number | boolean | undefined>): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== null && value !== '') {
      params.set(key, String(value));
    }
  }
  const serialized = params.toString();
  return serialized ? `?${serialized}` : '';
}

function extractForwardedHeaders(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {};
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    const val = headers.get(name);
    if (val !== null) {
      result[name] = val;
    }
  }
  return result;
}

export interface AiClient {
  readonly baseUrl: string;
  readonly isConfigured: boolean;
  readonly timeoutMs: number;
  request<T = unknown>(options: {
    method: 'GET' | 'POST';
    path: string;
    query?: Record<string, string | number | boolean | undefined>;
    body?: unknown;
    timeoutMs?: number;
  }): Promise<AiClientResult<T>>;
  health(): Promise<AiClientResult>;
  extractSkills(payload: unknown): Promise<AiClientResult>;
  normalizeSkills(payload: unknown): Promise<AiClientResult>;
  matchSkills(
    payload: unknown,
    query?: { include_unmapped?: boolean }
  ): Promise<AiClientResult>;
  predictCareer(
    payload: unknown,
    query?: { model_type?: string }
  ): Promise<AiClientResult>;
  listJobs(query?: {
    category?: string;
    experience_level?: string;
    skill?: string;
    location?: string;
    q?: string;
    limit?: number | string;
    offset?: number | string;
  }): Promise<AiClientResult>;
  matchJobs(payload: unknown): Promise<AiClientResult>;
  extractResumePdf(input: {
    buffer: Buffer;
    filename?: string;
    timeoutMs?: number;
  }): Promise<AiClientResult>;
}

export function createAiClient(config: AiClientConfig = {}): AiClient {
  const baseUrl = resolveBaseUrl(config.baseUrl);
  const isConfigured = Boolean(baseUrl);
  const apiKey = resolveApiKey(config.apiKey);
  const defaultTimeoutMs = resolveTimeoutMs(config.timeoutMs);
  const fetchImpl: FetchLike = config.fetchImpl ?? fetch;

  async function parseResponse<T>(response: Response): Promise<AiClientResult<T>> {
    const rawText = await response.text();
    let parsed: any = null;
    if (rawText) {
      try {
        parsed = JSON.parse(rawText);
      } catch {
        return {
          ok: false,
          status: 502,
          code: 'AI_SERVICE_BAD_GATEWAY',
          message: 'AI service returned an invalid non-JSON response.',
        };
      }
    }

    if (response.ok) {
      return {
        ok: true,
        status: response.status,
        data: parsed as T,
        headers: extractForwardedHeaders(response.headers),
      };
    }

    // Handle FastAPI non-2xx responses without leaking tracebacks or host paths.
    if (response.status === 503) {
      return {
        ok: false,
        status: 503,
        code: 'AI_SERVICE_UNAVAILABLE',
        message: 'AI service resource is currently unavailable.',
      };
    }

    if (response.status >= 500) {
      return {
        ok: false,
        status: 502,
        code: 'AI_SERVICE_ERROR',
        message: 'AI service encountered an internal error.',
      };
    }

    if (response.status === 413) {
      const sanitizedDetail =
        parsed && typeof parsed === 'object' && parsed.detail !== undefined
          ? sanitizeValue(parsed.detail)
          : undefined;
      return {
        ok: false,
        status: 413,
        code: 'AI_PAYLOAD_TOO_LARGE',
        message:
          typeof sanitizedDetail === 'string' && sanitizedDetail
            ? sanitizedDetail
            : 'Uploaded PDF exceeds the maximum allowed size.',
      };
    }

    if (response.status === 422) {
      const sanitizedDetails =
        parsed && typeof parsed === 'object'
          ? {
              ...(typeof parsed.error_code === 'string' ? { error_code: parsed.error_code } : {}),
              ...(typeof parsed.schema === 'string' ? { schema: parsed.schema } : {}),
              ...(typeof parsed.location === 'string' ? { location: parsed.location } : {}),
              ...(parsed.detail !== undefined ? { detail: sanitizeValue(parsed.detail) } : {}),
            }
          : undefined;

      const isPdfValidation =
        typeof sanitizedDetails?.error_code === 'string' &&
        sanitizedDetails.error_code.startsWith('pdf_') &&
        typeof sanitizedDetails.detail === 'string';

      return {
        ok: false,
        status: 422,
        code: 'AI_VALIDATION_ERROR',
        message: isPdfValidation
          ? (sanitizedDetails!.detail as string)
          : 'Request failed AI service schema or input validation.',
        details: sanitizedDetails,
      };
    }

    return {
      ok: false,
      status: response.status,
      code: 'AI_BAD_REQUEST',
      message: 'AI service rejected the request.',
    };
  }

  async function request<T = unknown>({
    method,
    path,
    query,
    body,
    timeoutMs,
  }: {
    method: 'GET' | 'POST';
    path: string;
    query?: Record<string, string | number | boolean | undefined>;
    body?: unknown;
    timeoutMs?: number;
  }): Promise<AiClientResult<T>> {
    const effectiveTimeout = resolveTimeoutMs(timeoutMs ?? defaultTimeoutMs);
    if (!baseUrl) {
      return {
        ok: false,
        status: 503,
        code: 'AI_SERVICE_UNAVAILABLE',
        message: 'AI_SERVICE_URL is not configured for the deployed environment.',
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), effectiveTimeout);

    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const url = `${baseUrl}${normalizedPath}${buildQueryString(query)}`;

    let response: Response;
    try {
      const init: RequestInit = {
        method,
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
          ...(apiKey ? { 'X-API-Key': apiKey } : {}),
        },
        ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
      };
      response = await fetchImpl(url, init);
    } catch (err: any) {
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
        return {
          ok: false,
          status: 504,
          code: 'AI_SERVICE_TIMEOUT',
          message: 'AI service request timed out.',
        };
      }
      return {
        ok: false,
        status: 503,
        code: 'AI_SERVICE_UNAVAILABLE',
        message: 'AI service is currently unavailable. Please ensure the Python AI service is running.',
      };
    } finally {
      clearTimeout(timer);
    }

    return parseResponse<T>(response);
  }

  async function extractResumePdf(input: {
    buffer: Buffer;
    filename?: string;
    timeoutMs?: number;
  }): Promise<AiClientResult> {
    const effectiveTimeout = resolveTimeoutMs(input.timeoutMs ?? defaultTimeoutMs);
    if (!baseUrl) {
      return {
        ok: false,
        status: 503,
        code: 'AI_SERVICE_UNAVAILABLE',
        message: 'AI_SERVICE_URL is not configured for the deployed environment.',
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), effectiveTimeout);
    const url = `${baseUrl}/resume/extract-pdf`;
    const safeFilename = (input.filename || 'resume.pdf').replace(/[\r\n"]/g, '').trim() || 'resume.pdf';

    const formData = new FormData();
    formData.append(
      'file',
      new Blob([new Uint8Array(input.buffer)], { type: 'application/pdf' }),
      safeFilename
    );

    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Accept: 'application/json',
          ...(apiKey ? { 'X-API-Key': apiKey } : {}),
        },
        body: formData,
      });
    } catch (err: any) {
      if (err?.name === 'AbortError' || err?.name === 'TimeoutError') {
        return {
          ok: false,
          status: 504,
          code: 'AI_SERVICE_TIMEOUT',
          message: 'PDF extraction request timed out.',
        };
      }
      return {
        ok: false,
        status: 503,
        code: 'AI_SERVICE_UNAVAILABLE',
        message: 'AI service is currently unavailable. Please ensure the Python AI service is running.',
      };
    } finally {
      clearTimeout(timer);
    }

    return parseResponse(response);
  }

  return {
    baseUrl,
    isConfigured,
    timeoutMs: defaultTimeoutMs,
    request,
    health: () => request({ method: 'GET', path: '/health', timeoutMs: Math.min(defaultTimeoutMs, 5000) }),
    extractSkills: (payload) => request({ method: 'POST', path: '/nlp/extract-skills', body: payload }),
    normalizeSkills: (payload) => request({ method: 'POST', path: '/nlp/normalize-skills', body: payload }),
    matchSkills: (payload, query) =>
      request({
        method: 'POST',
        path: '/nlp/match-skills',
        query:
          query?.include_unmapped !== undefined
            ? { include_unmapped: query.include_unmapped }
            : undefined,
        body: payload,
      }),
    predictCareer: (payload, query) =>
      request({
        method: 'POST',
        path: '/career/predict',
        query: query?.model_type ? { model_type: query.model_type } : undefined,
        body: payload,
      }),
    listJobs: (query) =>
      request({
        method: 'GET',
        path: '/jobs',
        query,
      }),
    matchJobs: (payload) => request({ method: 'POST', path: '/jobs/match', body: payload }),
    extractResumePdf,
  };
}
