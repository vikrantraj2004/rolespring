import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough, Readable } from 'node:stream';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Express } from 'express';
import {
  createAiClient,
  DEFAULT_AI_SERVICE_URL,
  DEFAULT_MAX_PDF_BYTES,
  resolveMaxPdfBytes,
  VERCEL_MAX_PDF_BYTES,
} from '../aiClient.ts';
import type { FetchLike } from '../aiClient.ts';
import { createExpressApp } from '../app.ts';
import { createAiRouter } from '../aiRoutes.ts';
import { SESSION_COOKIE_NAME, createRateLimiter } from '../auth.ts';
import type {
  AuthStore,
  AuthenticatedUser,
  CreateUserWithSessionInput,
  StoredSessionRecord,
  StoredUserRecord,
} from '../auth.ts';

function createTestAuthStore(): AuthStore {
  const usersByEmail = new Map<string, StoredUserRecord>();
  const usersById = new Map<string, StoredUserRecord>();
  const sessions = new Map<string, StoredSessionRecord>();
  let seq = 0;

  return {
    async findUserByEmail(email) {
      return usersByEmail.get(email) ?? null;
    },
    async createUserAndSession(input: CreateUserWithSessionInput) {
      seq += 1;
      const now = new Date();
      const user: StoredUserRecord = {
        id: `usr_ai_${seq}`,
        name: input.name,
        email: input.email,
        passwordHash: input.passwordHash,
        targetRole: input.targetRole,
        experienceLevel: input.experienceLevel,
        skills: [...input.skills],
        learningGoals: [...input.learningGoals],
        completedGoalsCount: 0,
        practiceRuns: 0,
        createdAt: now,
        updatedAt: now,
      };
      usersByEmail.set(user.email, user);
      usersById.set(user.id, user);
      const sessionId = `ses_ai_${seq}`;
      sessions.set(input.tokenHash, {
        id: sessionId,
        userId: user.id,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        createdAt: now,
        lastSeenAt: now,
        user,
      });
      const { passwordHash: _ph, ...pub } = user;
      return { user: pub as AuthenticatedUser, sessionId };
    },
    async createSession(input) {
      seq += 1;
      const user = usersById.get(input.userId)!;
      const now = new Date();
      const id = `ses_ai_${seq}`;
      sessions.set(input.tokenHash, {
        id,
        userId: input.userId,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        createdAt: now,
        lastSeenAt: now,
        user,
      });
      return { id };
    },
    async findSessionByTokenHash(tokenHash) {
      return sessions.get(tokenHash) ?? null;
    },
    async touchSession() {},
    async deleteSessionByTokenHash(tokenHash) {
      sessions.delete(tokenHash);
    },
  };
}

const passThroughTestAuth: express.RequestHandler = (_req, _res, next) => next();

interface CapturedResponse {
  status: number;
  headers: Record<string, string>;
  body: any;
  rawBody: string;
}

/**
 * Dispatches an HTTP request directly through an Express app in-process
 * (avoids opening loopback TCP sockets while exercising real Express routing & middleware).
 */
function dispatchExpress(
  app: Express,
  options: {
    method: 'GET' | 'POST';
    url: string;
    body?: unknown;
    rawBody?: string;
    rawBuffer?: Buffer;
    headers?: Record<string, string>;
  }
): Promise<CapturedResponse> {
  return new Promise((resolve, reject) => {
    const rawBufferPayload =
      options.rawBuffer !== undefined
        ? options.rawBuffer
        : options.rawBody !== undefined
        ? Buffer.from(options.rawBody, 'utf8')
        : options.body !== undefined
        ? Buffer.from(JSON.stringify(options.body), 'utf8')
        : null;

    const mockSocket = Object.assign(new PassThrough(), {
      remoteAddress: '127.0.0.1',
    });

    const reqStream = new Readable({
      read() {
        if (rawBufferPayload && rawBufferPayload.length > 0) {
          this.push(rawBufferPayload);
        }
        this.push(null);
      },
    }) as any;
    reqStream.method = options.method;
    reqStream.url = options.url;
    reqStream.originalUrl = options.url;
    reqStream.headers = {
      ...(rawBufferPayload
        ? {
            'content-type': 'application/json',
            'content-length': String(rawBufferPayload.length),
          }
        : {}),
      ...(options.headers ?? {}),
    };
    reqStream.socket = mockSocket;
    reqStream.connection = mockSocket;

    const chunks: Buffer[] = [];
    const outHeaders: Record<string, string> = {};
    const res = new EventEmitter() as any;
    res.statusCode = 200;
    res.locals = {};
    res.headersSent = false;

    res.setHeader = (name: string, value: string | string[]) => {
      outHeaders[name.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
    };
    res.getHeader = (name: string) => outHeaders[name.toLowerCase()];
    res.removeHeader = (name: string) => {
      delete outHeaders[name.toLowerCase()];
    };
    res.getHeaders = () => ({ ...outHeaders });
    res.writeHead = (code: number, headers?: Record<string, string>) => {
      res.statusCode = code;
      if (headers) {
        for (const [k, v] of Object.entries(headers)) {
          res.setHeader(k, v);
        }
      }
      return res;
    };
    res.write = (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      return true;
    };
    res.end = (chunk?: Buffer | string) => {
      if (chunk !== undefined) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      res.headersSent = true;
      const text = Buffer.concat(chunks).toString('utf8');
      let parsed: any = text;
      if (text) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = text;
        }
      }
      res.emit('finish');
      resolve({
        status: res.statusCode,
        headers: outHeaders,
        body: parsed,
        rawBody: text,
      });
      return res;
    };

    (app as any)(reqStream, res, (err?: unknown) => {
      if (err) {
        reject(err);
      } else if (!res.headersSent) {
        res.statusCode = 404;
        res.end(JSON.stringify({ success: false, message: 'Not Found' }));
      }
    });
  });
}

