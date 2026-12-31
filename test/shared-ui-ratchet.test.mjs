import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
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

// No GIT_* from a hook, no TRAIN_* from a train check, and no config or identity from the machine.
const ENV = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(GIT|TRAIN)_/.test(name))),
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
  /** `git mv` needs a tracked file; a train test has no commit until the end. */
  const rename = (from, to) => {
    mkdirSync(dirname(join(dir, to)), { recursive: true });
    renameSync(join(dir, from), join(dir, to));
  };
  /** The named files as they are now, to be attached later as the base. */
  const snapshot = (...paths) =>
    paths.map((path) => ({ path, bytes: existsSync(join(dir, path)) ? readFileSync(join(dir, path)) : null }));
  /**
   * What the train's runner gets: `.train-base` as merge-train `attachBaseFiles` writes it (present lines sorted by
   * path, then absent ones, newline-ended), all of it in one root commit with no remote. Returns the lane's env.
   */
  const train = (base, extra = {}) => {
    const present = base.filter(({ bytes }) => bytes !== null).sort((a, b) => (a.path < b.path ? -1 : 1));
    const absent = base.filter(({ bytes }) => bytes === null);
    for (const { path, bytes } of present) write(`.train-base/files/${path}`, bytes);
    if (base.length) {
      const lines = [...present.map(({ path }) => `present\t${path}`), ...absent.map(({ path }) => `absent\t${path}`)];
      write('.train-base/manifest.tsv', `${lines.join('\n')}\n`);
    }
    commit();
    return {
      ...ENV,
      TRAIN_TIER: 'pr',
      TRAIN_TIP: 'HEAD',
      ...(base.length
        ? { TRAIN_BASE_FILES_DIR: '.train-base/files', TRAIN_BASE_FILES_MANIFEST: '.train-base/manifest.tsv' }
        : {}),
      ...extra,
    };
  };
  return { dir, git, write, read, remove, move, rename, snapshot, train, eslint, suppress, commit, publish, expect };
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
  // Other content: an identical root commit made in the same second has the same hash, so it is a merge base.
  write('other.txt', 'other\n');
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

/** A repo with `count` raw elements listed for src/a.jsx, and that state snapshotted as the base. */
function listed(t, count = 1) {
  const made = repo(t);
  made.write('src/a.jsx', buttons(count));
  made.suppress();
  return { ...made, base: made.snapshot(MARKER, LIST) };
}

