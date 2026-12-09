// @ts-check
// The owner gate. A pull request that changes a check, or that turns one off with a comment,
// fails until the owner adds the `owner-approved` label. .github/workflows/owner-gate.yml runs
// this file as it is on master: the pull request's commits are only read through git, never run.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const APPROVAL_LABEL = 'owner-approved';

/** Files that define a check, at any depth unless anchored to the root. */
const CHECK_FILES = [
  /^\.claude\/(?:settings(?:\.local)?\.json$|hooks\/)/,
  /^\.github\//,
  /^\.impeccable\/config\.json$/,
  /^tests\//,
  /^pnpm-workspace\.yaml$/,
  /^scripts\/design-tokens\.ts$/,
  /^scripts\/tooling\//,
  /^apps\/[^/]+\/scripts\/electron-node\.ts$/,
  /^\.?lefthook(?:-local)?\.ya?ml$/,
  /^commitlint\.config\.[cm]?[jt]s$/,
  /(^|\/)eslint\.config\.[cm]?[jt]s$/,
  /(^|\/)stylelint\.config\.[cm]?[jt]s$/,
  /(^|\/)\.stylelintignore$/,
  /(^|\/)\.prettierrc(\.\w+)?$/,
  /(^|\/)prettier\.config\.[cm]?[jt]s$/,
  /(^|\/)\.prettierignore$/,
  /(^|\/)tsconfig(\.[\w-]+)?\.json$/,
  /(^|\/)vitest\.config\.[cm]?[jt]s$/,
  // Its test target chooses the renderer specs and their setup.
  /(^|\/)angular\.json$/,
];

/** The package.json scripts that run a check or a package lifecycle hook. */
const CHECK_SCRIPT =
  /^(?:(?:pre|post)?(?:build|format:check|lint|typecheck|test(?::.+)?)|(?:pre|post)?(?:install|prepare|pack|publish)|prepublishOnly)$/;

/** Files whose added lines are searched for the comments below; not Markdown, which quotes them. */
const CODE_FILE = /\.(?:[cm]?[jt]s|[jt]sx|css|html)$/;

/** JavaScript files checked with `// @ts-check`. */
const JS_FILE = /\.[cm]?js$/;

