import { build } from 'esbuild';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outFile = path.join(rootDir, 'dist-tests/core.test.cjs');

await build({
  entryPoints: [path.join(rootDir, 'tests/core.test.ts')],
  outfile: outFile,
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  tsconfig: path.join(rootDir, 'tsconfig.electron.json'),
});

const result = spawnSync(process.execPath, ['--test', outFile], {
  cwd: rootDir,
  stdio: 'inherit',
});

process.exit(result.status ?? 1);