test('train: an unchanged list passes, and the attached base is not read as the checkout', (t) => {
  const { write, suppress, snapshot, train, expect } = repo(t);
  write('src/a.jsx', buttons(1));
  write('src/note.js', `/* eslint-disable ${EXCEPTION} */\n`);
  const note = snapshot('src/note.js');
  write('src/note.js', 'export const a = 1;\n');
  suppress();
  const env = train([...snapshot(MARKER, LIST), ...note]);
  expect(0, /OK against the train's base files; 1 raw element/, { env });
});

test('train: a count raised by 1 fails and names the file', (t) => {
  const { write, suppress, train, expect, base } = listed(t);
  write('src/a.jsx', buttons(2));
  suppress();
  expect(1, /src\/a\.jsx: 2 .*, 1 at the base/, { env: train(base) });
});

test('train: a lowered count and a removed list pass', (t) => {
  const { write, remove, suppress, snapshot, train, expect } = repo(t);
  write('src/a.jsx', buttons(2));
  suppress();
  write('packages/web/src/b.jsx', buttons(1, 'B'));
  suppress('packages/web');
  const base = snapshot(MARKER, LIST, `packages/web/${LIST}`);
  write('src/a.jsx', buttons(1));
  write('packages/web/src/b.jsx', buttons(0, 'B'));
  remove(LIST);
  remove(`packages/web/${LIST}`);
  suppress();
  expect(0, /1 raw element/, { env: train(base) });
});

test('train: a marker absent at the base is a first adoption', (t) => {
  const { write, suppress, snapshot, train, expect } = repo(t, { adopted: false });
  write('src/a.jsx', buttons(1));
  const base = snapshot(MARKER, LIST);
  write(MARKER, 'adopted\n');
  suppress();
  expect(0, /first adoption/, { env: train(base) });
});

test('train: a marker deleted from the checkout exits 2', (t) => {
  const { remove, train, expect, base } = listed(t);
  remove(MARKER);
  expect(2, /\.shared-ui-adopted is missing/, { env: train(base) });
});

test('train: no manifest line for the marker exits 2 and names the setting', (t) => {
  const { snapshot, train, expect } = listed(t);
  expect(2, /no line for \.shared-ui-adopted\. .*prCi\.baseFiles/, { env: train(snapshot(LIST)) });
});

test('train: a list with no manifest line exits 2 and is named', (t) => {
  const { write, suppress, train, expect, base } = listed(t);
  write('packages/web/src/b.jsx', buttons(1, 'B'));
  suppress('packages/web');
  expect(2, /no line for packages\/web\/eslint-suppressions\.json\. .*prCi\.baseFiles/, { env: train(base) });
});

test('train: a skipped entry or a missing copied file exits 2', (t) => {
  const { write, remove, train, expect, base } = listed(t);
  const env = train(base);
  remove(`.train-base/files/${LIST}`);
  expect(2, /cannot read \.train-base\/files\/eslint-suppressions\.json/, { env });
  for (const skipped of [MARKER, `old/${LIST}`]) {
    const lines = [MARKER, LIST, `old/${LIST}`].map((path) => `${path === skipped ? 'skipped' : 'present'}\t${path}`);
    write('.train-base/manifest.tsv', `${lines.join('\n')}\n`);
    expect(2, /the train skipped/, { env });
  }
});

test('train: a marker the manifest calls present but whose copy is missing exits 2', (t) => {
  const { remove, train, expect, base } = listed(t);
  const env = train(base);
  remove(`.train-base/files/${MARKER}`);
  expect(2, /cannot read \.train-base\/files\/\.shared-ui-adopted/, { env });
});

test('train: a withheld base exits 2 with the reason, and --base still asks git', (t) => {
  const { train, expect } = listed(t);
  const env = train([], { TRAIN_BASE_FILES_REASON: 'more than 200 files match' });
  expect(2, /prCi\.baseFiles.*: more than 200 files match/, { env });
  expect(0, /OK against [0-9a-f]{40};/, { env, args: ['--base', 'HEAD'] });
});

test('train: tier master compares nothing and says so', (t) => {
  const { train, expect } = listed(t);
  const env = train([], { TRAIN_TIER: 'master' });
  expect(0, /OK with no comparison on tier master; 1 raw element/, { env });
});

test('train: tier master still fails a list that names a deleted file', (t) => {
  const { remove, train, expect } = listed(t);
  remove('src/a.jsx');
  expect(1, /src\/a\.jsx: .*no longer exists/, { env: train([], { TRAIN_TIER: 'master' }) });
});

test('train: a PR check with nothing attached exits 2 and names the setting', (t) => {
  const { train, expect } = listed(t);
  expect(2, /attached no base files\. Set prCi\.baseFiles/, { env: train([]) });
});

test('train: the base tested alone passes and says that it did not compare', (t) => {
  const { train, expect } = listed(t);
  const env = train([]);
  delete env.TRAIN_TIP;
  expect(0, /no comparison: the train named no change/, { env });
});

test('train: a renamed listed file keeps its count', (t) => {
  const { remove, rename, suppress, train, expect, base } = listed(t, 2);
  rename('src/a.jsx', 'src/c.jsx');
  remove(LIST);
  suppress();
  expect(0, /2 raw element/, { env: train(base) });
});

test('train: a moved list carries its counts', (t) => {
  const { write, remove, suppress, snapshot, train, expect } = repo(t);
  write('packages/web/src/a.jsx', buttons(2));
  suppress('packages/web');
  const base = snapshot(MARKER, LIST, `packages/web/${LIST}`);
  remove(`packages/web/${LIST}`);
  suppress();
  expect(0, /2 raw element/, { env: train(base) });
});

test('train: a moved list cannot hide growth in a file that is still there', (t) => {
  const { write, remove, suppress, snapshot, train, expect } = repo(t);
  write('packages/web/src/a.jsx', buttons(1));
  write('packages/web/src/b.jsx', buttons(3, 'B'));
  suppress('packages/web');
  const base = snapshot(MARKER, LIST, `packages/web/${LIST}`);
  write('packages/web/src/a.jsx', buttons(3));
  write('packages/web/src/b.jsx', buttons(1, 'B'));
  remove(`packages/web/${LIST}`);
  suppress();
  expect(1, /a\.jsx: 3 .*, 1 at the base/, { env: train(base) });
});

test('train: a moved list does not let a cleaned file lend its count to a new one', (t) => {
  const { write, remove, suppress, snapshot, train, expect } = repo(t);
  write('packages/web/src/a.jsx', buttons(2));
  suppress('packages/web');
  const base = snapshot(MARKER, LIST, `packages/web/${LIST}`);
  write('packages/web/src/a.jsx', buttons(0));
  write('packages/web/src/c.jsx', buttons(2, 'C'));
  remove(`packages/web/${LIST}`);
  suppress();
  expect(1, /c\.jsx: 2 .*, 0 at the base/, { env: train(base) });
});

test('train: one base-file variable without the other exits 2', (t) => {
  const { train, expect, base } = listed(t);
  const env = train(base);
  for (const name of ['TRAIN_BASE_FILES_DIR', 'TRAIN_BASE_FILES_MANIFEST']) {
    const half = { ...env };
    delete half[name];
    expect(2, /only one of TRAIN_BASE_FILES_MANIFEST and TRAIN_BASE_FILES_DIR/, { env: half });
  }
});

test('train: a deleted file lends its count to only one new file', (t) => {
  const { write, remove, suppress, train, expect, base } = listed(t, 2);
  remove('src/a.jsx');
  remove(LIST);
  write('src/b.jsx', buttons(2, 'B'));
  write('src/c.jsx', buttons(2, 'C'));
  suppress();
  expect(1, /2 raw element\(s\) .*, 0 at the base/, { env: train(base) });
});

test('train: a deleted file does not cover a higher count', (t) => {
  const { write, remove, suppress, train, expect, base } = listed(t);
  remove('src/a.jsx');
  remove(LIST);
  write('src/b.jsx', buttons(2, 'B'));
  suppress();
  expect(1, /src\/b\.jsx: 2 .*, 0 at the base/, { env: train(base) });
});