/** What turns a check off from inside the code. */
const DISABLES = [
  { name: 'eslint-disable', pattern: /eslint-disable/ },
  { name: 'an ESLint configuration comment', pattern: /\/\*\s*eslint\s/ },
  { name: 'stylelint-disable', pattern: /stylelint-disable/ },
  { name: '@ts-ignore', pattern: /@ts-ignore/ },
  { name: '@ts-nocheck', pattern: /@ts-nocheck/ },
  { name: '@ts-expect-error', pattern: /@ts-expect-error/ },
  { name: 'prettier-ignore', pattern: /prettier-ignore/ },
  {
    name: 'a skipped or focused test',
    pattern:
      /\b(?:describe|it|test|suite)\.(?:skip|only|todo)\b|\b(?:x|f)(?:describe|it|test)(?:\.\w+)*\s*\(|\b(?:describe|it|test|suite)\.(?:skipIf\s*\(\s*(?:true|!false|1)\s*\)|runIf\s*\(\s*(?:false|!true|0)\s*\))|\b(?:describe|it|test|suite)\s*\([^)]*\{[^}]*\b(?:skip|only|todo)\s*:\s*(?:true\b|['"`])/,
  },
];

const TS_CHECK_DIRECTIVE = /^\s*\/\/\s*@ts-check\b/;

/**
 * The changed paths that define a check.
 * @param {readonly string[]} paths Paths from the repository root, with `/`.
 */
export function checkFiles(paths) {
  return paths.filter((path) => CHECK_FILES.some((pattern) => pattern.test(path)));
}

/**
 * The check scripts a package.json change adds, changes or removes.
 * @param {string} before The file before the change; empty when it did not exist.
 * @param {string} after The file after the change; empty when it was deleted.
 */
export function changedCheckScripts(before, after) {
  const [old, now] = [scriptsOf(before), scriptsOf(after)];
  const names = new Set([...Object.keys(old), ...Object.keys(now)]);
  return [...names].filter((name) => CHECK_SCRIPT.test(name) && old[name] !== now[name]).sort();
}

/**
 * @param {string} json
 * @returns {Record<string, unknown>}
 */
function scriptsOf(json) {
  if (json.trim() === '') {
    return {};
  }
  /** @type {{ scripts?: unknown }} */
  const parsed = JSON.parse(json);
  const scripts = parsed.scripts;
  return typeof scripts === 'object' && scripts !== null
    ? /** @type {Record<string, unknown>} */ (scripts)
    : {};
}

/**
 * @typedef {{ file: string; line: number; text: string }} DiffLine
 */

/**
 * The added and removed lines of a diff, with their line numbers.
 * @param {string} diff Output of `git diff --unified=0` with `a/` and `b/` prefixes.
 * @returns {{ added: DiffLine[]; removed: DiffLine[] }}
 */
function parseDiff(diff) {
  /** @type {DiffLine[]} */
  const added = [];
  /** @type {DiffLine[]} */
  const removed = [];
  /** @type {string | null} */
  let oldFile = null;
  /** @type {string | null} */
  let newFile = null;
  let oldLine = 0;
  let newLine = 0;
  let oldLeft = 0;
  let newLeft = 0;
  for (const row of diff.split('\n')) {
    if (oldLeft > 0 || newLeft > 0) {
      if (row.startsWith('+')) {
        if (newFile !== null) {
          added.push({ file: newFile, line: newLine, text: row.slice(1) });
        }
        newLine += 1;
        newLeft -= 1;
      } else if (row.startsWith('-')) {
        // Track removed lines only when the file still exists (deleting a file is not disabling a check).
        if (newFile !== null && oldFile !== null) {
          removed.push({ file: newFile, line: oldLine, text: row.slice(1) });
        }
        oldLine += 1;
        oldLeft -= 1;
      } else if (row.startsWith(' ')) {
        oldLine += 1;
        newLine += 1;
        oldLeft -= 1;
        newLeft -= 1;
      }
      continue;
    }
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(row);
    if (hunk) {
      oldLine = Number(hunk[1]);
      oldLeft = Number(hunk[2] ?? 1);
      newLine = Number(hunk[3]);
      newLeft = Number(hunk[4] ?? 1);
    } else if (row.startsWith('--- ')) {
      oldFile = row.startsWith('--- a/') ? row.slice('--- a/'.length) : null;
    } else if (row.startsWith('+++ ')) {
      newFile = row.startsWith('+++ b/') ? row.slice('+++ b/'.length) : null;
    }
  }
  return { added, removed };
}

/**
 * The lines a diff adds, with their file and line number.
 * @param {string} diff Output of `git diff --unified=0` with the `b/` destination prefix.
 */
export function addedLines(diff) {
  return parseDiff(diff).added;
}

/**
 * The added lines of code that turn a check off, including multi-line ESLint configuration
 * comments.
 * @param {string} diff Output of `git diff --unified=0` with the `b/` destination prefix.
 */
export function addedDisables(diff) {
  const { added } = parseDiff(diff);
  /** @type {{ file: string; line: number; name: string }[]} */
  const found = [];
  /** @type {{ file: string; prevLine: number } | null} */
  let blockHeader = null;

  for (const { file, line, text } of added) {
    if (!CODE_FILE.test(file)) {
      blockHeader = null;
      continue;
    }
    const matches = DISABLES.filter(({ pattern }) => pattern.test(text)).map(({ name }) => ({
      file,
      line,
      name,
    }));
    found.push(...matches);

    const alreadyEslint = matches.some(
      ({ name }) => name === 'eslint-disable' || name === 'an ESLint configuration comment',
    );
    if (blockHeader !== null && blockHeader.file === file && line === blockHeader.prevLine + 1) {
      if (/^[\s*]*$/.test(text)) {
        blockHeader = { file, prevLine: line };
        continue;
      }
      if (!alreadyEslint && /^[\s*]*eslint(?:\s|$)/.test(text)) {
        found.push({ file, line, name: 'an ESLint configuration comment' });
      }
      blockHeader = null;
    } else {
      blockHeader = null;
      if (!alreadyEslint && /^\s*\*\s*eslint\s+[\w/@-]+\s*:/.test(text)) {
        found.push({ file, line, name: 'an ESLint configuration comment' });
      }
    }

    if (/\/\*[\s*]*$/.test(text) && !/\*\//.test(text.slice(text.lastIndexOf('/*') + 2))) {
      blockHeader = { file, prevLine: line };
    }
  }
  return found;
}

/**
 * JavaScript files that remove `// @ts-check` without adding it back.
 * @param {string} diff Output of `git diff --unified=0` with `a/` and `b/` prefixes.
 */
export function removedTsChecks(diff) {
  const { added, removed } = parseDiff(diff);
  const readded = new Set(
    added
      .filter(({ file, text }) => JS_FILE.test(file) && TS_CHECK_DIRECTIVE.test(text))
      .map(({ file }) => file),
  );
  return removed
    .filter(
      ({ file, text }) => JS_FILE.test(file) && !readded.has(file) && TS_CHECK_DIRECTIVE.test(text),
    )
    .map(({ file, line }) => ({ file, line, name: 'Removes @ts-check' }));
}

/** Environment for child `git` calls, free of inherited `GIT_*` hook overrides. */
function cleanGitEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
}

/**
 * @param {string} cwd
 */
function gitRunner(cwd) {
  const env = cleanGitEnv();
  /** @param {string[]} args */
  return (...args) =>
    execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
      cwd,
      encoding: 'utf8',
      env,
      maxBuffer: 256 * 1024 * 1024,
    });
}

