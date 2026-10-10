/**
 * Vite plugin: serves what the in-browser voice detector loads at runtime (Silero VAD model, its audio worklet and
 * the onnxruntime-web wasm) at `/vad/`, straight from node_modules in dev and as build assets.
 *
 * Why not `public/`: onnxruntime-web loads its .mjs with a dynamic import(), and Vite's dev server refuses to
 * import files from public/ ("This file is in /public … should not be imported from source code").
 *
 *   // vite.config.ts
 *   import { voiceAssets } from '@saarathi/voice-client/vite';
 *   export default defineConfig({ plugins: [voiceAssets()] });
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const TYPES: Record<string, string> = {
  '.mjs': 'text/javascript',
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
};

function assetFiles(): Map<string, string> {
  const require = createRequire(import.meta.url);
  const vad = dirname(require.resolve('@ricky0123/vad-web'));
  const ort = dirname(require.resolve('onnxruntime-web/wasm'));
  return new Map([
    ['silero_vad_v5.onnx', join(vad, 'silero_vad_v5.onnx')],
    ['vad.worklet.bundle.min.js', join(vad, 'vad.worklet.bundle.min.js')],
    ['ort-wasm-simd-threaded.mjs', join(ort, 'ort-wasm-simd-threaded.mjs')],
    ['ort-wasm-simd-threaded.wasm', join(ort, 'ort-wasm-simd-threaded.wasm')],
  ]);
}

interface Res {
  setHeader(k: string, v: string): void;
  end(body: Buffer): void;
}
interface Server {
  middlewares: { use(path: string, fn: (req: { url?: string }, res: Res, next: () => void) => void): void };
}
interface PluginContext {
  emitFile(f: { type: 'asset'; fileName: string; source: Uint8Array }): string;
}

/** Same base path as `createVadListener({ assetPath })`. Default `/vad/`. */
export function voiceAssets(base = '/vad/') {
  const files = assetFiles();
  // Returns nothing: a function returned from configureServer would run as a post-middleware hook.
  const serve = (server: Server): void => {
    server.middlewares.use(base.replace(/\/$/, ''), (req, res, next) => {
      const name = (req.url ?? '').split('?')[0]!.replace(/^\//, '');
      const path = files.get(name);
      if (!path) return next();
      res.setHeader('Content-Type', TYPES[name.slice(name.lastIndexOf('.'))] ?? 'application/octet-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.end(readFileSync(path));
    });
  };
  return {
    name: 'saarathi-voice-assets',
    configureServer: serve,
    configurePreviewServer: serve,
    generateBundle(this: PluginContext) {
      for (const [name, path] of files)
        this.emitFile({
          type: 'asset',
          fileName: `${base.replace(/^\//, '')}${name}`,
          source: readFileSync(path),
        });
    },
  };
}
