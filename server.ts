import express from 'express';
import path from 'path';
import dotenv from 'dotenv';
import { GoogleGenAI, Type } from '@google/genai';
import { createServer as createViteServer } from 'vite';
import { createAiClient } from './server/aiClient.ts';
import { createAiRouter } from './server/aiRoutes.ts';

dotenv.config();

const app = express();
// AWS Elastic Beanstalk (and most PaaS hosts) assign the port dynamically
// via process.env.PORT and proxy it through nginx. Hardcoding 3000 breaks
// the health check and the app never comes up behind the load balancer.
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json());

// express.json() throws a raw HTML error by default on malformed JSON bodies.
// The frontend always expects JSON back, so normalize that case here.
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, message: 'Malformed JSON in request body' });
  }
  next(err);
});

// Initialize Gemini safely
let ai: GoogleGenAI | null = null;
const apiKey = process.env.GEMINI_API_KEY;

if (apiKey && apiKey !== 'MY_GEMINI_API_KEY') {
  try {
    ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        }
      }
    });
    console.log('Gemini AI Client successfully initialized server-side');
  } catch (err) {
    console.error('Failed to initialize Gemini Client:', err);
  }
} else {
  console.log('No GEMINI_API_KEY found or default value loaded. Running on fallback simulation mode.');
}

function normalizeStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean);
}

// 1. Career Roadmap Generation Route
app.post('/api/ai/roadmap', async (req, res) => {
  if (!ai) {
    return res.status(400).json({
      success: false,
      message: 'GEMINI_API_KEY not configured. Falling back to intelligent client-side generation.'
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
        systemInstruction: 'You are a brilliant, world-class executive recruiter and AI career planning counselor. Generate pristine, actionable, and concrete technical paths.',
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
                    required: ['phaseTitle', 'duration', 'description', 'skillsToLearn', 'recommendedResources', 'actionItems'],
                    properties: {
                      phaseTitle: { type: Type.STRING },
                      duration: { type: Type.STRING },
                      description: { type: Type.STRING },
                      skillsToLearn: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING }
                      },
                      recommendedResources: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          required: ['title', 'type'],
                          properties: {
                            title: { type: Type.STRING },
                            type: { type: Type.STRING }
                          }
                        }
                      },
                      actionItems: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING }
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    });

    const text = response.text;
    if (!text) throw new Error('No content received from Gemini model');
    const parsed = JSON.parse(text);
    return res.json(parsed);
  } catch (error: any) {
    console.error('Roadmap generation error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 2. Resume Feedback/Optimize Route
app.post('/api/ai/resume-analyze', async (req, res) => {
  if (!ai) {
    return res.status(400).json({
      success: false,
      message: 'GEMINI_API_KEY not configured. Falling back to offline optimizer.'
    });
  }

  const { resumeText, targetRole } = req.body;

  try {
    const prompt = `Analyze the following resume bullet points/content:
    "${resumeText}"
    Evaluate its fitment against the target role of: "${targetRole}".
    Return constructive evaluations, scores out of 100, exact grammar ratings, and provide improved rewrites for the poorest bullet points using powerful active metrics and quantitative action verbs. Add high-impact keywords for that role.`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash',
      contents: prompt,
      config: {
        systemInstruction: 'You are an expert resume writer and ATS keyword scanner. Provide actionable sentence level optimizations.',
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          required: ['feedback'],
          properties: {
            feedback: {
              type: Type.OBJECT,
              required: ['overallScore', 'grammarRating', 'impactScore', 'critique', 'improvedBulletPoints', 'suggestedKeywords'],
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
                      reason: { type: Type.STRING }
                    }
                  }
                },
                suggestedKeywords: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING }
                }
              }
            }
          }
        }
      }
    });

    const text = response.text;
    if (!text) throw new Error('No response from Gemini');
    const parsed = JSON.parse(text);
    return res.json(parsed);
  } catch (error: any) {
    console.error('Resume analyzer error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 3. Interview Scoring & Next Chat Route
app.post('/api/ai/interview', async (req, res) => {
  if (!ai) {
    return res.status(400).json({
      success: false,
      message: 'GEMINI_API_KEY not configured. Falling back to local simulator.'
    });
  }

  const { role, question, answer } = req.body;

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
        systemInstruction: 'You are an encouraging and extremely seasoned technical systems interviewer.',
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
                  items: { type: Type.STRING }
                },
                improvements: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING }
                },
                sampleAnswer: { type: Type.STRING }
              }
            }
          }
        }
      }
    });

    const text = response.text;
    if (!text) throw new Error('No response from Gemini');
    const parsed = JSON.parse(text);
    return res.json(parsed);
  } catch (error: any) {
    console.error('Interview reviewer error:', error);
    return res.status(500).json({ success: false, message: error.message });
  }
});

// 4. Python FastAPI AI Service Proxy Routes (NLP, Career Models, Job Catalogue)
const aiServiceClient = createAiClient();
console.log(`Configured Python AI Service proxy target: ${aiServiceClient.baseUrl}`);
app.use(createAiRouter(aiServiceClient));

// Vite middleware or Static distribution setup
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Anshu CareerAI Server running on http://localhost:${PORT}`);
  });
}

startServer();
