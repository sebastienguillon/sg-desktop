// @ts-check
// Shared ESLint flat-config factories for apps, @sg/ui, @sg/electron-kit and the repository root.
// Uses only Node built-ins; each caller passes the ESLint/Angular plugins installed in its own
// package so filtered CI installs (`pnpm install --filter <app>...`) never depend on root packages.
import { readdirSync } from 'node:fs';
import { builtinModules } from 'node:module';
import path from 'node:path';

/** Bare Node built-in specifiers (`fs`, `path`…); `node:`-only modules are covered by `node:*`. */
const NODE_BUILTINS = builtinModules.filter((name) => !name.startsWith('_') && !name.includes(':'));

/** Packages only `@sg/ui` may use: apps use the kit's pieces instead. */
const KIT_ONLY_PACKAGES = ['@angular/aria', '@angular/cdk'];

/**
 * Kit entry points written for a single layer: `@sg/ui` is Angular code for the renderer, and the
 * main and preload entries of `@sg/electron-kit` use Electron APIs only those layers have.
 * `@sg/electron-kit/node` is for Node-capable layers; `@sg/electron-kit/shared` is for every layer.
 */
const LAYER_KITS = {
  '@sg/ui': 'renderer',
  '@sg/electron-kit/main': 'main',
  '@sg/electron-kit/preload': 'preload',
};

