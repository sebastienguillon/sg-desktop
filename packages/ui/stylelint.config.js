// @ts-check
// The apps' rules (apps/<name>/stylelint.config.js): the kit's CSS takes its colors from tokens
// (`var(--…)`) only, including inside `color-mix()`, and uses only tokens that exist. The tokens
// are defined in src/tokens.css, which these rules skip.

/** @type {import('stylelint').Config} */
export default {
  ignoreFiles: ['src/tokens.css'],
  referenceFiles: ['src/tokens.css'],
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
