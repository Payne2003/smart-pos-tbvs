import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

fs.mkdirSync('dist-electron', { recursive: true });
fs.mkdirSync('dist-server', { recursive: true });

const sharedConfig = {
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'cjs',
  sourcemap: false,
  minify: false,
  alias: {
    '@shared': path.resolve('src/shared'),
    '@server': path.resolve('src/server'),
  },
};

await Promise.all([
  build({
    ...sharedConfig,
    entryPoints: ['src/electron/main.ts'],
    outfile: 'dist-electron/main.cjs',
    external: ['electron', 'better-sqlite3'],
  }),
  build({
    ...sharedConfig,
    entryPoints: ['src/electron/preload.ts'],
    outfile: 'dist-electron/preload.cjs',
    external: ['electron'],
  }),
  build({
    ...sharedConfig,
    entryPoints: ['src/server/entry.ts'],
    outfile: 'dist-server/server.cjs',
    external: ['better-sqlite3'],
  }),
]);

console.log('[build-backend] Built dist-electron/main.cjs, preload.cjs, dist-server/server.cjs');
