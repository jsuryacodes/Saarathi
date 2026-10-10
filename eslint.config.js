import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  {
    ignores: ['**/node_modules/**', '**/.output/**', '**/.wxt/**', '**/dist/**', 'backend/**'],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  { files: ['apps/web/src/**/*.{ts,tsx}'], ...reactHooks.configs.flat.recommended },
  {
    // Safety: every click goes through guardClick() (core/safety.ts), which refuses checkout/buy/pay.
    files: ['apps/extension/src/**/*.ts'],
    ignores: ['apps/extension/src/core/safety.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'CallExpression[callee.property.name=/^(click|submit|requestSubmit)$/]',
          message: 'Use guardClick() from core/safety.ts: it is the only allowed way to click.',
        },
        {
          selector: 'NewExpression[callee.name=/^(MouseEvent|PointerEvent|SubmitEvent)$/]',
          message: 'No synthetic click/submit events: use guardClick() from core/safety.ts.',
        },
      ],
    },
  },
);
