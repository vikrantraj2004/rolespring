import test from 'node:test';
import assert from 'node:assert/strict';
import { ApiClientError, createFrontendApiClient } from '../client.ts';
import { performLogout, resolveAppAuthView } from '../authSession.ts';
import {
  buildResumeSavePayload,
  hydrateDashboardAndProfile,
  isUnauthorizedError,
  persistProfilePatch,
  persistRoadmapCheckedActions,
  saveResumeAnalysisIfChanged,
  syncInterviewSessionUpdate,
} from '../persistenceSync.ts';
import type {
  BackendAuthUser,
  DashboardSummaryData,
  PersistedCareerRoadmap,
  PersistedInterviewSession,
  PersistedResumeAnalysis,
} from '../../types.ts';

const SAMPLE_PROFILE: BackendAuthUser = {
  id: 'usr_1',
  name: 'Alex Rivera',
  email: 'alex@rolespring.com',
  targetRole: 'AI / ML Engineer',
  experienceLevel: 'Intermediate',
  skills: ['Python', 'TypeScript'],
  learningGoals: ['PyTorch'],
  completedGoalsCount: 2,
  practiceRuns: 3,
  createdAt: '2026-12-06T10:00:00.000Z',
  updatedAt: '2026-12-06T12:00:00.000Z',
};

const SAMPLE_DASHBOARD: DashboardSummaryData = {
  profile: SAMPLE_PROFILE,
  resumes: {
    totalCount: 1,
    latest: {
      id: 'res_1',
      targetRole: 'AI / ML Engineer',
      pdfFilename: 'alex_cv.pdf',
      pdfPageCount: 2,
      pdfCharacterCount: 1800,
      overallScore: 88,
      impactScore: 84,
      grammarRating: 'Strong',
      createdAt: '2026-12-06T10:15:00.000Z',
      updatedAt: '2026-12-06T10:15:00.000Z',
    },
  },
  roadmap: {
    totalCount: 1,
    latest: {
      id: 'rm_1',
      role: 'AI / ML Engineer',
      estimatedTime: '12 weeks',
      difficulty: 'Intermediate',
      experienceLevel: 'Intermediate',
      phaseCount: 3,
      totalActions: 6,
      completedActions: 2,
      completedPhases: 1,
      progressPercentage: 33,
      createdAt: '2026-12-06T10:20:00.000Z',
      updatedAt: '2026-12-06T11:00:00.000Z',
    },
  },
  interviews: {
    totalSessions: 2,
    activeSessions: 1,
    completedSessions: 1,
    practiceRuns: 3,
    latest: {
      id: 'int_1',
      role: 'AI / ML Engineer',
      currentQuestionIdx: 1,
      sessionActive: true,
      createdAt: '2026-12-06T11:30:00.000Z',
      updatedAt: '2026-12-06T11:45:00.000Z',
    },
  },
};

test('profile hydration, dashboard loading, and profile update send relative URLs with credentials', async () => {
  const requests: Array<{ url: string; method?: string; credentials?: RequestCredentials; body?: any }> = [];

  const client = createFrontendApiClient(async (input, init) => {
    const url = String(input);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    requests.push({ url, method: init?.method, credentials: init?.credentials, body });

    if (url === '/api/profile' && init?.method === 'GET') {
      return new Response(JSON.stringify({ success: true, profile: SAMPLE_PROFILE }), { status: 200 });
    }
    if (url === '/api/dashboard' && init?.method === 'GET') {
      return new Response(JSON.stringify({ success: true, dashboard: SAMPLE_DASHBOARD }), { status: 200 });
    }
    if (url === '/api/profile' && init?.method === 'PATCH') {
      return new Response(
        JSON.stringify({
          success: true,
          profile: { ...SAMPLE_PROFILE, name: body.name, targetRole: body.targetRole },
        }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ success: false }), { status: 404 });
  });

  const hydrated = await hydrateDashboardAndProfile(client);
  assert.equal(hydrated.profile.name, 'Alex Rivera');
  assert.equal(hydrated.dashboard.resumes.totalCount, 1);
  assert.equal(hydrated.dashboard.roadmap.latest?.completedActions, 2);
  assert.equal(hydrated.dashboard.interviews.practiceRuns, 3);

  const patchRes = await persistProfilePatch(
    { name: 'Alex M. Rivera', targetRole: 'ML Platform Engineer' },
    client
  );
  assert.equal(patchRes.ok, true);
  assert.equal(patchRes.profile?.name, 'Alex M. Rivera');
  assert.equal(patchRes.profile?.targetRole, 'ML Platform Engineer');

  for (const req of requests) {
    assert.ok(req.url.startsWith('/api/'), `Expected relative path, got ${req.url}`);
    assert.equal(req.credentials, 'include');
  }
});

