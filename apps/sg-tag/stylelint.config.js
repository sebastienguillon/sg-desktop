// @ts-check
// Component CSS takes its colors from tokens (`var(--…)`) only, including inside `color-mix()`,
// and uses only tokens that exist: the kit's, packages/ui/src/tokens.css, and the app's own, in the
// app sheet, src/renderer/styles.css, which these rules skip.
// Identical in every app: tests/identical-files.spec.js.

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
  },
};
