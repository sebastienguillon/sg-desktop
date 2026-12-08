// @ts-check
import eslint from '@eslint/js';
import angular from 'angular-eslint';
import prettier from 'eslint-config-prettier/flat';
import { defineConfig, globalIgnores } from 'eslint/config';
import { readdirSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { basename, join } from 'node:path';
import tseslint from 'typescript-eslint';

/** Bare Node built-in specifiers (`fs`, `path`…); `node:`-only modules are covered by the `node:*` pattern. */
const nodeBuiltins = builtinModules.filter((name) => !name.startsWith('_') && !name.includes(':'));

/** Packages only the shared kit may use: an app uses the kit's pieces instead. */
const kitOnlyPackages = ['@angular/aria', '@angular/cdk'];

/** The other apps of the workspace: an app never imports their code. */
const otherApps = readdirSync(join(import.meta.dirname, '..'), { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && entry.name !== basename(import.meta.dirname))
  .map((entry) => entry.name);

/**
 * The only renderer files that may import part of a kit-only package, and the parts they may
 * import. The owner approves every change to this list.
 * @type {{ files: string[]; imports: string[] }[]}
 */
const kitOnlyAllowlist = [
  {
    files: [
      'src/renderer/app/browser/file-list/file-list.ts',
      'src/renderer/app/films/film-grid/film-grid.ts',
      'src/renderer/app/films/film-list/film-list.ts',
      'src/renderer/app/people/person-list/person-list.ts',
      'src/renderer/app/series/show-list/show-list.ts',
      'src/renderer/app/ui/rows/row-navigation.ts',
    ],
    imports: ['@angular/cdk/scrolling'],
  },
];

/**
 * The kit entry points written for one layer: `@sg/ui` is Angular code for the renderer, and the
 * main and preload entries of `@sg/electron-kit` use Electron APIs only those layers have.
 * `@sg/electron-kit/node` is for Node-capable layers; `@sg/electron-kit/shared` is for every layer.
 */
const layerKits = {
  '@sg/ui': 'renderer',
  '@sg/electron-kit/main': 'main',
  '@sg/electron-kit/preload': 'preload',
};

/** Escapes regular expression metacharacters in a literal segment. */
const escapeRegExp = (/** @type {string} */ value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Enforces the process boundaries: each layer only reaches the others through `@shared/*` contracts,
 * and uses only the kit entry points written for it. Every layer is also kept from kit-only
 * packages, except for `allowed` parts of them, and from the other apps.
 * @typedef {{ name: string; node: boolean; electron: 'allow' | 'types' | 'deny';
 *   forbiddenLayers: string[] }} Layer
 * @param {Layer} layer
 * @param {string[]} [allowed]
 * @returns {import('eslint').Linter.RuleEntry}
 */
function layerImports({ name: layerName, node, electron, forbiddenLayers }, allowed = []) {
  const kitOnly = 'Only the shared kit uses this package; an app uses the kit instead.';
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
                message: 'Electron APIs are not available in this layer.',
                allowTypeImports: electron === 'types',
              },
            ]),
        ...kitOnlyPackages.map((name) => ({ name, message: kitOnly })),
      ],
      patterns: [
        ...(node
          ? []
          : [
              {
                group: ['node:*', ...nodeBuiltins],
                message: 'Node built-ins are not available in this layer.',
              },
              {
                regex: '^@sg/electron-kit/node(?:/|$)',
                message:
                  '@sg/electron-kit/node requires Node.js and is not available in this layer.',
              },
            ]),
        ...Object.entries(layerKits)
          .filter(([, kitLayer]) => kitLayer !== layerName)
          .map(([name, kitLayer]) => ({
            regex: String.raw`^${escapeRegExp(name)}(?:/|$)`,
            message: `${name} is for the ${kitLayer} layer only.`,
          })),
        ...(layerName === 'renderer'
          ? [
              {
                regex: '^@sg/ui/',
                message: 'Import from "@sg/ui", not a file inside it.',
              },
            ]
          : []),
        {
          regex: '^@sg/electron-kit/(?:shared|preload|node|main)/',
          message:
            'Import from "@sg/electron-kit/shared", "@sg/electron-kit/preload", "@sg/electron-kit/node" or "@sg/electron-kit/main", not a file inside it.',
        },
        {
          regex: '(?:^|/)packages/',
          message:
            'Import a workspace package by its name (@sg/…), never by a relative path into packages/.',
        },
        // The kits' entry points are named after layers too: layerKits covers them.
        ...forbiddenLayers.map((layer) => ({
          group: [`**/${layer}`, `**/${layer}/**`, '!@sg/**'],
          message: `Do not import from the ${layer} layer; share code through src/shared (@shared/*).`,
        })),
        {
          group: [
            ...kitOnlyPackages.map((name) => `${name}/**`),
            ...allowed.map((part) => `!${part}`),
          ],
          message: kitOnly,
        },
        ...otherApps.map((app) => {
          const name = escapeRegExp(app);
          return {
            regex: String.raw`^(?:${name}(?:/|$)|(?:\.\./)+(?:apps/)?${name}/(?:src|scripts|package\.json|angular\.json)(?:/|$)|.*/apps/${name}(?:/|$))`,
            message: `Do not import from ${app}, another app; share code through packages/.`,
          };
        }),
      ],
    },
  ];
}

