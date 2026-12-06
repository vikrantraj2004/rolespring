import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough, Readable } from 'node:stream';
import type { Express } from 'express';
import { createAiClient } from '../aiClient.ts';
import { SESSION_COOKIE_NAME } from '../auth.ts';
import type {
  AuthStore,
  AuthenticatedUser,
  CreateUserWithSessionInput,
  StoredSessionRecord,
  StoredUserRecord,
} from '../auth.ts';
import { createExpressApp } from '../app.ts';
import {
  MAX_RESUME_TEXT_LENGTH,
  computeRoadmapProgress,
  isSameResumeAnalysisPayload,
  summarizeInterviewMessages,
  toResumeAnalysisListItem,
} from '../persistence.ts';
import type {
  CareerRoadmapRecord,
  CreateInterviewSessionInput,
  CreateResumeAnalysisInput,
  CreateRoadmapInput,
  InterviewSessionRecord,
  PaginationOptions,
  PersistenceStore,
  ProfileUpdateInput,
  ResumeAnalysisRecord,
  UpdateInterviewSessionInput,
  UpdateRoadmapInput,
} from '../persistence.ts';

function createInMemoryStores(): {
  authStore: AuthStore;
  persistenceStore: PersistenceStore;
  usersById: Map<string, StoredUserRecord>;
} {
  const usersById = new Map<string, StoredUserRecord>();
  const usersByEmail = new Map<string, StoredUserRecord>();
  const sessionsByTokenHash = new Map<string, StoredSessionRecord>();
  const resumes = new Map<string, ResumeAnalysisRecord>();
  const roadmaps = new Map<string, CareerRoadmapRecord>();
  const interviews = new Map<string, InterviewSessionRecord>();
  let seq = 0;

  const toPublic = (u: StoredUserRecord): AuthenticatedUser => {
    const { passwordHash: _ph, ...rest } = u;
    return {
      ...rest,
      skills: [...rest.skills],
      learningGoals: [...rest.learningGoals],
    };
  };

  const syncCompletedGoals = (userId: string) => {
    const user = usersById.get(userId);
    if (!user) return;
    const latest = Array.from(roadmaps.values())
      .filter((r) => r.userId === userId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0];
    user.completedGoalsCount = latest
      ? computeRoadmapProgress(latest.phases, latest.checkedActions).completedActions
      : 0;
  };

  const authStore: AuthStore = {
    async findUserByEmail(email) {
      return usersByEmail.get(email) ?? null;
    },
    async createUserAndSession(input: CreateUserWithSessionInput) {
      if (usersByEmail.has(input.email)) {
        const err = new Error('Unique constraint') as Error & { code: string };
        err.code = 'P2002';
        throw err;
      }
      seq += 1;
      const now = new Date();
      const user: StoredUserRecord = {
        id: `usr_${seq}`,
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
      usersById.set(user.id, user);
      usersByEmail.set(user.email, user);

      const sessionId = `ses_${seq}`;
      sessionsByTokenHash.set(input.tokenHash, {
        id: sessionId,
        userId: user.id,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
        createdAt: now,
        lastSeenAt: now,
        user,
      });
      return { user: toPublic(user), sessionId };
    },
    async createSession(input) {
      seq += 1;
      const user = usersById.get(input.userId);
      if (!user) throw new Error('User not found');
      const now = new Date();
      const id = `ses_${seq}`;
      sessionsByTokenHash.set(input.tokenHash, {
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
      return sessionsByTokenHash.get(tokenHash) ?? null;
    },
    async touchSession(sessionId, lastSeenAt) {
      for (const session of sessionsByTokenHash.values()) {
        if (session.id === sessionId) session.lastSeenAt = lastSeenAt;
      }
    },
    async deleteSessionByTokenHash(tokenHash) {
      sessionsByTokenHash.delete(tokenHash);
    },
  };

  const persistenceStore: PersistenceStore = {
    async getProfile(userId) {
      const user = usersById.get(userId);
      return user ? toPublic(user) : null;
    },

    async updateProfile(userId, input: ProfileUpdateInput) {
      const user = usersById.get(userId);
      if (!user) return null;
      if (input.name !== undefined) user.name = input.name;
      if (input.targetRole !== undefined) user.targetRole = input.targetRole;
      if (input.experienceLevel !== undefined) user.experienceLevel = input.experienceLevel;
      if (input.skills !== undefined) user.skills = [...input.skills];
      if (input.learningGoals !== undefined) user.learningGoals = [...input.learningGoals];
      user.updatedAt = new Date();
      return toPublic(user);
    },

    async listResumeAnalyses(userId, pagination: PaginationOptions) {
      const mine = Array.from(resumes.values())
        .filter((r) => r.userId === userId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      const sliced = mine.slice(pagination.offset, pagination.offset + pagination.limit);
      return {
        items: sliced.map(toResumeAnalysisListItem),
        total: mine.length,
        limit: pagination.limit,
        offset: pagination.offset,
      };
    },

    async createOrDeduplicateResumeAnalysis(userId, input: CreateResumeAnalysisInput) {
      const mine = Array.from(resumes.values())
        .filter((r) => r.userId === userId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      for (const candidate of mine.slice(0, 10)) {
        if (isSameResumeAnalysisPayload(candidate, input)) {
          return { analysis: candidate, deduplicated: true };
        }
      }
      seq += 1;
      const now = new Date(Date.now() + seq);
      const record: ResumeAnalysisRecord = {
        id: `res_${seq}`,
        userId,
        targetRole: input.targetRole,
        resumeText: input.resumeText,
        pdfFilename: input.pdfFilename,
        pdfPageCount: input.pdfPageCount,
        pdfCharacterCount: input.pdfCharacterCount,
        feedback: input.feedback,
        nlpResult: input.nlpResult,
        careerPrediction: input.careerPrediction,
        createdAt: now,
        updatedAt: now,
      };
      resumes.set(record.id, record);
      return { analysis: record, deduplicated: false };
    },

    async getResumeAnalysisById(userId, id) {
      const row = resumes.get(id);
      if (!row || row.userId !== userId) return null;
      return row;
    },

    async deleteResumeAnalysisById(userId, id) {
      const row = resumes.get(id);
      if (!row || row.userId !== userId) return false;
      resumes.delete(id);
      return true;
    },

    async listRoadmaps(userId, pagination: PaginationOptions) {
      const mine = Array.from(roadmaps.values())
        .filter((r) => r.userId === userId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      return {
        items: mine.slice(pagination.offset, pagination.offset + pagination.limit),
        total: mine.length,
        limit: pagination.limit,
        offset: pagination.offset,
      };
    },

    async createRoadmap(userId, input: CreateRoadmapInput) {
      seq += 1;
      const now = new Date(Date.now() + seq);
      const record: CareerRoadmapRecord = {
        id: `rm_${seq}`,
        userId,
        role: input.role,
        overview: input.overview,
        estimatedTime: input.estimatedTime,
        difficulty: input.difficulty,
        experienceLevel: input.experienceLevel,
        phases: structuredClone(input.phases),
        checkedActions: { ...input.checkedActions },
        createdAt: now,
        updatedAt: now,
      };
      roadmaps.set(record.id, record);
      syncCompletedGoals(userId);
      return record;
    },

    async getRoadmapById(userId, id) {
      const row = roadmaps.get(id);
      if (!row || row.userId !== userId) return null;
      return row;
    },

    async updateRoadmapById(userId, id, input: UpdateRoadmapInput) {
      const row = roadmaps.get(id);
      if (!row || row.userId !== userId) return null;
      if (input.role !== undefined) row.role = input.role;
      if (input.overview !== undefined) row.overview = input.overview;
      if (input.estimatedTime !== undefined) row.estimatedTime = input.estimatedTime;
      if (input.difficulty !== undefined) row.difficulty = input.difficulty;
      if (input.experienceLevel !== undefined) row.experienceLevel = input.experienceLevel;
      if (input.phases !== undefined) row.phases = structuredClone(input.phases);
      if (input.checkedActions !== undefined) row.checkedActions = { ...input.checkedActions };
      row.updatedAt = new Date(Date.now() + 10);
      syncCompletedGoals(userId);
      return row;
    },

    async deleteRoadmapById(userId, id) {
      const row = roadmaps.get(id);
      if (!row || row.userId !== userId) return false;
      roadmaps.delete(id);
      syncCompletedGoals(userId);
      return true;
    },

    async listInterviewSessions(userId, pagination: PaginationOptions) {
      const mine = Array.from(interviews.values())
        .filter((r) => r.userId === userId)
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
      const sliced = mine.slice(pagination.offset, pagination.offset + pagination.limit);
      return {
        items: sliced.map((r) => {
          const stats = summarizeInterviewMessages(r.messages);
          return {
            id: r.id,
            userId: r.userId,
            role: r.role,
            currentQuestionIdx: r.currentQuestionIdx,
            sessionActive: r.sessionActive,
            messageCount: stats.messageCount,
            feedbackCount: stats.feedbackCount,
            averageScore: stats.averageScore,
            createdAt: r.createdAt,
            updatedAt: r.updatedAt,
          };
        }),
        total: mine.length,
        limit: pagination.limit,
        offset: pagination.offset,
      };
    },

    async createInterviewSession(userId, input: CreateInterviewSessionInput) {
      seq += 1;
      const now = new Date(Date.now() + seq);
      const record: InterviewSessionRecord = {
        id: `int_${seq}`,
        userId,
        role: input.role,
        currentQuestionIdx: input.currentQuestionIdx,
        sessionActive: input.sessionActive,
        messages: structuredClone(input.messages),
        createdAt: now,
        updatedAt: now,
      };
      interviews.set(record.id, record);
      const feedbackCount = summarizeInterviewMessages(input.messages).feedbackCount;
      const user = usersById.get(userId);
      if (user && feedbackCount > 0) {
        user.practiceRuns += feedbackCount;
      }
      return record;
    },

    async getInterviewSessionById(userId, id) {
      const row = interviews.get(id);
      if (!row || row.userId !== userId) return null;
      return row;
    },

    async updateInterviewSessionById(userId, id, input: UpdateInterviewSessionInput) {
      const row = interviews.get(id);
      if (!row || row.userId !== userId) return null;
      const prevFeedbackCount = summarizeInterviewMessages(row.messages).feedbackCount;
      if (input.role !== undefined) row.role = input.role;
      if (input.currentQuestionIdx !== undefined) row.currentQuestionIdx = input.currentQuestionIdx;
      if (input.sessionActive !== undefined) row.sessionActive = input.sessionActive;
      if (input.messages !== undefined) row.messages = structuredClone(input.messages);
      row.updatedAt = new Date(Date.now() + 20);

      if (input.messages !== undefined) {
        const nextFeedbackCount = summarizeInterviewMessages(input.messages).feedbackCount;
        const delta = Math.max(0, nextFeedbackCount - prevFeedbackCount);
        const user = usersById.get(userId);
        if (user && delta > 0) user.practiceRuns += delta;
      }
      return row;
    },

    async getDashboardSummary(userId) {
      const user = usersById.get(userId);
      if (!user) return null;

      const userResumes = Array.from(resumes.values())
        .filter((r) => r.userId === userId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      const latestResume = userResumes[0] ?? null;

      const userRoadmaps = Array.from(roadmaps.values())
        .filter((r) => r.userId === userId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
      const latestRoadmap = userRoadmaps[0] ?? null;

      const userInterviews = Array.from(interviews.values())
        .filter((i) => i.userId === userId)
        .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
      const activeSessions = userInterviews.filter((i) => i.sessionActive).length;
      const latestInterview = userInterviews[0] ?? null;

      return {
        profile: toPublic(user),
        resumes: {
          totalCount: userResumes.length,
          latest: latestResume
            ? {
                id: latestResume.id,
                targetRole: latestResume.targetRole,
                pdfFilename: latestResume.pdfFilename,
                pdfPageCount: latestResume.pdfPageCount,
                pdfCharacterCount: latestResume.pdfCharacterCount,
                overallScore:
                  typeof latestResume.feedback?.overallScore === 'number'
                    ? latestResume.feedback.overallScore
                    : null,
                impactScore:
                  typeof latestResume.feedback?.impactScore === 'number'
                    ? latestResume.feedback.impactScore
                    : null,
                grammarRating:
                  typeof latestResume.feedback?.grammarRating === 'string'
                    ? latestResume.feedback.grammarRating
                    : null,
                createdAt: latestResume.createdAt,
                updatedAt: latestResume.updatedAt,
              }
            : null,
        },
        roadmap: {
          totalCount: userRoadmaps.length,
          latest: latestRoadmap
            ? {
                id: latestRoadmap.id,
                role: latestRoadmap.role,
                estimatedTime: latestRoadmap.estimatedTime,
                difficulty: latestRoadmap.difficulty,
                experienceLevel: latestRoadmap.experienceLevel,
                ...computeRoadmapProgress(latestRoadmap.phases, latestRoadmap.checkedActions),
                createdAt: latestRoadmap.createdAt,
                updatedAt: latestRoadmap.updatedAt,
              }
            : null,
        },
        interviews: {
          totalSessions: userInterviews.length,
          activeSessions,
          completedSessions: userInterviews.length - activeSessions,
          practiceRuns: user.practiceRuns,
          latest: latestInterview
            ? {
                id: latestInterview.id,
                role: latestInterview.role,
                currentQuestionIdx: latestInterview.currentQuestionIdx,
                sessionActive: latestInterview.sessionActive,
                createdAt: latestInterview.createdAt,
                updatedAt: latestInterview.updatedAt,
              }
            : null,
        },
      };
    },
  };

  return { authStore, persistenceStore, usersById };
}

function dispatchExpress(
  app: Express,
  options: {
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    url: string;
    body?: unknown;
    headers?: Record<string, string>;
  }
): Promise<{
  status: number;
  headers: Record<string, string | string[]>;
  body: any;
}> {
  return new Promise((resolve, reject) => {
    const rawPayload = options.body !== undefined ? JSON.stringify(options.body) : '';
    const mockSocket = Object.assign(new PassThrough(), { remoteAddress: '127.0.0.1' });

    const reqStream = new Readable({
      read() {
        if (rawPayload) this.push(rawPayload);
        this.push(null);
      },
    }) as any;
    reqStream.method = options.method;
    reqStream.url = options.url;
    reqStream.originalUrl = options.url;
    reqStream.headers = {
      host: 'localhost:3000',
      ...(rawPayload
        ? {
            'content-type': 'application/json',
            'content-length': String(Buffer.byteLength(rawPayload)),
          }
        : {}),
      ...(options.headers ?? {}),
    };
    reqStream.socket = mockSocket;
    reqStream.connection = mockSocket;

    const chunks: Buffer[] = [];
    const outHeaders: Record<string, string | string[]> = {};
    const res = new EventEmitter() as any;
    res.statusCode = 200;
    res.locals = {};
    res.headersSent = false;

    res.setHeader = (name: string, value: string | string[]) => {
      outHeaders[name.toLowerCase()] = value;
    };
    res.getHeader = (name: string) => outHeaders[name.toLowerCase()];
    res.removeHeader = (name: string) => {
      delete outHeaders[name.toLowerCase()];
    };
    res.getHeaders = () => ({ ...outHeaders });
    res.writeHead = (code: number, headers?: Record<string, string>) => {
      res.statusCode = code;
      if (headers) {
        for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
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
      resolve({ status: res.statusCode, headers: outHeaders, body: parsed });
      return res;
    };

    (app as any)(reqStream, res, (err?: unknown) => {
      if (err) reject(err);
      else if (!res.headersSent) {
        res.statusCode = 404;
        res.end(JSON.stringify({ success: false, message: 'Not Found' }));
      }
    });
  });
}

function extractCookiePair(setCookieHeader: string | string[] | undefined): string {
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader;
  assert.ok(first, 'Expected Set-Cookie header');
  const pair = first.split(';')[0];
  assert.ok(pair.startsWith(`${SESSION_COOKIE_NAME}=`));
  return pair;
}

async function registerUser(
  app: Express,
  user: { name: string; email: string; password?: string }
): Promise<{ cookie: string; user: AuthenticatedUser }> {
  const res = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/auth/register',
    body: {
      name: user.name,
      email: user.email,
      password: user.password ?? 'StrongPass!123',
      targetRole: 'Software Engineer',
      skills: ['TypeScript'],
      learningGoals: ['Docker'],
    },
  });
  assert.equal(res.status, 201);
  return {
    cookie: extractCookiePair(res.headers['set-cookie']),
    user: res.body.user,
  };
}

function createSampleRoadmapPayload() {
  return {
    role: 'AI / ML Engineer',
    overview: 'Build strong foundations in Python, PyTorch, and production ML deployment.',
    estimatedTime: '12 weeks',
    difficulty: 'Intermediate',
    experienceLevel: 'Intermediate',
    phases: [
      {
        phaseTitle: 'Phase 1: Core ML & Linear Algebra',
        duration: '4 weeks',
        description: 'Review numpy vectorization and supervised models.',
        skillsToLearn: ['Python', 'NumPy', 'scikit-learn'],
        recommendedResources: [
          { title: 'Hands-On ML', type: 'book', url: 'https://example.com/homl' },
        ],
        actionItems: ['Implement logistic regression from scratch', 'Evaluate cross-validation F1'],
      },
      {
        phaseTitle: 'Phase 2: Deep Learning & Deployment',
        duration: '8 weeks',
        description: 'Train neural networks and expose FastAPI inference endpoints.',
        skillsToLearn: ['PyTorch', 'FastAPI', 'Docker'],
        recommendedResources: [{ title: 'PyTorch Docs', type: 'article' }],
        actionItems: ['Fine-tune a text classifier', 'Containerize FastAPI model service'],
      },
    ],
    checkedActions: { '0-0': true },
  };
}

test('unauthenticated requests to all persistence endpoints return 401 and leave AI health unprotected', async () => {
  const { authStore, persistenceStore } = createInMemoryStores();
  const mockAiClient = createAiClient({
    baseUrl: 'http://127.0.0.1:8000',
    fetchImpl: async () =>
      new Response(JSON.stringify({ status: 'ok', service: 'rolespring-ai' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
  });
  const app = createExpressApp({
    authStore,
    persistenceStore,
    aiClient: mockAiClient,
    geminiApiKey: 'MY_GEMINI_API_KEY',
  });

  const protectedCalls: Array<{ method: 'GET' | 'POST' | 'PATCH' | 'DELETE'; url: string; body?: unknown }> = [
    { method: 'GET', url: '/api/profile' },
    { method: 'PATCH', url: '/api/profile', body: { name: 'Hack' } },
    { method: 'GET', url: '/api/resumes' },
    { method: 'POST', url: '/api/resumes', body: { targetRole: 'SE', resumeText: 'Text' } },
    { method: 'GET', url: '/api/resumes/res_1' },
    { method: 'DELETE', url: '/api/resumes/res_1' },
    { method: 'GET', url: '/api/roadmaps' },
    { method: 'POST', url: '/api/roadmaps', body: createSampleRoadmapPayload() },
    { method: 'GET', url: '/api/roadmaps/rm_1' },
    { method: 'PATCH', url: '/api/roadmaps/rm_1', body: { checkedActions: { '0-0': true } } },
    { method: 'DELETE', url: '/api/roadmaps/rm_1' },
    { method: 'GET', url: '/api/interviews' },
    { method: 'POST', url: '/api/interviews', body: { role: 'SE', messages: [] } },
    { method: 'GET', url: '/api/interviews/int_1' },
    { method: 'PATCH', url: '/api/interviews/int_1', body: { sessionActive: false } },
    { method: 'GET', url: '/api/dashboard' },
  ];

  for (const call of protectedCalls) {
    const res = await dispatchExpress(app, call);
    assert.equal(res.status, 401, `${call.method} ${call.url} must return 401 when unauthenticated`);
    assert.equal(res.body.success, false);
  }

  const aiHealth = await dispatchExpress(app, { method: 'GET', url: '/api/ai/health' });
  assert.equal(aiHealth.status, 200);
});

test('profile retrieval and updates validate inputs, ignore client userId, and omit sensitive fields', async () => {
  const { authStore, persistenceStore } = createInMemoryStores();
  const app = createExpressApp({
    authStore,
    persistenceStore,
    aiClient: createAiClient({ baseUrl: '' }),
    geminiApiKey: 'MY_GEMINI_API_KEY',
  });

  const userA = await registerUser(app, { name: 'Alice', email: 'alice@example.com' });
  const userB = await registerUser(app, { name: 'Bob', email: 'bob@example.com' });

  const getRes = await dispatchExpress(app, {
    method: 'GET',
    url: '/api/profile',
    headers: { cookie: userA.cookie },
  });
  assert.equal(getRes.status, 200);
  assert.equal(getRes.body.profile.email, 'alice@example.com');
  assert.equal('passwordHash' in getRes.body.profile, false);

  // Supplying userB's userId in body must NOT update userB
  const patchRes = await dispatchExpress(app, {
    method: 'PATCH',
    url: '/api/profile',
    headers: { cookie: userA.cookie },
    body: {
      userId: userB.user.id,
      id: userB.user.id,
      name: 'Alice Updated',
      targetRole: 'AI / ML Engineer',
      experienceLevel: 'Intermediate',
      skills: ['TypeScript', 'Python', 'python'],
      learningGoals: ['PyTorch', 'Kubernetes'],
    },
  });
  assert.equal(patchRes.status, 200);
  assert.equal(patchRes.body.profile.id, userA.user.id);
  assert.equal(patchRes.body.profile.name, 'Alice Updated');
  assert.equal(patchRes.body.profile.targetRole, 'AI / ML Engineer');
  assert.equal(patchRes.body.profile.experienceLevel, 'Intermediate');
  assert.deepEqual(patchRes.body.profile.skills, ['TypeScript', 'Python']);
  assert.deepEqual(patchRes.body.profile.learningGoals, ['PyTorch', 'Kubernetes']);
  assert.equal('passwordHash' in patchRes.body.profile, false);

  const bobCheck = await dispatchExpress(app, {
    method: 'GET',
    url: '/api/profile',
    headers: { cookie: userB.cookie },
  });
  assert.equal(bobCheck.body.profile.name, 'Bob');
  assert.equal(bobCheck.body.profile.targetRole, 'Software Engineer');

  // Reject attempts to change email or password via /api/profile
  const emailAttempt = await dispatchExpress(app, {
    method: 'PATCH',
    url: '/api/profile',
    headers: { cookie: userA.cookie },
    body: { email: 'new@example.com' },
  });
  assert.equal(emailAttempt.status, 400);

  const pwAttempt = await dispatchExpress(app, {
    method: 'PATCH',
    url: '/api/profile',
    headers: { cookie: userA.cookie },
    body: { password: 'NewPassword123' },
  });
  assert.equal(pwAttempt.status, 400);
});

test('resume creation, deduplication, binary rejection, retrieval, deletion, and ownership isolation', async () => {
  const { authStore, persistenceStore } = createInMemoryStores();
  const app = createExpressApp({
    authStore,
    persistenceStore,
    aiClient: createAiClient({ baseUrl: '' }),
    geminiApiKey: 'MY_GEMINI_API_KEY',
  });

  const userA = await registerUser(app, { name: 'Alice', email: 'alice-res@example.com' });
  const userB = await registerUser(app, { name: 'Bob', email: 'bob-res@example.com' });

  // Reject binary PDF payloads
  const binaryRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/resumes',
    headers: { cookie: userA.cookie },
    body: {
      targetRole: 'Software Engineer',
      resumeText: '%PDF-1.4 binary bytes here',
    },
  });
  assert.equal(binaryRes.status, 400);
  assert.equal(binaryRes.body.code, 'BINARY_PDF_NOT_ALLOWED');

  const binaryFieldRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/resumes',
    headers: { cookie: userA.cookie },
    body: {
      targetRole: 'Software Engineer',
      resumeText: 'Clean extracted text',
      pdfBuffer: 'JVBERi0xLjQK',
    },
  });
  assert.equal(binaryFieldRes.status, 400);

  const resumePayload = {
    targetRole: 'Software Engineer',
    resumeText: 'Built Node.js microservices and PostgreSQL pipelines with TypeScript.',
    pdfFilename: 'alice_cv.pdf',
    pdfPageCount: 2,
    pdfCharacterCount: 68,
    feedback: {
      overallScore: 86,
      impactScore: 82,
      grammarRating: 'Excellent',
      critique: 'Strong technical depth.',
      improvedBulletPoints: [{ original: 'Built APIs', improved: 'Built APIs handling 5k RPS', reason: 'Quantified scale' }],
      suggestedKeywords: ['PostgreSQL', 'Docker'],
    },
    nlpResult: {
      document_id: 'doc_1',
      extracted_skills: [{ skill_id: 'postgresql', canonical_name: 'PostgreSQL' }],
      unmapped_terms: [],
      pipeline_version: '1.0.0',
    },
    careerPrediction: {
      predictions: [{ career_category_id: 'software_engineer', score: 0.91 }],
    },
  };

  const created = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/resumes',
    headers: { cookie: userA.cookie },
    body: resumePayload,
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.deduplicated, false);
  const resumeId = created.body.analysis.id;
  assert.equal(created.body.analysis.pdfFilename, 'alice_cv.pdf');

  // Accidental duplicate save returns existing record without duplicating
  const duplicate = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/resumes',
    headers: { cookie: userA.cookie },
    body: resumePayload,
  });
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.body.deduplicated, true);
  assert.equal(duplicate.body.analysis.id, resumeId);

  const listA = await dispatchExpress(app, {
    method: 'GET',
    url: '/api/resumes',
    headers: { cookie: userA.cookie },
  });
  assert.equal(listA.status, 200);
  assert.equal(listA.body.total, 1);
  assert.equal(listA.body.items[0].id, resumeId);
  assert.equal(listA.body.items[0].overallScore, 86);

  const getOneA = await dispatchExpress(app, {
    method: 'GET',
    url: `/api/resumes/${resumeId}`,
    headers: { cookie: userA.cookie },
  });
  assert.equal(getOneA.status, 200);
  assert.equal(getOneA.body.analysis.resumeText, resumePayload.resumeText);

  // User B cannot read or delete User A's resume analysis (404)
  const getByB = await dispatchExpress(app, {
    method: 'GET',
    url: `/api/resumes/${resumeId}`,
    headers: { cookie: userB.cookie },
  });
  assert.equal(getByB.status, 404);

  const delByB = await dispatchExpress(app, {
    method: 'DELETE',
    url: `/api/resumes/${resumeId}`,
    headers: { cookie: userB.cookie },
  });
  assert.equal(delByB.status, 404);

  // Owner deletion succeeds and subsequent read returns 404
  const delByA = await dispatchExpress(app, {
    method: 'DELETE',
    url: `/api/resumes/${resumeId}`,
    headers: { cookie: userA.cookie },
  });
  assert.equal(delByA.status, 200);
  assert.equal(delByA.body.deletedId, resumeId);

  const afterDel = await dispatchExpress(app, {
    method: 'GET',
    url: `/api/resumes/${resumeId}`,
    headers: { cookie: userA.cookie },
  });
  assert.equal(afterDel.status, 404);
});

test('roadmap creation, checkedActions updates preserving unrelated fields, deletion, and ownership isolation', async () => {
  const { authStore, persistenceStore } = createInMemoryStores();
  const app = createExpressApp({
    authStore,
    persistenceStore,
    aiClient: createAiClient({ baseUrl: '' }),
    geminiApiKey: 'MY_GEMINI_API_KEY',
  });

  const userA = await registerUser(app, { name: 'Alice', email: 'alice-rm@example.com' });
  const userB = await registerUser(app, { name: 'Bob', email: 'bob-rm@example.com' });

  const payload = createSampleRoadmapPayload();
  const created = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/roadmaps',
    headers: { cookie: userA.cookie },
    body: payload,
  });
  assert.equal(created.status, 201);
  const roadmapId = created.body.roadmap.id;
  assert.deepEqual(created.body.roadmap.checkedActions, { '0-0': true });

  // Update only checkedActions; unrelated fields must remain intact
  const patched = await dispatchExpress(app, {
    method: 'PATCH',
    url: `/api/roadmaps/${roadmapId}`,
    headers: { cookie: userA.cookie },
    body: {
      checkedActions: { '0-0': true, '0-1': true, '1-0': true },
    },
  });
  assert.equal(patched.status, 200);
  assert.deepEqual(patched.body.roadmap.checkedActions, { '0-0': true, '0-1': true, '1-0': true });
  assert.equal(patched.body.roadmap.role, payload.role);
  assert.equal(patched.body.roadmap.overview, payload.overview);
  assert.equal(patched.body.roadmap.estimatedTime, payload.estimatedTime);
  assert.equal(patched.body.roadmap.difficulty, payload.difficulty);
  assert.equal(patched.body.roadmap.phases.length, 2);
  assert.equal(patched.body.roadmap.phases[0].phaseTitle, payload.phases[0].phaseTitle);

  // Synced completedGoalsCount reflects 3 completed actions
  const profAfterPatch = await dispatchExpress(app, {
    method: 'GET',
    url: '/api/profile',
    headers: { cookie: userA.cookie },
  });
  assert.equal(profAfterPatch.body.profile.completedGoalsCount, 3);

  // User B cannot read, update, or delete User A's roadmap
  const getByB = await dispatchExpress(app, {
    method: 'GET',
    url: `/api/roadmaps/${roadmapId}`,
    headers: { cookie: userB.cookie },
  });
  assert.equal(getByB.status, 404);

  const patchByB = await dispatchExpress(app, {
    method: 'PATCH',
    url: `/api/roadmaps/${roadmapId}`,
    headers: { cookie: userB.cookie },
    body: { checkedActions: {} },
  });
  assert.equal(patchByB.status, 404);

  const delByB = await dispatchExpress(app, {
    method: 'DELETE',
    url: `/api/roadmaps/${roadmapId}`,
    headers: { cookie: userB.cookie },
  });
  assert.equal(delByB.status, 404);

  // Owner deletes roadmap -> completedGoalsCount resets to 0
  const delByA = await dispatchExpress(app, {
    method: 'DELETE',
    url: `/api/roadmaps/${roadmapId}`,
    headers: { cookie: userA.cookie },
  });
  assert.equal(delByA.status, 200);

  const profAfterDel = await dispatchExpress(app, {
    method: 'GET',
    url: '/api/profile',
    headers: { cookie: userA.cookie },
  });
  assert.equal(profAfterDel.body.profile.completedGoalsCount, 0);
});

