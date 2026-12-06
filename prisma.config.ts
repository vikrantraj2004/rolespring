import 'dotenv/config';
import { defineConfig } from 'prisma/config';

const cliDatabaseUrl =
  process.env.DATABASE_URL_UNPOOLED?.trim() ||
  process.env.DATABASE_URL?.trim() ||
  '';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  ...(cliDatabaseUrl
    ? {
        datasource: {
          url: cliDatabaseUrl,
        },
      }
    : {}),
});