function buildTestExpressApp(fetchImpl: FetchLike, baseUrl = 'http://127.0.0.1:8000'): Express {
  const app = express();
  app.use(express.json());
  app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ success: false, message: 'Malformed JSON in request body' });
    }
    next(err);
  });
  const client = createAiClient({ baseUrl, timeoutMs: 200, fetchImpl });
  app.use(createAiRouter(client, { authMiddleware: passThroughTestAuth }));
  return app;
}

test('createAiClient defaults to AI_SERVICE_URL or http://127.0.0.1:8000 and strips trailing slash', () => {
  const originalEnv = process.env.AI_SERVICE_URL;
  try {
    delete process.env.AI_SERVICE_URL;
    const defaultClient = createAiClient({ fetchImpl: async () => new Response('{}') });
    assert.equal(defaultClient.baseUrl, DEFAULT_AI_SERVICE_URL);

    process.env.AI_SERVICE_URL = 'http://127.0.0.1:8123///';
    const envClient = createAiClient({ fetchImpl: async () => new Response('{}') });
    assert.equal(envClient.baseUrl, 'http://127.0.0.1:8123');
  } finally {
    if (originalEnv === undefined) {
      delete process.env.AI_SERVICE_URL;
    } else {
      process.env.AI_SERVICE_URL = originalEnv;
    }
  }
});

test('createAiClient handles connection errors, timeouts, invalid JSON, and traceback sanitization', async () => {
  // 1. Connection refused -> 503 AI_SERVICE_UNAVAILABLE
  const offlineClient = createAiClient({
    fetchImpl: async () => {
      throw new TypeError('fetch failed');
    },
  });
  const offlineRes = await offlineClient.health();
  assert.equal(offlineRes.ok, false);
  if (!offlineRes.ok) {
    assert.equal(offlineRes.status, 503);
    assert.equal(offlineRes.code, 'AI_SERVICE_UNAVAILABLE');
  }

  // 2. Request timeout -> 504 AI_SERVICE_TIMEOUT
  const slowClient = createAiClient({
    timeoutMs: 25,
    fetchImpl: (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }),
  });
  const timeoutRes = await slowClient.predictCareer({ text: 'Software engineer' });
  assert.equal(timeoutRes.ok, false);
  if (!timeoutRes.ok) {
    assert.equal(timeoutRes.status, 504);
    assert.equal(timeoutRes.code, 'AI_SERVICE_TIMEOUT');
  }

  // 3. Invalid JSON -> 502 AI_SERVICE_BAD_GATEWAY
  const badJsonClient = createAiClient({
    fetchImpl: async () => new Response('<html>502 Bad Gateway</html>', { status: 200 }),
  });
  const badJsonRes = await badJsonClient.health();
  assert.equal(badJsonRes.ok, false);
  if (!badJsonRes.ok) {
    assert.equal(badJsonRes.status, 502);
    assert.equal(badJsonRes.code, 'AI_SERVICE_BAD_GATEWAY');
  }

  // 4. Upstream 500 with Python traceback -> sanitized 502 AI_SERVICE_ERROR (no tracebacks leaked)
  const crashClient = createAiClient({
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          detail: 'Traceback (most recent call last):\n  File "C:\\secret\\main.py", line 10',
        }),
        { status: 500, headers: { 'content-type': 'application/json' } }
      ),
  });
  const crashRes = await crashClient.extractSkills({ text: 'Python' });
  assert.equal(crashRes.ok, false);
  if (!crashRes.ok) {
    assert.equal(crashRes.status, 502);
    assert.equal(crashRes.code, 'AI_SERVICE_ERROR');
    assert.equal(JSON.stringify(crashRes).includes('Traceback'), false);
    assert.equal(JSON.stringify(crashRes).includes('main.py'), false);
  }

  // 5. Upstream 503 with host path -> sanitized 503 AI_SERVICE_UNAVAILABLE (no host path leaked)
  const degradedClient = createAiClient({
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          detail: 'Job catalogue is unavailable: FileNotFoundError: C:\\Users\\secret\\jobs.jsonl',
          error_code: 'service_unavailable',
        }),
        { status: 503, headers: { 'content-type': 'application/json' } }
      ),
  });
  const degradedRes = await degradedClient.listJobs();
  assert.equal(degradedRes.ok, false);
  if (!degradedRes.ok) {
    assert.equal(degradedRes.status, 503);
    assert.equal(degradedRes.code, 'AI_SERVICE_UNAVAILABLE');
    assert.equal(JSON.stringify(degradedRes).includes('Users'), false);
  }

  // 6. Upstream 422 schema validation -> 422 AI_VALIDATION_ERROR with sanitized schema details
  const invalidClient = createAiClient({
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          detail: "Payload failed 'nlp_input.schema.json' validation at text: '' should be non-empty",
          error_code: 'schema_validation_error',
          schema: 'nlp_input.schema.json',
          location: 'text',
        }),
        { status: 422, headers: { 'content-type': 'application/json' } }
      ),
  });
  const invalidRes = await invalidClient.extractSkills({ text: '' });
  assert.equal(invalidRes.ok, false);
  if (!invalidRes.ok) {
    assert.equal(invalidRes.status, 422);
    assert.equal(invalidRes.code, 'AI_VALIDATION_ERROR');
    assert.deepEqual(invalidRes.details, {
      error_code: 'schema_validation_error',
      schema: 'nlp_input.schema.json',
      location: 'text',
      detail: "Payload failed 'nlp_input.schema.json' validation at text: '' should be non-empty",
    });
  }
});