test('interview session creation, updates, dashboard summary metrics, and cross-user isolation', async () => {
  const { authStore, persistenceStore } = createInMemoryStores();
  const app = createExpressApp({
    authStore,
    persistenceStore,
    aiClient: createAiClient({ baseUrl: '' }),
    geminiApiKey: 'MY_GEMINI_API_KEY',
  });

  const userA = await registerUser(app, { name: 'Alice', email: 'alice-dash@example.com' });
  const userB = await registerUser(app, { name: 'Bob', email: 'bob-dash@example.com' });

  // Create resume + roadmap + interview session for Alice
  const resumeRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/resumes',
    headers: { cookie: userA.cookie },
    body: {
      targetRole: 'Software Engineer',
      resumeText: 'Full-stack TypeScript engineer with Postgres and React experience.',
      pdfFilename: 'resume.pdf',
      pdfPageCount: 1,
      pdfCharacterCount: 62,
      feedback: {
        overallScore: 91,
        impactScore: 88,
        grammarRating: 'Strong',
        critique: 'Great clarity.',
      },
    },
  });
  assert.equal(resumeRes.status, 201);

  const roadmapRes = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/roadmaps',
    headers: { cookie: userA.cookie },
    body: createSampleRoadmapPayload(), // 4 total actions, 1 checked ('0-0': true) -> 25%
  });
  assert.equal(roadmapRes.status, 201);

  const interviewCreate = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/interviews',
    headers: { cookie: userA.cookie },
    body: {
      role: 'Software Engineer',
      currentQuestionIdx: 0,
      sessionActive: true,
      messages: [
        {
          id: 'm1',
          sender: 'interviewer',
          text: 'Tell me about a difficult bug.',
          timestamp: '10:00 AM',
        },
      ],
    },
  });
  assert.equal(interviewCreate.status, 201);
  const interviewId = interviewCreate.body.session.id;

  const interviewPatch = await dispatchExpress(app, {
    method: 'PATCH',
    url: `/api/interviews/${interviewId}`,
    headers: { cookie: userA.cookie },
    body: {
      currentQuestionIdx: 1,
      sessionActive: false,
      messages: [
        {
          id: 'm1',
          sender: 'interviewer',
          text: 'Tell me about a difficult bug.',
          timestamp: '10:00 AM',
        },
        {
          id: 'm2',
          sender: 'user',
          text: 'We diagnosed a memory leak in our worker queue.',
          timestamp: '10:02 AM',
        },
        {
          id: 'm3',
          sender: 'interviewer',
          text: 'Solid root-cause analysis.',
          timestamp: '10:03 AM',
          feedback: {
            score: 9,
            positives: ['Clear diagnosis steps'],
            improvements: ['Add latency impact metric'],
            sampleAnswer: 'Used heap snapshots to reduce memory by 40%.',
          },
        },
      ],
    },
  });
  assert.equal(interviewPatch.status, 200);
  assert.equal(interviewPatch.body.session.sessionActive, false);
  assert.equal(interviewPatch.body.session.currentQuestionIdx, 1);
  assert.equal(interviewPatch.body.session.messages.length, 3);

  // User B cannot read or update User A's interview session
  const intGetB = await dispatchExpress(app, {
    method: 'GET',
    url: `/api/interviews/${interviewId}`,
    headers: { cookie: userB.cookie },
  });
  assert.equal(intGetB.status, 404);

  const intPatchB = await dispatchExpress(app, {
    method: 'PATCH',
    url: `/api/interviews/${interviewId}`,
    headers: { cookie: userB.cookie },
    body: { sessionActive: true },
  });
  assert.equal(intPatchB.status, 404);

  // Dashboard summary verifies lightweight calculations without full resumeText/messages
  const dashRes = await dispatchExpress(app, {
    method: 'GET',
    url: '/api/dashboard',
    headers: { cookie: userA.cookie },
  });
  assert.equal(dashRes.status, 200);
  const dash = dashRes.body.dashboard;
  assert.equal(dash.profile.id, userA.user.id);
  assert.equal('passwordHash' in dash.profile, false);
  assert.equal(dash.resumes.totalCount, 1);
  assert.equal(dash.resumes.latest.overallScore, 91);
  assert.equal('resumeText' in dash.resumes.latest, false);
  assert.equal(dash.roadmap.totalCount, 1);
  assert.equal(dash.roadmap.latest.totalActions, 4);
  assert.equal(dash.roadmap.latest.completedActions, 1);
  assert.equal(dash.roadmap.latest.progressPercentage, 25);
  assert.equal(dash.interviews.totalSessions, 1);
  assert.equal(dash.interviews.activeSessions, 0);
  assert.equal(dash.interviews.completedSessions, 1);
  assert.equal(dash.interviews.practiceRuns, 1);
  assert.equal('messages' in dash.interviews.latest, false);

  // User B's dashboard shows zero records
  const dashB = await dispatchExpress(app, {
    method: 'GET',
    url: '/api/dashboard',
    headers: { cookie: userB.cookie },
  });
  assert.equal(dashB.status, 200);
  assert.equal(dashB.body.dashboard.resumes.totalCount, 0);
  assert.equal(dashB.body.dashboard.roadmap.totalCount, 0);
  assert.equal(dashB.body.dashboard.interviews.totalSessions, 0);
});

