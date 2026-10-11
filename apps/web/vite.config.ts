import { defineConfig } from 'vite';
import { voiceAssets } from '@saarathi/voice-client/vite';

export default defineConfig({
  plugins: [voiceAssets()],
});