test('Express proxy routes map accurately to FastAPI endpoints and preserve contracts', async () => {
  const calls: Array<{ url: string; method: string; body?: string }> = [];

  const mockFetch: FetchLike = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? init.body : undefined;
    calls.push({ url, method, body });

    if (url.endsWith('/health')) {
      return new Response(JSON.stringify({ status: 'ok', job_catalog: { record_count: 906 } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url.endsWith('/nlp/extract-skills')) {
      return new Response(
        JSON.stringify({
          document_id: 'res_1',
          extracted_skills: [],
          unmapped_terms: ['Docker'],
          pipeline_version: 'nlp_engine-1.0.0',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (url.endsWith('/nlp/normalize-skills')) {
      return new Response(
        JSON.stringify({
          normalized_skills: [],
          canonical_skill_ids: ['react'],
          unmapped_terms: ['AWS'],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (url.includes('/nlp/match-skills')) {
      return new Response(
        JSON.stringify({
          matched_skills: ['react'],
          related_skills: [],
          missing_skills: ['sql'],
          match_percentage: 50,
          matching_method: 'exact_canonical_with_semantic_relations',
        }),
        {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'x-unmapped-candidate-skills': '["AWS"]',
            'x-unmapped-required-skills': '["Docker"]',
          },
        }
      );
    }
    if (url.includes('/career/predict')) {
      return new Response(
        JSON.stringify({
          predictions: [{ career_category_id: 'ai_ml_engineer', score: 0.61 }],
          model_name: 'tfidf_linear_svm',
          model_version: '1.0.0',
          score_type: 'normalized_score',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (url.includes('/jobs/match')) {
      return new Response(
        JSON.stringify({
          candidate_profile: { canonical_skill_ids: ['python'], unmapped_skills: [] },
          total_candidates_evaluated: 906,
          matches: [],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    if (url.includes('/jobs')) {
      return new Response(
        JSON.stringify({ total: 1, limit: 5, offset: 0, jobs: [] }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 });
  };

  const app = buildTestExpressApp(mockFetch);

  // 1. GET /api/ai/health -> GET /health
  const healthRes = await dispatchExpress(app, { method: 'GET', url: '/api/ai/health' });
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.body.status, 'ok');

  // 2. POST /api/ai/nlp/extract-skills -> POST /nlp/extract-skills
  const extractPayload = {
    document_id: 'res_1',
    document_type: 'resume',
    language: 'en',
    text: 'Python and Docker',
  };
  const extractRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/ai/nlp/extract-skills',
    body: extractPayload,
  });
  assert.equal(extractRes.status, 200);
  assert.deepEqual(extractRes.body.unmapped_terms, ['Docker']);

  // 3. POST /api/ai/nlp/normalize-skills -> POST /nlp/normalize-skills
  const normRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/ai/nlp/normalize-skills',
    body: { skills: ['React', 'AWS'] },
  });
  assert.equal(normRes.status, 200);
  assert.deepEqual(normRes.body.canonical_skill_ids, ['react']);

  // 4. POST /api/ai/nlp/match-skills?include_unmapped=false -> forwards query & unmapped headers
  const matchRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/ai/nlp/match-skills?include_unmapped=false',
    body: { candidate_skills: ['React', 'AWS'], required_skills: ['React', 'SQL', 'Docker'] },
  });
  assert.equal(matchRes.status, 200);
  assert.equal(matchRes.body.match_percentage, 50);
  assert.equal(matchRes.headers['x-unmapped-candidate-skills'], '["AWS"]');
  assert.equal(matchRes.headers['x-unmapped-required-skills'], '["Docker"]');

  // 5. POST /api/ai/career/predict?model_type=svm -> POST /career/predict?model_type=svm
  const predictRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/ai/career/predict?model_type=svm',
    body: { text: 'Build ML models', language: 'en', top_k: 3 },
  });
  assert.equal(predictRes.status, 200);
  assert.equal(predictRes.body.score_type, 'normalized_score');

  // 6. GET /api/jobs?... -> GET /jobs?...
  const jobsRes = await dispatchExpress(app, {
    method: 'GET',
    url: '/api/jobs?category=ai_ml_engineer&skill=python&limit=5&offset=0',
  });
  assert.equal(jobsRes.status, 200);
  assert.equal(jobsRes.body.limit, 5);

  // 7. POST /api/jobs/match -> POST /jobs/match
  const jobsMatchRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/jobs/match',
    body: { candidate_skills: ['Python'], limit: 5 },
  });
  assert.equal(jobsMatchRes.status, 200);
  assert.equal(jobsMatchRes.body.total_candidates_evaluated, 906);

  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.url}`),
    [
      'GET http://127.0.0.1:8000/health',
      'POST http://127.0.0.1:8000/nlp/extract-skills',
      'POST http://127.0.0.1:8000/nlp/normalize-skills',
      'POST http://127.0.0.1:8000/nlp/match-skills?include_unmapped=false',
      'POST http://127.0.0.1:8000/career/predict?model_type=svm',
      'GET http://127.0.0.1:8000/jobs?category=ai_ml_engineer&skill=python&limit=5&offset=0',
      'POST http://127.0.0.1:8000/jobs/match',
    ]
  );
  assert.equal(calls[1].body, JSON.stringify(extractPayload));
});

test('Express proxy routes reject malformed or non-object bodies cleanly without calling FastAPI', async () => {
  let called = false;
  const app = buildTestExpressApp(async () => {
    called = true;
    return new Response('{}');
  });

  const malformed = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/ai/career/predict',
    rawBody: '{bad-json',
  });
  assert.equal(malformed.status, 400);
  assert.equal(malformed.body.success, false);

  const arrayBody = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/ai/nlp/extract-skills',
    body: ['not', 'an', 'object'],
  });
  assert.equal(arrayBody.status, 400);
  assert.equal(arrayBody.body.code, 'INVALID_REQUEST_BODY');
  assert.equal(called, false);
});

test('Express proxy routes return 503 when FastAPI service is offline', async () => {
  const app = buildTestExpressApp(async () => {
    const err: any = new Error('connect ECONNREFUSED 127.0.0.1:8000');
    err.code = 'ECONNREFUSED';
    throw err;
  });

  const res = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/jobs/match',
    body: { candidate_skills: ['Python'] },
  });
  assert.equal(res.status, 503);
  assert.equal(res.body.success, false);
  assert.equal(res.body.code, 'AI_SERVICE_UNAVAILABLE');
});

test('Express PDF extraction proxy handles multipart uploads, validation, size limits, and FastAPI errors', async () => {
  const seenUploads: Array<{ url: string; filename: string | null; byteLength: number }> = [];

  const mockFetch: FetchLike = async (input, init) => {
    const url = String(input);
    if (url.endsWith('/resume/extract-pdf') && init?.body instanceof FormData) {
      const uploaded = init.body.get('file');
      const fileBytes =
        uploaded && typeof uploaded !== 'string' ? Buffer.from(await uploaded.arrayBuffer()) : Buffer.alloc(0);
      const uploadedName =
        uploaded && typeof uploaded !== 'string' && 'name' in uploaded ? (uploaded as File).name : null;
      seenUploads.push({ url, filename: uploadedName, byteLength: fileBytes.length });

      if (fileBytes.includes(Buffer.from('ENCRYPTED_MARKER'))) {
        return new Response(
          JSON.stringify({
            detail: 'This PDF is encrypted or password-protected.',
            error_code: 'pdf_encrypted',
          }),
          { status: 422, headers: { 'content-type': 'application/json' } }
        );
      }

      return new Response(
        JSON.stringify({
          filename: uploadedName ?? 'resume.pdf',
          file_size_bytes: fileBytes.length,
          page_count: 1,
          character_count: 45,
          extracted_text: 'Senior Python and React Engineer with SQL.',
          truncated: false,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ detail: 'Not found' }), { status: 404 });
  };

  const app = express();
  app.use(express.json());
  const client = createAiClient({ baseUrl: 'http://127.0.0.1:8000', timeoutMs: 200, fetchImpl: mockFetch });
  app.use(createAiRouter(client, { maxPdfBytes: 2048, authMiddleware: passThroughTestAuth }));

  const samplePdfBytes = Buffer.from('%PDF-1.4\n%Valid sample bytes for testing\n%%EOF', 'utf8');
  const form = new FormData();
  form.append('file', new Blob([samplePdfBytes], { type: 'application/pdf' }), 'alice_resume.pdf');
  const multipartReq = new globalThis.Request('http://localhost/api/ai/resume/extract-pdf', {
    method: 'POST',
    body: form,
  });
  const multipartBuffer = Buffer.from(await multipartReq.arrayBuffer());
  const multipartContentType = multipartReq.headers.get('content-type')!;

  // 1. Valid PDF upload forwards to FastAPI /resume/extract-pdf
  const okRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/ai/resume/extract-pdf',
    rawBuffer: multipartBuffer,
    headers: {
      'content-type': multipartContentType,
      'content-length': String(multipartBuffer.length),
    },
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.filename, 'alice_resume.pdf');
  assert.equal(okRes.body.page_count, 1);
  assert.equal(okRes.body.extracted_text, 'Senior Python and React Engineer with SQL.');
  assert.equal(seenUploads.length, 1);
  assert.equal(seenUploads[0].url, 'http://127.0.0.1:8000/resume/extract-pdf');
  assert.equal(seenUploads[0].byteLength, samplePdfBytes.length);

  // 2. Non-PDF binary content disguised with .pdf filename is rejected before calling FastAPI
  const fakeForm = new FormData();
  fakeForm.append(
    'file',
    new Blob([Buffer.from('Not really a PDF', 'utf8')], { type: 'application/pdf' }),
    'malicious.pdf'
  );
  const fakeReq = new globalThis.Request('http://localhost/api/ai/resume/extract-pdf', {
    method: 'POST',
    body: fakeForm,
  });
  const fakeBuf = Buffer.from(await fakeReq.arrayBuffer());
  const fakeRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/ai/resume/extract-pdf',
    rawBuffer: fakeBuf,
    headers: {
      'content-type': fakeReq.headers.get('content-type')!,
      'content-length': String(fakeBuf.length),
    },
  });
  assert.equal(fakeRes.status, 422);
  assert.equal(fakeRes.body.code, 'INVALID_PDF_FILE');
  assert.equal(seenUploads.length, 1);

  // 3. Oversized PDF returns 413 PDF_TOO_LARGE
  const oversizedPdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(3000, 0x41)]);
  const bigForm = new FormData();
  bigForm.append('file', new Blob([oversizedPdf], { type: 'application/pdf' }), 'huge.pdf');
  const bigReq = new globalThis.Request('http://localhost/api/ai/resume/extract-pdf', {
    method: 'POST',
    body: bigForm,
  });
  const bigBuf = Buffer.from(await bigReq.arrayBuffer());
  const bigRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/ai/resume/extract-pdf',
    rawBuffer: bigBuf,
    headers: {
      'content-type': bigReq.headers.get('content-type')!,
      'content-length': String(bigBuf.length),
    },
  });
  assert.equal(bigRes.status, 413);
  assert.equal(bigRes.body.code, 'PDF_TOO_LARGE');

  // 4. Encrypted PDF error from FastAPI propagates clear validation message
  const encForm = new FormData();
  encForm.append(
    'file',
    new Blob([Buffer.from('%PDF-1.4\nENCRYPTED_MARKER\n%%EOF')], { type: 'application/pdf' }),
    'locked.pdf'
  );
  const encReq = new globalThis.Request('http://localhost/api/ai/resume/extract-pdf', {
    method: 'POST',
    body: encForm,
  });
  const encBuf = Buffer.from(await encReq.arrayBuffer());
  const encRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/ai/resume/extract-pdf',
    rawBuffer: encBuf,
    headers: {
      'content-type': encReq.headers.get('content-type')!,
      'content-length': String(encBuf.length),
    },
  });
  assert.equal(encRes.status, 422);
  assert.equal(encRes.body.code, 'AI_VALIDATION_ERROR');
  assert.match(encRes.body.message, /encrypted or password-protected/i);
});

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

test('server/app.ts, api/index.ts, vercel.json, and server.ts satisfy Vercel + local dev separation', async () => {
  const appSource = stripComments(readFileSync(path.resolve(process.cwd(), 'server/app.ts'), 'utf8'));
  const serverSource = stripComments(readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8'));
  const vercelEntrySource = stripComments(
    readFileSync(path.resolve(process.cwd(), 'api/index.ts'), 'utf8')
  );
  const vercelJson = JSON.parse(readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8'));

  // server/app.ts owns routes without Vite or app.listen
  assert.match(appSource, /app\.post\(\s*['"]\/api\/ai\/roadmap['"]/);
  assert.match(appSource, /app\.post\(\s*['"]\/api\/ai\/resume-analyze['"]/);
  assert.match(appSource, /app\.post\(\s*['"]\/api\/ai\/interview['"]/);
  assert.match(appSource, /createAiRouter\(\s*aiServiceClient/);
  assert.equal(/\bfrom\s+['"]vite['"]/.test(appSource), false);
  assert.equal(/\.listen\s*\(/.test(appSource), false);

  // api/index.ts exports Express handler without Vite or app.listen
  assert.equal(/\bfrom\s+['"]vite['"]/.test(vercelEntrySource), false);
  assert.equal(/\.listen\s*\(/.test(vercelEntrySource), false);
  assert.match(vercelEntrySource, /export default function handler/);

  // Dynamically import the Vercel entrypoint to verify it exports a callable handler with raw body intact
  const vercelModule = await import('../../api/index.ts');
  assert.equal(typeof vercelModule.default, 'function');
  assert.equal(vercelModule.config?.api?.bodyParser, false);
  assert.equal(
    vercelModule.normalizeVercelApiRequestUrl('/api/index?__vercel_path=auth/register'),
    '/api/auth/register'
  );
  assert.equal(
    vercelModule.normalizeVercelApiRequestUrl('/api/index?__vercel_path=auth/me'),
    '/api/auth/me'
  );
  assert.equal(
    vercelModule.normalizeVercelApiRequestUrl(
      '/api/index?__vercel_path=jobs&category=ai_ml_engineer&limit=5'
    ),
    '/api/jobs?category=ai_ml_engineer&limit=5'
  );
  assert.equal(
    vercelModule.normalizeVercelApiRequestUrl('/api/auth/me?__vercel_path=auth/me'),
    '/api/auth/me'
  );
  assert.equal(vercelModule.normalizeVercelApiRequestUrl('/api/auth/me'), '/api/auth/me');

  // Simulated Vercel-rewritten requests reach Express auth routes with method, path, headers, and body intact
  const rewrittenMeRes = await dispatchExpress(vercelModule.default as unknown as Express, {
    method: 'GET',
    url: '/api/index?__vercel_path=auth/me',
  });
  assert.equal(rewrittenMeRes.status, 401);
  assert.equal(rewrittenMeRes.body.code, 'UNAUTHORIZED');
  assert.equal(rewrittenMeRes.body.message, 'Authentication required.');

  const rewrittenRegisterValidationRes = await dispatchExpress(
    vercelModule.default as unknown as Express,
    {
      method: 'POST',
      url: '/api/index?__vercel_path=auth/register',
      body: { name: 'Bad', email: 'not-an-email', password: 'short' },
    }
  );
  assert.equal(rewrittenRegisterValidationRes.status, 400);
  assert.equal(rewrittenRegisterValidationRes.body.code, 'VALIDATION_ERROR');
  assert.match(rewrittenRegisterValidationRes.body.message, /valid email/i);

  const rewrittenCsrfBlockedRes = await dispatchExpress(
    vercelModule.default as unknown as Express,
    {
      method: 'POST',
      url: '/api/index?__vercel_path=auth/register',
      headers: {
        origin: 'https://evil.example',
        host: 'rolespring.vercel.app',
      },
      body: { name: 'Test', email: 'test@example.com', password: 'StrongPassword!123' },
    }
  );
  assert.equal(rewrittenCsrfBlockedRes.status, 403);

  // server.ts remains the local Vite + app.listen entrypoint using createExpressApp
  assert.match(serverSource, /createExpressApp/);
  assert.match(serverSource, /createViteServer/);
  assert.match(serverSource, /app\.listen\(/);

  // vercel.json builds Vite into dist, rewrites /api/* to /api/index, and keeps SPA fallback for non-API paths
  assert.equal(vercelJson.outputDirectory, 'dist');
  assert.match(vercelJson.buildCommand, /\bvite build\b/);
  assert.equal(Array.isArray(vercelJson.rewrites), true);
  assert.equal(vercelJson.rewrites[0].source, '/api/(.*)');
  assert.equal(vercelJson.rewrites[0].destination, '/api/index?__vercel_path=$1');
  assert.equal(vercelJson.rewrites[1].destination, '/index.html');
  assert.match(vercelJson.rewrites[1].source, /api/);

  // Verify createExpressApp enforces auth on AI/jobs routes while keeping /api/ai/health public
  const authStore = createTestAuthStore();
  const app = createExpressApp({
    authStore,
    geminiApiKey: 'MY_GEMINI_API_KEY',
    aiClient: createAiClient({
      baseUrl: 'http://ai.example.test',
      fetchImpl: async () =>
        new Response(JSON.stringify({ status: 'ok', job_catalog: { record_count: 906 } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    }),
  });

  const regRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/register',
    body: {
      name: 'AI Tester',
      email: 'ai-tester@example.com',
      password: 'AiPassword!123',
    },
  });
  assert.equal(regRes.status, 201);
  const cookiePair = String(regRes.headers['set-cookie']).split(';')[0];
  assert.ok(cookiePair.startsWith(`${SESSION_COOKIE_NAME}=`));

  const roadmapRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/ai/roadmap',
    headers: { cookie: cookiePair },
    body: { role: 'Software Engineer', currentSkills: ['Python'], experienceLevel: 'Beginner' },
  });
  assert.equal(roadmapRes.status, 400);
  assert.match(roadmapRes.body.message, /GEMINI_API_KEY not configured/);

  const healthRes = await dispatchExpress(app, { method: 'GET', url: '/api/ai/health' });
  assert.equal(healthRes.status, 200);
  assert.equal(healthRes.body.status, 'ok');
});

test('AI and jobs endpoints require authentication, validate sizes, block cross-origin CSRF, and enforce rate limits', async () => {
  const authStore = createTestAuthStore();
  const app = createExpressApp({
    authStore,
    geminiApiKey: 'MY_GEMINI_API_KEY',
    aiClient: createAiClient({
      baseUrl: 'http://ai.example.test',
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return new Response(JSON.stringify({ status: 'ok' }), { status: 200 });
        }
        return new Response(JSON.stringify({ total: 0, limit: 20, offset: 0, jobs: [] }), {
          status: 200,
        });
      },
    }),
    geminiRateLimiter: createRateLimiter({
      windowMs: 60_000,
      maxRequests: 3,
      keyPrefix: 'test_gemini_rl',
    }),
    aiRateLimiter: createRateLimiter({
      windowMs: 60_000,
      maxRequests: 2,
      keyPrefix: 'test_ai_rl',
    }),
    jobsRateLimiter: createRateLimiter({
      windowMs: 60_000,
      maxRequests: 2,
      keyPrefix: 'test_jobs_rl',
    }),
  });

  // 1. All user-facing AI and jobs routes must reject unauthenticated calls with 401
  const protectedEndpoints: Array<{ method: 'GET' | 'POST'; url: string; body?: unknown }> = [
    { method: 'POST', url: '/api/ai/roadmap', body: { role: 'Software Engineer' } },
    { method: 'POST', url: '/api/ai/resume-analyze', body: { resumeText: 'abc', targetRole: 'SE' } },
    { method: 'POST', url: '/api/ai/interview', body: { role: 'SE', question: 'Q', answer: 'A' } },
    { method: 'POST', url: '/api/ai/nlp/extract-skills', body: { text: 'Python' } },
    { method: 'POST', url: '/api/ai/nlp/normalize-skills', body: { skills: ['Python'] } },
    {
      method: 'POST',
      url: '/api/ai/nlp/match-skills',
      body: { candidate_skills: ['Python'], required_skills: ['Python'] },
    },
    { method: 'POST', url: '/api/ai/career/predict', body: { text: 'Python' } },
    { method: 'POST', url: '/api/ai/resume/extract-pdf', rawBody: '' } as any,
    { method: 'GET', url: '/api/jobs' },
    { method: 'POST', url: '/api/jobs/match', body: { candidate_skills: ['Python'] } },
  ];

  for (const ep of protectedEndpoints) {
    const res = await dispatchExpress(app, ep);
    assert.equal(res.status, 401, `${ep.method} ${ep.url} must return 401 without session`);
  }

  // Public health endpoint stays accessible without auth
  const pubHealth = await dispatchExpress(app, { method: 'GET', url: '/api/ai/health' });
  assert.equal(pubHealth.status, 200);

  // Register and obtain session cookie
  const reg = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/register',
    body: { name: 'Auth AI User', email: 'ai-auth@example.com', password: 'StrongPassword!1' },
  });
  assert.equal(reg.status, 201);
  const cookie = String(reg.headers['set-cookie']).split(';')[0];

  // Cross-origin CSRF blocked on AI POST endpoints
  const csrf = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/ai/roadmap',
    headers: { host: 'rolespring.vercel.app', origin: 'https://evil.example', cookie },
    body: { role: 'Software Engineer' },
  });
  assert.equal(csrf.status, 403);
  assert.equal(csrf.body.code, 'FORBIDDEN_ORIGIN');

  // Oversized text rejected cleanly with 413
  const bigResume = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/ai/resume-analyze',
    headers: { cookie },
    body: { resumeText: 'X'.repeat(100_005), targetRole: 'Software Engineer' },
  });
  assert.equal(bigResume.status, 413);
  assert.equal(bigResume.body.code, 'PAYLOAD_TOO_LARGE');

  // Gemini rate limit triggers 429 after threshold (count 1 and 2 hit fallback 400; 3rd -> 429)
  for (let i = 0; i < 2; i++) {
    const r = await dispatchExpress(app, {
      method: 'POST',
      url: '/api/ai/roadmap',
      headers: { cookie },
      body: { role: 'Software Engineer' },
    });
    assert.equal(r.status, 400);
  }
  const geminiLimited = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/ai/roadmap',
    headers: { cookie },
    body: { role: 'Software Engineer' },
  });
  assert.equal(geminiLimited.status, 429);
  assert.equal(geminiLimited.body.code, 'RATE_LIMITED');
  assert.ok(geminiLimited.headers['retry-after']);

  // FastAPI AI rate limit triggers 429 after threshold
  for (let i = 0; i < 2; i++) {
    const r = await dispatchExpress(app, {
      method: 'POST',
      url: '/api/jobs/match',
      headers: { cookie },
      body: { candidate_skills: ['Python'] },
    });
    assert.equal(r.status, 200);
  }
  const aiLimited = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/jobs/match',
    headers: { cookie },
    body: { candidate_skills: ['Python'] },
  });
  assert.equal(aiLimited.status, 429);
  assert.equal(aiLimited.body.code, 'RATE_LIMITED');
});

test('Vercel runtime caps PDF upload size at 4 MB while preserving 5 MB locally, avoids localhost AI fallback in production, and forwards optional AI_SERVICE_API_KEY', async () => {
  const origVercel = process.env.VERCEL;
  const origNodeEnv = process.env.NODE_ENV;
  const origAiUrl = process.env.AI_SERVICE_URL;
  const origMaxPdf = process.env.ROLESPRING_MAX_PDF_BYTES;
  const origApiKey = process.env.AI_SERVICE_API_KEY;

  try {
    delete process.env.VERCEL;
    delete process.env.ROLESPRING_MAX_PDF_BYTES;
    assert.equal(resolveMaxPdfBytes(), DEFAULT_MAX_PDF_BYTES);

    process.env.VERCEL = '1';
    assert.equal(resolveMaxPdfBytes(), VERCEL_MAX_PDF_BYTES);
    process.env.ROLESPRING_MAX_PDF_BYTES = String(6 * 1024 * 1024);
    assert.equal(resolveMaxPdfBytes(), VERCEL_MAX_PDF_BYTES);

    // Production without AI_SERVICE_URL must NOT fall back to localhost
    delete process.env.AI_SERVICE_URL;
    process.env.NODE_ENV = 'production';
    let fetchCalled = false;
    const unconfiguredClient = createAiClient({
      fetchImpl: async () => {
        fetchCalled = true;
        return new Response('{}');
      },
    });
    assert.equal(unconfiguredClient.isConfigured, false);
    assert.equal(unconfiguredClient.baseUrl, '');
    const unconfRes = await unconfiguredClient.health();
    assert.equal(unconfRes.ok, false);
    if (!unconfRes.ok) {
      assert.equal(unconfRes.status, 503);
      assert.equal(unconfRes.code, 'AI_SERVICE_UNAVAILABLE');
    }
    assert.equal(fetchCalled, false);

    // Production with AI_SERVICE_URL + AI_SERVICE_API_KEY uses configured URL & sends X-API-Key
    process.env.AI_SERVICE_URL = 'https://ai.internal.example/';
    process.env.AI_SERVICE_API_KEY = 'internal-test-secret';
    const seenHeaders: Array<{ url: string; apiKey: string | null }> = [];
    const configuredClient = createAiClient({
      fetchImpl: async (input, init) => {
        const headers = new Headers(init?.headers);
        seenHeaders.push({ url: String(input), apiKey: headers.get('x-api-key') });
        return new Response(JSON.stringify({ status: 'ok' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      },
    });
    assert.equal(configuredClient.isConfigured, true);
    assert.equal(configuredClient.baseUrl, 'https://ai.internal.example');
    const okRes = await configuredClient.health();
    assert.equal(okRes.ok, true);
    assert.deepEqual(seenHeaders, [
      { url: 'https://ai.internal.example/health', apiKey: 'internal-test-secret' },
    ]);
  } finally {
    if (origVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = origVercel;
    if (origNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = origNodeEnv;
    if (origAiUrl === undefined) delete process.env.AI_SERVICE_URL;
    else process.env.AI_SERVICE_URL = origAiUrl;
    if (origMaxPdf === undefined) delete process.env.ROLESPRING_MAX_PDF_BYTES;
    else process.env.ROLESPRING_MAX_PDF_BYTES = origMaxPdf;
    if (origApiKey === undefined) delete process.env.AI_SERVICE_API_KEY;
    else process.env.AI_SERVICE_API_KEY = origApiKey;
  }
});
