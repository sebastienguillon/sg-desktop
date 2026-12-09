// @ts-check
import { listAppNames, listPackageNames } from './scripts/tooling/workspace.js';

/** @type {import('@commitlint/types').UserConfig} */
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    // The app or package a commit is about (discovered from apps/* and packages/*), or `repo` and
    // `release`. Optional: Dependabot's commits have no scope. Releases are
    // `chore(release): <app> <version>`.
    'scope-enum': [2, 'always', [...listAppNames(), ...listPackageNames(), 'repo', 'release']],
  },
};
