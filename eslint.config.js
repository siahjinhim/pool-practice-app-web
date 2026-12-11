import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'

export default tseslint.config(
  { ignores: ['dist', 'playwright-report', 'test-results', 'coverage'] },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: {
        ...globals.browser,
        ...globals.worker,
      },
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    // Enforce architectural boundary: drills must never depend on physics or recommender
    files: ['src/drills/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['**/physics/**', '**/physics', '**/recommender/**', '**/recommender'],
              message: 'Drills must stay independent of physics and shot recommendation.',
            },
          ],
        },
      ],
    },
  },
  {
    // Worker-safe boundary: physics and headless recommender modules must import ../table/model (not ../table React barrel)
    files: ['src/physics/**/*.ts', 'src/recommender/*.ts'],
    ignores: ['**/*.test.ts', 'src/recommender/index.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '../table',
              message: 'Import from ../table/model so Web Workers never pull React/TSX modules in dev mode.',
            },
          ],
        },
      ],
    },
  },
)
