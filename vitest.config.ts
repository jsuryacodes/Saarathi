import { defineConfig } from 'vitest/config';

// One runner for the whole repo. DOM tests opt in with `// @vitest-environment happy-dom`.
// apps/web is owned by a teammate and runs its own tests.
export default defineConfig({
  test: {
    include: [
      'packages/*/src/**/*.test.ts',
      'apps/extension/**/*.test.ts',
      'apps/test-console/src/**/*.test.ts',
    ],
    exclude: ['**/node_modules/**', '**/.output/**', '**/.wxt/**'],
    // Fixtures are saved Amazon pages: never fetch their stylesheets, scripts or frames.
    environmentOptions: {
      happyDOM: {
        settings: {
          disableCSSFileLoading: true,
          disableJavaScriptFileLoading: true,
          disableJavaScriptEvaluation: true,
          disableIframePageLoading: true,
        },
      },
    },
  },
});
