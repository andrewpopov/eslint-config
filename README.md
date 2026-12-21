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
