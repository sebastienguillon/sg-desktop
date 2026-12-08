// @ts-check
// Enforces the four process layers of @sg/electron-kit: shared (no Node, no Electron), preload
// (no Node, Electron allowed), node (Node with node: prefix, no Electron), and main (Node with
// node: prefix, Electron allowed).
import eslint from '@eslint/js';
import prettier from 'eslint-config-prettier/flat';
import { defineConfig, globalIgnores } from 'eslint/config';
import { builtinModules } from 'node:module';
import tseslint from 'typescript-eslint';

/** Bare Node built-in specifiers (`fs`, `path`…); `node:`-only modules are covered by the `node:*` pattern. */
const nodeBuiltins = builtinModules.filter((name) => !name.startsWith('_') && !name.includes(':'));

/**
 * Enforces the layer boundaries inside `@sg/electron-kit`.
 * @typedef {{ node: boolean; electron: 'allow' | 'deny'; forbiddenLayers: string[] }} Layer
 * @param {Layer} layer
 * @returns {import('eslint').Linter.RuleEntry}
 */
function layerImports({ node, electron, forbiddenLayers }) {
  return [
    'error',
    {
      paths: [
        ...(node
          ? nodeBuiltins.map((name) => ({ name, message: `Import "node:${name}" instead.` }))
          : []),
        ...(electron === 'allow'
          ? []
          : [
              {
                name: 'electron',
                message: 'Electron APIs are not available in this entry point.',
              },
            ]),
        {
          name: '@sg/ui',
          message: '@sg/electron-kit never imports from @sg/ui.',
        },
      ],
      patterns: [
        ...(node
          ? []
          : [
              {
                group: ['node:*', ...nodeBuiltins],
                message: 'Node built-ins are not available in this entry point.',
              },
            ]),
        {
          group: ['**/apps', '**/apps/**', '@shared/*', '@sg/ui/**'],
          message: 'The kit never imports from an app or @sg/ui: an app passes what a piece needs.',
        },
        ...forbiddenLayers.map((layer) => ({
          group: [`**/${layer}`, `**/${layer}/**`],
          message: `Do not import from the ${layer} entry point here; share code through src/shared.`,
        })),
      ],
    },
  ];
}

export default defineConfig(
  globalIgnores(['coverage/', 'out-tsc/']),

  {
    name: 'electron-kit/typescript',
    files: ['**/*.{ts,js,cjs,mjs}'],
    extends: [
      eslint.configs.recommended,
      tseslint.configs.strictTypeChecked,
      tseslint.configs.stylisticTypeChecked,
      prettier,
    ],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
      reportUnusedInlineConfigs: 'error',
    },
    rules: {
      curly: ['error', 'all'],
      eqeqeq: ['error', 'always'],
      'no-console': 'error',
      'no-else-return': ['error', { allowElseIf: false }],
      'no-implicit-coercion': 'error',
      'no-lonely-if': 'error',
      'no-nested-ternary': 'error',
      'no-param-reassign': 'error',
      'no-return-assign': ['error', 'always'],
      'no-self-compare': 'error',
      'no-template-curly-in-string': 'error',
      'no-unneeded-ternary': 'error',
      'no-useless-concat': 'error',
      'no-useless-rename': 'error',
      'object-shorthand': ['error', 'always'],
      'prefer-arrow-callback': 'error',
      'prefer-object-spread': 'error',
      'prefer-template': 'error',
      radix: 'error',

      '@typescript-eslint/consistent-type-exports': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { fixStyle: 'separate-type-imports' },
      ],
      '@typescript-eslint/default-param-last': 'error',
      '@typescript-eslint/explicit-member-accessibility': ['error', { accessibility: 'no-public' }],
      '@typescript-eslint/explicit-module-boundary-types': 'error',
      '@typescript-eslint/method-signature-style': ['error', 'property'],
      '@typescript-eslint/no-confusing-void-expression': ['error', { ignoreArrowShorthand: true }],
      '@typescript-eslint/no-extraneous-class': ['error', { allowWithDecorator: true }],
      '@typescript-eslint/no-import-type-side-effects': 'error',
      '@typescript-eslint/no-loop-func': 'error',
      '@typescript-eslint/no-shadow': 'error',
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrors: 'all',
          caughtErrorsIgnorePattern: '^_',
        },
      ],
      '@typescript-eslint/no-useless-empty-export': 'error',
      // Conflicts with no-non-null-assertion: a checked `as T` is preferred over `!`.
      '@typescript-eslint/non-nullable-type-assertion-style': 'off',
      '@typescript-eslint/prefer-readonly': 'error',
      '@typescript-eslint/require-array-sort-compare': 'error',
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true }],
      '@typescript-eslint/strict-boolean-expressions': [
        'error',
        { allowString: false, allowNumber: false, allowNullableObject: true },
      ],
      '@typescript-eslint/switch-exhaustiveness-check': [
        'error',
        { considerDefaultExhaustiveForUnions: true, requireDefaultForNonUnion: true },
      ],
    },
  },
  {
    name: 'electron-kit/javascript',
    files: ['**/*.{js,cjs,mjs}'],
    extends: [tseslint.configs.disableTypeChecked],
  },

  {
    name: 'electron-kit/shared',
    files: ['src/shared/**/*.ts'],
    rules: {
      'no-restricted-imports': layerImports({
        node: false,
        electron: 'deny',
        forbiddenLayers: ['main', 'node', 'preload'],
      }),
    },
  },
  {
    name: 'electron-kit/preload',
    files: ['src/preload/**/*.ts'],
    rules: {
      'no-restricted-imports': layerImports({
        node: false,
        electron: 'allow',
        forbiddenLayers: ['main', 'node'],
      }),
    },
  },
  {
    name: 'electron-kit/node',
    files: ['src/node/**/*.ts'],
    rules: {
      'no-restricted-imports': layerImports({
        node: true,
        electron: 'deny',
        forbiddenLayers: ['main', 'preload'],
      }),
    },
  },
  {
    name: 'electron-kit/main',
    files: ['src/main/**/*.ts'],
    rules: {
      // Electron's typings export each class as an empty subclass of its own
      // (`class BrowserWindow extends Electron.BrowserWindow {}`) while its methods return the
      // base class, so every window or menu Electron returns would be reported.
      '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
      'no-restricted-imports': layerImports({
        node: true,
        electron: 'allow',
        forbiddenLayers: ['preload'],
      }),
    },
  },
  {
    // The single place across the workspace allowed to write to the console (and its spec).
    name: 'electron-kit/logger',
    files: ['src/shared/log.ts', 'src/shared/log.spec.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    name: 'electron-kit/tests',
    files: ['**/*.spec.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
);
