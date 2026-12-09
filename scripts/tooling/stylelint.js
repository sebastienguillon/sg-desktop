// @ts-check
// Shared Stylelint config factories for apps, the gallery and @sg/ui. Uses only Node built-ins so
// every package resolves stylelint from its own node_modules (including filtered CI installs).
import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Extracts the kit's public CSS class names from `packages/ui/src/base.css`: the first class of
 * each selector (e.g. `button` in `.button.primary`).
 * @param {string} baseCssPath
 * @returns {string[]}
 */
export function extractKitClasses(baseCssPath) {
  return [
    ...new Set(
      (
        readFileSync(baseCssPath, 'utf8')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .match(/[^{};]+(?=\{)/g) ?? []
      )
        .flatMap((list) => list.split(','))
        .map((selector) => /^\s*\.([\w-]+)/.exec(selector)?.[1])
        .filter((name) => name !== undefined),
    ),
  ];
}

/** Color, specificity and custom-property rules shared across apps, gallery and @sg/ui. */
export const BASE_STYLELINT_RULES = {
  'color-named': 'never',
  'color-no-hex': true,
  'declaration-no-important': true,
  'function-disallowed-list': [
    'rgb',
    'rgba',
    'hsl',
    'hsla',
    'hwb',
    'lab',
    'lch',
    'oklab',
    'oklch',
    'color',
  ],
  'no-unknown-custom-properties': true,
};

/**
 * Override for sheets that define color tokens (`--*: …`) while still forbidding raw colors on
 * regular CSS properties.
 * @param {string} file
 */
export function tokenDefiningSheetOverride(file) {
  return {
    files: [file],
    rules: {
      'color-no-hex': null,
      'function-disallowed-list': null,
      'declaration-property-value-disallowed-list': {
        '/^(?!--)/': [
          /#[0-9a-f]{3,8}\b/i,
          /\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\s*\(/i,
        ],
      },
    },
  };
}

/**
 * Stylelint config for an application under `apps/*`.
 * @param {string} dirname App directory (`import.meta.dirname`).
 * @param {{
 *   readonly appSheet?: string;
 *   readonly allowTokenDefinitions?: boolean;
 * }} [options]
 */
export function createAppStylelintConfig(dirname, options = {}) {
  const appSheet = options.appSheet ?? 'src/renderer/styles.css';
  const allowTokenDefinitions = options.allowTokenDefinitions ?? true;
  const kitClasses = extractKitClasses(path.join(dirname, '../../packages/ui/src/base.css'));

  return {
    referenceFiles: ['../../packages/ui/src/tokens.css', appSheet],
    reportInvalidScopeDisables: true,
    reportNeedlessDisables: true,
    rules: {
      ...BASE_STYLELINT_RULES,
      'at-rule-disallowed-list': [
        ['keyframes'],
        { message: "Animations are the kit's: use or add one in packages/ui/src/base.css" },
      ],
      'selector-pseudo-element-disallowed-list': [
        ['ng-deep'],
        {
          message: 'Do not use ::ng-deep: move shared styling to packages/ui/src/base.css',
        },
      ],
      'selector-pseudo-class-disallowed-list': [
        ['ng-deep'],
        {
          message: 'Do not use :ng-deep: move shared styling to packages/ui/src/base.css',
        },
      ],
      'selector-disallowed-list': [
        kitClasses.map((name) => new RegExp(String.raw`\.${name}(?![\w-])`)),
        {
          splitList: true,
          message:
            '%s selects a kit class (packages/ui/src/base.css): give the element a class of its own ' +
            'to place it, or add a variant to the kit',
        },
      ],
    },
    ...(allowTokenDefinitions ? { overrides: [tokenDefiningSheetOverride(appSheet)] } : {}),
  };
}

/** Stylelint config for `@sg/ui` (`packages/ui`). */
export function createUiKitStylelintConfig() {
  return {
    referenceFiles: ['src/tokens.css'],
    reportInvalidScopeDisables: true,
    reportNeedlessDisables: true,
    rules: {
      ...BASE_STYLELINT_RULES,
      'selector-pseudo-element-disallowed-list': [
        ['ng-deep'],
        {
          message: 'Do not use ::ng-deep: style through src/base.css or component inputs',
        },
      ],
      'selector-pseudo-class-disallowed-list': [
        ['ng-deep'],
        {
          message: 'Do not use :ng-deep: style through src/base.css or component inputs',
        },
      ],
    },
    overrides: [tokenDefiningSheetOverride('src/tokens.css')],
  };
}
