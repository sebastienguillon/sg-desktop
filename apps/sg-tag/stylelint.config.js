// @ts-check
// Identical in every desktop app: tests/identical-files.spec.js.
import { createAppStylelintConfig } from '../../scripts/tooling/stylelint.js';

/** @type {import('stylelint').Config} */
export default createAppStylelintConfig(import.meta.dirname);
