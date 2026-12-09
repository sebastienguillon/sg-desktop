// @ts-check
import { createAppStylelintConfig } from '../../scripts/tooling/stylelint.js';

/** @type {import('stylelint').Config} */
export default createAppStylelintConfig(import.meta.dirname, {
  appSheet: 'src/styles.css',
  allowTokenDefinitions: false,
});