/** @type {Layer} */
const rendererLayer = {
  name: 'renderer',
  node: false,
  electron: 'deny',
  forbiddenLayers: ['main', 'worker', 'preload', 'shared'],
};

export default defineConfig(
  globalIgnores(['dist/', 'release/', 'coverage/', '.angular/', 'out-tsc/']),

  {
    name: 'video-db/typescript',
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
    name: 'video-db/javascript',
    files: ['**/*.{js,cjs,mjs}'],
    extends: [tseslint.configs.disableTypeChecked],
  },

  {
    name: 'video-db/renderer',
    files: ['src/renderer/**/*.ts'],
    extends: [angular.configs.tsRecommended],
    processor: angular.processInlineTemplates,
    rules: {
      '@angular-eslint/component-selector': [
        'error',
        { type: 'element', prefix: 'app', style: 'kebab-case' },
      ],
      '@angular-eslint/directive-selector': [
        'error',
        { type: 'attribute', prefix: 'app', style: 'camelCase' },
      ],
      '@angular-eslint/prefer-on-push-component-change-detection': [
        'error',
        { allowExplicitOnPush: false },
      ],
      '@angular-eslint/component-max-inline-declarations': 'error',
      '@angular-eslint/computed-must-return': 'error',
      '@angular-eslint/consistent-component-styles': ['error', 'string'],
      '@angular-eslint/inject-at-top': 'error',
      '@angular-eslint/no-async-lifecycle-method': 'error',
      '@angular-eslint/no-attribute-decorator': 'error',
      '@angular-eslint/no-developer-preview': 'error',
      '@angular-eslint/no-experimental': 'error',
      '@angular-eslint/no-implicit-take-until-destroyed': 'error',
      '@angular-eslint/no-lifecycle-call': 'error',
      '@angular-eslint/no-pipe-impure': 'error',
      '@angular-eslint/no-uncalled-signals': 'error',
      '@angular-eslint/prefer-host-metadata-property': 'error',
      '@angular-eslint/prefer-inject': 'error',
      '@angular-eslint/prefer-output-emitter-ref': 'error',
      '@angular-eslint/prefer-output-readonly': 'error',
      '@angular-eslint/prefer-signal-model': 'error',
      '@angular-eslint/prefer-signals': 'error',
      '@angular-eslint/reactive-context-must-read-signal': 'error',
      '@angular-eslint/relative-url-prefix': 'error',
      '@angular-eslint/require-lifecycle-on-prototype': 'error',
      '@angular-eslint/sort-lifecycle-methods': 'error',
      '@angular-eslint/use-component-view-encapsulation': 'error',
      '@angular-eslint/use-lifecycle-interface': 'error',
      'no-restricted-imports': layerImports(rendererLayer),
    },
  },
  ...kitOnlyAllowlist.map(({ files, imports }) => ({
    name: 'video-db/kit-only-allowlist',
    files,
    rules: { 'no-restricted-imports': layerImports(rendererLayer, imports) },
  })),
  {
    name: 'video-db/renderer-templates',
    files: ['src/renderer/**/*.html'],
    extends: [angular.configs.templateRecommended, angular.configs.templateAccessibility],
    rules: {
      '@angular-eslint/template/attributes-order': 'error',
      '@angular-eslint/template/button-has-type': 'error',
      '@angular-eslint/template/eqeqeq': 'error',
      '@angular-eslint/template/no-any': 'error',
      '@angular-eslint/template/no-duplicate-attributes': 'error',
      '@angular-eslint/template/no-inline-styles': ['error', { allowBindToStyle: true }],
      '@angular-eslint/template/no-interpolation-in-attributes': 'error',
      '@angular-eslint/template/prefer-at-else': 'error',
      '@angular-eslint/template/prefer-at-empty': 'error',
      '@angular-eslint/template/prefer-class-binding': 'error',
      '@angular-eslint/template/prefer-contextual-for-variables': 'error',
      '@angular-eslint/template/prefer-control-flow': 'error',
      '@angular-eslint/template/prefer-self-closing-tags': 'error',
      '@angular-eslint/template/prefer-static-string-properties': 'error',
      '@angular-eslint/template/prefer-style-binding': 'error',
      '@angular-eslint/template/prefer-template-literal': 'error',
    },
  },

  {
    name: 'video-db/shared',
    files: ['src/shared/**/*.ts'],
    rules: {
      'no-restricted-imports': layerImports({
        name: 'shared',
        node: false,
        electron: 'deny',
        forbiddenLayers: ['main', 'worker', 'preload', 'renderer'],
      }),
    },
  },
  {
    name: 'video-db/main',
    files: ['src/main/**/*.ts'],
    rules: {
      // Electron's typings export each class as an empty subclass of its own
      // (`class BrowserWindow extends Electron.BrowserWindow {}`) while its methods return the
      // base class, so every window or menu Electron returns would be reported.
      '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
      'no-restricted-imports': layerImports({
        name: 'main',
        node: true,
        electron: 'allow',
        forbiddenLayers: ['worker', 'preload', 'renderer'],
      }),
    },
  },
  {
    name: 'video-db/worker',
    files: ['src/worker/**/*.ts'],
    rules: {
      'no-restricted-imports': layerImports({
        name: 'worker',
        node: true,
        electron: 'types',
        forbiddenLayers: ['main', 'preload', 'renderer'],
      }),
    },
  },
  {
    // The entry of the utility process is where the worker meets Electron: its ports, and its
    // `net`, which reaches the web through the proxy of the system. The rest of the worker runs,
    // and is tested, as plain Node.
    name: 'video-db/worker-entry',
    files: ['src/worker/worker.ts'],
    rules: {
      'no-restricted-imports': layerImports({
        name: 'worker',
        node: true,
        electron: 'allow',
        forbiddenLayers: ['main', 'preload', 'renderer'],
      }),
    },
  },
  {
    name: 'video-db/preload',
    files: ['src/preload/**/*.ts'],
    rules: {
      'no-restricted-imports': layerImports({
        name: 'preload',
        node: false,
        electron: 'allow',
        forbiddenLayers: ['main', 'worker', 'renderer'],
      }),
    },
  },
  {
    name: 'video-db/scripts',
    files: ['scripts/**/*.ts'],
    rules: {
      'no-console': 'off',
      'no-restricted-imports': layerImports({
        name: 'scripts',
        node: true,
        electron: 'allow',
        forbiddenLayers: [],
      }),
    },
  },
  {
    name: 'video-db/tests',
    files: ['**/*.spec.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
    },
  },
);
