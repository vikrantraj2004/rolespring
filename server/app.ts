import express from 'express';
import type { Express, RequestHandler } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import { createAiClient } from './aiClient.js';
import type { AiClient } from './aiClient.ts';
import { createAiRouter } from './aiRoutes.js';
import {
  createRateLimiter,
  createRequireAuthMiddleware,
  extractClientIp,
  requireSameOrigin,
} from './auth.js';
import type { AuthStore } from './auth.ts';
import { createAuthRouter } from './authRoutes.js';
import type { EmailService } from './email.ts';
import type { GoogleJwk, OAuthConfig } from './oauth.ts';
import { isPlainObject } from './persistence.js';
import type { PersistenceStore } from './persistence.ts';
import { createPersistenceRouter } from './persistenceRoutes.js';

export interface CreateExpressAppOptions {
  aiClient?: AiClient;
  geminiApiKey?: string;
  authStore?: AuthStore;
  emailService?: EmailService;
  appBaseUrl?: string;
  oauthConfig?: OAuthConfig;
  oauthFetch?: (input: string | URL, init?: RequestInit) => Promise<Response>;
  googleJwksKeys?: GoogleJwk[];
  persistenceStore?: PersistenceStore;
  geminiRateLimiter?: RequestHandler;
  aiRateLimiter?: RequestHandler;
  jobsRateLimiter?: RequestHandler;
}

const MAX_GEMINI_RESUME_LENGTH = 100_000;
const MAX_GEMINI_ANSWER_LENGTH = 15_000;
const MAX_GEMINI_QUESTION_LENGTH = 2_000;
const MAX_GEMINI_ROLE_LENGTH = 120;

function validateGeminiString(
  value: unknown,
  fieldName: string,
  maxLength: number,
  res: express.Response
): string | null {
  if (typeof value !== 'string' || !value.trim()) {
    res.status(400).json({
      success: false,
      code: 'VALIDATION_ERROR',
      message: `${fieldName} must be a non-empty string.`,
    });
    return null;
  }
  const trimmed = value.trim();
  if (trimmed.length > maxLength) {
    res.status(413).json({
      success: false,
      code: 'PAYLOAD_TOO_LARGE',
      message: `${fieldName} exceeds maximum allowed length (${maxLength} characters).`,
    });
    return null;
  }
  return trimmed;
}

function normalizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean);
}

/**
 * Creates the stateless RoleSpring Express application (Gemini routes + FastAPI proxy routes)
 * without Vite dev middleware, static file serving, or calling app.listen().
 */
