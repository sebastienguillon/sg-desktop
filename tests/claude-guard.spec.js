// @ts-check
// The command guard of .claude/settings.json (.claude/hooks/guard.js): what it refuses.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { REASONS, refusal } from '../.claude/hooks/guard.js';

/** A fake checkout: folders whose name ends in on-master have master checked out. */
const branchOf = (/** @type {string} */ dir) => (dir.endsWith('on-master') ? 'master' : 'feature');
const cwd = join(tmpdir(), 'on-feature');
const masterCwd = join(tmpdir(), 'on-master');

/**
 * @param {string} command
 * @param {{ tool?: string; dir?: string }} [options]
 */
const check = (command, { tool = 'Bash', dir = cwd } = {}) =>
  refusal({ tool_name: tool, tool_input: { command }, cwd: dir }, branchOf);

/** @param {[string, string | null, { tool?: string; dir?: string }?][]} cases */
function expectAll(cases) {
  for (const [command, expected, options] of cases) {
    assert.equal(check(command, options), expected, command);
  }
}

test('refuses pushing to master, plain or wrapped, and allows other pushes', () => {
  expectAll([
    ['git push origin master', REASONS.push],
    ['Git push origin master', REASONS.push],
    ['GIT.EXE push origin master', REASONS.push],
    ['git push -f origin master', REASONS.push],
    ['git push --repo origin master', REASONS.push],
    ['git push --repo=origin master', REASONS.push],
    ['git push origin HEAD:master', REASONS.push],
    ['git push origin +master', REASONS.push],
    ['git push origin master:', REASONS.push],
    ['git push origin feature:refs/heads/master', REASONS.push],
    ['git push origin --delete master', REASONS.push],
    ['git push origin :master', REASONS.push],
    ['git push origin :', REASONS.pushAll],
    ["git push origin 'refs/heads/*:refs/heads/*'", REASONS.pushAll],
    ["git push origin 'mas*'", REASONS.push],
    ['git push -o ci.skip origin master', REASONS.push],
    ['git -C ../other push origin master', REASONS.push],
    ["bash -c 'git push origin master'", REASONS.push],
    ['powershell -Command "git push origin master"', REASONS.push],
    ['pwsh -command "git push origin master"', REASONS.push],
    ['cmd /c git push origin master', REASONS.push],
    ['cd /repo && git push origin master', REASONS.push],
    ['LANG=C /usr/bin/git push origin master', REASONS.push],
    ['Set-Location D:\\repo; git push origin master', REASONS.push, { tool: 'PowerShell' }],
    ['git push --all origin', REASONS.pushAll],
    ['git push --mirror', REASONS.pushAll],
    ['git push', REASONS.pushCurrent, { dir: masterCwd }],
    ['git push origin HEAD', REASONS.pushCurrent, { dir: masterCwd }],
    ['git push origin HEAD:HEAD', REASONS.pushCurrent, { dir: masterCwd }],
    ['git push --follow-tags', REASONS.pushCurrent, { dir: masterCwd }],
    ['cd ../on-master; git push', REASONS.pushCurrent],
    ['builtin cd ../on-master; git push', REASONS.pushCurrent],
    ['set-location ../on-master; git push', REASONS.pushCurrent, { tool: 'PowerShell' }],
    ['git -C ../on-master push -u origin', REASONS.pushCurrent],
    ['git -C../on-master push -u origin', REASONS.pushCurrent],
    ['git --git-dir=../on-master/.git push', REASONS.pushCurrent],
    ['git --git-dir ../on-master/.git push', REASONS.pushCurrent],

    ['git push -u origin ci/owner-gate', null],
    ['git push --repo origin ci/owner-gate', null],
    ["git push origin 'feat/*'", null],
    ['git push origin sg-tag-v1.2.0', null],
    ['git push origin --tags', null, { dir: masterCwd }],
    ['git push', null],
    ['git push origin master:backup', null],
    ['git log --oneline origin/master', null],
    ['git checkout master', null],
    ['grep -n "git push origin master" AGENTS.md', null],
    ['echo git push origin master', null],
  ]);
});

test('refuses skipping the git hooks', () => {
  expectAll([
    ['git commit --no-verify -m "Add x"', REASONS.hooks],
    ['git commit -n -m "Add x"', REASONS.hooks],
    ['git commit -anm "Add x"', REASONS.hooks],
    ['git push --no-verify -u origin feature', REASONS.hooks],
    ['git merge --no-verify feature', REASONS.hooks],
    ['LEFTHOOK=0 git commit -m "Add x"', REASONS.hooks],
    ['CI=1 LEFTHOOK=0 git commit -m "Add x"', REASONS.hooks],
    ["bash -c 'LEFTHOOK=0 git commit -m x'", REASONS.hooks],
    ['export LEFTHOOK=0', REASONS.hooks],
    ['cmd /c set LEFTHOOK=0 && git commit -m "Add x"', REASONS.hooks],
    ["$env:LEFTHOOK = '0'; git commit -m 'Add x'", REASONS.hooks, { tool: 'PowerShell' }],
    ['LEFTHOOK_EXCLUDE=prettier git commit -m "Add x"', REASONS.hooks],
    ['git -c core.hooksPath=/dev/null commit -m "Add x"', REASONS.hooks],
    ['git -ccore.hooksPath=/dev/null commit -m "Add x"', REASONS.hooks],
    ['git --config-env=core.hooksPath=HOOKS commit -m "Add x"', REASONS.hooks],
    ['git config core.hooksPath .no-hooks', REASONS.hooks],
    ['lefthook uninstall', REASONS.hooks],
    ["bash -c 'lefthook uninstall'", REASONS.hooks],

    ['git commit -m "Explain -n, --no-edit and LEFTHOOK=0"', null],
    ['git commit -am "Add x"', null],
    ['git commit -F message.txt', null],
    ['git config --get core.hooksPath', null],
    ['lefthook install', null],
    ['grep -n "LEFTHOOK=0" AGENTS.md', null],
    ['grep -n "lefthook uninstall" AGENTS.md', null],
  ]);
});

