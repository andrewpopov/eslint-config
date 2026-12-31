# @andrewpopov/eslint-config

Composable ESLint flat-config presets shared across personal projects (savoro, rouge, bewks,
smarthome). CJS package, but importable from ESM consumers via named imports.

## Install

```bash
npm install --save-dev github:andrewpopov/eslint-config#v0.4.1
```

## API

One entry point: `@andrewpopov/eslint-config` (`index.cjs`). Every export is a function returning a flat-config array; spread and append.

- `base(opts?)`: ignores (`dist`, `node_modules`, `build`, `coverage`, `.git`, `public`, `**/*.d.ts`, plus `ignores`), `reportUnusedDisableDirectives: 'error'`, `typescript-eslint` recommended and stylistic, shared conventions (unused vars warn with `_` ignore pattern, `no-explicit-any`, non-null assertion warn, etc) and `maxLines()`. Options: `anySeverity` (`'error'`), `ignores` (`[]`), `files` (`['**/*.{ts,tsx}']`), `exemptTests`, `testGlobs` (both forwarded to `maxLines`).
- `maxLines(opts?)`: `max-lines` at `max` (default `500`, blank lines and comments skipped) on `files` (`['**/*.{ts,tsx}']`), switched off for test files. Options: `max`, `files`, `exemptTests` (`true`), `testGlobs` (`maxLines.DEFAULT_TEST_GLOBS`: `*.test.*`, `*.spec.*`, `__tests__/**`, `__mocks__/**`, `tests/**`, `e2e/**`). Also exposes `maxLines.DEFAULT_TEST_GLOBS`. See max-lines and test files below.
- `react(opts?)`: `eslint-plugin-react-hooks` and `eslint-plugin-react-refresh`, resolved from the consumer's cwd. Pins `react-hooks/rules-of-hooks` and `react-hooks/exhaustive-deps` to `error`, and `react-refresh/only-export-components` to `warn` (`allowConstantExport: true`). Options: `allowExportNames` (`[]`), `files` (`['**/*.{ts,tsx}']`), `compilerRules` (`false`): `true` spreads the plugin's full `recommended` set first (the classic pair still wins); a no-op on hooks `@5`. Throws `@andrewpopov/eslint-config: react() preset requires eslint-plugin-react-hooks and eslint-plugin-react-refresh to be installed` when either is missing.
- `next()`: `eslint-config-next/core-web-vitals`, resolved from the consumer's cwd; uses its native flat array, or bridges a legacy shape through `FlatCompat`. Throws `@andrewpopov/eslint-config: next() preset requires eslint-config-next to be installed`. Not a dependency of this kit.
- `astro(opts?)`: `eslint-plugin-astro`'s flat recommended config, resolved from the consumer's cwd. Option `recommended` (default `'flat/recommended'`, falling back to the plugin's `recommended` only when the option is omitted). Throws `@andrewpopov/eslint-config: astro() preset requires eslint-plugin-astro (and astro-eslint-parser) to be installed`, or `... has no "<key>" config (available: ...)` for an explicit unknown key.
- `node(opts?)`: Node globals; for `toolingGlobs` (`['**/scripts/**', '**/deploy/**']`) turns off `@typescript-eslint/no-require-imports` and `no-console`. `toolingGlobs: []` emits no carve-out block.
- `tests(opts?)`: in `files` (`*.test.{ts,tsx}`, `*.spec.{ts,tsx}`, `__tests__/**/*.{ts,tsx}`) turns off `@typescript-eslint/no-explicit-any` and `react-refresh/only-export-components`.
- `strict()`: extra style rules (`curly`, `eqeqeq`, `no-else-return`, `no-implicit-coercion`, `no-lonely-if`, `no-param-reassign`, `no-return-assign`, `no-unneeded-ternary`, `no-useless-return`, `object-shorthand`, `prefer-template`, `no-nested-ternary`, `@typescript-eslint/no-shadow`, `max-depth` 4, `max-params` 8). Registers the `@typescript-eslint` plugin itself.
- `sharedUi({ sharedDirs, ... })`: `shared-ui/no-raw-element` and `shared-ui/exception` as `error` on `files` (`['**/*.{tsx,jsx}']`), outside `sharedDirs`. Options: `sharedDirs` (required), `files`, `elements` (`sharedUi.WEB_ELEMENTS`; also `sharedUi.NATIVE_ELEMENTS`), `parts` (`{}`, element to the component the message names), `allowInputTypes` (`['hidden', 'file']`), `exemptTests` (`true`), `testGlobs` (`maxLines.DEFAULT_TEST_GLOBS` plus `**/*.stories.*`). Throws `@andrewpopov/eslint-config: sharedUi() ...` when `sharedDirs` is missing or empty, `files` or `elements` is empty, or a name in `elements` or `parts` is unknown. See Shared UI parts below.
- `shared-ui-ratchet [--base <ref>]` (a bin, not an export): fails when the raw elements listed for `sharedUi()` grow. Exit `0` nothing grew, `1` something did, `2` it could not compare. See The growth check below.
- `layerBoundary({ files, patterns, message })`: `no-restricted-imports` as `error` for `patterns` in `files`.
- `exemptFilesFromRule(rule, files)`: turns `rule` off for `files`.

## Usage

### Monorepo (e.g. savoro): base + react + node + tests + layerBoundary

```js
// eslint.config.mjs
import { base, react, node, tests, layerBoundary } from '@andrewpopov/eslint-config';

export default [
  ...base(),
  ...react(),
  ...node({ toolingGlobs: ['**/scripts/**'] }),
  ...tests(),
  ...layerBoundary({
    files: ['packages/web-app/**/*.{ts,tsx}'],
    patterns: ['@savoro/api/*'],
    message: 'web-app must not import API internals directly.',
  }),
];
```

### Single-package Node repo

```js
// eslint.config.cjs
const { base, node } = require('@andrewpopov/eslint-config');

