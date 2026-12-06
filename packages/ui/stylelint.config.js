// @ts-check
// The apps' rules (apps/<name>/stylelint.config.js): the kit's CSS takes its colors from tokens
// (`var(--…)`) only, including inside `color-mix()`, uses only tokens that exist, and never uses
// ::ng-deep. Color tokens are defined in src/tokens.css (`--*: …`).

/** @type {import('stylelint').Config} */
export default {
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
  overrides: [
    {
      files: ['src/tokens.css'],
      rules: {
        // The token sheet defines color tokens (`--*: …`), while regular declarations still take
        // colors from tokens only.
        'color-no-hex': null,
        'function-disallowed-list': null,
        'declaration-property-value-disallowed-list': {
          '/^(?!--)/': [
            /#[0-9a-f]{3,8}\b/i,
            /\b(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\s*\(/i,
          ],
        },
      },
    },
  ],
};
