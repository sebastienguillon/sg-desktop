// @ts-check
// Claude Code runs this before each shell command and before the T3 tools that merge a pull
// request or label one (.claude/settings.json, PreToolUse). It refuses what only the owner does:
// pushing to master, merging, adding the owner-approved label, and skipping the git hooks. The
// deny rules next to it catch the plain forms; this also reads the wrapped ones (`bash -c '…'`,
// `git -C`, `LEFTHOOK=0`, a bare `git push` on master). It guards against mistakes: a determined
// command can still get past it.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const APPROVAL_LABEL = 'owner-approved';
const PROTECTED_BRANCH = 'master';

export const REASONS = {
  push: `Only the owner pushes to ${PROTECTED_BRANCH}: push your own branch.`,
  pushAll: `This pushes every branch, ${PROTECTED_BRANCH} with them: name your own branch.`,
  pushCurrent: `This pushes ${PROTECTED_BRANCH}, the current branch: only the owner pushes to it.`,
  merge: 'Only the owner merges pull requests.',
  label: `The ${APPROVAL_LABEL} label is the owner's: agents never add, remove or change it.`,
  hooks: 'Never skip the git hooks (--no-verify, commit -n, LEFTHOOK): fix what they report.',
};

/** A git or gh program at the start of a command, possibly with a path. */
const PROGRAM = /(?:[^\s'"`;&|(){}]*[\\/])?\b(git|gh)(?:\.exe)?(?=\s|$)/g;

/** A change of folder (`cd`, `pushd`, PowerShell's `Set-Location`) and the folder it names. */
const MOVE = new RegExp(
  String.raw`(?:^|[;&|\n(])\s*(?:cd|pushd|chdir|Set-Location|sl)\s+(?:-(?:Literal)?Path\s+)?` +
    String.raw`("[^"]*"|'[^']*'|[^\s;&|)]+)`,
  'g',
);

/** git options placed before the subcommand that take the next word as their value. */
const GIT_VALUE_OPTIONS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace']);
/** git commit's short options that take a value: the rest of a cluster is that value. */
const COMMIT_VALUE_SHORT = 'mFCct';
/** git commit's long options that take the next word as their value. */
const COMMIT_VALUE_LONG = new Set([
  '--message',
  '--file',
  '--reuse-message',
  '--reedit-message',
  '--template',
  '--author',
  '--date',
  '--fixup',
  '--squash',
  '--trailer',
  '--cleanup',
  '--pathspec-from-file',
]);
/** git push's options that take the next word as their value. */
const PUSH_VALUE_OPTIONS = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);

/**
 * Why the tool call is refused, or null when it may run.
 * @param {{ tool_name?: string; tool_input?: Record<string, unknown>; cwd?: string }} input
 *   The PreToolUse hook input.
 * @param {(dir: string) => string | null} [branchOf] The checked-out branch of a folder.
 */
export function refusal(input, branchOf = currentBranch) {
  const tool = input.tool_name ?? '';
  const args = input.tool_input ?? {};
  if (/(?:^|__)pull_request_merge$/.test(tool)) return REASONS.merge;
  if (/(?:^|__)pull_request_update$/.test(tool)) {
    const labels = [args.addLabels, args.removeLabels].flatMap((list) =>
      Array.isArray(list) ? list : [],
    );
    return labels.some((label) => isApprovalLabel(String(label))) ? REASONS.label : null;
  }
  if ((tool === 'Bash' || tool === 'PowerShell') && typeof args.command === 'string') {
    return commandRefusal(args.command, input.cwd ?? process.cwd(), branchOf);
  }
  return null;
}

/** @param {string} text */
const isApprovalLabel = (text) => text.toLowerCase().includes(APPROVAL_LABEL);

/**
 * Why a shell command is refused, or null when it may run.
 * @param {string} command Bash or PowerShell.
 * @param {string} cwd The folder the command starts in.
 * @param {(dir: string) => string | null} branchOf
 */
export function commandRefusal(command, cwd, branchOf) {
  // Bash `LEFTHOOK=0 git commit`, PowerShell `$env:LEFTHOOK = '0'`, cmd `set LEFTHOOK=0`.
  if (/\bLEFTHOOK(?:_EXCLUDE)?\s*=/i.test(command)) return REASONS.hooks;
  if (/\blefthook(?:\.exe)?\s+uninstall\b/i.test(command)) return REASONS.hooks;
  for (const match of command.matchAll(PROGRAM)) {
    const start = commandStart(command.slice(0, match.index));
    if (start === undefined) continue;
    const words = wordsFrom(command, match.index + match[0].length, start);
    const dir = folderAt(command, match.index, cwd);
    const reason = match[1] === 'git' ? gitRefusal(words, dir, branchOf) : ghRefusal(words);
    if (reason) return reason;
  }
  return null;
}

/**
 * Whether the text before a program puts it at the start of a command: the quote that opens a
 * wrapped command (`bash -c '…'`), null for a plain start, undefined when it is only an argument.
 * @param {string} before
 * @returns {string | null | undefined}
 */
function commandStart(before) {
  const wrapped = /(?:^|\s)(?:-c|-lc|-ic|-Command|\/c|\/C|eval)\s+(['"])$/.exec(before);
  if (wrapped) return wrapped[1];
  const text = before.replace(/[ \t]+$/, '');
  if (text === '' || /[;&|(){}\n]$/.test(text)) return null;
  if (/(?:^|\s)(?:then|do|else|sudo|env|command|exec|nohup|time|xargs|-c|-lc|\/c|\/C)$/.test(text))
    return null;
  if (/(?:^|\s)timeout\s+\S+$/.test(text)) return null;
  // After environment assignments: `LANG=C git push`.
  if (/(?:^|[\s;&|])[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\S*)$/.test(text)) return null;
  return undefined;
}

/**
 * The words of a command from a position to its end, without their quotes.
 * @param {string} text
 * @param {number} from
 * @param {string | null} outer The quote of a wrapped command, which ends it.
 */
function wordsFrom(text, from, outer) {
  /** @type {string[]} */
  const words = [];
  let word = '';
  let started = false;
  /** @type {string | null} */
  let quote = null;
  for (const char of text.slice(from)) {
    if (quote !== null) {
      if (char === quote) quote = null;
      else word += char;
      continue;
    }
    if (char === outer) break;
    if (char === "'" || char === '"') {
      quote = char;
      started = true;
    } else if (char === ' ' || char === '\t') {
      if (started) words.push(word);
      word = '';
      started = false;
    } else if (';&|\n)`'.includes(char)) {
      break;
    } else {
      word += char;
      started = true;
    }
  }
  if (started) words.push(word);
  return words;
}

/**
 * The folder a program at a position runs in: after the last `cd` before it, if any.
 * @param {string} command
 * @param {number} position
 * @param {string} cwd
 */
function folderAt(command, position, cwd) {
  let dir = cwd;
  for (const move of command.matchAll(MOVE)) {
    if (move.index >= position) break;
    dir = toPath(move[1], dir);
  }
  return dir;
}

/**
 * @param {string} text A folder as a shell names it.
 * @param {string} base
 */
function toPath(text, base) {
  let dir = text.replace(/^(["'])(.*)\1$/, '$2');
  if (dir === '~' || dir.startsWith('~/')) dir = homedir() + dir.slice(1);
  // Git Bash names D:\dev as /d/dev.
  const drive = process.platform === 'win32' ? /^\/([A-Za-z])(\/.*)?$/.exec(dir) : null;
  if (drive) dir = `${drive[1].toUpperCase()}:${drive[2] ?? '/'}`;
  return resolve(base, dir);
}

/**
 * @param {string[]} words The words after `git`.
 * @param {string} cwd
 * @param {(dir: string) => string | null} branchOf
 */
function gitRefusal(words, cwd, branchOf) {
  let dir = cwd;
  let index = 0;
  for (; index < words.length && words[index].startsWith('-'); index += 1) {
    const option = words[index];
    if (!GIT_VALUE_OPTIONS.has(option)) continue;
    const value = words[index + 1] ?? '';
    if (option === '-C') dir = toPath(value, dir);
    if (option === '-c' && /^core\.hooksPath=/i.test(value)) return REASONS.hooks;
    index += 1;
  }
  const [subcommand, ...rest] = words.slice(index);
  if (rest.includes('--no-verify')) return REASONS.hooks;
  if (subcommand === 'commit') return commitRefusal(rest);
  if (subcommand === 'push') return pushRefusal(rest, dir, branchOf);
  if (subcommand === 'config') {
    // Setting it, not reading it: `git config core.hooksPath <folder>`.
    const key = rest.findIndex((word) => /^core\.hooksPath$/i.test(word));
    if (key !== -1 && key + 1 < rest.length) return REASONS.hooks;
  }
  return null;
}

/** @param {string[]} words The words after `git commit`. */
function commitRefusal(words) {
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (word === '--') break;
    if (word.startsWith('--')) {
      if (COMMIT_VALUE_LONG.has(word)) index += 1;
    } else if (word.startsWith('-')) {
      for (const [at, letter] of [...word.slice(1)].entries()) {
        if (letter === 'n') return REASONS.hooks;
        if (COMMIT_VALUE_SHORT.includes(letter)) {
          if (at === word.length - 2) index += 1;
          break;
        }
        if (letter === 'S' || letter === 'u') break;
      }
    }
  }
  return null;
}

/**
 * @param {string[]} words The words after `git push`.
 * @param {string} dir
 * @param {(dir: string) => string | null} branchOf
 */
function pushRefusal(words, dir, branchOf) {
  /** @type {string[]} */
  const positional = [];
  let tags = false;
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (word === '--') {
      positional.push(...words.slice(index + 1));
      break;
    }
    if (!word.startsWith('-') || word === '-') {
      positional.push(word);
    } else if (['--all', '--branches', '--mirror'].includes(word)) {
      return REASONS.pushAll;
    } else if (word === '--tags') {
      tags = true;
    } else if (PUSH_VALUE_OPTIONS.has(word)) {
      index += 1;
    }
  }
  const refspecs = positional.slice(1);
  let current = refspecs.length === 0 && !tags;
  for (const refspec of refspecs) {
    const [source, destination] = refspec.replace(/^\+/, '').split(':');
    const target = (destination ?? source).replace(/^refs\/heads\//, '');
    if (target === PROTECTED_BRANCH) return REASONS.push;
    if (destination === undefined && (source === 'HEAD' || source === '@')) current = true;
  }
  return current && branchOf(dir) === PROTECTED_BRANCH ? REASONS.pushCurrent : null;
}

/** @param {string[]} words The words after `gh`. */
function ghRefusal(words) {
  /** @type {string[]} */
  const positional = [];
  for (let index = 0; index < words.length; index += 1) {
    const word = words[index];
    if (word === '-R' || word === '--repo') index += 1;
    else if (!word.startsWith('-')) positional.push(word);
  }
  const [group, action] = positional;
  if (group === 'pr' && action === 'merge') return REASONS.merge;
  if (
    group === 'api' &&
    words.some((word) =>
      /\/pulls\/\d+\/merge\b|mergePullRequest|enablePullRequestAutoMerge/.test(word),
    )
  ) {
    return REASONS.merge;
  }
  return words.some(isApprovalLabel) ? REASONS.label : null;
}

/** @param {string} dir */
function currentBranch(dir) {
  try {
    return execFileSync('git', ['-C', dir, 'symbolic-ref', '--quiet', '--short', 'HEAD'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
    }).trim();
  } catch {
    return null;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const reason = refusal(JSON.parse(readFileSync(0, 'utf8')));
  if (reason) {
    const decision = { hookEventName: 'PreToolUse', permissionDecision: 'deny' };
    console.log(
      JSON.stringify({ hookSpecificOutput: { ...decision, permissionDecisionReason: reason } }),
    );
  }
}
