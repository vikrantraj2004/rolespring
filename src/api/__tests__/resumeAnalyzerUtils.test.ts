import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiClientError, createFrontendApiClient } from '../client.ts';
import {
  CAREER_MODEL_LIMITATION_NOTES,
  MAX_PDF_FILE_SIZE_BYTES,
  buildCareerPredictPayload,
  buildNlpExtractPayload,
  formatFileSize,
  formatNormalizedScore,
  getCareerCategoryLabel,
  mergeCandidateSkills,
  validatePdfFile,
} from '../../components/resumeAnalyzerUtils.ts';

test('buildNlpExtractPayload and buildCareerPredictPayload match backend contracts', () => {
  const nlpPayload = buildNlpExtractPayload('  Built Python and React APIs.  ', 'res_42');
  assert.deepEqual(nlpPayload, {
    document_id: 'res_42',
    document_type: 'resume',
    language: 'en',
    text: 'Built Python and React APIs.',
  });

  const careerPayload = buildCareerPredictPayload('  Built Python ML models.  ', 3);
  assert.deepEqual(careerPayload, {
    text: 'Built Python ML models.',
    language: 'en',
    top_k: 3,
  });

  // Clamps top_k to schema bounds [1, 7]
  assert.equal(buildCareerPredictPayload('text', 99).top_k, 7);
  assert.equal(buildCareerPredictPayload('text', 0).top_k, 1);
});