test('resume save, retrieval, deduplication, binary avoidance, and deletion', async () => {
  const savedRecord: PersistedResumeAnalysis = {
    id: 'res_10',
    userId: 'usr_1',
    targetRole: 'Software Engineer',
    resumeText: 'Built React and Node.js applications with PostgreSQL.',
    pdfFilename: 'resume.pdf',
    pdfPageCount: 1,
    pdfCharacterCount: 54,
    feedback: {
      overallScore: 86,
      grammarRating: 'Strong',
      impactScore: 82,
      critique: 'Clear impact metrics.',
      improvedBulletPoints: [],
      suggestedKeywords: ['PostgreSQL'],
    },
    nlpResult: null,
    careerPrediction: null,
    createdAt: '2026-12-06T12:00:00.000Z',
    updatedAt: '2026-12-06T12:00:00.000Z',
  };

  let savePostCalls = 0;
  let deleteCalled = false;

  const client = createFrontendApiClient(async (input, init) => {
    const url = String(input);
    assert.equal(init?.credentials, 'include');

    if (url === '/api/resumes' && init?.method === 'POST') {
      savePostCalls += 1;
      const body = JSON.parse(String(init.body));
      assert.equal('pdfBuffer' in body, false);
      assert.equal('file' in body, false);
      return new Response(
        JSON.stringify({
          success: true,
          deduplicated: savePostCalls > 1,
          analysis: savedRecord,
        }),
        { status: savePostCalls > 1 ? 200 : 201 }
      );
    }

    if (url === '/api/resumes?limit=20&offset=0' && init?.method === 'GET') {
      return new Response(
        JSON.stringify({
          success: true,
          items: [
            {
              id: savedRecord.id,
              userId: savedRecord.userId,
              targetRole: savedRecord.targetRole,
              resumePreview: savedRecord.resumeText,
              resumeCharacterCount: savedRecord.resumeText.length,
              pdfFilename: savedRecord.pdfFilename,
              pdfPageCount: savedRecord.pdfPageCount,
              pdfCharacterCount: savedRecord.pdfCharacterCount,
              overallScore: 86,
              impactScore: 82,
              grammarRating: 'Strong',
              hasNlpResult: false,
              hasCareerPrediction: false,
              createdAt: savedRecord.createdAt,
              updatedAt: savedRecord.updatedAt,
            },
          ],
          total: 1,
          limit: 20,
          offset: 0,
        }),
        { status: 200 }
      );
    }

    if (url === '/api/resumes/res_10' && init?.method === 'GET') {
      return new Response(JSON.stringify({ success: true, analysis: savedRecord }), { status: 200 });
    }

    if (url === '/api/resumes/res_10' && init?.method === 'DELETE') {
      deleteCalled = true;
      return new Response(JSON.stringify({ success: true, deletedId: 'res_10' }), { status: 200 });
    }

    return new Response(JSON.stringify({ success: false }), { status: 404 });
  });

  // Failed analysis (all outputs null) must not produce a save payload
  assert.equal(
    buildResumeSavePayload({
      targetRole: 'Software Engineer',
      resumeText: 'Some text',
      uploadedPdf: null,
      feedback: null,
      nlpResult: null,
      careerPrediction: null,
    }),
    null
  );

  const payload = buildResumeSavePayload({
    targetRole: 'Software Engineer',
    resumeText: savedRecord.resumeText,
    uploadedPdf: {
      filename: 'resume.pdf',
      file_size_bytes: 12345,
      page_count: 1,
      character_count: 54,
      extracted_text: savedRecord.resumeText,
    },
    feedback: savedRecord.feedback,
    nlpResult: null,
    careerPrediction: null,
  });
  assert.ok(payload);

  const firstSave = await saveResumeAnalysisIfChanged(payload!, null, client);
  assert.equal(firstSave.ok, true);
  assert.equal(firstSave.skipped, false);
  assert.equal(firstSave.deduplicated, false);
  assert.equal(savePostCalls, 1);

  // Duplicate signature is skipped client-side without extra POST
  const duplicateClientSkip = await saveResumeAnalysisIfChanged(payload!, firstSave.signature, client);
  assert.equal(duplicateClientSkip.ok, true);
  assert.equal(duplicateClientSkip.skipped, true);
  assert.equal(savePostCalls, 1);

  // Backend deduplication response is also handled cleanly
  const backendDedup = await saveResumeAnalysisIfChanged(payload!, 'different-sig', client);
  assert.equal(backendDedup.ok, true);
  assert.equal(backendDedup.deduplicated, true);

  const list = await client.listResumes({ limit: 20, offset: 0 });
  assert.equal(list.items.length, 1);
  const fetched = await client.getResume('res_10');
  assert.equal(fetched.resumeText, savedRecord.resumeText);

  const del = await client.deleteResume('res_10');
  assert.equal(deleteCalled, true);
  assert.equal(del.deletedId, 'res_10');
});

