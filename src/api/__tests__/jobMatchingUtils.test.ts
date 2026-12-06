import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiClientError, createFrontendApiClient } from '../client.ts';
import {
  DEFAULT_SKILL_LABELS,
  JOB_MATCH_LIMITATION_NOTE,
  buildJobsMatchPayload,
  formatRelatedSkillPair,
  getSkillDisplayName,
  mergeLearningGoals,
  promoteAcquiredSkill,
  summarizeCandidateProfileForMatching,
} from '../../components/jobExplorerUtils.ts';

test('buildJobsMatchPayload constructs valid JobsMatchRequest with clamped limit', () => {
  const payload = buildJobsMatchPayload({
    candidateSkills: [' React ', 'Node.js', 'AWS', '  '],
    category: 'software_engineer',
    experienceLevel: 'mid_level',
    location: ' Bengaluru ',
    q: ' backend ',
    limit: 20,
  });

  assert.deepEqual(payload, {
    candidate_skills: ['React', 'Node.js', 'AWS'],
    category: 'software_engineer',
    experience_level: 'mid_level',
    location: 'Bengaluru',
    q: 'backend',
    limit: 20,
    include_semantic_relations: true,
    predict_career: false,
    language: 'en',
  });

  assert.equal(
    buildJobsMatchPayload({ candidateSkills: ['Python'], limit: 200 }).limit,
    50
  );
  assert.equal(
    buildJobsMatchPayload({ candidateSkills: ['Python'], limit: 0 }).limit,
    1
  );
});

