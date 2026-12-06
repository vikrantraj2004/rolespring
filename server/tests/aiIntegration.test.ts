import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough, Readable } from 'node:stream';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import express from 'express';
import type { Express } from 'express';
import { createAiClient, DEFAULT_AI_SERVICE_URL } from '../aiClient.ts';
import type { FetchLike } from '../aiClient.ts';
import { createAiRouter } from '../aiRoutes.ts';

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
  app.use(createAiRouter(client));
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
  app.use(createAiRouter(client, { maxPdfBytes: 2048 }));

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

test('server.ts preserves existing Gemini routes alongside FastAPI proxy router', () => {
  const serverSource = readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.match(serverSource, /app\.post\(['"]\/api\/ai\/roadmap['"]/);
  assert.match(serverSource, /app\.post\(['"]\/api\/ai\/resume-analyze['"]/);
  assert.match(serverSource, /app\.post\(['"]\/api\/ai\/interview['"]/);
  assert.match(serverSource, /app\.use\(createAiRouter\(aiServiceClient\)\)/);
});