/** Escapes regular expression metacharacters in a literal segment. */
const escapeRegExp = (/** @type {string} */ value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Shared TypeScript and JavaScript ESLint rules across the root, every app and every package.
 * @type {Record<string, unknown>}
 */
export const BASE_TS_RULES = {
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
  '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'separate-type-imports' }],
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
};

/**
 * Shared Angular TypeScript rules (signals-only, zoneless, inject(), strict lifecycle).
 * @param {'app' | 'kit'} prefix
 * @returns {Record<string, unknown>}
 */
export function angularTsRules(prefix) {
  return {
    '@angular-eslint/component-selector': [
      'error',
      { type: 'element', prefix, style: 'kebab-case' },
    ],
    '@angular-eslint/directive-selector': [
      'error',
      { type: 'attribute', prefix, style: 'camelCase' },
    ],
    ...(prefix === 'kit'
      ? { '@angular-eslint/pipe-prefix': ['error', { prefixes: ['kit'] }] }
      : {}),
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
  };
}

/** Shared Angular template rules (built-in control flow, strict types, accessibility). */
export const ANGULAR_TEMPLATE_RULES = {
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
};

/**
 * Sibling app directories under `apps/*`: an app never imports another app's code.
 * @param {string} appDir
 * @returns {string[]}
 */
export function otherAppNames(appDir) {
  const self = path.basename(appDir);
  return readdirSync(path.join(appDir, '..'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== self)
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
}

/**
 * @param {readonly string[]} apps
 */
function otherAppPatterns(apps) {
  return apps.map((app) => {
    const escaped = escapeRegExp(app);
    return {
      regex: String.raw`^(?:${escaped}(?:/|$)|(?:\.\./)+(?:apps/)?${escaped}/(?:src|scripts|package\.json|angular\.json)(?:/|$)|.*/apps/${escaped}(?:/|$))`,
      message: `Do not import from ${app}, another app; share code through packages/.`,
    };
  });
}

/**
 * @typedef {{
 *   readonly name: string;
 *   readonly node: boolean;
 *   readonly electron: 'allow' | 'types' | 'deny';
 *   readonly forbiddenLayers: readonly string[];
 * }} AppLayer
 */

/**
 * Builds the `no-restricted-imports` rule for a process layer inside an Electron app.
 * @param {AppLayer} layer
 * @param {readonly string[]} otherApps
 * @param {readonly string[]} [allowedKitOnly]
 */
function appLayerImports(layer, otherApps, allowedKitOnly = []) {
  const kitOnly = 'Only the shared kit uses this package; an app uses the kit instead.';
  return [
    'error',
    {
      paths: [
        ...(layer.node
          ? NODE_BUILTINS.map((name) => ({ name, message: `Import "node:${name}" instead.` }))
          : []),
        ...(layer.electron === 'allow'
          ? []
          : [
              {
                name: 'electron',
                message: 'Electron APIs are not available in this layer.',
                allowTypeImports: layer.electron === 'types',
              },
            ]),
        ...KIT_ONLY_PACKAGES.map((name) => ({ name, message: kitOnly })),
      ],
      patterns: [
        ...(layer.node
          ? []
          : [
              {
                group: ['node:*', ...NODE_BUILTINS],
                message: 'Node built-ins are not available in this layer.',
              },
              {
                regex: '^@sg/electron-kit/node(?:/|$)',
                message:
                  '@sg/electron-kit/node requires Node.js and is not available in this layer.',
              },
            ]),
        ...Object.entries(LAYER_KITS)
          .filter(([, kitLayer]) => kitLayer !== layer.name)
          .map(([name, kitLayer]) => ({
            regex: String.raw`^${escapeRegExp(name)}(?:/|$)`,
            message: `${name} is for the ${kitLayer} layer only.`,
          })),
        ...(layer.name === 'renderer'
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
        // The kits' entry points are named after layers too: LAYER_KITS covers them.
        ...layer.forbiddenLayers.map((forbidden) => ({
          group: [`**/${forbidden}`, `**/${forbidden}/**`, '!@sg/**'],
          message: `Do not import from the ${forbidden} layer; share code through src/shared (@shared/*).`,
        })),
        {
          group: [
            ...KIT_ONLY_PACKAGES.map((name) => `${name}/**`),
            ...allowedKitOnly.map((part) => `!${part}`),
          ],
          message: kitOnly,
        },
        ...otherAppPatterns(otherApps),
      ],
    },
  ];
}

/**
 * @typedef {{
 *   readonly eslint: { readonly configs: { readonly recommended: unknown } };
 *   readonly tseslint: {
 *     readonly configs: {
 *       readonly strictTypeChecked: unknown;
 *       readonly stylisticTypeChecked: unknown;
 *       readonly disableTypeChecked: unknown;
 *     };
 *   };
 *   readonly prettier: unknown;
 *   readonly defineConfig: (...configs: unknown[]) => unknown;
 *   readonly globalIgnores: (ignores: string[]) => unknown;
 * }} BaseEslintPlugins
 */

/**
 * @typedef {BaseEslintPlugins & {
 *   readonly angular: {
 *     readonly configs: {
 *       readonly tsRecommended: unknown;
 *       readonly templateRecommended: unknown;
 *       readonly templateAccessibility: unknown;
 *     };
 *     readonly processInlineTemplates: unknown;
 *   };
 * }} AngularEslintPlugins
 */

/**
 * Common base TypeScript + JavaScript config blocks.
 * @param {{
 *   readonly name: string;
 *   readonly dirname: string;
 *   readonly plugins: BaseEslintPlugins;
 * }} options
 */
function baseTsAndJsBlocks({ name, dirname, plugins }) {
  return [
    {
      name: `${name}/typescript`,
      files: ['**/*.{ts,js,cjs,mjs}'],
      extends: [
        plugins.eslint.configs.recommended,
        plugins.tseslint.configs.strictTypeChecked,
        plugins.tseslint.configs.stylisticTypeChecked,
        plugins.prettier,
      ],
      languageOptions: {
        parserOptions: {
          projectService: true,
          tsconfigRootDir: dirname,
        },
      },
      linterOptions: {
        reportUnusedDisableDirectives: 'error',
        reportUnusedInlineConfigs: 'error',
      },
      rules: BASE_TS_RULES,
    },
    {
      name: `${name}/javascript`,
      files: ['**/*.{js,cjs,mjs}'],
      extends: [plugins.tseslint.configs.disableTypeChecked],
    },
  ];
}

/**
 * ESLint flat config for an Electron desktop app (`sg-tag`, `video-tool`, `video-db`, future apps).
 * @param {{
 *   readonly name: string;
 *   readonly dirname: string;
 *   readonly hasWorker: boolean;
 *   readonly workerEntryElectron?: boolean;
 *   readonly kitOnlyAllowlist?: readonly { readonly files: readonly string[]; readonly imports: readonly string[] }[];
 *   readonly plugins: AngularEslintPlugins;
 * }} options
 */
export function createElectronAppEslintConfig({
  name,
  dirname,
  hasWorker,
  workerEntryElectron = false,
  kitOnlyAllowlist = [],
  plugins,
}) {
  const otherApps = otherAppNames(dirname);
  const workerForbidden = hasWorker ? ['worker'] : [];

  /** @type {AppLayer} */
  const rendererLayer = {
    name: 'renderer',
    node: false,
    electron: 'deny',
    forbiddenLayers: ['main', ...workerForbidden, 'preload', 'shared'],
  };

  return plugins.defineConfig(
    plugins.globalIgnores(['dist/', 'release/', 'coverage/', '.angular/', 'out-tsc/']),
    ...baseTsAndJsBlocks({ name, dirname, plugins }),
    {
      name: `${name}/renderer`,
      files: ['src/renderer/**/*.ts'],
      extends: [plugins.angular.configs.tsRecommended],
      processor: plugins.angular.processInlineTemplates,
      rules: {
        ...angularTsRules('app'),
        'no-restricted-imports': appLayerImports(rendererLayer, otherApps),
      },
    },
    ...kitOnlyAllowlist.map(({ files, imports }) => ({
      name: `${name}/kit-only-allowlist`,
      files,
      rules: { 'no-restricted-imports': appLayerImports(rendererLayer, otherApps, imports) },
    })),
    {
      name: `${name}/renderer-templates`,
      files: ['src/renderer/**/*.html'],
      extends: [
        plugins.angular.configs.templateRecommended,
        plugins.angular.configs.templateAccessibility,
      ],
      rules: ANGULAR_TEMPLATE_RULES,
    },
    {
      name: `${name}/shared`,
      files: ['src/shared/**/*.ts'],
      rules: {
        'no-restricted-imports': appLayerImports(
          {
            name: 'shared',
            node: false,
            electron: 'deny',
            forbiddenLayers: ['main', ...workerForbidden, 'preload', 'renderer'],
          },
          otherApps,
        ),
      },
    },
    {
      name: `${name}/main`,
      files: ['src/main/**/*.ts'],
      rules: {
        // Electron's typings export each class as an empty subclass of its own
        // (`class BrowserWindow extends Electron.BrowserWindow {}`) while its methods return the
        // base class, so every window or menu Electron returns would be reported.
        '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
        'no-restricted-imports': appLayerImports(
          {
            name: 'main',
            node: true,
            electron: 'allow',
            forbiddenLayers: [...workerForbidden, 'preload', 'renderer'],
          },
          otherApps,
        ),
      },
    },
    ...(hasWorker
      ? [
          {
            name: `${name}/worker`,
            files: ['src/worker/**/*.ts'],
            rules: {
              'no-restricted-imports': appLayerImports(
                {
                  name: 'worker',
                  node: true,
                  electron: 'types',
                  forbiddenLayers: ['main', 'preload', 'renderer'],
                },
                otherApps,
              ),
            },
          },
          ...(workerEntryElectron
            ? [
                {
                  // Entry of the utility process where the worker meets Electron (e.g. `net` for
                  // system-proxy fetches); the rest of the worker runs and is tested as plain Node.
                  name: `${name}/worker-entry`,
                  files: ['src/worker/worker.ts'],
                  rules: {
                    'no-restricted-imports': appLayerImports(
                      {
                        name: 'worker',
                        node: true,
                        electron: 'allow',
                        forbiddenLayers: ['main', 'preload', 'renderer'],
                      },
                      otherApps,
                    ),
                  },
                },
              ]
            : []),
        ]
      : []),
    {
      name: `${name}/preload`,
      files: ['src/preload/**/*.ts'],
      rules: {
        'no-restricted-imports': appLayerImports(
          {
            name: 'preload',
            node: false,
            electron: 'allow',
            forbiddenLayers: ['main', ...workerForbidden, 'renderer'],
          },
          otherApps,
        ),
      },
    },
    {
      name: `${name}/scripts`,
      files: ['scripts/**/*.ts'],
      rules: {
        'no-console': 'off',
        'no-restricted-imports': appLayerImports(
          {
            name: 'scripts',
            node: true,
            electron: 'allow',
            forbiddenLayers: [],
          },
          otherApps,
        ),
      },
    },
    {
      name: `${name}/tests`,
      files: ['**/*.spec.ts'],
      rules: {
        '@typescript-eslint/no-non-null-assertion': 'off',
      },
    },
  );
}

/**
 * ESLint flat config for the browser-only kit gallery (`apps/gallery`).
 * @param {{ readonly dirname: string; readonly plugins: AngularEslintPlugins }} options
 */
export function createGalleryEslintConfig({ dirname, plugins }) {
  const otherApps = otherAppNames(dirname);
  const rendererImports = [
    'error',
    {
      paths: [
        { name: 'electron', message: 'Electron APIs are not available in the renderer.' },
        ...KIT_ONLY_PACKAGES.map((name) => ({
          name,
          message: 'Only the shared kit uses this package; an app uses the kit instead.',
        })),
      ],
      patterns: [
        {
          group: ['node:*', ...NODE_BUILTINS],
          message: 'Node built-ins are not available in the renderer.',
        },
        ...['@sg/electron-kit/main', '@sg/electron-kit/node', '@sg/electron-kit/preload'].map(
          (name) => ({
            regex: String.raw`^${escapeRegExp(name)}(?:/|$)`,
            message: `${name} is for the Electron or Node side, not the renderer.`,
          }),
        ),
        {
          regex: '^@sg/ui/',
          message: 'Import from "@sg/ui", not a file inside it.',
        },
        {
          regex: '(?:^|/)packages/',
          message:
            'Import a workspace package by its name (@sg/…), never by a relative path into packages/.',
        },
        {
          group: KIT_ONLY_PACKAGES.map((name) => `${name}/**`),
          message: 'Only the shared kit uses this package; an app uses the kit instead.',
        },
        ...otherAppPatterns(otherApps),
      ],
    },
  ];

  return plugins.defineConfig(
    plugins.globalIgnores(['dist/', 'coverage/', '.angular/', 'out-tsc/']),
    ...baseTsAndJsBlocks({ name: 'gallery', dirname, plugins }),
    {
      name: 'gallery/source',
      files: ['src/**/*.ts'],
      extends: [plugins.angular.configs.tsRecommended],
      processor: plugins.angular.processInlineTemplates,
      rules: {
        ...angularTsRules('app'),
        'no-restricted-imports': rendererImports,
      },
    },
    {
      name: 'gallery/templates',
      files: ['src/**/*.html'],
      extends: [
        plugins.angular.configs.templateRecommended,
        plugins.angular.configs.templateAccessibility,
      ],
      rules: ANGULAR_TEMPLATE_RULES,
    },
    {
      name: 'gallery/tests',
      files: ['**/*.spec.ts'],
      rules: {
        '@typescript-eslint/no-non-null-assertion': 'off',
      },
    },
  );
}

/**
 * ESLint flat config for `@sg/ui` (`packages/ui`).
 * @param {{ readonly dirname: string; readonly plugins: AngularEslintPlugins }} options
 */
export function createUiKitEslintConfig({ dirname, plugins }) {
  const rendererImports = [
    'error',
    {
      paths: [{ name: 'electron', message: 'Electron APIs are not available in the renderer.' }],
      patterns: [
        {
          group: ['node:*', ...NODE_BUILTINS],
          message: 'Node built-ins are not available in the renderer.',
        },
        ...['@sg/electron-kit/main', '@sg/electron-kit/node', '@sg/electron-kit/preload'].map(
          (name) => ({
            regex: String.raw`^${escapeRegExp(name)}(?:/|$)`,
            message: `${name} is for the Electron or Node side, not the renderer.`,
          }),
        ),
        {
          group: ['**/apps', '**/apps/**', '@shared/*'],
          message: 'The kit never imports from an app: an app passes what a piece needs.',
        },
      ],
    },
  ];

  return plugins.defineConfig(
    plugins.globalIgnores(['coverage/', '.angular/', 'out-tsc/']),
    ...baseTsAndJsBlocks({ name: 'ui', dirname, plugins }),
    {
      name: 'ui/source',
      files: ['src/**/*.ts'],
      extends: [plugins.angular.configs.tsRecommended],
      processor: plugins.angular.processInlineTemplates,
      rules: {
        ...angularTsRules('kit'),
        'no-restricted-imports': rendererImports,
      },
    },
    {
      name: 'ui/templates',
      files: ['src/**/*.html'],
      extends: [
        plugins.angular.configs.templateRecommended,
        plugins.angular.configs.templateAccessibility,
      ],
      rules: ANGULAR_TEMPLATE_RULES,
    },
    {
      name: 'ui/tests',
      files: ['**/*.spec.ts'],
      rules: {
        '@typescript-eslint/no-non-null-assertion': 'off',
      },
    },
  );
}

/**
 * ESLint flat config for `@sg/electron-kit` (`packages/electron-kit`).
 * @param {{ readonly dirname: string; readonly plugins: BaseEslintPlugins }} options
 */
export function createElectronKitEslintConfig({ dirname, plugins }) {
  /**
   * @param {{ readonly node: boolean; readonly electron: 'allow' | 'deny'; readonly forbiddenLayers: readonly string[] }} layer
   */
  const kitLayerImports = ({ node, electron, forbiddenLayers }) => [
    'error',
    {
      paths: [
        ...(node
          ? NODE_BUILTINS.map((name) => ({ name, message: `Import "node:${name}" instead.` }))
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
                group: ['node:*', ...NODE_BUILTINS],
                message: 'Node built-ins are not available in this entry point.',
              },
            ]),
        {
          group: ['**/apps', '**/apps/**', '@shared/*', '@sg/ui/**'],
          message: 'The kit never imports from an app or @sg/ui: an app passes what a piece needs.',
        },
        ...forbiddenLayers.map((forbidden) => ({
          group: [`**/${forbidden}`, `**/${forbidden}/**`],
          message: `Do not import from the ${forbidden} entry point here; share code through src/shared.`,
        })),
      ],
    },
  ];

  return plugins.defineConfig(
    plugins.globalIgnores(['coverage/', 'out-tsc/']),
    ...baseTsAndJsBlocks({ name: 'electron-kit', dirname, plugins }),
    {
      name: 'electron-kit/shared',
      files: ['src/shared/**/*.ts'],
      rules: {
        'no-restricted-imports': kitLayerImports({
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
        'no-restricted-imports': kitLayerImports({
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
        'no-restricted-imports': kitLayerImports({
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
        '@typescript-eslint/no-unsafe-class-instance-assignment': 'off',
        'no-restricted-imports': kitLayerImports({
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
}