test('refuses merging a pull request', () => {
  expectAll([
    ['gh pr merge 12', REASONS.merge],
    ['GH pr merge 12', REASONS.merge],
    ['gh pr merge --squash --auto', REASONS.merge],
    ['gh -R owner/repo pr merge 12', REASONS.merge],
    ['gh api -X PUT repos/owner/repo/pulls/12/merge', REASONS.merge],
    [
      "gh api graphql -f query='mutation { mergePullRequest(input: {}) { clientMutationId } }'",
      REASONS.merge,
    ],

    ['gh pr view 12', null],
    ['gh pr checks 12', null],
    ['gh pr create --base master --title "Add x" --body-file body.md', null],
  ]);
});

test('refuses adding, removing or changing the owner-approved label', () => {
  expectAll([
    ['gh pr edit 12 --add-label owner-approved', REASONS.label],
    ['gh pr edit 12 --add-label=owner-approved', REASONS.label],
    ['gh pr create --title "Add x" --label owner-approved', REASONS.label],
    ['gh pr create --title "Add x" -l owner-approved', REASONS.label],
    ['gh issue edit 12 --add-label "owner-approved"', REASONS.label],
    ["gh api repos/owner/repo/issues/12/labels -f 'labels[]=owner-approved'", REASONS.label],
    ['gh label delete owner-approved --yes', REASONS.label],
    ['gh pr edit 12 --remove-label owner-approved', REASONS.label],

    ['gh pr edit 12 --add-label enhancement', null],
    ['gh pr view 12 --json labels', null],
    ['gh pr create --title "Add x" --body "Changes ci.yml; needs owner-approved."', null],
    ['gh pr edit 12 --body "Changes ci.yml; needs owner-approved."', null],
    ['gh pr comment 12 --body "Pushed a fix; needs owner-approved."', null],
  ]);
});

test('refuses the T3 tools that merge or approve a pull request', () => {
  const t3 = (/** @type {string} */ name, /** @type {Record<string, unknown>} */ args) =>
    refusal({ tool_name: `mcp__t3-code__${name}`, tool_input: args, cwd }, branchOf);
  assert.equal(t3('pull_request_merge', { expectedHeadSha: 'abc' }), REASONS.merge);
  assert.equal(t3('pull_request_update', { addLabels: ['bug', 'owner-approved'] }), REASONS.label);
  assert.equal(t3('pull_request_update', { addLabels: ['bug'] }), null);
  assert.equal(t3('pull_request_update', { removeLabels: ['owner-approved'] }), REASONS.label);
  assert.equal(t3('pull_request_update', { body: 'Updated' }), null);
  assert.equal(refusal({ tool_name: 'Read', tool_input: { file_path: 'a' }, cwd }), null);
});

test('reads the branch of a real checkout for a bare push', (t) => {
  const repo = mkdtempSync(join(tmpdir(), 'claude-guard-'));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  // Strip inherited GIT_* hook variables so running inside pre-push never touches the caller's repo.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')),
  );
  const git = (/** @type {string[]} */ ...args) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8', env });
  git('init', '--quiet', '--initial-branch=master');
  const push = { tool_name: 'Bash', tool_input: { command: 'git push' }, cwd: repo };
  assert.equal(refusal(push), REASONS.pushCurrent);
  git('switch', '--quiet', '--create', 'feature');
  assert.equal(refusal(push), null);
});

test('answers Claude Code with a deny decision, fails closed on bad JSON, and allows safe calls', () => {
  const script = fileURLToPath(new URL('../.claude/hooks/guard.js', import.meta.url));
  const runRaw = (/** @type {string} */ raw) =>
    execFileSync(process.execPath, [script], { input: raw, encoding: 'utf8' });
  const run = (/** @type {object} */ input) => runRaw(JSON.stringify(input));
  const denied = run({ tool_name: 'Bash', tool_input: { command: 'gh pr merge 12' }, cwd });
  assert.deepEqual(JSON.parse(denied), {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: REASONS.merge,
    },
  });
  const malformed = runRaw('not valid json');
  assert.deepEqual(JSON.parse(malformed), {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: REASONS.invalidInput,
    },
  });
  assert.equal(run({ tool_name: 'Bash', tool_input: { command: 'git status' }, cwd }), '');
});
