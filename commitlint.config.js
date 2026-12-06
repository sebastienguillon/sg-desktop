// @ts-check

/** @type {import('@commitlint/types').UserConfig} */
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    // The app or package a commit is about, or `repo` and `release`. Optional: Dependabot's
    // commits have no scope. Releases are `chore(release): <app> <version>`.
    'scope-enum': [
      2,
      'always',
      ['sg-tag', 'video-tool', 'video-db', 'ui', 'electron-kit', 'gallery', 'repo', 'release'],
    ],
  },
};
