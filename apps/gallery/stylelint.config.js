// @ts-check
// The apps' rules (apps/<name>/stylelint.config.js): component CSS takes its colors from tokens
// (`var(--…)`) only, including inside `color-mix()`. The page's own sheet, src/styles.css, is
// skipped.

/** @type {import('stylelint').Config} */
export default {
  ignoreFiles: ['src/styles.css'],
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
