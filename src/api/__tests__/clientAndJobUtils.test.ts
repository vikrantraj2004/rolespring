import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ApiClientError,
  buildJobsQueryString,
  createFrontendApiClient,
  mergeUniqueJobs,
} from '../client.ts';
import {
  computeSkillPreview,
  formatCategoryName,
  formatExperienceLevel,
} from '../../components/jobExplorerUtils.ts';
import type { JobRecord } from '../../types.ts';

const SAMPLE_JOB_1: JobRecord = {
  job_id: 'linkedin_1',
  source: 'linkedin',
  title: 'Software Engineer',
  description: 'Build Python APIs and React dashboards.',
  career_category_id: 'software_engineer',
  required_skills: ['python', 'react', 'node_js'],
  experience_level: 'mid_level',
  language: 'en',
  collected_at: '2026-04-30',
  company: 'Acme Corp',
  location: 'Bengaluru, Karnataka, India',
  employment_type: 'Full-time',
  source_url: 'https://www.linkedin.com/jobs/view/1',
};

const SAMPLE_JOB_2: JobRecord = {
  job_id: 'linkedin_2',
  source: 'linkedin',
  title: 'ML Engineer',
  description: 'Train ML models.',
  career_category_id: 'ai_ml_engineer',
  required_skills: ['python', 'machine_learning'],
  experience_level: 'junior',
  language: 'en',
  collected_at: '2026-05-01',
  company: 'Beta AI',
  location: 'Hyderabad, Telangana, India',
  employment_type: 'Full-time',
};

test('buildJobsQueryString encodes supported filters and pagination parameters', () => {
  assert.equal(buildJobsQueryString({}), '');
  assert.equal(
    buildJobsQueryString({
      category: 'ai_ml_engineer',
      experience_level: 'mid_level',
      skill: 'python',
      location: 'Bengaluru',
      q: 'backend',
      limit: 20,
      offset: 40,
    }),
    '?category=ai_ml_engineer&experience_level=mid_level&skill=python&location=Bengaluru&q=backend&limit=20&offset=40'
  );
});

test('mergeUniqueJobs appends next page while preventing duplicate job_id entries', () => {
  const merged = mergeUniqueJobs([SAMPLE_JOB_1], [SAMPLE_JOB_1, SAMPLE_JOB_2]);
  assert.equal(merged.length, 2);
  assert.deepEqual(
    merged.map((j) => j.job_id),
    ['linkedin_1', 'linkedin_2']
  );
});

test('createFrontendApiClient.getJobs calls relative /api/jobs and handles errors cleanly', async () => {
  let requestedUrl = '';
  const client = createFrontendApiClient(async (input) => {
    requestedUrl = String(input);
    return new Response(
      JSON.stringify({
        total: 906,
        limit: 20,
        offset: 0,
        jobs: [SAMPLE_JOB_1],
        categories: [{ career_category_id: 'software_engineer', display_name: 'Software Engineer' }],
        skill_labels: { python: 'Python', react: 'React', node_js: 'Node.js' },
        source: 'ai_service/data_pipeline/outputs/jobs_clean.jsonl',
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  });

  const res = await client.getJobs({ category: 'software_engineer', q: 'React', limit: 20, offset: 0 });
  assert.equal(requestedUrl, '/api/jobs?category=software_engineer&q=React&limit=20&offset=0');
  assert.equal(res.total, 906);
  assert.equal(res.jobs[0].job_id, 'linkedin_1');

  // HTTP 503 error
  const unavailableClient = createFrontendApiClient(async () =>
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
    () => unavailableClient.getJobs(),
    (err: unknown) =>
      err instanceof ApiClientError &&
      err.status === 503 &&
      err.code === 'AI_SERVICE_UNAVAILABLE'
  );

  // Network failure
  const networkFailClient = createFrontendApiClient(async () => {
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(
    () => networkFailClient.getJobs(),
    (err: unknown) => err instanceof ApiClientError && err.code === 'NETWORK_ERROR'
  );
});

test('JobExplorer formatting and skill preview helpers handle canonical IDs and empty skills', () => {
  assert.equal(formatExperienceLevel('mid_level'), 'Mid-Level');
  assert.equal(formatExperienceLevel('unknown'), 'Unspecified');
  assert.equal(formatCategoryName('ai_ml_engineer'), 'AI/ML Engineer');

  const skillLabels = { python: 'Python', react: 'React', node_js: 'Node.js', sql: 'SQL' };
  const preview = computeSkillPreview(
    ['React', 'Node.js'],
    ['python', 'react', 'node_js'],
    skillLabels
  );
  assert.deepEqual(preview.matchedSkillIds, ['react', 'node_js']);
  assert.deepEqual(preview.missingSkillIds, ['python']);
  assert.equal(preview.matchPercentage, 67);

  // Empty required_skills returns null instead of a fabricated 100% match
  const emptyPreview = computeSkillPreview(['React'], [], skillLabels);
  assert.equal(emptyPreview.matchPercentage, null);
});
