import { defineConfig } from 'vite';
import { voiceAssets } from '@saarathi/voice-client/vite';

// Serves the in-browser voice detector (Silero VAD + onnxruntime wasm) at /vad/, for hands-free listening.
export default defineConfig({
  plugins: [voiceAssets()],
});
