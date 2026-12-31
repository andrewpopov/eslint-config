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
- **Exceptions:** a `raw-ok: <reason>` comment inside the opening tag, on the element's first line, or on its own line directly above. Without a reason it fails, and so does a disable or inline-config comment that names either rule. Both report as `shared-ui/exception`; never list that rule as suppressed.

### Old cases

This needs an ESLint with bulk suppressions (`--suppress-rule`).

- **Adopt:** run `eslint . --suppress-rule shared-ui/no-raw-element` from the directory your lint script runs in. Adopt every surface of a repo in one change.
- **Pay down:** after you remove a case, run `eslint . --prune-suppressions`. Never use `--pass-on-unpruned-suppressions`.
- **One call per set of files:** a later call on the same files replaces the earlier options. For web and native together, pass both lists in one `elements`.
- **Paths:** `files` and `sharedDirs` resolve from the config file's directory.

### What it does not catch

- A bare `/* eslint-disable */`, or `/* eslint shared-ui/exception: off */`.
- A directive naming both rules on line 1. Plain lint misses it, both as `eslint-disable-line` anywhere on that line and as a block `eslint-disable` at the very first character of the file.
- A styled `div` with `onClick`, and hand-made cards, tabs, empty states or toasts.
- Canvas and game scenes, HTML in template strings, and `createElement` calls.
- A wrapper made with `createAnimatedComponent` or obtained by `require`.
- A local component named like a tag.
- A `type` or `role` that a spread sets or overrides, or a `role` that is computed.
- Swapping one raw element for another in the same file, because suppression counts are per file.
