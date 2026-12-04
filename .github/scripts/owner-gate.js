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
  /^\.claude\/(?:settings\.json$|hooks\/)/,
  /^\.github\//,
  /^tests\//,
  /^lefthook\.ya?ml$/,
  /^commitlint\.config\.[cm]?[jt]s$/,
  /(^|\/)eslint\.config\.[cm]?[jt]s$/,
  /(^|\/)stylelint\.config\.[cm]?[jt]s$/,
  /(^|\/)\.prettierrc(\.\w+)?$/,
  /(^|\/)prettier\.config\.[cm]?[jt]s$/,
  /(^|\/)\.prettierignore$/,
  /(^|\/)tsconfig(\.[\w-]+)?\.json$/,
  /(^|\/)vitest\.config\.[cm]?[jt]s$/,
  // Its test target chooses the renderer specs and their setup.
  /(^|\/)angular\.json$/,
];

/** The package.json scripts that run a check. */
const CHECK_SCRIPT = /^(?:format:check|lint|typecheck|test(?::.+)?)$/;

/** Files whose added lines are searched for the comments below; not Markdown, which quotes them. */
const CODE_FILE = /\.(?:[cm]?[jt]s|[jt]sx|css|html)$/;

/** What turns a check off from inside the code. */
const DISABLES = [
  { name: 'eslint-disable', pattern: /eslint-disable/ },
  { name: 'an ESLint configuration comment', pattern: /\/\*\s*eslint\s/ },
  { name: 'stylelint-disable', pattern: /stylelint-disable/ },
  { name: '@ts-ignore', pattern: /@ts-ignore/ },
  { name: '@ts-nocheck', pattern: /@ts-nocheck/ },
  { name: '@ts-expect-error', pattern: /@ts-expect-error/ },
  { name: 'prettier-ignore', pattern: /prettier-ignore/ },
  { name: 'a skipped or focused test', pattern: /\b(?:describe|it|test|suite)\.(?:skip|only)\b/ },
];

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
  if (json.trim() === '') return {};
  const scripts = JSON.parse(json).scripts;
  return typeof scripts === 'object' && scripts !== null ? scripts : {};
}

/**
 * The lines a diff adds, with their file and line number.
 * @param {string} diff Output of `git diff --unified=0` with the `b/` destination prefix.
 */
export function addedLines(diff) {
  /** @type {{ file: string; line: number; text: string }[]} */
  const added = [];
  /** @type {string | null} */
  let file = null;
  let line = 0;
  let oldLeft = 0;
  let newLeft = 0;
  for (const row of diff.split('\n')) {
    if (oldLeft > 0 || newLeft > 0) {
      if (row.startsWith('+')) {
        if (file !== null) added.push({ file, line, text: row.slice(1) });
        line += 1;
        newLeft -= 1;
      } else if (row.startsWith('-')) {
        oldLeft -= 1;
      } else if (row.startsWith(' ')) {
        line += 1;
        oldLeft -= 1;
        newLeft -= 1;
      }
      continue;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(row);
    if (hunk) {
      oldLeft = Number(hunk[1] ?? 1);
      line = Number(hunk[2]);
      newLeft = Number(hunk[3] ?? 1);
    } else if (row.startsWith('+++ ')) {
      file = row.startsWith('+++ b/') ? row.slice('+++ b/'.length) : null;
    }
  }
  return added;
}

/**
 * The added lines of code that turn a check off.
 * @param {string} diff Output of `git diff --unified=0` with the `b/` destination prefix.
 */
export function addedDisables(diff) {
  return addedLines(diff).flatMap(({ file, line, text }) =>
    CODE_FILE.test(file)
      ? DISABLES.filter(({ pattern }) => pattern.test(text)).map(({ name }) => ({
          file,
          line,
          name,
        }))
      : [],
  );
}

/**
 * What a pull request changes in the checks, from the commits in a local clone.
 * @param {{ base: string; head: string; cwd?: string }} range The base branch and the pull request.
 */
export function review({ base, head, cwd = process.cwd() }) {
  /** @param {string[]} args */
  const git = (...args) =>
    execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
      cwd,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
    });
  /** @param {string} rev @param {string} path */
  const show = (rev, path) => {
    try {
      return git('show', `${rev}:${path}`);
    } catch {
      return '';
    }
  };
  const from = git('merge-base', base, head).trim();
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
  return { files: checkFiles(paths), scripts, disables: addedDisables(diff) };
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
      text: `Adds ${name} at ${file}:${line}`,
    })),
  ];
  return { reasons, approved: labels.includes(APPROVAL_LABEL) };
}

/** @param {string} text */
const escapeData = (text) =>
  text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
/** @param {string} text */
const escapeProperty = (text) => escapeData(text).replaceAll(':', '%3A').replaceAll(',', '%2C');

function main() {
  const { BASE_SHA, HEAD_SHA, LABELS, GITHUB_STEP_SUMMARY } = process.env;
  if (!BASE_SHA || !HEAD_SHA) {
    console.error('BASE_SHA and HEAD_SHA name the base branch and the pull request.');
    process.exit(2);
  }
  /** @type {unknown} */
  const labels = JSON.parse(LABELS || '[]');
  if (!Array.isArray(labels) || labels.some((label) => typeof label !== 'string')) {
    console.error('LABELS is a JSON array of label names.');
    process.exit(2);
  }
  const { reasons, approved } = verdict(review({ base: BASE_SHA, head: HEAD_SHA }), labels);
  const failed = reasons.length > 0 && !approved;
  const label = `\`${APPROVAL_LABEL}\``;
  const outcome =
    reasons.length === 0
      ? 'Nothing here changes the checks: no approval needed.'
      : approved
        ? `Changes the checks, approved by the owner's ${label} label.`
        : `Changes the checks: needs the owner's ${label} label, which agents never add.`;
  for (const { file, line, text } of reasons) {
    const where = `file=${escapeProperty(file)}${line === undefined ? '' : `,line=${line}`}`;
    console.log(`::${failed ? 'error' : 'notice'} ${where}::${escapeData(text)}`);
  }
  console.log(outcome);
  if (GITHUB_STEP_SUMMARY) {
    const list = reasons.map(({ text }) => `- ${text}\n`).join('');
    appendFileSync(GITHUB_STEP_SUMMARY, `## Owner gate\n\n${outcome}\n\n${list}`);
  }
  if (failed) process.exit(1);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