/**
 * What a git range `from..head` changes in the checks.
 * @param {{ from: string; head: string; cwd?: string }} range
 */
function reviewRange({ from, head, cwd = process.cwd() }) {
  const git = gitRunner(cwd);
  /** @param {string} rev @param {string} path */
  const show = (rev, path) => {
    try {
      return git('show', `${rev}:${path}`);
    } catch {
      return '';
    }
  };
  // Without rename detection, a check file moved away shows as deleted.
  const paths = git('diff', '--name-only', '--no-renames', '-z', from, head)
    .split('\0')
    .filter(Boolean);
  const scripts = paths
    .filter((path) => path === 'package.json' || path.endsWith('/package.json'))
    .map((file) => {
      try {
        return { file, names: changedCheckScripts(show(from, file), show(head, file)) };
      } catch (error) {
        throw new Error(`${file} cannot be read as JSON`, { cause: error });
      }
    })
    .filter(({ names }) => names.length > 0);
  // With rename detection, a moved file adds only the lines it changes.
  const diff = git(
    'diff',
    '--unified=0',
    '--find-renames',
    '--no-color',
    '--no-ext-diff',
    '--src-prefix=a/',
    '--dst-prefix=b/',
    from,
    head,
  );
  return {
    files: checkFiles(paths),
    scripts,
    disables: [...addedDisables(diff), ...removedTsChecks(diff)],
  };
}

/**
 * What a pull request changes in the checks, from the commits in a local clone.
 * @param {{ base: string; head: string; cwd?: string }} range The base branch and the pull request.
 */
export function review({ base, head, cwd = process.cwd() }) {
  const from = gitRunner(cwd)('merge-base', base, head).trim();
  return reviewRange({ from, head, cwd });
}

/**
 * What changed in the checks between a previously approved head (`before`) and the new `head`.
 * Uses a direct two-dot diff so force-pushed amends to check files are caught too.
 * @param {{ before: string; head: string; cwd?: string }} range
 */
export function reviewDelta({ before, head, cwd = process.cwd() }) {
  return reviewRange({ from: before, head, cwd });
}