test('invalid request bodies, missing records (404), and oversized payloads (413)', async () => {
  const { authStore, persistenceStore } = createInMemoryStores();
  const app = createExpressApp({
    authStore,
    persistenceStore,
    aiClient: createAiClient({ baseUrl: '' }),
    geminiApiKey: 'MY_GEMINI_API_KEY',
  });

  const userA = await registerUser(app, { name: 'Alice', email: 'alice-val@example.com' });

  // Missing records return 404
  assert.equal(
    (
      await dispatchExpress(app, {
        method: 'GET',
        url: '/api/resumes/missing_id',
        headers: { cookie: userA.cookie },
      })
    ).status,
    404
  );
  assert.equal(
    (
      await dispatchExpress(app, {
        method: 'GET',
        url: '/api/roadmaps/missing_id',
        headers: { cookie: userA.cookie },
      })
    ).status,
    404
  );
  assert.equal(
    (
      await dispatchExpress(app, {
        method: 'GET',
        url: '/api/interviews/missing_id',
        headers: { cookie: userA.cookie },
      })
    ).status,
    404
  );

  // Invalid request bodies return 400
  const badProfile = await dispatchExpress(app, {
    method: 'PATCH',
    url: '/api/profile',
    headers: { cookie: userA.cookie },
    body: { skills: 'not-an-array' },
  });
  assert.equal(badProfile.status, 400);

  const badRoadmap = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/roadmaps',
    headers: { cookie: userA.cookie },
    body: { role: 'SE', overview: 'x', estimatedTime: '4w', difficulty: 'Easy', phases: [] },
  });
  assert.equal(badRoadmap.status, 400);

  const badInterview = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/interviews',
    headers: { cookie: userA.cookie },
    body: {
      role: 'SE',
      messages: [{ id: '1', sender: 'bot', text: 'invalid sender', timestamp: 'now' }],
    },
  });
  assert.equal(badInterview.status, 400);

  // Oversized resumeText (> MAX_RESUME_TEXT_LENGTH) -> 413
  const oversizedResume = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/resumes',
    headers: { cookie: userA.cookie },
    body: {
      targetRole: 'Software Engineer',
      resumeText: 'A'.repeat(MAX_RESUME_TEXT_LENGTH + 1),
    },
  });
  assert.equal(oversizedResume.status, 413);
  assert.equal(oversizedResume.body.code, 'PAYLOAD_TOO_LARGE');

  // Oversized Express JSON body (> 512 KB) -> 413 JSON response
  const hugeBody = await dispatchExpress(app, {
    method: 'POST',
    url: '/api/resumes',
    headers: { cookie: userA.cookie },
    body: {
      targetRole: 'Software Engineer',
      resumeText: 'B'.repeat(600_000),
    },
  });
  assert.equal(hugeBody.status, 413);
  assert.equal(hugeBody.body.code, 'PAYLOAD_TOO_LARGE');
});
