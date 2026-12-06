import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { isVercelRuntime } from './aiClient.ts';

declare global {
  var __rolespringPgPool: pg.Pool | undefined;
  var __rolespringPrisma: PrismaClient | undefined;
}

function resolveRuntimeDatabaseUrl(override?: string): string {
  const url = (override ?? process.env.DATABASE_URL ?? '').trim();
  if (!url) {
    throw new Error(
      'DATABASE_URL is not configured. Ensure Neon PostgreSQL environment variables are loaded.'
    );
  }
  return url;
}

export function createPgPool(connectionString?: string): pg.Pool {
  const resolvedUrl = resolveRuntimeDatabaseUrl(connectionString);
  return new pg.Pool({
    connectionString: resolvedUrl,
    max: isVercelRuntime() ? 5 : 10,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  });
}

export function createPrismaClient(pool?: pg.Pool): PrismaClient {
  const activePool = pool ?? createPgPool();
  const adapter = new PrismaPg(activePool);
  return new PrismaClient({
    adapter,
    log: process.env.NODE_ENV === 'development' ? ['error', 'warn'] : ['error'],
  });
}

/**
 * Returns the shared PrismaClient singleton backed by Neon's pooled DATABASE_URL.
 * Cached on globalThis so warm Vercel Serverless invocations and local hot reloads
 * reuse the connection pool safely without exhausting PostgreSQL connections.
 */
export function getPrisma(): PrismaClient {
  if (!globalThis.__rolespringPrisma) {
    const pool = globalThis.__rolespringPgPool ?? createPgPool();
    globalThis.__rolespringPgPool = pool;
    globalThis.__rolespringPrisma = createPrismaClient(pool);
  }
  return globalThis.__rolespringPrisma;
}

export async function closeDb(): Promise<void> {
  if (globalThis.__rolespringPrisma) {
    await globalThis.__rolespringPrisma.$disconnect();
    globalThis.__rolespringPrisma = undefined;
  }
  if (globalThis.__rolespringPgPool) {
    await globalThis.__rolespringPgPool.end();
    globalThis.__rolespringPgPool = undefined;
  }
}
