import express, { Router } from 'express';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { resolveMaxPdfBytes } from './aiClient.js';
import type { AiClient, AiClientFailure, AiClientResult } from './aiClient.ts';
import { createRateLimiter, extractClientIp, requireAuth, requireSameOrigin } from './auth.js';

export interface AiRouterOptions {
  maxPdfBytes?: number;
  authMiddleware?: RequestHandler;
  aiRateLimiter?: RequestHandler;
  jobsRateLimiter?: RequestHandler;
}

const MAX_AI_TEXT_LENGTH = 100_000;
const MAX_AI_SKILL_ITEMS = 500;
const MAX_AI_JSON_BYTES = 200_000;

const PDF_MAGIC_SIGNATURE = Buffer.from('%PDF-');

function formatPdfSizeLimit(maxBytes: number): string {
  const mb = maxBytes / (1024 * 1024);
  if (mb >= 1 && Number.isInteger(mb)) {
    return `${mb} MB`;
  }
  if (mb >= 1) {
    return `${mb.toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(maxBytes / 1024))} KB`;
}

function decodeFilenameHeader(rawHeader: string | string[] | undefined): string {
  const raw = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;
  if (!raw) return 'resume.pdf';
  try {
    return decodeURIComponent(raw).trim() || 'resume.pdf';
  } catch {
    return raw.trim() || 'resume.pdf';
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function singleQueryString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}

function parseOptionalBoolean(value: unknown): boolean | undefined {
  const raw = singleQueryString(value)?.trim().toLowerCase();
  if (raw === 'true' || raw === '1') return true;
  if (raw === 'false' || raw === '0') return false;
  return undefined;
}

function sendAiResult(res: Response, result: AiClientResult): Response {
  if (result.ok) {
    for (const [headerName, headerVal] of Object.entries(result.headers)) {
      res.setHeader(headerName, headerVal);
    }
    return res.status(result.status).json(result.data);
  }

  const failure = result as AiClientFailure;
  return res.status(failure.status).json({
    success: false,
    code: failure.code,
    message: failure.message,
    ...(failure.details !== undefined ? { details: failure.details } : {}),
  });
}

function requireJsonObjectBody(req: Request, res: Response): boolean {
  if (!isPlainObject(req.body)) {
    res.status(400).json({
      success: false,
      code: 'INVALID_REQUEST_BODY',
      message: 'Request body must be a JSON object.',
    });
    return false;
  }
  if (Buffer.byteLength(JSON.stringify(req.body) ?? '', 'utf8') > MAX_AI_JSON_BYTES) {
    res.status(413).json({
      success: false,
      code: 'PAYLOAD_TOO_LARGE',
      message: `AI request payload exceeds maximum allowed size (${MAX_AI_JSON_BYTES} bytes).`,
    });
    return false;
  }
  return true;
}

function validateTextFieldLength(
  value: unknown,
  fieldName: string,
  res: Response,
  maxLength = MAX_AI_TEXT_LENGTH
): boolean {
  if (typeof value === 'string' && value.length > maxLength) {
    res.status(413).json({
      success: false,
      code: 'PAYLOAD_TOO_LARGE',
      message: `${fieldName} exceeds maximum allowed length (${maxLength} characters).`,
    });
    return false;
  }
  return true;
}

function validateArrayFieldLength(
  value: unknown,
  fieldName: string,
  res: Response,
  maxItems = MAX_AI_SKILL_ITEMS
): boolean {
  if (Array.isArray(value) && value.length > maxItems) {
    res.status(413).json({
      success: false,
      code: 'PAYLOAD_TOO_LARGE',
      message: `${fieldName} cannot exceed ${maxItems} items.`,
    });
    return false;
  }
  return true;
}

export function createAiRouter(aiClient: AiClient, options: AiRouterOptions = {}): Router {
  const router = express.Router();
  const maxPdfBytes = resolveMaxPdfBytes(options.maxPdfBytes);
  // Allow modest multipart boundary/header overhead when wrapping maxPdfBytes.
  const maxUploadEnvelopeBytes = maxPdfBytes + 256 * 1024;
  const pdfLimitLabel = formatPdfSizeLimit(maxPdfBytes);
  const authMiddleware = options.authMiddleware ?? requireAuth;

  const aiRateLimiter =
    options.aiRateLimiter ??
    createRateLimiter({
      windowMs: 15 * 60 * 1000,
      maxRequests: 60,
      keyPrefix: 'ai_proxy',
      keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${extractClientIp(req)}`),
      message: 'Too many AI service requests. Please wait a moment and try again.',
    });

  const jobsRateLimiter =
    options.jobsRateLimiter ??
    createRateLimiter({
      windowMs: 15 * 60 * 1000,
      maxRequests: 120,
      keyPrefix: 'jobs_read',
      keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${extractClientIp(req)}`),
      message: 'Too many job catalogue requests. Please wait a moment and try again.',
    });

  router.post(
    '/api/ai/resume/extract-pdf',
    requireSameOrigin,
    authMiddleware,
    aiRateLimiter,
    express.raw({
      type: ['multipart/form-data', 'application/pdf', 'application/octet-stream'],
      limit: maxUploadEnvelopeBytes,
    }),
    (err: any, _req: Request, res: Response, next: NextFunction) => {
      if (err?.type === 'entity.too.large') {
        return res.status(413).json({
          success: false,
          code: 'PDF_TOO_LARGE',
          message: `PDF file exceeds the maximum allowed size of ${pdfLimitLabel}.`,
        });
      }
      next(err);
    },
    async (req: Request, res: Response) => {
      if (!Buffer.isBuffer(req.body)) {
        return res.status(415).json({
          success: false,
          code: 'UNSUPPORTED_MEDIA_TYPE',
          message: 'Please upload a PDF file via multipart/form-data or application/pdf.',
        });
      }

      const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
      let pdfBuffer: Buffer | null = null;
      let filename = 'resume.pdf';

      if (contentType.startsWith('multipart/form-data')) {
        try {
          const parsedReq = new globalThis.Request('http://localhost/api/ai/resume/extract-pdf', {
            method: 'POST',
            headers: { 'content-type': String(req.headers['content-type']) },
            body: new Uint8Array(req.body),
          });
          const formData = await parsedReq.formData();
          const entry = formData.get('file');
          if (!entry || typeof entry === 'string') {
            return res.status(400).json({
              success: false,
              code: 'MISSING_PDF_FILE',
              message: "Missing uploaded 'file' field in multipart upload.",
            });
          }

          const maybeName =
            typeof (entry as File).name === 'string' && (entry as File).name.trim()
              ? (entry as File).name.trim()
              : 'resume.pdf';
          filename = maybeName;

          const entryType = (entry.type || '').toLowerCase();
          if (
            entryType &&
            entryType !== 'application/pdf' &&
            entryType !== 'application/x-pdf' &&
            entryType !== 'application/octet-stream'
          ) {
            return res.status(422).json({
              success: false,
              code: 'INVALID_PDF_FILE',
              message: 'Only PDF files (.pdf) are supported.',
            });
          }

          pdfBuffer = Buffer.from(await entry.arrayBuffer());
        } catch {
          return res.status(400).json({
            success: false,
            code: 'INVALID_MULTIPART_BODY',
            message: 'Could not read uploaded PDF form data.',
          });
        }
      } else {
        pdfBuffer = req.body;
        filename = decodeFilenameHeader(req.headers['x-file-name']);
      }

      if (!pdfBuffer || pdfBuffer.length === 0) {
        return res.status(422).json({
          success: false,
          code: 'EMPTY_PDF_FILE',
          message: 'Uploaded PDF file is empty.',
        });
      }

      if (pdfBuffer.length > maxPdfBytes) {
        return res.status(413).json({
          success: false,
          code: 'PDF_TOO_LARGE',
          message: `PDF file exceeds the maximum allowed size of ${pdfLimitLabel}.`,
        });
      }

      // Verify actual PDF magic header rather than relying on filename/MIME alone.
      if (!pdfBuffer.subarray(0, 1024).includes(PDF_MAGIC_SIGNATURE)) {
        return res.status(422).json({
          success: false,
          code: 'INVALID_PDF_FILE',
          message: 'Invalid file content. Please upload a valid PDF document.',
        });
      }

      const result = await aiClient.extractResumePdf({
        buffer: pdfBuffer,
        filename,
      });
      return sendAiResult(res, result);
    }
  );

  router.get('/api/ai/health', async (_req: Request, res: Response) => {
    const result = await aiClient.health();
    return sendAiResult(res, result);
  });

  router.post(
    '/api/ai/nlp/extract-skills',
    requireSameOrigin,
    authMiddleware,
    aiRateLimiter,
    async (req: Request, res: Response) => {
      if (!requireJsonObjectBody(req, res)) return;
      if (!validateTextFieldLength(req.body.text, 'text', res)) return;
      const result = await aiClient.extractSkills(req.body);
      return sendAiResult(res, result);
    }
  );

  router.post(
    '/api/ai/nlp/normalize-skills',
    requireSameOrigin,
    authMiddleware,
    aiRateLimiter,
    async (req: Request, res: Response) => {
      if (!requireJsonObjectBody(req, res)) return;
      if (!validateArrayFieldLength(req.body.skills, 'skills', res)) return;
      const result = await aiClient.normalizeSkills(req.body);
      return sendAiResult(res, result);
    }
  );

  router.post(
    '/api/ai/nlp/match-skills',
    requireSameOrigin,
    authMiddleware,
    aiRateLimiter,
    async (req: Request, res: Response) => {
      if (!requireJsonObjectBody(req, res)) return;
      if (!validateArrayFieldLength(req.body.candidate_skills, 'candidate_skills', res)) return;
      if (!validateArrayFieldLength(req.body.required_skills, 'required_skills', res)) return;
      const includeUnmapped = parseOptionalBoolean(req.query.include_unmapped);
      const result = await aiClient.matchSkills(
        req.body,
        includeUnmapped !== undefined ? { include_unmapped: includeUnmapped } : undefined
      );
      return sendAiResult(res, result);
    }
  );

  router.post(
    '/api/ai/career/predict',
    requireSameOrigin,
    authMiddleware,
    aiRateLimiter,
    async (req: Request, res: Response) => {
      if (!requireJsonObjectBody(req, res)) return;
      if (!validateTextFieldLength(req.body.text, 'text', res)) return;
      const modelType = singleQueryString(req.query.model_type);
      const result = await aiClient.predictCareer(
        req.body,
        modelType ? { model_type: modelType } : undefined
      );
      return sendAiResult(res, result);
    }
  );

  router.get(
    '/api/jobs',
    authMiddleware,
    jobsRateLimiter,
    async (req: Request, res: Response) => {
      const result = await aiClient.listJobs({
        category: singleQueryString(req.query.category),
        experience_level: singleQueryString(req.query.experience_level),
        skill: singleQueryString(req.query.skill),
        location: singleQueryString(req.query.location),
        q: singleQueryString(req.query.q),
        limit: singleQueryString(req.query.limit),
        offset: singleQueryString(req.query.offset),
      });
      return sendAiResult(res, result);
    }
  );

  router.post(
    '/api/jobs/match',
    requireSameOrigin,
    authMiddleware,
    aiRateLimiter,
    async (req: Request, res: Response) => {
      if (!requireJsonObjectBody(req, res)) return;
      if (!validateTextFieldLength(req.body.resume_text, 'resume_text', res)) return;
      if (!validateArrayFieldLength(req.body.candidate_skills, 'candidate_skills', res)) return;
      const result = await aiClient.matchJobs(req.body);
      return sendAiResult(res, result);
    }
  );

  return router;
}