test('apiClient.matchJobs calls POST /api/jobs/match and returns skill gaps and errors cleanly', async () => {
  let seenUrl = '';
  let seenMethod = '';
  let seenBody = '';

  const client = createFrontendApiClient(async (input, init) => {
    seenUrl = String(input);
    seenMethod = init?.method ?? 'GET';
    seenBody = typeof init?.body === 'string' ? init.body : '';

    return new Response(
      JSON.stringify({
        candidate_profile: {
          canonical_skill_ids: ['react', 'node_js', 'machine_learning'],
          unmapped_skills: ['AWS'],
          extracted_skills: [],
          career_prediction: null,
        },
        total_candidates_evaluated: 120,
        matches: [
          {
            job: {
              job_id: 'linkedin_100',
              source: 'linkedin',
              title: 'Full Stack ML Engineer',
              description: 'Build ML apps.',
              career_category_id: 'ai_ml_engineer',
              required_skills: ['python', 'deep_learning', 'react'],
              experience_level: 'mid_level',
              language: 'en',
              collected_at: '2026-04-30',
              company: 'RoleSpring Labs',
              location: 'Bengaluru, Karnataka, India',
              employment_type: 'Full-time',
            },
            skill_match: {
              matched_skills: ['react'],
              related_skills: [
                {
                  candidate_skill_id: 'machine_learning',
                  required_skill_id: 'deep_learning',
                  similarity_score: 0.5546,
                },
              ],
              missing_skills: ['python', 'deep_learning'],
              match_percentage: 33.33,
              matching_method: 'exact_canonical_with_semantic_relations',
            },
            category_matches_prediction: false,
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  });

  const req = buildJobsMatchPayload({
    candidateSkills: ['React', 'Node.js', 'Machine Learning', 'AWS'],
    limit: 20,
  });
  const res = await client.matchJobs(req);

  assert.equal(seenMethod, 'POST');
  assert.equal(seenUrl, '/api/jobs/match');
  assert.equal(seenBody, JSON.stringify(req));
  assert.deepEqual(res.candidate_profile.unmapped_skills, ['AWS']);
  assert.equal(res.matches[0].skill_match.match_percentage, 33.33);
  assert.deepEqual(res.matches[0].skill_match.matched_skills, ['react']);
  assert.deepEqual(res.matches[0].skill_match.missing_skills, ['python', 'deep_learning']);

  // Service unavailable error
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
    () => unavailableClient.matchJobs(req),
    (err: unknown) =>
      err instanceof ApiClientError &&
      err.status === 503 &&
      err.code === 'AI_SERVICE_UNAVAILABLE'
  );
});

test('skill gap display helpers format canonical labels, related pairs, and limitation notes', () => {
  assert.equal(getSkillDisplayName('node_js', DEFAULT_SKILL_LABELS), 'Node.js');
  assert.equal(getSkillDisplayName('power_bi', DEFAULT_SKILL_LABELS), 'Power BI');

  const formatted = formatRelatedSkillPair(
    {
      candidate_skill_id: 'machine_learning',
      required_skill_id: 'deep_learning',
      similarity_score: 0.5546,
    },
    DEFAULT_SKILL_LABELS
  );
  assert.equal(formatted, 'Machine Learning → Deep Learning (similarity 0.55)');

  assert.match(JOB_MATCH_LIMITATION_NOTE, /906/);
  assert.match(JOB_MATCH_LIMITATION_NOTE, /ux_ui_designer/);
  assert.match(JOB_MATCH_LIMITATION_NOTE, /16-skill/);
});

test('adding missing skills to learningGoals never mutates candidateSkills or inflates POST /api/jobs/match', async () => {
  const candidateSkills = ['React', 'Communication'];
  const existingGoals: string[] = [];

  // Adding missing job skills ("Python", "SQL", plus already-possessed "react")
  const { mergedGoals, addedGoals } = mergeLearningGoals(
    candidateSkills,
    existingGoals,
    ['Python', 'SQL', 'react', 'python']
  );

  assert.deepEqual(addedGoals, ['Python', 'SQL']);
  assert.deepEqual(mergedGoals, ['Python', 'SQL']);
  // Candidate skills remain completely unchanged
  assert.deepEqual(candidateSkills, ['React', 'Communication']);

  // Subsequent POST /api/jobs/match payload still only sends possessed candidateSkills
  const sentBodies: any[] = [];
  const client = createFrontendApiClient(async (_input, init) => {
    const parsed = JSON.parse(String(init?.body ?? '{}'));
    sentBodies.push(parsed);
    const hasPython = (parsed.candidate_skills as string[]).includes('Python');
    return new Response(
      JSON.stringify({
        candidate_profile: {
          canonical_skill_ids: hasPython ? ['react', 'communication', 'python'] : ['react', 'communication'],
          unmapped_skills: [],
          extracted_skills: [],
          career_prediction: null,
        },
        total_candidates_evaluated: 1,
        matches: [
          {
            job: {
              job_id: 'j1',
              source: 'linkedin',
              title: 'Full Stack Engineer',
              description: 'Python and React.',
              career_category_id: 'software_engineer',
              required_skills: ['react', 'python', 'sql'],
              experience_level: 'mid_level',
              language: 'en',
              collected_at: '2026-04-30',
            },
            skill_match: {
              matched_skills: hasPython ? ['react', 'python'] : ['react'],
              related_skills: [],
              missing_skills: hasPython ? ['sql'] : ['python', 'sql'],
              match_percentage: hasPython ? 66.67 : 33.33,
              matching_method: 'exact_canonical_with_semantic_relations',
            },
            category_matches_prediction: false,
          },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  });

  const payloadAfterGoalAdd = buildJobsMatchPayload({ candidateSkills, limit: 20 });
  assert.deepEqual(payloadAfterGoalAdd.candidate_skills, ['React', 'Communication']);
  const matchBeforeAcquisition = await client.matchJobs(payloadAfterGoalAdd);
  assert.equal(matchBeforeAcquisition.matches[0].skill_match.match_percentage, 33.33);
  assert.deepEqual(sentBodies[0].candidate_skills, ['React', 'Communication']);

  // Only after explicit user confirmation ("Mark Acquired") does Python enter candidateSkills
  const { nextSkills, nextGoals } = promoteAcquiredSkill(candidateSkills, mergedGoals, 'Python');
  assert.deepEqual(nextSkills, ['React', 'Communication', 'Python']);
  assert.deepEqual(nextGoals, ['SQL']);

  const payloadAfterAcquire = buildJobsMatchPayload({ candidateSkills: nextSkills, limit: 20 });
  const matchAfterAcquire = await client.matchJobs(payloadAfterAcquire);
  assert.equal(matchAfterAcquire.matches[0].skill_match.match_percentage, 66.67);
});

test('summarizeCandidateProfileForMatching highlights canonical vs unmapped skills and low coverage', () => {
  const softOnlySummary = summarizeCandidateProfileForMatching(
    {
      canonical_skill_ids: ['communication'],
      unmapped_skills: ['Problem Solving', 'Adaptability'],
    },
    3
  );
  assert.deepEqual(softOnlySummary.canonicalSkillIds, ['communication']);
  assert.deepEqual(softOnlySummary.unmappedSkills, ['Problem Solving', 'Adaptability']);
  assert.equal(softOnlySummary.onlyGenericSoftSkills, true);
  assert.equal(softOnlySummary.hasLowCanonicalCoverage, true);
  assert.ok(softOnlySummary.guidanceMessage);
  assert.match(softOnlySummary.guidanceMessage, /Holographic Resume Optimizer/);
  assert.match(softOnlySummary.guidanceMessage, /AI Career Roadmap/);

  const zeroCanonicalSummary = summarizeCandidateProfileForMatching(
    {
      canonical_skill_ids: [],
      unmapped_skills: ['AWS', 'Docker'],
    },
    2
  );
  assert.equal(zeroCanonicalSummary.hasLowCanonicalCoverage, true);
  assert.equal(zeroCanonicalSummary.onlyGenericSoftSkills, false);
  assert.ok(zeroCanonicalSummary.guidanceMessage);
  assert.match(zeroCanonicalSummary.guidanceMessage, /never auto-converted/i);

  const strongSummary = summarizeCandidateProfileForMatching(
    {
      canonical_skill_ids: ['react', 'typescript', 'node_js', 'communication'],
      unmapped_skills: ['AWS'],
    },
    5
  );
  assert.equal(strongSummary.hasLowCanonicalCoverage, false);
  assert.equal(strongSummary.onlyGenericSoftSkills, false);
  assert.equal(strongSummary.guidanceMessage, null);
});
