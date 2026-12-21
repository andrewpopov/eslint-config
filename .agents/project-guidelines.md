# eslint-config project guidelines

`@andrewpopov/eslint-config`: composable ESLint flat-config presets shared across personal projects. A CommonJS package (`index.cjs`, `presets/`, `factories/`), importable from ESM by named import. No build step and no `dist/`. Behaviour and exports: the README `## API`. Fleet-wide boundaries: `packages-meta`.

## Commands and gates

Run each through `lane run --repo eslint-config --lane <lane> -- <cmd>` (`~/proj/CLAUDE.md`, *Tests and lanes*).

| Command | What it does |
|---|---|
| `npm test` | `node --test` over `test/*.test.mjs` (smoke, preset errors, react hooks rules) |
| `npm run lint` | `eslint .` with this repo's own `eslint.config.mjs` |
| `npm run verify:pack` | `scripts/verify-pack.mjs`: packs the tarball and checks the exports |
| `npm run verify` | test, lint, verify:pack, in that order |
| `npm run release:check` / `release:hygiene` | release-kit gates (see `RELEASING.md`) |

`.githooks/pre-push` (enabled by `npm run hooks`) runs `npm install --prefer-offline`, then `npm run verify`. `.github/workflows/ci.yml` runs test and lint, and `release:hygiene` on pull requests.

## Architecture rules

- Every exported preset or factory is a function returning a flat-config array, composable by spread-and-append. No global state or side effects at import time.
- `index.cjs` is the only entry point and lists every export; `test/smoke.test.mjs` "CJS require: index.cjs exposes all named exports" and "ESM import: index.cjs exposes all named exports" check the list.
- `eslint-plugin-astro`, `eslint-config-next` and the React plugins are resolved lazily from the consumer's `process.cwd()`, never required at import time, and a missing one throws a clear `@andrewpopov/eslint-config: ...` error.
- A caller's explicit option is honoured or throws; never silently swapped for a different config.
- `base()` takes its file-size cap from `maxLines()`; do not duplicate the limit.
- This repo lints itself with its own presets (`eslint.config.mjs`): a preset change that breaks that is a signal, not an obstacle.

## Conventions

- A user-visible change adds a fragment under `.changes/unreleased/` (`RELEASING.md`).
- Every export is a compatibility commitment. Code standards: `agent_brain/knowledge/shared-package-standards.md`.

## Pointers

- `README.md` `## API`: every export, option and error.
- `packages-meta`: fleet architecture and composition rules.
