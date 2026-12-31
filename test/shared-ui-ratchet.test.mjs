import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const RAW = 'shared-ui/no-raw-element';
const EXCEPTION = 'shared-ui/exception';
const MARKER = '.shared-ui-adopted';
const LIST = 'eslint-suppressions.json';
const RATCHET = fileURLToPath(new URL('../bin/shared-ui-ratchet.cjs', import.meta.url));
const ESLINT = join(dirname(require.resolve('eslint/package.json')), 'bin/eslint.js');
const PRESET = JSON.stringify(require.resolve('../presets/sharedUi.cjs'));

// No GIT_* from a hook, and no config or identity from the machine.
const ENV = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
};

const buttons = (count, name = 'A') =>
  `export const ${name} = () => (\n  <div>\n${'    <button />\n'.repeat(count)}  </div>\n);\n`;

/** A temp git repo whose suppression lists are written by the real ESLint. */
function repo(t, { adopted = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'shared-ui-ratchet-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const spawn = (command, args, cwd = '.', env = ENV) =>
    spawnSync(command, args, { cwd: join(dir, cwd), env, encoding: 'utf8' });
  const git = (...args) => {
    const run = spawn('git', args);
    assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`);
  };
  const write = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const read = (path) => JSON.parse(readFileSync(join(dir, path), 'utf8'));
  const remove = (path) => rmSync(join(dir, path));
  const move = (from, to) => {
    mkdirSync(dirname(join(dir, to)), { recursive: true });
    git('mv', from, to);
  };
  const eslint = (cwd = '.', ...args) => spawn(process.execPath, [ESLINT, '.', ...args], cwd);
  const suppress = (cwd = '.', rule = RAW) => {
    const run = eslint(cwd, '--suppress-rule', rule);
    assert.equal(run.status, 0, run.stdout + run.stderr);
  };
  const commit = () => {
    git('add', '-A');
    git('commit', '--quiet', '--allow-empty', '-m', 'change');
  };
  /** Commits and makes that commit the base. */
  const publish = () => {
    commit();
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  };
  const ratchet = ({ cwd = '.', args = [], env = ENV } = {}) => spawn(process.execPath, [RATCHET, ...args], cwd, env);
  const expect = (status, pattern, options) => {
    const run = ratchet(options);
    assert.equal(run.status, status, run.stdout + run.stderr);
    if (pattern) assert.match(run.stdout + run.stderr, pattern);
    return run.stdout + run.stderr;
  };

  git('init', '--quiet', '--initial-branch=main');
  write('eslint.config.cjs', `module.exports = require(${PRESET})({ sharedDirs: ['**/src/ui/**'] });\n`);
  if (adopted) write(MARKER, 'adopted\n');
  return { dir, git, write, read, remove, move, eslint, suppress, commit, publish, expect };
}

test('a nested workspace run from packages/web: unchanged passes, a raised count fails', (t) => {
  const { write, suppress, publish, expect } = repo(t);
  write('packages/web/src/a.jsx', buttons(1));
  suppress('packages/web');
  publish();
  const fromWeb = { cwd: 'packages/web' };
  const output = expect(0, /1 raw element/, fromWeb);
  assert.doesNotMatch(output, /first adoption/);
  write('packages/web/src/a.jsx', buttons(2));
  suppress('packages/web');
  expect(1, /packages\/web\/src\/a\.jsx: 2 .*, 1 at the base/, fromWeb);
});

test('a raised count or new entry fails even when another file count fell', (t) => {
  const { write, suppress, publish, expect } = repo(t);
  write('src/a.jsx', buttons(2));
  write('src/b.jsx', buttons(1, 'B'));
  suppress();
  publish();
  write('src/a.jsx', buttons(1));
  write('src/b.jsx', buttons(2, 'B'));
  suppress();
  assert.doesNotMatch(expect(1, /src\/b\.jsx: 2 /), /a\.jsx/);
  write('src/b.jsx', buttons(1, 'B'));
  write('src/c.jsx', buttons(1, 'C'));
  suppress();
  expect(1, /src\/c\.jsx: 1 .*, 0 at the base/);
});

test('a lowered count passes and a renamed file carries its count', (t) => {
  const { write, remove, move, suppress, commit, publish, expect } = repo(t);
  write('src/a.jsx', buttons(2));
  write('src/b.jsx', buttons(3, 'B'));
  suppress();
  publish();
  write('src/a.jsx', buttons(1));
  move('src/b.jsx', 'src/c.jsx');
  // Rewritten from nothing: ESLint would keep the old path's entry until pruned.
  remove(LIST);
  suppress();
  commit();
  expect(0, /4 raw element/);
});

test('first adoption passes; an entry added after the list was emptied fails', (t) => {
  const { write, read, eslint, suppress, publish, expect } = repo(t, { adopted: false });
  write('src/a.jsx', buttons(1));
  publish();
  write(MARKER, 'adopted\n');
  suppress();
  expect(0, /first adoption/);
  publish();
  write('src/a.jsx', buttons(0));
  assert.equal(eslint('.', '--prune-suppressions').status, 0);
  assert.deepEqual(read(LIST), {});
  publish();
  write('src/a.jsx', buttons(1));
  suppress();
  expect(1, /src\/a\.jsx: 1 .*, 0 at the base/);
});

test('adoption is the marker file: an unrelated sharedUi word does not count, a missing marker exits 2', (t) => {
  const { write, remove, suppress, publish, expect } = repo(t, { adopted: false });
  write('src/a.jsx', buttons(1));
  write('src/names.js', 'export const sharedUi = 1;\n');
  publish();
  suppress();
  expect(2, /\.shared-ui-adopted is missing/);
  write(MARKER, 'adopted\n');
  expect(0, /first adoption/);
  publish();
  remove(MARKER);
  expect(2, /\.shared-ui-adopted is missing/);
});

test('an entry for a deleted file fails', (t) => {
  const { write, remove, suppress, publish, expect } = repo(t);
  write('src/a.jsx', buttons(1));
  write('src/b.jsx', buttons(1, 'B'));
  suppress();
  publish();
  remove('src/b.jsx');
  expect(1, /src\/b\.jsx: .*no longer exists/);
});

test('a shared-ui/exception entry fails', (t) => {
  const { write, read, suppress, publish, expect } = repo(t);
  write('src/a.jsx', `// raw-ok\n${buttons(0)}`);
  publish();
  suppress('.', EXCEPTION);
  assert.ok(read(LIST)['src/a.jsx'][EXCEPTION]);
  expect(1, /lists shared-ui\/exception/);
});

test('a directive naming shared-ui/exception fails the gate line; the same words in a string pass', (t) => {
  const { write, eslint, git, publish, expect } = repo(t);
  write('src/words.js', `export const s = '/* eslint-disable ${EXCEPTION} */';\n`);
  write('src/note.ts', `// ${EXCEPTION} is the rule that is never listed\nexport const n: number = 1;\n`);
  publish();
  expect(0);
  const hidden = `export const A = () => <button />; // eslint-disable-line ${RAW}, ${EXCEPTION}\n`;
  write('src/a.jsx', hidden);
  git('add', 'src/a.jsx');
  assert.equal(eslint().status, 0, 'lint alone misses this one');
  expect(1, /src\/a\.jsx:1: a directive names/);
  write('src/a.jsx', 'export const a = 1;\n');
  const forms = {
    'src/b.tsx': `export const B = () => <div>{/* eslint-disable ${EXCEPTION} */}</div>;\n`,
    'src/c.ts': `const c: number = 1;\n/* eslint ${EXCEPTION}: off */\nexport default c;\n`,
    'src/d.cjs': `// eslint-disable-next-line ${EXCEPTION}\nmodule.exports = 1;\n`,
  };
  for (const [file, code] of Object.entries(forms)) write(file, code);
  git('add', '-A');
  const output = expect(1);
  for (const at of ['src/b.tsx:1', 'src/c.ts:2', 'src/d.cjs:1']) assert.ok(output.includes(`${at}: a directive`), at);
});

test('a candidate file that cannot be parsed exits 2 and is named', (t) => {
  const { write, publish, expect } = repo(t);
  write('src/broken.ts', `// ${EXCEPTION}\nconst = ;\n`);
  publish();
  expect(2, /cannot parse src\/broken\.ts/);
});

test('a moved workspace keeps its counts, and still cannot grow', (t) => {
  const { write, move, suppress, commit, publish, expect } = repo(t);
  write('packages/web/src/a.jsx', buttons(2));
  suppress('packages/web');
  publish();
  move('packages/web', 'apps/web');
  commit();
  expect(0, /2 raw element/);
  write('apps/web/src/a.jsx', buttons(3));
  suppress('apps/web');
  expect(1, /apps\/web\/src\/a\.jsx: 3 .*, 2 at the base/);
});

test('two lists naming one file never lend each other a count', (t) => {
  const { write, read, suppress, publish, expect } = repo(t);
  write('packages/web/src/a.jsx', buttons(1));
  suppress('packages/web');
  write('packages/web/src/a.jsx', buttons(2));
  suppress();
  publish();
  expect(0, /3 raw element/);
  suppress('packages/web');
  assert.equal(read(`packages/web/${LIST}`)['src/a.jsx'][RAW].count, 2);
  assert.equal(read(LIST)['packages/web/src/a.jsx'][RAW].count, 2);
  expect(1, /2 raw element\(s\) in packages\/web\/eslint-suppressions\.json, 1 at the base/);
});

test('no base ref, no merge base or a broken list exits 2 and names it', (t) => {
  const { write, git, commit, publish, expect } = repo(t);
  commit();
  expect(2, /origin\/HEAD, origin\/main, origin\/master did not resolve/);
  expect(2, /no base: nowhere did not resolve/, { args: ['--base', 'nowhere'] });
  expect(0, undefined, { args: ['--base', 'main'] });
  git('checkout', '--quiet', '--orphan', 'other');
  commit();
  expect(2, /no merge base of HEAD and main/, { args: ['--base', 'main'] });
  publish();
  write(LIST, '{ not json');
  expect(2, /eslint-suppressions\.json is not a suppressions list/);
});

test("a hook's GIT_DIR does not redirect the check", (t) => {
  const { write, suppress, publish, expect } = repo(t);
  write('src/a.jsx', buttons(1));
  suppress();
  publish();
  write('src/a.jsx', buttons(2));
  suppress();
  const other = repo(t);
  other.publish();
  expect(1, /src\/a\.jsx: 2 .*, 1 at the base/, { env: { ...ENV, GIT_DIR: join(other.dir, '.git') } });
});
