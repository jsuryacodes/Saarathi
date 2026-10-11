import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { voiceAssets } from '@saarathi/voice-client/vite';

// Root and cache pinned to this folder: once the dev server ended up serving the voice detector from the repo
// root's cache (/@fs/…/node_modules/.vite), lost the /vad/ files and hands-free listening could not start.
const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root,
  cacheDir: `${root}node_modules/.vite`,
  plugins: [voiceAssets()],
});
