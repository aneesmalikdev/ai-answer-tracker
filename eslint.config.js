// @ts-check
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import prettier from 'eslint-config-prettier/flat';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores([
    '**/dist/',
    '**/coverage/',
    '**/.next/',
    // Written by Next.js.
    '**/next-env.d.ts',
  ]),
  {
    files: ['**/*.{js,ts,tsx}'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    rules: {
      // Node.js runs the source files as they are. An import of './x.js' passes
      // the type check and the tests, then fails at start-up because only x.ts exists.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^\\.{1,2}/.*\\.js$',
              message: 'Import the .ts file: Node.js runs the source directly.',
            },
          ],
        },
      ],
    },
  },
  // Last, so it switches off every rule that would argue with Prettier.
  prettier,
]);
