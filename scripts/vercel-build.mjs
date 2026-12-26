import { execSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const run = (command) => execSync(command, { stdio: 'inherit' });

export function assertProductionDatabaseUrl(env = process.env) {
  if (env.VERCEL_ENV !== 'production') return;
  const url = env.DATABASE_URL?.trim() ?? '';
  if (!url || /@(localhost|127\.0\.0\.1)(:|\/)/i.test(url)) {
    throw new Error(
      'DATABASE_URL must be set to the Railway PostgreSQL public URL for Vercel production builds.',
    );
  }
}

export function runVercelBuild(env = process.env) {
  assertProductionDatabaseUrl(env);
  // Prisma's config reads DATABASE_URL even for `generate`; builds that have no
  // database (previews) get a placeholder that is never connected to.
  env.DATABASE_URL ??= 'postgresql://unused:unused@localhost:5432/unused';

  run('npm run build --workspace @campushr/web');
  run('npm run build --workspace @campushr/api');

  // Only production deploys migrate, so a preview can never change the live data.
  if (env.VERCEL_ENV === 'production') {
    run('npm run db:deploy --workspace @campushr/api');
    run('npm run db:setup --workspace @campushr/api');
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  runVercelBuild(process.env);
}
