import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/dist-e2e/**',
      '**/dist-types/**',
      '**/node_modules/**',
      'playwright-report/**',
      'test-results/**',
      '.claude/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    files: ['client/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: {
      ...reactHooks.configs.recommended.rules,
    },
  },
  { ...jsxA11y.flatConfigs.recommended, files: ['client/**/*.{ts,tsx}'] },
  // Layering: components know nothing of screens; the desktop, phone and settings screens are
  // separate (shared pieces live in components/ or app/).
  {
    files: ['client/src/components/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/features/**',
                '**/app/**',
                '../features',
                '../app',
                '../../features',
                '../../app',
              ],
              message: 'components/ must not import from features/ or app/.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['client/src/data/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/features/**',
                '**/app/**',
                '../features',
                '../app',
                '../../features',
                '../../app',
              ],
              message: 'data/ must not import from features/ or app/.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['client/src/features/desktop/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/features/phone/**', '**/phone', '../phone', '../phone/**'],
              message: 'The desktop screens must not import from the phone screens.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['client/src/features/phone/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/features/desktop/**', '**/desktop', '../desktop', '../desktop/**'],
              message: 'The phone screens must not import from the desktop screens.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['client/src/features/settings/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: [
                '**/features/desktop/**',
                '**/features/phone/**',
                '../desktop',
                '../desktop/**',
                '../phone',
                '../phone/**',
              ],
              message: 'Settings must not import from the desktop or phone screens.',
            },
          ],
        },
      ],
    },
  },
  prettier,
);