/**
 * The gate's decision.
 * @param {ReturnType<typeof review>} found
 * @param {readonly string[]} labels The pull request's labels.
 */
export function verdict(found, labels) {
  const reasons = [
    ...found.files.map((file) => ({ file, line: undefined, text: `Changes ${file}` })),
    ...found.scripts.map(({ file, names }) => ({
      file,
      line: undefined,
      text: `Changes the ${names.join(', ')} script${names.length > 1 ? 's' : ''} of ${file}`,
    })),
    ...found.disables.map(({ file, line, name }) => ({
      file,
      line,
      text: name.startsWith('Removes ')
        ? `${name} at ${file}:${line}`
        : `Adds ${name} at ${file}:${line}`,
    })),
  ];
  return { reasons, approved: labels.includes(APPROVAL_LABEL) };
}

/** @param {string} text */
const escapeData = (text) =>
  text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
/** @param {string} text */
const escapeProperty = (text) => escapeData(text).replaceAll(':', '%3A').replaceAll(',', '%2C');

function checkStale() {
  const { BEFORE_SHA, HEAD_SHA } = process.env;
  if (!BEFORE_SHA || !HEAD_SHA) {
    console.log('stale=true');
    return;
  }
  try {
    execFileSync('git', ['cat-file', '-e', `${BEFORE_SHA}^{commit}`], {
      cwd: process.cwd(),
      env: cleanGitEnv(),
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    // Fail closed if the previously approved commit cannot be inspected (e.g. force-pushed and GC'd).
    console.log('stale=true');
    return;
  }
  const delta = reviewDelta({ before: BEFORE_SHA, head: HEAD_SHA });
  const stale = delta.files.length > 0 || delta.scripts.length > 0 || delta.disables.length > 0;
  console.log(`stale=${stale}`);
}

function main() {
  if (process.argv.includes('--check-stale')) {
    checkStale();
    return;
  }
  const { BASE_SHA, HEAD_SHA, LABELS, STALE_APPROVAL, GITHUB_STEP_SUMMARY } = process.env;
  if (!BASE_SHA || !HEAD_SHA) {
    console.error('BASE_SHA and HEAD_SHA name the base branch and the pull request.');
    process.exit(2);
  }
  /** @type {unknown} */
  const parsedLabels = JSON.parse(LABELS || '[]');
  if (!Array.isArray(parsedLabels) || parsedLabels.some((label) => typeof label !== 'string')) {
    console.error('LABELS is a JSON array of label names.');
    process.exit(2);
  }
  const stale = STALE_APPROVAL === 'true';
  const labels = stale ? parsedLabels.filter((label) => label !== APPROVAL_LABEL) : parsedLabels;
  const { reasons, approved } = verdict(review({ base: BASE_SHA, head: HEAD_SHA }), labels);
  const failed = reasons.length > 0 && !approved;
  const label = `\`${APPROVAL_LABEL}\``;
  let outcome;
  if (reasons.length === 0) {
    outcome = 'Nothing here changes the checks: no approval needed.';
  } else if (approved) {
    outcome = `Changes the checks, approved by the owner's ${label} label.`;
  } else if (stale) {
    outcome = `Changes the checks after ${label} was added: approval removed; needs the owner's ${label} label again.`;
  } else {
    outcome = `Changes the checks: needs the owner's ${label} label, which agents never add.`;
  }
  for (const { file, line, text } of reasons) {
    const where = `file=${escapeProperty(file)}${line === undefined ? '' : `,line=${line}`}`;
    console.log(`::${failed ? 'error' : 'notice'} ${where}::${escapeData(text)}`);
  }
  console.log(outcome);
  if (GITHUB_STEP_SUMMARY) {
    const list = reasons.map(({ text }) => `- ${text}\n`).join('');
    appendFileSync(GITHUB_STEP_SUMMARY, `## Owner gate\n\n${outcome}\n\n${list}`);
  }
  if (failed) {
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