test('roadmap creation, restoration, and checkedActions PATCH persistence', async () => {
  const storedRoadmap: PersistedCareerRoadmap = {
    id: 'rm_42',
    userId: 'usr_1',
    role: 'AI / ML Engineer',
    overview: 'Master Python and PyTorch.',
    estimatedTime: '12 weeks',
    difficulty: 'Intermediate',
    experienceLevel: 'Beginner',
    phases: [
      {
        phaseTitle: 'Phase 1',
        duration: '4 weeks',
        description: 'Foundations',
        skillsToLearn: ['Python'],
        recommendedResources: [{ title: 'Python Docs', type: 'article' }],
        actionItems: ['Task A', 'Task B'],
      },
    ],
    checkedActions: {},
    createdAt: '2026-12-06T12:00:00.000Z',
    updatedAt: '2026-12-06T12:00:00.000Z',
  };

  let patchPayloadSeen: any = null;

  const client = createFrontendApiClient(async (input, init) => {
    const url = String(input);
    assert.equal(init?.credentials, 'include');

    if (url === '/api/roadmaps' && init?.method === 'POST') {
      return new Response(JSON.stringify({ success: true, roadmap: storedRoadmap }), { status: 201 });
    }
    if (url === '/api/roadmaps?limit=20&offset=0' && init?.method === 'GET') {
      return new Response(
        JSON.stringify({
          success: true,
          items: [{ ...storedRoadmap, checkedActions: { '0-0': true } }],
          total: 1,
          limit: 20,
          offset: 0,
        }),
        { status: 200 }
      );
    }
    if (url === '/api/roadmaps/rm_42' && init?.method === 'PATCH') {
      patchPayloadSeen = JSON.parse(String(init.body));
      return new Response(
        JSON.stringify({
          success: true,
          roadmap: { ...storedRoadmap, checkedActions: patchPayloadSeen.checkedActions },
        }),
        { status: 200 }
      );
    }
    return new Response(JSON.stringify({ success: false }), { status: 404 });
  });

  const created = await client.createRoadmap({
    role: storedRoadmap.role,
    overview: storedRoadmap.overview,
    estimatedTime: storedRoadmap.estimatedTime,
    difficulty: storedRoadmap.difficulty,
    experienceLevel: storedRoadmap.experienceLevel,
    phases: storedRoadmap.phases,
    checkedActions: {},
  });
  assert.equal(created.id, 'rm_42');

  const patchRes = await persistRoadmapCheckedActions('rm_42', { '0-0': true }, client);
  assert.equal(patchRes.ok, true);
  assert.deepEqual(patchPayloadSeen, { checkedActions: { '0-0': true } });
  assert.deepEqual(patchRes.roadmap?.checkedActions, { '0-0': true });

  const restored = await client.listRoadmaps({ limit: 20, offset: 0 });
  assert.equal(restored.items[0].id, 'rm_42');
  assert.deepEqual(restored.items[0].checkedActions, { '0-0': true });
});

