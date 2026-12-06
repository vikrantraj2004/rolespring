import express, { Router } from 'express';
import type { Request, RequestHandler, Response } from 'express';
import {
  createPrismaAuthStore,
  createRequireAuthMiddleware,
  requireSameOrigin,
} from './auth.ts';
import type { AuthStore } from './auth.ts';
import {
  createPrismaPersistenceStore,
  validateInterviewCreatePayload,
  validateInterviewUpdatePayload,
  validatePaginationQuery,
  validateProfileUpdatePayload,
  validateResumeAnalysisPayload,
  validateRoadmapCreatePayload,
  validateRoadmapUpdatePayload,
} from './persistence.ts';
import type { PersistenceStore } from './persistence.ts';

export interface PersistenceRouterOptions {
  getStore?: () => PersistenceStore;
  getAuthStore?: () => AuthStore;
  authMiddleware?: RequestHandler;
}

function getAuthenticatedUserId(req: Request, res: Response): string | null {
  const userId = req.user?.id?.trim();
  if (!userId) {
    res.status(401).json({
      success: false,
      code: 'UNAUTHORIZED',
      message: 'Authentication required.',
    });
    return null;
  }
  return userId;
}

function validateRecordId(rawId: unknown, res: Response, label: string): string | null {
  const id = typeof rawId === 'string' ? rawId.trim() : '';
  if (!id || id.length > 100 || /[\s/]/.test(id)) {
    res.status(400).json({
      success: false,
      code: 'VALIDATION_ERROR',
      message: `Invalid ${label} identifier.`,
    });
    return null;
  }
  return id;
}

function sendValidationError(
  res: Response,
  err: { status: 400 | 413; code: string; message: string }
): Response {
  return res.status(err.status).json({
    success: false,
    code: err.code,
    message: err.message,
  });
}

function handlePersistenceError(res: Response, err: unknown, fallbackMessage: string): Response {
  const prismaCode =
    typeof err === 'object' && err !== null && 'code' in err
      ? (err as { code?: unknown }).code
      : undefined;

  if (prismaCode === 'P2025') {
    return res.status(404).json({
      success: false,
      code: 'NOT_FOUND',
      message: 'Requested record was not found.',
    });
  }
  if (prismaCode === 'P2002') {
    return res.status(409).json({
      success: false,
      code: 'CONFLICT',
      message: 'A conflicting record already exists.',
    });
  }
  if (prismaCode === 'P2003') {
    return res.status(400).json({
      success: false,
      code: 'VALIDATION_ERROR',
      message: 'Invalid reference identifier.',
    });
  }

  console.error(
    'Persistence route error:',
    err instanceof Error ? err.message : 'Unexpected persistence failure'
  );
  return res.status(500).json({
    success: false,
    code: 'PERSISTENCE_INTERNAL_ERROR',
    message: fallbackMessage,
  });
}

