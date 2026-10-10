import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  // Keep `pnpm dev` off 3000/5173/5174, which the website and test console use.
  dev: { server: { port: 5175 } },
  manifest: {
    name: 'Saarathi',
    description: 'Voice-first shopping helper: browses Amazon.in for the Saarathi website.',
    // Permissions are added milestone by milestone; the full allowed set is tabs, scripting, storage, downloads.
    permissions: ['storage', 'downloads'], // downloads: only the popup's "Save page snapshot"
    action: { default_title: 'Saarathi' },
  },
});