module.exports = [...base(), ...node()];
```

## Development

```bash
npm install
npm test   # node --test — verifies every preset loads under both require() and import
npm run lint
```

Run `npm run hooks` once after cloning to enable the pre-push gate.

## max-lines and test files

`maxLines()` (and `base()`, which composes it) waives the size cap for test files by default — `*.test.*`, `*.spec.*`, `__tests__/**`, `__mocks__/**`, `tests/**`, `e2e/**`. Long test suites are usually long-and-cohesive rather than god-modules. Pass `exemptTests: false` to hold tests to the cap, or `testGlobs: [...]` to waive a different set (e.g. capping test helpers while waiving the rest).

## Shared UI parts

`sharedUi()` refuses hand-made buttons, fields, tables and dialogs written outside the shared UI folder.

```js
// eslint.config.mjs
import { base, sharedUi } from '@andrewpopov/eslint-config';

export default [
  ...base(), // brings the TypeScript parser, which .tsx files need
  ...sharedUi({ sharedDirs: ['src/components/ui/**'], parts: { button: '<Button> from components/ui' } }),
];
```

- **Web:** the tags in `elements`, plus `role="button"`, `role="dialog"` and `role="alertdialog"` on other tags. An `input` passes when its literal `type` is in `allowInputTypes`. `input`, `select` and `textarea` pass inside `AdminField` from `@andrewpopov/admin-kit`.
- **React Native:** `elements: sharedUi.NATIVE_ELEMENTS` matches what is imported from `react-native` or `react-native-gesture-handler`, so your own `Modal` passes.
- **Exceptions:** a `raw-ok: <reason>` comment inside the opening tag, on the element's first line, or on its own line directly above. Without a reason it fails, and so does a disable or inline-config comment that names either rule. Both report as `shared-ui/exception`; never list that rule as suppressed. A directive can hide that report from plain lint, so run the gate line below.

### Old cases

This needs an ESLint with bulk suppressions (`--suppress-rule`).

- **Adopt:** run `eslint . --suppress-rule shared-ui/no-raw-element` from the directory your lint script runs in, and add a `.shared-ui-adopted` file (one line of text) at the repo root. Adopt every surface of a repo in one change.
- **Pay down:** after you remove a case, run `eslint . --prune-suppressions`. Never use `--pass-on-unpruned-suppressions`.
- **One call per set of files:** a later call on the same files replaces the earlier options. For web and native together, pass both lists in one `elements`.
- **Paths:** `files` and `sharedDirs` resolve from the config file's directory.

### The growth check

`--suppress-rule` will raise a count without complaint, so lint alone does not stop the list growing. Make your PR gate run:

```bash
eslint . && shared-ui-ratchet
```

`shared-ui-ratchet` compares every `*eslint-suppressions.json` in the repo with the same list at the merge base of `HEAD` and `--base` (default: the first of `origin/HEAD`, `origin/main`, `origin/master` that resolves). It runs the same from the root or a workspace folder. It fails when:

- a file's `shared-ui/no-raw-element` count is higher than in the same list at the base, or the entry is new. Renamed files and lists keep their counts;
- a list names a deleted file, or lists `shared-ui/exception`;
- a directive in a tracked source file names `shared-ui/exception`. Plain lint misses some of these, for example one naming both rules on line 1.

Things to know:

- **Commit the lists.** A git-ignored list is not checked.
- **Stacked changes:** the default base is the shared branch. To check one change on top of another that is not merged yet, pass `--base <the previous tip>`; otherwise a count the first change lowered can come back up.
- **Marker:** a base without `.shared-ui-adopted` is a first adoption, and its counts are accepted. A missing marker in your checkout is an error, so deleting it fails.
- **History:** with git, the gate needs history back to the merge base, and exits `2` without it. In the merge train it reads the attached base files instead (below). On the default branch itself it compares nothing new.
- **Splitting a file** that holds old cases counts as new entries. Convert them or mark them with `raw-ok`. The same goes for widening `elements` or `files` after adoption.
- **A moved list or file** is matched by git's rename detection. Stage the move, and do not rewrite it heavily in the same change. The train matches moves differently (below).

#### In the merge train

The train's runner has one commit and no history. Run the check in the PR gate and name the base files in `.train.json`:

```json
{ "prCi": { "baseFiles": [".shared-ui-adopted", "eslint-suppressions.json"] } }
```

Add each workspace list by its exact path, such as `packages/web/eslint-suppressions.json`. Don't use globs. Before you move a list, merge a first PR that adds its new path beside the old one.

| The run | What happens |
|---|---|
| `--base` given | Compares with git |
| PR check with base files | Compares with the copies under `.train-base/` |
| Base files refused, incomplete or not configured on a PR check | Exit `2`, saying what to fix |
| The train naming no change (`pr` tier, no `TRAIN_TIP`), as when it tests the base alone | No comparison, and it says so |
| `master` and release tiers | No comparison, and it says so. A list that names a deleted file still fails |
| Outside the train | Compares with git |

This covers a train in `master-only` mode, where each pull request has its own check. In queue mode a batch run names no change, so it is not compared.

Without history, a listed file that is gone can give its count to one new file, if that count is at least as high. A run with history refuses that, unless git sees the two files as a rename.

### What it does not catch

- A bare `/* eslint-disable */`, which names no rule.
- Plain lint alone also misses `/* eslint shared-ui/exception: off */` and a directive naming both rules on line 1 (`eslint-disable-line`, or a block `eslint-disable` at the very first character of the file). `shared-ui-ratchet` catches both.
- A styled `div` with `onClick`, and hand-made cards, tabs, empty states or toasts.
- Canvas and game scenes, HTML in template strings, and `createElement` calls.
- A wrapper made with `createAnimatedComponent` or obtained by `require`.
- A local component named like a tag.
- A `type` or `role` that a spread sets or overrides, or a `role` that is computed.
- Swapping one raw element for another in the same file, because suppression counts are per file.
