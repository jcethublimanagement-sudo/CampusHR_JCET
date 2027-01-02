// Builds the web app, serves it, and runs every browser check against it.
//   npm run check:web --workspace @campushr/web              all of them
//   npm run check:web --workspace @campushr/web -- leave-types hod-link
// The API is mocked (mock-api.js), so no server or database is needed.
import { spawn } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';
import { apiUrl } from './mock-api.js';

// Too many browsers on a small machine makes the checks time out.
const AT_ONCE = Math.min(4, Math.ceil(availableParallelism() / 2));
const LIMIT_MS = 180_000;
/** Checks that cannot run now, and why. */
const SKIPPED = {
  documents: 'the Documents page was removed from the product',
};

const here = fileURLToPath(new URL('.', import.meta.url));
const root = fileURLToPath(new URL('..', import.meta.url));
const every = readdirSync(here)
  .filter((name) => name.endsWith('.smoke.js'))
  .map((name) => name.replace('.smoke.js', ''));
const asked = process.argv.slice(2);
const unknown = asked.filter((name) => !every.includes(name));
if (unknown.length) {
  console.error(`No such check: ${unknown.join(', ')}`);
  process.exit(1);
}
for (const [name, why] of Object.entries(SKIPPED))
  if (!asked.length) console.log(`- ${name} skipped: ${why}`);
const queue = asked.length ? asked : every.filter((name) => !SKIPPED[name]);

const outDir = mkdtempSync(join(tmpdir(), 'campushr-web-'));
process.env.VITE_API_URL = apiUrl;
const config = { root, logLevel: 'warn', build: { outDir, emptyOutDir: true } };
let server;
const failed = [];
try {
  await build(config);
  server = await preview({ ...config, preview: { port: 0 } });
  const { port } = server.httpServer.address();
  const PREVIEW_URL = `http://localhost:${port}`;

  const check = (name) =>
    new Promise((resolve) => {
      const started = Date.now();
      let output = '';
      const child = spawn(process.execPath, [join(here, `${name}.smoke.js`)], {
        cwd: root,
        env: { ...process.env, PREVIEW_URL },
        timeout: LIMIT_MS,
      });
      child.stdout.on('data', (data) => (output += data));
      child.stderr.on('data', (data) => (output += data));
      child.on('close', (code) => {
        const seconds = Math.round((Date.now() - started) / 1000);
        console.log(`${code === 0 ? '✔' : '✖'} ${name} (${seconds}s)`);
        if (code !== 0) failed.push({ name, output });
        resolve();
      });
    });
  const worker = async () => {
    for (let name = queue.shift(); name; name = queue.shift())
      await check(name);
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
} finally {
  await server?.close();
  rmSync(outDir, { recursive: true, force: true });
}
for (const { name, output } of failed)
  console.error(`\n=== ${name} ===\n${output.slice(-4000)}`);
process.exit(failed.length ? 1 : 0);
