import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { ESLint } from 'eslint';

import { base, sharedUi } from '../index.cjs';

const require = createRequire(import.meta.url);
const SHARED = ['src/ui/**'];
const RAW = 'shared-ui/no-raw-element';
const EXCEPTION = 'shared-ui/exception';
const ONE_BUTTON = 'export const A = () => <button />;\n';

async function lint(code, { config = sharedUi({ sharedDirs: SHARED }), filePath = 'src/a.jsx' } = {}) {
  const eslint = new ESLint({ overrideConfigFile: true, overrideConfig: config });
  const messages = (await eslint.lintText(code, { filePath })).flatMap((result) => result.messages);
  assert.deepEqual(messages.filter((m) => m.fatal), [], `${filePath} must parse`);
  return messages.filter((m) => m.ruleId?.startsWith('shared-ui/'));
}

const lines = (messages) => messages.map((m) => m.line);
const shown = (messages) => messages.map((m) => [m.line, m.message.match(/^Raw (<[^>]+>)/)?.[1]]);

/** A temp project linted by the real CLI, which is what applies a suppressions file. */
function project(t) {
  const dir = mkdtempSync(join(tmpdir(), 'shared-ui-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const write = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const preset = JSON.stringify(require.resolve('../presets/sharedUi.cjs'));
  write('eslint.config.cjs', `module.exports = require(${preset})({ sharedDirs: ['src/ui/**'] });\n`);
  const bin = join(dirname(require.resolve('eslint/package.json')), 'bin/eslint.js');
  const eslint = (...args) => spawnSync(process.execPath, [bin, '.', ...args], { cwd: dir, encoding: 'utf8' });
  return { write, eslint };
}

test('refuses each raw web element and role outside the shared folder', async () => {
  const code = `export const A = () => (
  <div>
    <button />
    <input />
    <select />
    <textarea />
    <table />
    <dialog />
    <span role="button" />
    <div role="dialog" />
    <div role={'alertdialog'} />
    <div role={\`button\`} />
    <span role=" button " />
  </div>
);
`;
  const messages = await lint(code);
  assert.ok(messages.every((m) => m.ruleId === RAW && m.severity === 2));
  assert.deepEqual(shown(messages), [
    [3, '<button>'],
    [4, '<input>'],
    [5, '<select>'],
    [6, '<textarea>'],
    [7, '<table>'],
    [8, '<dialog>'],
    [9, '<span role="button">'],
    [10, '<div role="dialog">'],
    [11, '<div role="alertdialog">'],
    [12, '<div role="button">'],
    [13, '<span role="button">'],
  ]);
  const tsx = 'const n: number = 1;\nexport const A = () => <button>{n}</button>;\n';
  const config = [...base(), ...sharedUi({ sharedDirs: SHARED, parts: { button: 'Button from src/ui' } })];
  const [message, ...rest] = await lint(tsx, { config, filePath: 'src/a.tsx' });
  assert.equal(rest.length, 0);
  assert.equal(message.message, 'Raw <button> outside the shared folder. Use Button from src/ui.');
});

test('the shared folder and test files are exempt, a look-alike folder is not', async () => {
  for (const filePath of ['src/ui/a.jsx', 'src/a.test.jsx', 'src/a.stories.jsx']) {
    assert.deepEqual(await lint(ONE_BUTTON, { filePath }), [], filePath);
  }
  for (const filePath of ['src/uikit/a.jsx', 'src/ui-old/a.jsx']) {
    assert.equal((await lint(ONE_BUTTON, { filePath })).length, 1, filePath);
  }
  const strictTests = sharedUi({ sharedDirs: SHARED, exemptTests: false });
  assert.equal((await lint(ONE_BUTTON, { config: strictTests, filePath: 'src/a.test.jsx' })).length, 1);
});

test('exemptions do not widen the lint or switch off another call', async () => {
  for (const filePath of ['src/a.test.ts', 'src/a.stories.mdx']) {
    await lint('const n: number = 1;\n', { filePath });
  }
  assert.equal((await lint(ONE_BUTTON, { config: sharedUi({ sharedDirs: SHARED, testGlobs: [] }) })).length, 1);
  const config = [
    ...sharedUi({ sharedDirs: ['a/kit/**'], files: ['a/**/*.jsx'] }),
    ...sharedUi({ sharedDirs: ['a/ui/**'], files: ['b/**/*.jsx'] }),
  ];
  assert.equal((await lint(ONE_BUTTON, { config, filePath: 'a/ui/c.jsx' })).length, 1);
});

test('only listed input types pass; dynamic, spread and missing types are refused', async () => {
  const code = `export const A = ({ t, p }) => (
  <form>
    <input type="file" />
    <input type={'hidden'} />
    <input type="FILE" {...p} />
    <input type={t} />
    <input {...p} />
    <input />
    <input type="checkbox" />
  </form>
);
`;
  assert.deepEqual(lines(await lint(code)), [6, 7, 8, 9]);
  for (const type of ['" hidden "', "{' file '}", '{` hidden `}']) {
    assert.equal((await lint(`export const A = () => <input type=${type} />;\n`)).length, 1, type);
  }
  const config = sharedUi({ sharedDirs: SHARED, allowInputTypes: ['Checkbox'] });
  assert.deepEqual(lines(await lint(code, { config })), [3, 4, 5, 6, 7, 8]);
});

test('AdminField from admin-kit allows field controls; one from another package does not', async () => {
  const body = `export const A = () => (
  <Field>
    <label><input /></label>
    <select />
    <textarea />
    <button />
  </Field>
);
`;
  const kit = "import { AdminField as Field } from '@andrewpopov/admin-kit/react';\n";
  assert.deepEqual(lines(await lint(kit + body)), [7]);
  const other = "import { AdminField as Field } from './AdminField';\n";
  assert.deepEqual(lines(await lint(other + body)), [4, 5, 6, 7]);
});

test('native parts match by react-native import, alias and namespace; an own Modal passes', async () => {
  const code = `import { TextInput, Modal as RNModal } from 'react-native';
import * as RN from 'react-native';
import { TouchableOpacity as Touch } from 'react-native-gesture-handler';
import { Modal } from './Modal';
export const A = () => (
  <RN.View>
    <TextInput />
    <RNModal />
    <RN.TextInput />
    <Touch />
    <Modal />
  </RN.View>
);
`;
  const config = sharedUi({ sharedDirs: SHARED, elements: sharedUi.NATIVE_ELEMENTS });
  assert.deepEqual(shown(await lint(code, { config })), [
    [7, '<TextInput>'],
    [8, '<Modal>'],
    [9, '<TextInput>'],
    [10, '<TouchableOpacity>'],
  ]);
});

test('raw-ok needs a reason, and a previous element trailing marker does not cover the next', async () => {
  const passes = `export const A = () => (
  <div>
    <button /* raw-ok: inside the tag */ />
    <button
      // raw-ok: inside a long tag
    />
    <button /> {/* raw-ok: on the first line */}
    {/* raw-ok: on the line above */}
    <button />
    {/*
      raw-ok: a long comment above
    */}
    <button />
  </div>
);
export const B = () => {
  // raw-ok: a line comment above
  return <button />;
};
`;
  assert.deepEqual(await lint(passes), []);
  const trailing = `export const A = () => (
  <div>
    <button /> {/* raw-ok: only this one */}
    <button />
    {/* raw-ok: too far away */}

    <button />
  </div>
);
`;
  assert.deepEqual(lines(await lint(trailing)), [4, 7]);
  for (const bare of ['raw-ok', 'raw-ok:', 'raw-ok:   ']) {
    const code = `export const A = () => (\n  <div>\n    {/* ${bare} */}\n    <button />\n  </div>\n);\n`;
    const found = (await lint(code)).map((m) => [m.ruleId, m.line]);
    assert.deepEqual(found, [[EXCEPTION, 3], [RAW, 4]], bare);
  }
});

test('CLI: a bare raw-ok added to an already listed button fails lint', (t) => {
  const { write, eslint } = project(t);
  write('src/a.jsx', ONE_BUTTON);
  assert.equal(eslint('--suppress-rule', RAW).status, 0);
  assert.equal(eslint().status, 0);
  write('src/a.jsx', `// raw-ok\n${ONE_BUTTON}`);
  const run = eslint();
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /raw-ok needs a reason/);
});

test('directive comments naming a rule fail; the same words in a string pass', async () => {
  const directives = [
    `/* eslint-disable\n   ${RAW} */`,
    `foo(); // eslint-disable-line ${RAW}`,
    `// eslint-disable-next-line no-console, ${RAW}`,
    `/* eslint ${RAW}: off */`,
    `/* eslint-disable ${RAW}, ${EXCEPTION} */`,
    `/* eslint-disable ${RAW} --- with a reason */`,
    `/* eslint no-alert: 0 ${RAW}: 0 */`,
    `/* eslint ${RAW}: [2, {}] */`,
  ];
  for (const directive of directives) {
    const found = (await lint(`const a = 1;\n${directive}\n${ONE_BUTTON}`)).filter((m) => m.ruleId === EXCEPTION);
    assert.deepEqual(found.map((m) => [m.line, m.column]), [[1, 1]], directive);
    assert.match(found[0].message, /on line 2 names/);
  }
  const harmless = [
    `const s = '/* eslint-disable ${RAW} */';`,
    `// eslint-disable-next-line no-console -- not ${RAW}`,
    `// eslint-disable ${RAW}`,
  ];
  assert.deepEqual(await lint(`const a = 1;\n${harmless.join('\n')}\n`), []);
  assert.deepEqual(sharedUi.readDirective({ type: 'Line', value: ` eslint-disable-line ${EXCEPTION}` }), {
    label: 'eslint-disable-line',
    rules: [EXCEPTION],
  });
});

test("a consumer's no-restricted-syntax and no-restricted-imports still report before or after sharedUi", async () => {
  const own = {
    files: ['**/*.jsx'],
    rules: {
      'no-restricted-syntax': ['error', 'DebuggerStatement'],
      'no-restricted-imports': ['error', 'left-pad'],
    },
  };
  const ui = sharedUi({ sharedDirs: SHARED });
  for (const block of ui) {
    assert.equal(block.rules?.['no-restricted-syntax'], undefined);
    assert.equal(block.rules?.['no-restricted-imports'], undefined);
  }
  for (const config of [[own, ...ui], [...ui, own]]) {
    const eslint = new ESLint({ overrideConfigFile: true, overrideConfig: config });
    const [result] = await eslint.lintText("import 'left-pad';\ndebugger;\n", { filePath: 'src/a.jsx' });
    assert.deepEqual(result.messages.map((m) => m.ruleId), ['no-restricted-imports', 'no-restricted-syntax']);
  }
});

test('missing sharedDirs, an unknown element and empty lists throw by name', () => {
  assert.throws(() => sharedUi(), /sharedUi\(\) needs `sharedDirs`/);
  assert.throws(() => sharedUi({ sharedDirs: [] }), /sharedDirs/);
  assert.throws(() => sharedUi({ sharedDirs: SHARED, files: [] }), /empty `files`/);
  assert.throws(() => sharedUi({ sharedDirs: SHARED, elements: [] }), /empty `elements`/);
  assert.throws(() => sharedUi({ sharedDirs: SHARED, elements: ['buton'] }), /buton/);
  assert.throws(() => sharedUi({ sharedDirs: SHARED, parts: { Buton: 'x' } }), /Buton/);
});

test('two calls on the same files compose, and the later options win', async () => {
  const config = [
    ...sharedUi({ sharedDirs: SHARED }),
    ...sharedUi({ sharedDirs: SHARED, elements: sharedUi.NATIVE_ELEMENTS }),
  ];
  const code = "import { TextInput } from 'react-native';\nexport const A = () => <TextInput><button /></TextInput>;\n";
  assert.deepEqual(shown(await lint(code, { config })), [[2, '<TextInput>']]);
});

test('CLI, bulk suppressions: old cases pass, one more fails, one fewer exits 2 until pruned', (t) => {
  const { write, eslint } = project(t);
  const buttons = (count) => `export const A = () => <div>${'<button />'.repeat(count)}</div>;\n`;
  const status = (...args) => eslint(...args).status;
  write('src/a.jsx', buttons(2));
  assert.equal(status('--suppress-rule', RAW), 0);
  assert.equal(status(), 0);
  write('src/a.jsx', buttons(3));
  assert.equal(status(), 1);
  write('src/a.jsx', buttons(1));
  assert.equal(status(), 2);
  assert.equal(status('--prune-suppressions'), 0);
  assert.equal(status(), 0);
});
