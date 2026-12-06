import test from 'node:test';
import assert from 'node:assert/strict';
import { closeDb, createPgPool, getPrisma } from '../db.ts';

test('createPgPool throws clear error when DATABASE_URL is missing', async () => {
  const origDbUrl = process.env.DATABASE_URL;
  try {
    delete process.env.DATABASE_URL;
    assert.throws(() => createPgPool('   '), /DATABASE_URL is not configured/);
  } finally {
    if (origDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = origDbUrl;
    await closeDb();
  }
});

test('getPrisma caches singleton on globalThis and uses smaller pool on Vercel', async () => {
  const origDbUrl = process.env.DATABASE_URL;
  const origVercel = process.env.VERCEL;
  try {
    await closeDb();
    process.env.DATABASE_URL = 'postgresql://user:pass@localhost:5432/rolespring_test';
    process.env.VERCEL = '1';

    const first = getPrisma();
    const second = getPrisma();
    assert.equal(first, second);
    assert.equal(globalThis.__rolespringPgPool?.options.max, 5);
  } finally {
    await closeDb();
    if (origDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = origDbUrl;
    if (origVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = origVercel;
  }
});

test('live Neon PostgreSQL connectivity and schema check (when RUN_LIVE_DB_TEST=1)', {
  skip: process.env.RUN_LIVE_DB_TEST !== '1',
}, async () => {
  const dotenv = await import('dotenv');
  dotenv.config();

  try {
    const prisma = getPrisma();
    const ping = await prisma.$queryRaw<Array<{ ok: number }>>`SELECT 1 AS ok`;
    assert.equal(ping[0]?.ok, 1);

    const tables = await prisma.$queryRaw<Array<{ table_name: string }>>`
      SELECT table_name
      FROM information_schema.tables
      WHERE table_schema = 'public'
      ORDER BY table_name
    `;
    const names = tables.map((t) => t.table_name);
    for (const expected of [
      'User',
      'Session',
      'ResumeAnalysis',
      'CareerRoadmap',
      'InterviewSession',
      '_prisma_migrations',
    ]) {
      assert.equal(names.includes(expected), true, `Missing table: ${expected}`);
    }

    const userCount = await prisma.user.count();
    assert.equal(typeof userCount, 'number');
  } finally {
    await closeDb();
  }
});
