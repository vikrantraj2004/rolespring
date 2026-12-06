import type { IncomingMessage, ServerResponse } from 'node:http';
import { createExpressApp } from '../server/app.js';

// Keep raw HTTP stream intact so Express json() and raw() multipart PDF handling work on Vercel.
export const config = {
  api: {
    bodyParser: false,
  },
};

const app = createExpressApp();

/**
 * Restore the client's original `/api/...` path when Vercel rewrites
 * `/api/(.*)` -> `/api/index?__vercel_path=$1`, while preserving all other
 * query parameters, HTTP method, headers, and raw body stream for Express.
 */
export function normalizeVercelApiRequestUrl(rawUrl: string | undefined): string {
  const url = rawUrl && rawUrl.length > 0 ? rawUrl : '/';
  const parsed = new URL(url, 'http://localhost');
  const vercelPath = parsed.searchParams.get('__vercel_path');

  if (vercelPath !== null) {
    parsed.searchParams.delete('__vercel_path');
    if (parsed.pathname === '/api/index' || parsed.pathname === '/api') {
      const cleanSubpath = vercelPath.replace(/^\/+/, '');
      parsed.pathname = cleanSubpath ? `/api/${cleanSubpath}` : '/api';
    }
  }

  const query = parsed.searchParams.toString();
  return query ? `${parsed.pathname}?${query}` : parsed.pathname;
}

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  const normalizedUrl = normalizeVercelApiRequestUrl(req.url);
  req.url = normalizedUrl;
  const reqWithOriginalUrl = req as IncomingMessage & { originalUrl?: string };
  if (reqWithOriginalUrl.originalUrl !== undefined) {
    reqWithOriginalUrl.originalUrl = normalizedUrl;
  }
  app(req as Parameters<typeof app>[0], res as Parameters<typeof app>[1]);
}
