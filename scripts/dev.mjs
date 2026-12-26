import { spawn } from 'node:child_process';
import { context } from 'esbuild';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const DEV_URL = 'http://localhost:5173';

function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for ${url}`));
          return;
        }
        setTimeout(check, 250);
      });
    };
    check();
  });
}

const viteEntry = path.join(rootDir, 'node_modules/vite/bin/vite.js');
const electronEntry = path.join(rootDir, 'node_modules/electron/cli.js');

const sharedEsbuild = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  external: ['electron'],
  sourcemap: true,
  tsconfig: path.join(rootDir, 'tsconfig.electron.json'),
};

const mainCtx = await context({
  ...sharedEsbuild,
  entryPoints: [path.join(rootDir, 'electron/main.ts')],
  outfile: path.join(rootDir, 'dist-electron/main.cjs'),
});

const preloadCtx = await context({
  ...sharedEsbuild,
  entryPoints: [path.join(rootDir, 'electron/preload.ts')],
  outfile: path.join(rootDir, 'dist-electron/preload.cjs'),
});

await Promise.all([mainCtx.rebuild(), preloadCtx.rebuild()]);
await Promise.all([mainCtx.watch(), preloadCtx.watch()]);
console.log('[dev] Built and watching Electron main & preload');

const viteProc = spawn(process.execPath, [viteEntry], {
  cwd: rootDir,
  stdio: 'inherit',
});

await waitForServer(DEV_URL);
console.log(`[dev] Vite ready at ${DEV_URL}, launching Electron...`);

const electronProc = spawn(process.execPath, [electronEntry, '.'], {
  cwd: rootDir,
  stdio: 'inherit',
  env: {
    ...process.env,
    VITE_DEV_SERVER_URL: DEV_URL,
  },
});

const cleanup = async () => {
  await Promise.allSettled([mainCtx.dispose(), preloadCtx.dispose()]);
  if (!viteProc.killed) viteProc.kill();
  if (!electronProc.killed) electronProc.kill();
  process.exit(0);
};

electronProc.on('close', () => {
  cleanup();
});

process.on('SIGINT', cleanup);
process.on('SIGTERM', cleanup);