export function createExpressApp(options: CreateExpressAppOptions = {}): Express {
  const app = express();

  app.use(express.json({ limit: '512kb' }));

  // express.json() throws a raw HTML error by default on malformed or oversized JSON bodies.
  // The frontend always expects JSON back, so normalize those cases here.
  app.use((err: any, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err?.type === 'entity.parse.failed') {
      return res.status(400).json({ success: false, message: 'Malformed JSON in request body' });
    }
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({
        success: false,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request payload exceeds the maximum allowed size (512 KB).',
      });
    }
    next(err);
  });

  // Initialize Gemini safely using server-side secret only
  let ai: GoogleGenAI | null = null;
  const apiKey = options.geminiApiKey ?? process.env.GEMINI_API_KEY;

  if (apiKey && apiKey !== 'MY_GEMINI_API_KEY') {
    try {
      ai = new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
      console.log('Gemini AI Client successfully initialized server-side');
    } catch (err) {
      console.error('Failed to initialize Gemini Client:', err);
    }
  } else {
    console.log('No GEMINI_API_KEY found or default value loaded. Running on fallback simulation mode.');
  }

  // Shared auth middleware and Gemini AI rate limiter
  const requireAuthMiddleware = createRequireAuthMiddleware(
    options.authStore ? { getStore: () => options.authStore! } : undefined
  );
  const geminiRateLimiter =
    options.geminiRateLimiter ??
    createRateLimiter({
      windowMs: 15 * 60 * 1000,
      maxRequests: 30,
      keyPrefix: 'gemini_ai',
      keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : `ip:${extractClientIp(req)}`),
      message: 'Too many AI generation requests. Please wait a moment and try again.',
    });

  // Authentication routes (/api/auth/register, /api/auth/login, /api/auth/logout, /api/auth/forgot-password, /api/auth/reset-password, /api/auth/oauth/*, /api/auth/me)
  app.use(
    createAuthRouter({
      ...(options.authStore ? { getStore: () => options.authStore! } : {}),
      ...(options.emailService ? { getEmailService: () => options.emailService! } : {}),
      ...(options.appBaseUrl ? { appBaseUrl: options.appBaseUrl } : {}),
      ...(options.oauthConfig ? { oauthConfig: options.oauthConfig } : {}),
      ...(options.oauthFetch ? { oauthFetch: options.oauthFetch } : {}),
      ...(options.googleJwksKeys ? { googleJwksKeys: options.googleJwksKeys } : {}),
    })
  );

  // Authenticated persistence routes (/api/profile, /api/resumes, /api/roadmaps, /api/interviews, /api/dashboard)
  app.use(
    createPersistenceRouter({
      authMiddleware: requireAuthMiddleware,
      ...(options.authStore ? { getAuthStore: () => options.authStore! } : {}),
      ...(options.persistenceStore ? { getStore: () => options.persistenceStore! } : {}),
    })
  );

  // 1. Career Roadmap Generation Route
  app.post(
    '/api/ai/roadmap',
    requireSameOrigin,
    requireAuthMiddleware,
    geminiRateLimiter,
    async (req, res) => {
      if (!isPlainObject(req.body)) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_REQUEST_BODY',
          message: 'Request body must be a JSON object.',
        });
      }
      const validatedRole = validateGeminiString(
        req.body.role,
        'role',
        MAX_GEMINI_ROLE_LENGTH,
        res
      );
      if (!validatedRole) return;

      if (!ai) {
        return res.status(400).json({
          success: false,
          message:
            'GEMINI_API_KEY not configured. Falling back to intelligent client-side generation.',
        });
      }

    const {
      role,
      currentSkills,
      experienceLevel,
      learningGoals,
      marketMissingSkills,
      canonicalSkills,
      careerPrediction,
    } = req.body ?? {};

    const safeCurrentSkills = normalizeStringList(currentSkills);
    const safeLearningGoals = normalizeStringList(learningGoals);
    const safeMarketMissing = normalizeStringList(marketMissingSkills);
    const safeCanonicalSkills = normalizeStringList(canonicalSkills);
    const topPrediction =
      careerPrediction &&
      typeof careerPrediction === 'object' &&
      Array.isArray((careerPrediction as any).predictions) &&
      (careerPrediction as any).predictions.length > 0
        ? (careerPrediction as any).predictions[0]
        : null;

    try {
      const contextSections = [
        `Target role: "${role}".`,
        `Experience level: "${experienceLevel}".`,
        `Possessed candidate skills (already acquired — build on top of these rather than re-teaching basics): [${safeCurrentSkills.length > 0 ? safeCurrentSkills.join(', ') : 'none'}].`,
      ];

      if (safeCanonicalSkills.length > 0) {
        contextSections.push(
          `Recognized canonical taxonomy skills: [${safeCanonicalSkills.join(', ')}].`
        );
      }
      if (safeLearningGoals.length > 0) {
        contextSections.push(
          `Explicit user learning goals (not yet acquired — prioritize structured learning milestones and resources for these): [${safeLearningGoals.join(', ')}].`
        );
      }
      if (safeMarketMissing.length > 0) {
        contextSections.push(
          `High-demand missing skills from matched job postings for this target role (address high-impact gaps across phases): [${safeMarketMissing.join(', ')}].`
        );
      }
      if (topPrediction?.career_category_id) {
        const scoreText =
          typeof topPrediction.score === 'number'
            ? ` (normalized score ${topPrediction.score.toFixed(2)})`
            : '';
        contextSections.push(
          `ML career classification signal from resume: "${topPrediction.career_category_id}"${scoreText}. Use this only as alignment context while keeping the roadmap focused on "${role}".`
        );
      }

      const prompt = `Generate a highly structured professional development roadmap.\n${contextSections.join('\n')}\n\nStructure the response according to the schema. Make sure resources have titles and types ('course' or 'book'). Ensure exactly 3 sequential phases with actionable, quantitative tasks.`;

      const response = await ai.models.generateContent({
        model: 'gemini-3.5-flash',
        contents: prompt,
        config: {
          abortSignal: AbortSignal.timeout(25_000),
          systemInstruction:
            'You are a brilliant, world-class executive recruiter and AI career planning counselor. Generate pristine, actionable, and concrete technical paths.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            required: ['roadmap'],
            properties: {
              roadmap: {
                type: Type.OBJECT,
                required: ['role', 'overview', 'estimatedTime', 'difficulty', 'phases'],
                properties: {
                  role: { type: Type.STRING },
                  overview: { type: Type.STRING },
                  estimatedTime: { type: Type.STRING },
                  difficulty: { type: Type.STRING },
                  phases: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      required: [
                        'phaseTitle',
                        'duration',
                        'description',
                        'skillsToLearn',
                        'recommendedResources',
                        'actionItems',
                      ],
                      properties: {
                        phaseTitle: { type: Type.STRING },
                        duration: { type: Type.STRING },
                        description: { type: Type.STRING },
                        skillsToLearn: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                        recommendedResources: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.OBJECT,
                            required: ['title', 'type'],
                            properties: {
                              title: { type: Type.STRING },
                              type: { type: Type.STRING },
                            },
                          },
                        },
                        actionItems: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });

      const text = response.text;
      if (!text) throw new Error('No content received from Gemini model');
      const parsed = JSON.parse(text);
      return res.json(parsed);
    } catch (error: any) {
      console.error(
        'Roadmap generation error:',
        error instanceof Error ? error.message : 'Unexpected Gemini error'
      );
      return res.status(500).json({
        success: false,
        code: 'AI_GENERATION_ERROR',
        message: 'Unable to generate career roadmap right now. Please try again shortly.',
      });
    }
  });

  // 2. Resume Feedback/Optimize Route
  app.post(
    '/api/ai/resume-analyze',
    requireSameOrigin,
    requireAuthMiddleware,
    geminiRateLimiter,
    async (req, res) => {
      if (!isPlainObject(req.body)) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_REQUEST_BODY',
          message: 'Request body must be a JSON object.',
        });
      }
      const validatedResumeText = validateGeminiString(
        req.body.resumeText,
        'resumeText',
        MAX_GEMINI_RESUME_LENGTH,
        res
      );
      if (!validatedResumeText) return;
      const validatedTargetRole = validateGeminiString(
        req.body.targetRole,
        'targetRole',
        MAX_GEMINI_ROLE_LENGTH,
        res
      );
      if (!validatedTargetRole) return;

      if (!ai) {
        return res.status(400).json({
          success: false,
          message: 'GEMINI_API_KEY not configured. Falling back to offline optimizer.',
        });
      }

      const resumeText = validatedResumeText;
      const targetRole = validatedTargetRole;

    try {
      const prompt = `Analyze the following resume bullet points/content:
    "${resumeText}"
    Evaluate its fitment against the target role of: "${targetRole}".
    Return constructive evaluations, scores out of 100, exact grammar ratings, and provide improved rewrites for the poorest bullet points using powerful active metrics and quantitative action verbs. Add high-impact keywords for that role.`;

      const response = await ai.models.generateContent({
        model: 'gemini-3.5-flash',
        contents: prompt,
        config: {
          abortSignal: AbortSignal.timeout(25_000),
          systemInstruction:
            'You are an expert resume writer and ATS keyword scanner. Provide actionable sentence level optimizations.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            required: ['feedback'],
            properties: {
              feedback: {
                type: Type.OBJECT,
                required: [
                  'overallScore',
                  'grammarRating',
                  'impactScore',
                  'critique',
                  'improvedBulletPoints',
                  'suggestedKeywords',
                ],
                properties: {
                  overallScore: { type: Type.INTEGER },
                  grammarRating: { type: Type.STRING },
                  impactScore: { type: Type.INTEGER },
                  critique: { type: Type.STRING },
                  improvedBulletPoints: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      required: ['original', 'improved', 'reason'],
                      properties: {
                        original: { type: Type.STRING },
                        improved: { type: Type.STRING },
                        reason: { type: Type.STRING },
                      },
                    },
                  },
                  suggestedKeywords: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                },
              },
            },
          },
        },
      });

      const text = response.text;
      if (!text) throw new Error('No response from Gemini');
      const parsed = JSON.parse(text);
      return res.json(parsed);
    } catch (error: any) {
      console.error(
        'Resume analyzer error:',
        error instanceof Error ? error.message : 'Unexpected Gemini error'
      );
      return res.status(500).json({
        success: false,
        code: 'AI_GENERATION_ERROR',
        message: 'Unable to analyze resume right now. Please try again shortly.',
      });
    }
  });

  // 3. Interview Scoring & Next Chat Route
  app.post(
    '/api/ai/interview',
    requireSameOrigin,
    requireAuthMiddleware,
    geminiRateLimiter,
    async (req, res) => {
      if (!isPlainObject(req.body)) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_REQUEST_BODY',
          message: 'Request body must be a JSON object.',
        });
      }
      const validatedRole = validateGeminiString(
        req.body.role,
        'role',
        MAX_GEMINI_ROLE_LENGTH,
        res
      );
      if (!validatedRole) return;
      const validatedQuestion = validateGeminiString(
        req.body.question,
        'question',
        MAX_GEMINI_QUESTION_LENGTH,
        res
      );
      if (!validatedQuestion) return;
      const validatedAnswer = validateGeminiString(
        req.body.answer,
        'answer',
        MAX_GEMINI_ANSWER_LENGTH,
        res
      );
      if (!validatedAnswer) return;

      if (!ai) {
        return res.status(400).json({
          success: false,
          message: 'GEMINI_API_KEY not configured. Falling back to local simulator.',
        });
      }

      const role = validatedRole;
      const question = validatedQuestion;
      const answer = validatedAnswer;

    try {
      const prompt = `Review this candidate answer:
    Answer: "${answer}"
    For the technical interview question: "${question}"
    Targeting the job: "${role}".
    Grade it out of 10 points. Give a friendly reply summarizing their score, highlight exact strengths, identify specific improvements, and write a stellar model sample answer.`;

      const response = await ai.models.generateContent({
        model: 'gemini-3.5-flash',
        contents: prompt,
        config: {
          abortSignal: AbortSignal.timeout(25_000),
          systemInstruction:
            'You are an encouraging and extremely seasoned technical systems interviewer.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            required: ['replyText', 'feedback'],
            properties: {
              replyText: { type: Type.STRING },
              feedback: {
                type: Type.OBJECT,
                required: ['score', 'positives', 'improvements', 'sampleAnswer'],
                properties: {
                  score: { type: Type.INTEGER },
                  positives: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  improvements: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  sampleAnswer: { type: Type.STRING },
                },
              },
            },
          },
        },
      });

      const text = response.text;
      if (!text) throw new Error('No response from Gemini');
      const parsed = JSON.parse(text);
      return res.json(parsed);
    } catch (error: any) {
      console.error(
        'Interview reviewer error:',
        error instanceof Error ? error.message : 'Unexpected Gemini error'
      );
      return res.status(500).json({
        success: false,
        code: 'AI_GENERATION_ERROR',
        message: 'Unable to score interview response right now. Please try again shortly.',
      });
    }
  });

  // 4. Python FastAPI AI Service Proxy Routes (NLP, Career Models, Job Catalogue, PDF extraction)
  const aiServiceClient = options.aiClient ?? createAiClient();
  if (aiServiceClient.isConfigured) {
    console.log(`Configured Python AI Service proxy target: ${aiServiceClient.baseUrl}`);
  } else {
    console.warn(
      'AI_SERVICE_URL is not configured; Python AI endpoints will return 503 until AI_SERVICE_URL is set.'
    );
  }
  app.use(
    createAiRouter(aiServiceClient, {
      authMiddleware: requireAuthMiddleware,
      ...(options.aiRateLimiter ? { aiRateLimiter: options.aiRateLimiter } : {}),
      ...(options.jobsRateLimiter ? { jobsRateLimiter: options.jobsRateLimiter } : {}),
    })
  );

  return app;
}