export function createPersistenceRouter(options: PersistenceRouterOptions = {}): Router {
  const router = express.Router();
  const getStore = options.getStore ?? (() => createPrismaPersistenceStore());
  const getAuthStore = options.getAuthStore ?? (() => createPrismaAuthStore());
  const requireAuthMiddleware =
    options.authMiddleware ?? createRequireAuthMiddleware({ getStore: getAuthStore });

  // ---------------------------------------------------------------------------
  // Profile Persistence
  // ---------------------------------------------------------------------------

  router.get('/api/profile', requireAuthMiddleware, async (req: Request, res: Response) => {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;

    try {
      const profile = await getStore().getProfile(userId);
      if (!profile) {
        return res.status(404).json({
          success: false,
          code: 'NOT_FOUND',
          message: 'User profile not found.',
        });
      }
      return res.status(200).json({
        success: true,
        profile,
      });
    } catch (err) {
      return handlePersistenceError(res, err, 'Unable to load user profile.');
    }
  });

  router.patch(
    '/api/profile',
    requireSameOrigin,
    requireAuthMiddleware,
    async (req: Request, res: Response) => {
      const userId = getAuthenticatedUserId(req, res);
      if (!userId) return;

      const validation = validateProfileUpdatePayload(req.body);
      if (validation.error) {
        return sendValidationError(res, validation.error);
      }

      try {
        const profile = await getStore().updateProfile(userId, validation.value!);
        if (!profile) {
          return res.status(404).json({
            success: false,
            code: 'NOT_FOUND',
            message: 'User profile not found.',
          });
        }
        return res.status(200).json({
          success: true,
          profile,
        });
      } catch (err) {
        return handlePersistenceError(res, err, 'Unable to update user profile.');
      }
    }
  );

  // ---------------------------------------------------------------------------
  // Resume Analysis Persistence
  // ---------------------------------------------------------------------------

  router.get('/api/resumes', requireAuthMiddleware, async (req: Request, res: Response) => {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;

    const pagination = validatePaginationQuery(req.query as Record<string, unknown>);
    if (pagination.error) {
      return sendValidationError(res, pagination.error);
    }

    try {
      const result = await getStore().listResumeAnalyses(userId, pagination.value!);
      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (err) {
      return handlePersistenceError(res, err, 'Unable to load saved resume analyses.');
    }
  });

  router.post(
    '/api/resumes',
    requireSameOrigin,
    requireAuthMiddleware,
    async (req: Request, res: Response) => {
      const userId = getAuthenticatedUserId(req, res);
      if (!userId) return;

      const validation = validateResumeAnalysisPayload(req.body);
      if (validation.error) {
        return sendValidationError(res, validation.error);
      }

      try {
        const { analysis, deduplicated } = await getStore().createOrDeduplicateResumeAnalysis(
          userId,
          validation.value!
        );
        return res.status(deduplicated ? 200 : 201).json({
          success: true,
          deduplicated,
          analysis,
        });
      } catch (err) {
        return handlePersistenceError(res, err, 'Unable to save resume analysis.');
      }
    }
  );

  router.get('/api/resumes/:id', requireAuthMiddleware, async (req: Request, res: Response) => {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;

    const id = validateRecordId(req.params.id, res, 'resume analysis');
    if (!id) return;

    try {
      const analysis = await getStore().getResumeAnalysisById(userId, id);
      if (!analysis) {
        return res.status(404).json({
          success: false,
          code: 'NOT_FOUND',
          message: 'Resume analysis not found.',
        });
      }
      return res.status(200).json({
        success: true,
        analysis,
      });
    } catch (err) {
      return handlePersistenceError(res, err, 'Unable to load resume analysis.');
    }
  });

  router.delete(
    '/api/resumes/:id',
    requireSameOrigin,
    requireAuthMiddleware,
    async (req: Request, res: Response) => {
      const userId = getAuthenticatedUserId(req, res);
      if (!userId) return;

      const id = validateRecordId(req.params.id, res, 'resume analysis');
      if (!id) return;

      try {
        const deleted = await getStore().deleteResumeAnalysisById(userId, id);
        if (!deleted) {
          return res.status(404).json({
            success: false,
            code: 'NOT_FOUND',
            message: 'Resume analysis not found.',
          });
        }
        return res.status(200).json({
          success: true,
          deletedId: id,
        });
      } catch (err) {
        return handlePersistenceError(res, err, 'Unable to delete resume analysis.');
      }
    }
  );

  // ---------------------------------------------------------------------------
  // Career Roadmap Persistence
  // ---------------------------------------------------------------------------

  router.get('/api/roadmaps', requireAuthMiddleware, async (req: Request, res: Response) => {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;

    const pagination = validatePaginationQuery(req.query as Record<string, unknown>);
    if (pagination.error) {
      return sendValidationError(res, pagination.error);
    }

    try {
      const result = await getStore().listRoadmaps(userId, pagination.value!);
      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (err) {
      return handlePersistenceError(res, err, 'Unable to load saved career roadmaps.');
    }
  });

  router.post(
    '/api/roadmaps',
    requireSameOrigin,
    requireAuthMiddleware,
    async (req: Request, res: Response) => {
      const userId = getAuthenticatedUserId(req, res);
      if (!userId) return;

      const validation = validateRoadmapCreatePayload(req.body);
      if (validation.error) {
        return sendValidationError(res, validation.error);
      }

      try {
        const roadmap = await getStore().createRoadmap(userId, validation.value!);
        return res.status(201).json({
          success: true,
          roadmap,
        });
      } catch (err) {
        return handlePersistenceError(res, err, 'Unable to save career roadmap.');
      }
    }
  );

  router.get('/api/roadmaps/:id', requireAuthMiddleware, async (req: Request, res: Response) => {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;

    const id = validateRecordId(req.params.id, res, 'roadmap');
    if (!id) return;

    try {
      const roadmap = await getStore().getRoadmapById(userId, id);
      if (!roadmap) {
        return res.status(404).json({
          success: false,
          code: 'NOT_FOUND',
          message: 'Career roadmap not found.',
        });
      }
      return res.status(200).json({
        success: true,
        roadmap,
      });
    } catch (err) {
      return handlePersistenceError(res, err, 'Unable to load career roadmap.');
    }
  });

  router.patch(
    '/api/roadmaps/:id',
    requireSameOrigin,
    requireAuthMiddleware,
    async (req: Request, res: Response) => {
      const userId = getAuthenticatedUserId(req, res);
      if (!userId) return;

      const id = validateRecordId(req.params.id, res, 'roadmap');
      if (!id) return;

      const validation = validateRoadmapUpdatePayload(req.body);
      if (validation.error) {
        return sendValidationError(res, validation.error);
      }

      try {
        const roadmap = await getStore().updateRoadmapById(userId, id, validation.value!);
        if (!roadmap) {
          return res.status(404).json({
            success: false,
            code: 'NOT_FOUND',
            message: 'Career roadmap not found.',
          });
        }
        return res.status(200).json({
          success: true,
          roadmap,
        });
      } catch (err) {
        return handlePersistenceError(res, err, 'Unable to update career roadmap.');
      }
    }
  );

  router.delete(
    '/api/roadmaps/:id',
    requireSameOrigin,
    requireAuthMiddleware,
    async (req: Request, res: Response) => {
      const userId = getAuthenticatedUserId(req, res);
      if (!userId) return;

      const id = validateRecordId(req.params.id, res, 'roadmap');
      if (!id) return;

      try {
        const deleted = await getStore().deleteRoadmapById(userId, id);
        if (!deleted) {
          return res.status(404).json({
            success: false,
            code: 'NOT_FOUND',
            message: 'Career roadmap not found.',
          });
        }
        return res.status(200).json({
          success: true,
          deletedId: id,
        });
      } catch (err) {
        return handlePersistenceError(res, err, 'Unable to delete career roadmap.');
      }
    }
  );

  // ---------------------------------------------------------------------------
  // Interview Session Persistence
  // ---------------------------------------------------------------------------

  router.get('/api/interviews', requireAuthMiddleware, async (req: Request, res: Response) => {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;

    const pagination = validatePaginationQuery(req.query as Record<string, unknown>);
    if (pagination.error) {
      return sendValidationError(res, pagination.error);
    }

    try {
      const result = await getStore().listInterviewSessions(userId, pagination.value!);
      return res.status(200).json({
        success: true,
        ...result,
      });
    } catch (err) {
      return handlePersistenceError(res, err, 'Unable to load interview sessions.');
    }
  });

  router.post(
    '/api/interviews',
    requireSameOrigin,
    requireAuthMiddleware,
    async (req: Request, res: Response) => {
      const userId = getAuthenticatedUserId(req, res);
      if (!userId) return;

      const validation = validateInterviewCreatePayload(req.body);
      if (validation.error) {
        return sendValidationError(res, validation.error);
      }

      try {
        const session = await getStore().createInterviewSession(userId, validation.value!);
        return res.status(201).json({
          success: true,
          session,
        });
      } catch (err) {
        return handlePersistenceError(res, err, 'Unable to save interview session.');
      }
    }
  );

  router.get('/api/interviews/:id', requireAuthMiddleware, async (req: Request, res: Response) => {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;

    const id = validateRecordId(req.params.id, res, 'interview session');
    if (!id) return;

    try {
      const session = await getStore().getInterviewSessionById(userId, id);
      if (!session) {
        return res.status(404).json({
          success: false,
          code: 'NOT_FOUND',
          message: 'Interview session not found.',
        });
      }
      return res.status(200).json({
        success: true,
        session,
      });
    } catch (err) {
      return handlePersistenceError(res, err, 'Unable to load interview session.');
    }
  });

  router.patch(
    '/api/interviews/:id',
    requireSameOrigin,
    requireAuthMiddleware,
    async (req: Request, res: Response) => {
      const userId = getAuthenticatedUserId(req, res);
      if (!userId) return;

      const id = validateRecordId(req.params.id, res, 'interview session');
      if (!id) return;

      const validation = validateInterviewUpdatePayload(req.body);
      if (validation.error) {
        return sendValidationError(res, validation.error);
      }

      try {
        const session = await getStore().updateInterviewSessionById(userId, id, validation.value!);
        if (!session) {
          return res.status(404).json({
            success: false,
            code: 'NOT_FOUND',
            message: 'Interview session not found.',
          });
        }
        return res.status(200).json({
          success: true,
          session,
        });
      } catch (err) {
        return handlePersistenceError(res, err, 'Unable to update interview session.');
      }
    }
  );

  // ---------------------------------------------------------------------------
  // Dashboard Summary Persistence Support
  // ---------------------------------------------------------------------------

  router.get('/api/dashboard', requireAuthMiddleware, async (req: Request, res: Response) => {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;

    try {
      const dashboard = await getStore().getDashboardSummary(userId);
      if (!dashboard) {
        return res.status(404).json({
          success: false,
          code: 'NOT_FOUND',
          message: 'Dashboard data not found.',
        });
      }
      return res.status(200).json({
        success: true,
        dashboard,
      });
    } catch (err) {
      return handlePersistenceError(res, err, 'Unable to load dashboard summary.');
    }
  });

  return router;
}
