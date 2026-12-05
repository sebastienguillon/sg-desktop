// @ts-check
// Component CSS takes its colors from tokens (`var(--…)`) only, including inside `color-mix()`,
// and uses only tokens that exist: the kit's, packages/ui/src/tokens.css, and the app's own, in the
// app sheet, src/renderer/styles.css, which these rules skip. It uses the kit's classes and
// animations, packages/ui/src/base.css, without restyling them.
// Identical in every app: tests/identical-files.spec.js.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The kit's classes: the first class of each selector in its base sheet, such as `.button` in
 * `.button.primary`. A component puts them on its elements but never selects them, even in context
 * (`.row .button`): it places a control with a class of its own, and a variant belongs in the kit.
 */
const KIT_CLASSES = [
  ...new Set(
    (
      readFileSync(join(import.meta.dirname, '../../packages/ui/src/base.css'), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .match(/[^{};]+(?=\{)/g) ?? []
    )
      .flatMap((list) => list.split(','))
      .map((selector) => /^\s*\.([\w-]+)/.exec(selector)?.[1])
      .filter((name) => name !== undefined),
  ),
];

/** @type {import('stylelint').Config} */
export default {
  ignoreFiles: ['src/renderer/styles.css'],
  referenceFiles: ['../../packages/ui/src/tokens.css', 'src/renderer/styles.css'],
  reportInvalidScopeDisables: true,
  reportNeedlessDisables: true,
  rules: {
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
    'at-rule-disallowed-list': [
      ['keyframes'],
      { message: "Animations are the kit's: use or add one in packages/ui/src/base.css" },
    ],
    'selector-disallowed-list': [
      KIT_CLASSES.map((name) => new RegExp(String.raw`\.${name}(?![\w-])`)),
      {
        splitList: true,
        message:
          '%s selects a kit class (packages/ui/src/base.css): give the element a class of its own ' +
          'to place it, or add a variant to the kit',
      },
    ],
  },
};