test('interview session creation, restoration, and message updates via PATCH', async () => {
  const initialSession: PersistedInterviewSession = {
    id: 'int_99',
    userId: 'usr_1',
    role: 'Software Engineer',
    currentQuestionIdx: 0,
    sessionActive: true,
    messages: [
      {
        id: 'init',
        sender: 'interviewer',
        text: 'Tell me about a challenging bug.',
        timestamp: '10:00 AM',
      },
    ],
    createdAt: '2026-12-06T12:00:00.000Z',
    updatedAt: '2026-12-06T12:00:00.000Z',
  };

  let createCount = 0;
  let patchCount = 0;

  const client = createFrontendApiClient(async (input, init) => {
    const url = String(input);
    assert.equal(init?.credentials, 'include');

    if (url === '/api/interviews' && init?.method === 'POST') {
      createCount += 1;
      return new Response(JSON.stringify({ success: true, session: initialSession }), { status: 201 });
    }
    if (url === '/api/interviews/int_99' && init?.method === 'PATCH') {
      patchCount += 1;
      const body = JSON.parse(String(init.body));
      return new Response(
        JSON.stringify({
          success: true,
          session: { ...initialSession, ...body },
        }),
        { status: 200 }
      );
    }
    if (url === '/api/interviews/int_99' && init?.method === 'GET') {
      return new Response(JSON.stringify({ success: true, session: initialSession }), { status: 200 });
    }
    return new Response(JSON.stringify({ success: false }), { status: 404 });
  });

  const created = await client.createInterview({
    role: 'Software Engineer',
    currentQuestionIdx: 0,
    sessionActive: true,
    messages: initialSession.messages,
  });
  assert.equal(created.id, 'int_99');

  const updated = await syncInterviewSessionUpdate(
    'int_99',
    {
      currentQuestionIdx: 1,
      sessionActive: true,
      messages: [
        ...initialSession.messages,
        {
          id: 'u1',
          sender: 'user',
          text: 'I diagnosed a race condition using trace logs.',
          timestamp: '10:01 AM',
        },
      ],
    },
    client
  );

  assert.equal(updated.ok, true);
  assert.equal(createCount, 1);
  assert.equal(patchCount, 1);
  assert.equal(updated.session?.messages.length, 2);

  const restored = await client.getInterview('int_99');
  assert.equal(restored.id, 'int_99');
});

test('401 handling, network failure handling, and logout state clearing', async () => {
  const unauthClient = createFrontendApiClient(async () =>
    new Response(
      JSON.stringify({ success: false, code: 'UNAUTHORIZED', message: 'Authentication required.' }),
      { status: 401, headers: { 'content-type': 'application/json' } }
    )
  );

  const profileUnauth = await persistProfilePatch({ name: 'Test' }, unauthClient);
  assert.equal(profileUnauth.ok, false);
  assert.equal(profileUnauth.unauthorized, true);

  const roadmapUnauth = await persistRoadmapCheckedActions('rm_1', { '0-0': true }, unauthClient);
  assert.equal(roadmapUnauth.ok, false);
  assert.equal(roadmapUnauth.unauthorized, true);

  const interviewUnauth = await syncInterviewSessionUpdate(
    'int_1',
    { sessionActive: false },
    unauthClient
  );
  assert.equal(interviewUnauth.ok, false);
  assert.equal(interviewUnauth.unauthorized, true);

  assert.equal(
    isUnauthorizedError(new ApiClientError('Unauthorized', { status: 401, code: 'UNAUTHORIZED' })),
    true
  );

  // Network failure preserves error without throwing unhandled rejections
  const offlineClient = createFrontendApiClient(async () => {
    throw new TypeError('Failed to fetch');
  });

  const offlinePatch = await persistProfilePatch({ targetRole: 'PM' }, offlineClient);
  assert.equal(offlinePatch.ok, false);
  assert.equal(offlinePatch.unauthorized, undefined);
  assert.match(offlinePatch.errorMessage ?? '', /Unable to reach the server/i);

  const offlineRoadmap = await persistRoadmapCheckedActions('rm_1', { '0-0': true }, offlineClient);
  assert.equal(offlineRoadmap.ok, false);
  assert.match(offlineRoadmap.errorMessage ?? '', /Unable to reach the server/i);

  // Logout clears authenticated user state cleanly
  const logoutClient = createFrontendApiClient(async (input) => {
    assert.equal(String(input), '/api/auth/logout');
    return new Response(JSON.stringify({ success: true, message: 'Logged out.' }), { status: 200 });
  });
  const loggedOut = await performLogout(logoutClient);
  assert.equal(loggedOut.status, 'unauthenticated');
  assert.equal(loggedOut.user, null);
  assert.equal(resolveAppAuthView(loggedOut), 'login');
});
