import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiClientError, createFrontendApiClient } from '../client.ts';
import { mergeLearningGoals, promoteAcquiredSkill } from '../../components/jobExplorerUtils.ts';
import {
  aggregateMarketSkillGaps,
  buildGenerateRoadmapPayload,
  buildOfflineFallbackRoadmap,
  buildRoadmapJobsMatchPayload,
  resolveTargetRoleCategory,
} from '../../components/roadmapUtils.ts';
import type { JobsMatchItem } from '../../types.ts';

function makeMatchItem(options: {
  jobId: string;
  title: string;
  category: JobsMatchItem['job']['career_category_id'];
  missingSkills: string[];
  description?: string;
}): JobsMatchItem {
  return {
    job: {
      job_id: options.jobId,
      source: 'linkedin',
      title: options.title,
      description: options.description ?? `${options.title} description`,
      career_category_id: options.category,
      required_skills: [...options.missingSkills],
      experience_level: 'mid_level',
      language: 'en',
      collected_at: '2026-04-30',
    },
    skill_match: {
      matched_skills: [],
      related_skills: [],
      missing_skills: options.missingSkills,
      match_percentage: 0,
      matching_method: 'exact_canonical_only',
    },
    category_matches_prediction: false,
  };
}

test('apiClient.generateRoadmap sends POST /api/ai/roadmap and returns CareerRoadmap', async () => {
  let seenUrl = '';
  let seenMethod = '';
  let seenBody = '';

  const client = createFrontendApiClient(async (input, init) => {
    seenUrl = String(input);
    seenMethod = init?.method ?? 'GET';
    seenBody = typeof init?.body === 'string' ? init.body : '';

    return new Response(
      JSON.stringify({
        roadmap: {
          role: 'AI / ML Engineer',
          overview: 'Structured ML path.',
          estimatedTime: '4 - 6 Months',
          difficulty: 'Intermediate',
          phases: [
            {
              phaseTitle: 'Phase 1',
              duration: 'Weeks 1-4',
              description: 'Bridge SQL and ML foundations.',
              skillsToLearn: ['SQL', 'Deep Learning'],
              recommendedResources: [{ title: 'ML Core', type: 'course' }],
              actionItems: ['Complete SQL pipelines'],
            },
          ],
        },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  });

  const payload = buildGenerateRoadmapPayload({
    role: 'AI / ML Engineer',
    currentSkills: ['Python'],
    experienceLevel: 'Intermediate',
    learningGoals: ['Deep Learning'],
    marketMissingSkills: ['SQL'],
    canonicalSkills: ['python'],
    careerPrediction: {
      predictions: [{ career_category_id: 'ai_ml_engineer', score: 0.91 }],
      model_name: 'tfidf_linear_svm',
      model_version: '1.0',
      score_type: 'normalized_score',
    },
  });

  const res = await client.generateRoadmap(payload);
  assert.equal(seenMethod, 'POST');
  assert.equal(seenUrl, '/api/ai/roadmap');
  assert.equal(seenBody, JSON.stringify(payload));
  assert.equal(res.roadmap.role, 'AI / ML Engineer');
  assert.equal(res.roadmap.phases.length, 1);

  const offlineClient = createFrontendApiClient(async () =>
    new Response(
      JSON.stringify({
        success: false,
        message: 'GEMINI_API_KEY not configured.',
      }),
      { status: 400, headers: { 'content-type': 'application/json' } }
    )
  );
  await assert.rejects(
    () => offlineClient.generateRoadmap(payload),
    (err: unknown) => err instanceof ApiClientError && err.status === 400
  );
});

test('resolveTargetRoleCategory and buildRoadmapJobsMatchPayload never emit invalid categories', () => {
  assert.equal(resolveTargetRoleCategory('AI / ML Engineer'), 'ai_ml_engineer');
  assert.equal(resolveTargetRoleCategory('Full Stack Developer'), 'software_engineer');
  assert.equal(resolveTargetRoleCategory('Data Scientist'), 'data_analyst');
  assert.equal(resolveTargetRoleCategory('UX/UI Designer'), 'ux_ui_designer');
  assert.equal(resolveTargetRoleCategory('Quantum Blockchain Architect'), undefined);

  const canonicalPayload = buildRoadmapJobsMatchPayload(
    'AI / ML Engineer',
    ['Python', 'Communication'],
    20
  );
  assert.equal(canonicalPayload.category, 'ai_ml_engineer');
  assert.equal(canonicalPayload.q, undefined);
  assert.deepEqual(canonicalPayload.candidate_skills, ['Python', 'Communication']);

  const customPayload = buildRoadmapJobsMatchPayload(
    'Quantum Blockchain Architect',
    ['Python'],
    20
  );
  assert.equal(customPayload.category, undefined);
  assert.equal(customPayload.q, 'Quantum Blockchain Architect');
});

test('aggregateMarketSkillGaps filters strictly by role relevance and avoids unrelated jobs', () => {
  const matches: JobsMatchItem[] = [
    makeMatchItem({
      jobId: 'ml_1',
      title: 'Machine Learning Engineer',
      category: 'ai_ml_engineer',
      missingSkills: ['python', 'deep_learning', 'sql'],
    }),
    makeMatchItem({
      jobId: 'ml_2',
      title: 'Applied AI Engineer',
      category: 'ai_ml_engineer',
      missingSkills: ['python', 'machine_learning', 'sql'],
    }),
    makeMatchItem({
      jobId: 'fin_1',
      title: 'Senior Accountant',
      category: 'finance_associate',
      missingSkills: ['excel', 'power_bi'],
    }),
  ];

  // Canonical target role filters out finance_associate jobs and orders by frequency then name
  const mlGaps = aggregateMarketSkillGaps({
    matches,
    targetRole: 'AI / ML Engineer',
    candidateSkills: ['Python'],
    learningGoals: ['Deep Learning'],
  });
  assert.equal(mlGaps.relevantJobCount, 2);
  assert.deepEqual(
    mlGaps.gaps.map((g) => g.skillId),
    ['sql', 'deep_learning', 'machine_learning']
  );
  assert.equal(mlGaps.gaps.find((g) => g.skillId === 'deep_learning')?.alreadyInGoals, true);
  assert.equal(mlGaps.gaps.find((g) => g.skillId === 'excel'), undefined);

  // Unrelated custom role produces 0 relevant gaps instead of blindly aggregating unrelated jobs
  const unrelatedGaps = aggregateMarketSkillGaps({
    matches,
    targetRole: 'Embedded Rust Robotics Engineer',
    candidateSkills: ['Python'],
  });
  assert.equal(unrelatedGaps.relevantJobCount, 0);
  assert.deepEqual(unrelatedGaps.gaps, []);
});

test('buildGenerateRoadmapPayload and Mark Acquired keep learningGoals separate from candidateSkills', () => {
  const candidateSkills = ['Python'];
  const initialGoals: string[] = [];

  const { mergedGoals } = mergeLearningGoals(candidateSkills, initialGoals, ['SQL', 'Deep Learning', 'Python']);
  assert.deepEqual(candidateSkills, ['Python']);
  assert.deepEqual(mergedGoals, ['SQL', 'Deep Learning']);

  const payloadBeforeAcquire = buildGenerateRoadmapPayload({
    role: 'AI / ML Engineer',
    currentSkills: candidateSkills,
    experienceLevel: 'Intermediate',
    learningGoals: mergedGoals,
    marketMissingSkills: ['SQL', 'PostgreSQL', 'Python'],
  });
  assert.deepEqual(payloadBeforeAcquire.currentSkills, ['Python']);
  assert.deepEqual(payloadBeforeAcquire.learningGoals, ['SQL', 'Deep Learning']);
  assert.deepEqual(payloadBeforeAcquire.marketMissingSkills, ['SQL', 'PostgreSQL']);

  // Fallback roadmap reflects both possessed skills and target gaps
  const fallback = buildOfflineFallbackRoadmap({
    role: 'AI / ML Engineer',
    currentSkills: candidateSkills,
    experienceLevel: 'Intermediate',
    learningGoals: mergedGoals,
    marketMissingSkills: ['PostgreSQL'],
  });
  assert.match(fallback.overview, /Python/);
  assert.deepEqual(fallback.phases[0].skillsToLearn, ['SQL', 'Deep Learning', 'PostgreSQL']);

  // Only explicit Mark Acquired moves SQL from learningGoals into candidateSkills
  const { nextSkills, nextGoals } = promoteAcquiredSkill(candidateSkills, mergedGoals, 'SQL');
  assert.deepEqual(nextSkills, ['Python', 'SQL']);
  assert.deepEqual(nextGoals, ['Deep Learning']);
});
