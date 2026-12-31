#!/usr/bin/env node
/**
 * Consumer-side release smoke test.
 *
 * Packs the package exactly as `npm publish` / a `github:` install would expose
 * it, installs the tarball into a throwaway project, and requires it the way a
 * consumer does. Catches the failure class that unit tests miss: a preset or
 * factory left out of `files`, a broken `main`, or a dependency that only
 * resolves inside the source tree.
 *
 * Modelled on db-backup's scripts/verify-pack.mjs (same no-build, CJS-with-
 * dual-export-map shape). Run locally with `npm run verify:pack`.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const repoRoot = process.cwd();
const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));

// The preset/factory surface consumers actually import (index.cjs's
// module.exports keys). A preset missing from `files` still requires fine
// from the source tree, so only a packed-tarball install catches it.
const EXPECTED = [
  'base',
  'maxLines',
  'astro',
  'react',
  'next',
  'node',
  'tests',
  'strict',
  'sharedUi',
  'layerBoundary',
  'exemptFilesFromRule',
];

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8', ...opts });
}

function sharedUiCycle(version) {
  run('npm', ['install', '--no-audit', '--no-fund', `eslint@${version}`], { cwd: scratch });
  const installed = run('npx', ['--no-install', 'eslint', '--version'], { cwd: scratch }).trim();
  if (installed !== `v${version}`) throw new Error(`wanted eslint ${version}, got ${installed}`);

  const project = join(scratch, `shared-ui-${version}`);
  mkdirSync(join(project, 'src', 'ui'), { recursive: true });
  const write = (path, text) => writeFileSync(join(project, path), text);
  const buttons = (count) => `export const A = () => <div>${'<button />'.repeat(count)}</div>;\n`;
  write(
    'eslint.config.mjs',
    `import { sharedUi } from '${pkg.name}';\nexport default sharedUi({ sharedDirs: ['src/ui/**'] });\n`,
  );
  write('src/ui/Button.jsx', buttons(1));

  const expectExit = (status, ...args) => {
    const result = spawnSync('npx', ['--no-install', 'eslint', '.', ...args], { cwd: project, encoding: 'utf8' });
    if (result.status !== status) {
      throw new Error(
        `eslint ${version} ${args.join(' ')}: exit ${result.status}, wanted ${status}\n${result.stdout}${result.stderr}`,
      );
    }
  };
  write('src/a.jsx', buttons(1));
  expectExit(1);
  expectExit(0, '--suppress-rule', 'shared-ui/no-raw-element');
  expectExit(0);
  write('src/a.jsx', buttons(2));
  expectExit(1);
  write('src/a.jsx', buttons(0));
  expectExit(2);
  expectExit(0, '--prune-suppressions');
  expectExit(0);
  write('src/a.jsx', `/* eslint-disable shared-ui/no-raw-element */\n${buttons(1)}`);
  expectExit(1);
  console.log(`[verify-pack] sharedUi suppression cycle OK on eslint ${version}`);

  ratchetRun(project, write, buttons, expectExit);
}

/** The installed bin on lists this ESLint wrote: one pass, one raised count, one hidden directive. */
function ratchetRun(project, write, buttons, expectExit) {
  // A hook's GIT_DIR would send these commits into the real repo.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  for (const role of ['AUTHOR', 'COMMITTER']) {
    env[`GIT_${role}_NAME`] = 'verify-pack';
    env[`GIT_${role}_EMAIL`] = 'verify-pack@example.invalid';
  }
  const git = (...args) => run('git', args, { cwd: project, env });
  const expectRatchet = (status) => {
    const result = spawnSync('npx', ['--no-install', 'shared-ui-ratchet', '--base', 'HEAD'], {
      cwd: project,
      env,
      encoding: 'utf8',
    });
    if (result.status !== status) {
      throw new Error(`shared-ui-ratchet: exit ${result.status}, wanted ${status}\n${result.stdout}${result.stderr}`);
    }
  };

  write('src/a.jsx', buttons(1));
  write('.shared-ui-adopted', 'adopted\n');
  git('init', '--quiet');
  git('add', '.');
  git('commit', '--quiet', '--no-verify', '--no-gpg-sign', '-m', 'adopt');
  expectRatchet(0);
  write('src/a.jsx', buttons(2));
  expectExit(0, '--suppress-rule', 'shared-ui/no-raw-element');
  expectRatchet(1);
  write('src/a.jsx', buttons(1));
  expectExit(0, '--suppress-rule', 'shared-ui/no-raw-element');
  write('src/b.js', 'export const b = 1; // eslint-disable-line shared-ui/exception\n');
  git('add', 'src/b.js');
  expectRatchet(1);
  console.log('[verify-pack] shared-ui-ratchet OK');
}

const scratch = mkdtempSync(join(tmpdir(), 'verify-pack-'));
let tarballPath;
let failed = false;
try {
  // 1. Pack the tarball the way a publish/github install would.
  const packJson = run('npm', ['pack', '--json'], { cwd: repoRoot });
  const tarball = JSON.parse(packJson)[0].filename;
  tarballPath = join(repoRoot, tarball);
  console.log(`[verify-pack] packed ${tarball}`);

  // 2. Install it into a throwaway consumer project.
  writeFileSync(
    join(scratch, 'package.json'),
    JSON.stringify({ name: 'verify-pack-consumer', version: '0.0.0', private: true }, null, 2),
  );
  console.log(`[verify-pack] installing tarball into ${scratch}`);
  run('npm', ['install', '--no-audit', '--no-fund', tarballPath], { cwd: scratch });

  // 3. Require it as a consumer would and assert every preset/factory resolves.
  //    (Peer-dep-only requires like eslint-plugin-react-hooks live INSIDE
  //    react()/astro(), not at module load, so this stays peer-dep-free.)
  const cjsSmoke = `
    const t = require('${pkg.name}');
    const expected = ${JSON.stringify(EXPECTED)};
    const missing = expected.filter((k) => typeof t[k] !== 'function');
    if (missing.length) { throw new Error('missing exports: ' + missing.join(', ')); }
    console.log('[verify-pack] exports OK: ' + expected.join(', '));
  `;
  run('node', ['-e', cjsSmoke], { cwd: scratch, stdio: 'inherit' });

  // 3b. Require it the way an ESM consumer does: `import { x } from pkg`. This
  //     exercises Node's cjs-module-lexer, which only detects named exports in
  //     identifier/shorthand form — a `key: obj.fn` export is invisible here
  //     even though CJS `require` sees it. Catches the ESM/CJS interop gap.
  const esmSmoke = `
    import * as ns from '${pkg.name}';
    const expected = ${JSON.stringify(EXPECTED)};
    const missing = expected.filter((k) => typeof ns[k] !== 'function');
    if (missing.length) { throw new Error('missing ESM named exports: ' + missing.join(', ')); }
    console.log('[verify-pack] ESM named exports OK');
  `;
  writeFileSync(join(scratch, 'esm-smoke.mjs'), esmSmoke);
  run('node', [join(scratch, 'esm-smoke.mjs')], { cwd: scratch, stdio: 'inherit' });

  // 4. sharedUi() with bulk suppressions, from the installed package, on both ESLint majors.
  for (const version of ['9.39.5', '10.10.0']) sharedUiCycle(version);

  console.log('[verify-pack] PASS');
} catch (err) {
  failed = true;
  console.error('[verify-pack] FAIL:', err.message);
} finally {
  rmSync(scratch, { recursive: true, force: true });
  if (tarballPath) rmSync(tarballPath, { force: true });
}

process.exit(failed ? 1 : 0);
