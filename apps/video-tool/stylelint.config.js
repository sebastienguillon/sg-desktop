// @ts-check
// Component CSS takes its colors from tokens (`var(--…)`) only, including inside `color-mix()`.
// The tokens are defined in the app sheet, src/renderer/styles.css, which these rules skip.
// Identical in every app: tests/identical-files.spec.js.

/** @type {import('stylelint').Config} */
export default {
  ignoreFiles: ['src/renderer/styles.css'],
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
  },
};