test('apiClient.extractSkills and apiClient.predictCareer call Express endpoints and handle errors', async () => {
  const calls: Array<{ url: string; method?: string; body?: string }> = [];

  const client = createFrontendApiClient(async (input, init) => {
    const url = String(input);
    calls.push({
      url,
      method: init?.method,
      body: typeof init?.body === 'string' ? init.body : undefined,
    });

    if (url === '/api/ai/nlp/extract-skills') {
      return new Response(
        JSON.stringify({
          document_id: 'res_1',
          extracted_skills: [
            {
              skill_id: 'python',
              canonical_name: 'Python',
              matched_text: 'Python',
              match_type: 'exact',
              confidence: 1.0,
              evidence: 'Built Python APIs',
            },
          ],
          unmapped_terms: ['Docker'],
          pipeline_version: 'nlp_engine-1.0.0',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (url === '/api/ai/career/predict?model_type=svm') {
      return new Response(
        JSON.stringify({
          predictions: [
            { career_category_id: 'ai_ml_engineer', score: 0.6112 },
            { career_category_id: 'software_engineer', score: 0.2132 },
          ],
          model_name: 'tfidf_linear_svm',
          model_version: '1.0.0',
          score_type: 'normalized_score',
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
  });

  const nlpRes = await client.extractSkills(buildNlpExtractPayload('Built Python APIs and Docker', 'res_1'));
  assert.equal(nlpRes.extracted_skills[0].skill_id, 'python');
  assert.deepEqual(nlpRes.unmapped_terms, ['Docker']);

  const predRes = await client.predictCareer(buildCareerPredictPayload('Built Python ML models'), {
    modelType: 'svm',
  });
  assert.equal(predRes.model_name, 'tfidf_linear_svm');
  assert.equal(predRes.score_type, 'normalized_score');
  assert.equal(predRes.predictions[0].career_category_id, 'ai_ml_engineer');

  assert.deepEqual(
    calls.map((c) => `${c.method} ${c.url}`),
    ['POST /api/ai/nlp/extract-skills', 'POST /api/ai/career/predict?model_type=svm']
  );

  // Graceful 503 failure
  const offlineClient = createFrontendApiClient(async () =>
    new Response(
      JSON.stringify({
        success: false,
        code: 'AI_SERVICE_UNAVAILABLE',
        message: 'AI service is currently unavailable.',
      }),
      { status: 503, headers: { 'content-type': 'application/json' } }
    )
  );
  await assert.rejects(
    () => offlineClient.predictCareer(buildCareerPredictPayload('Python'), { modelType: 'svm' }),
    (err: unknown) => err instanceof ApiClientError && err.status === 503
  );
});

test('mergeCandidateSkills preserves existing manual skills and prevents case-insensitive duplicates', () => {
  const existing = ['React', 'TypeScript', 'AWS'];
  const incoming = ['python', 'react', 'Node.js', 'node.js', '  ', 'Docker'];
  const result = mergeCandidateSkills(existing, incoming);

  assert.deepEqual(result.merged, ['React', 'TypeScript', 'AWS', 'python', 'Node.js', 'Docker']);
  assert.deepEqual(result.added, ['python', 'Node.js', 'Docker']);
  // Original array is never mutated
  assert.deepEqual(existing, ['React', 'TypeScript', 'AWS']);
});

test('score formatting and model limitation caveats reflect normalized_score and dataset gaps', () => {
  assert.equal(formatNormalizedScore(0.61117), '0.611');
  assert.equal(formatNormalizedScore(0.61117).includes('%'), false);
  assert.equal(getCareerCategoryLabel('ai_ml_engineer'), 'AI/ML Engineer');
  assert.equal(getCareerCategoryLabel('ux_ui_designer'), 'UX/UI Designer');

  const joinedNotes = CAREER_MODEL_LIMITATION_NOTES.join(' ');
  assert.match(joinedNotes, /ux_ui_designer/i);
  assert.match(joinedNotes, /0 training records/i);
  assert.match(joinedNotes, /consultant/i);
  assert.match(joinedNotes, /normalized_score/i);
});

test('validatePdfFile and formatFileSize validate PDF extension, MIME type, empty files, and size limit', () => {
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2.0 KB');
  assert.equal(formatFileSize(MAX_PDF_FILE_SIZE_BYTES), '5.00 MB');

  assert.equal(
    validatePdfFile({ name: 'resume.pdf', type: 'application/pdf', size: 1024 }),
    null
  );
  // Some browsers omit MIME type on drag-and-drop; .pdf extension is still accepted
  assert.equal(
    validatePdfFile({ name: 'RESUME.PDF', type: '', size: 4096 }),
    null
  );

  assert.match(
    validatePdfFile({ name: 'resume.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 1024 }) ?? '',
    /only pdf/i
  );
  assert.match(
    validatePdfFile({ name: 'fake.pdf', type: 'text/plain', size: 1024 }) ?? '',
    /only pdf/i
  );
  assert.match(
    validatePdfFile({ name: 'empty.pdf', type: 'application/pdf', size: 0 }) ?? '',
    /empty/i
  );
  assert.match(
    validatePdfFile({ name: 'huge.pdf', type: 'application/pdf', size: MAX_PDF_FILE_SIZE_BYTES + 1 }) ?? '',
    /5 MB upload limit/i
  );
});

test('apiClient.extractResumePdf uploads multipart FormData and integrates with existing analysis payloads', async () => {
  const seenRequests: Array<{ url: string; method?: string; hasFile: boolean; fileName?: string }> = [];

  const client = createFrontendApiClient(async (input, init) => {
    const url = String(input);
    const body = init?.body;
    const formEntry = body instanceof FormData ? body.get('file') : null;
    seenRequests.push({
      url,
      method: init?.method,
      hasFile: formEntry !== null && typeof formEntry !== 'string',
      fileName: formEntry && typeof formEntry !== 'string' && 'name' in formEntry ? (formEntry as File).name : undefined,
    });

    if (url === '/api/ai/resume/extract-pdf') {
      return new Response(
        JSON.stringify({
          filename: 'candidate.pdf',
          file_size_bytes: 1840,
          page_count: 1,
          character_count: 48,
          extracted_text: 'Built Python APIs, SQL schemas, and React UIs.',
          truncated: false,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ message: 'Not found' }), { status: 404 });
  });

  const blob = new Blob(['%PDF-1.4 mock content'], { type: 'application/pdf' });
  const extracted = await client.extractResumePdf(blob, { filename: 'candidate.pdf' });

  assert.equal(seenRequests.length, 1);
  assert.equal(seenRequests[0].method, 'POST');
  assert.equal(seenRequests[0].url, '/api/ai/resume/extract-pdf');
  assert.equal(seenRequests[0].hasFile, true);
  assert.equal(seenRequests[0].fileName, 'candidate.pdf');
  assert.equal(extracted.page_count, 1);

  // Simulate user reviewing/editing extracted text before submitting to existing NLP/Career payloads
  const editedText = `${extracted.extracted_text}\nDocker deployment.`;
  const nlpPayload = buildNlpExtractPayload(editedText, 'resume_ui_1');
  const careerPayload = buildCareerPredictPayload(editedText, 3);
  assert.match(nlpPayload.text, /Docker deployment\./);
  assert.match(careerPayload.text, /Built Python APIs/);

  // Validation / backend errors map into ApiClientError cleanly
  const errClient = createFrontendApiClient(async () =>
    new Response(
      JSON.stringify({
        success: false,
        code: 'AI_VALIDATION_ERROR',
        message: 'This PDF is encrypted or password-protected.',
      }),
      { status: 422, headers: { 'content-type': 'application/json' } }
    )
  );
  await assert.rejects(
    () => errClient.extractResumePdf(blob, { filename: 'locked.pdf' }),
    (err: unknown) =>
      err instanceof ApiClientError &&
      err.status === 422 &&
      /encrypted or password-protected/i.test(err.message)
  );

  // Plain-text 413 gateway rejection (e.g., Vercel 4.5 MB limit) produces a clean PDF_TOO_LARGE error
  const edge413Client = createFrontendApiClient(async () =>
    new Response('Request Entity Too Large', { status: 413, headers: { 'content-type': 'text/plain' } })
  );
  await assert.rejects(
    () => edge413Client.extractResumePdf(blob, { filename: 'oversized.pdf' }),
    (err: unknown) =>
      err instanceof ApiClientError &&
      err.status === 413 &&
      err.code === 'PDF_TOO_LARGE'
  );
});
