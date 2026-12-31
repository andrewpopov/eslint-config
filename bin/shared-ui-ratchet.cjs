#!/usr/bin/env node
'use strict';

/**
 * The growth check for `sharedUi()`: a listed count of raw elements may only fall.
 * See the README "Shared UI parts" section.
 *
 * Exit 0: nothing grew. Exit 1: something did. Exit 2: it could not compare.
 */
const { execFileSync } = require('node:child_process');
const { existsSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { readDirective } = require('../presets/sharedUi.cjs');

const MARKER = '.shared-ui-adopted';
const LIST_SUFFIX = 'eslint-suppressions.json';
const RULE_ELEMENT = 'shared-ui/no-raw-element';
const RULE_EXCEPTION = 'shared-ui/exception';
const SOURCES = ['js', 'cjs', 'mjs', 'jsx', 'ts', 'cts', 'mts', 'tsx'].map((extension) => `*.${extension}`);
const DEFAULT_BASES = ['origin/HEAD', 'origin/main', 'origin/master'];

function execGit(args, options) {
  return execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    ...options,
  });
}

/** `git` run at the repo root, deaf to the variables a hook sets to point git elsewhere. */
function repository() {
  const env = { ...process.env };
  for (const name of execGit(['rev-parse', '--local-env-vars']).split('\n')) delete env[name];
  const root = execGit(['rev-parse', '--show-toplevel'], { env }).replace(/\n$/, '');
  const git = (...args) => execGit(args, { env, cwd: root });
  return { root, git };
}

/** The exit status of a git command whose non-zero answer is not an error. */
function answer(git, ok, ...args) {
  try {
    return git(...args);
  } catch (error) {
    if (error.status === ok) return null;
    throw error;
  }
}

function baseCommit(git, asked) {
  const refs = asked ? [asked] : DEFAULT_BASES;
  const ref = refs.find((name) => answer(git, 1, 'rev-parse', '--verify', '--quiet', `${name}^{commit}`) !== null);
  if (!ref) throw new Error(`no base: ${refs.join(', ')} did not resolve. Fetch it, or pass --base <ref>.`);
  const commit = answer(git, 1, 'merge-base', 'HEAD', ref);
  if (commit === null) throw new Error(`no merge base of HEAD and ${ref}. Fetch more history, or pass --base <ref>.`);
  return commit.trim();
}

const zeroSeparated = (text) => text.split('\0').filter(Boolean);

function parseList(text, name) {
  try {
    return Object.entries(JSON.parse(text));
  } catch (error) {
    throw new Error(`${name} is not a suppressions list: ${error.message}`);
  }
}

/** `{ list, file, rules }` per entry; `file` is relative to the repo root. */
function entriesOf(list, text, name = list) {
  return parseList(text, name).map(([key, rules]) => ({
    list,
    file: path.posix.join(path.posix.dirname(list), key),
    rules,
  }));
}

function currentEntries({ root, git }) {
  return zeroSeparated(git('ls-files', '-z', '--cached', '--others', '--exclude-standard'))
    .filter((file) => file.endsWith(LIST_SUFFIX) && existsSync(path.join(root, file)))
    .flatMap((list) => entriesOf(list, readFileSync(path.join(root, list), 'utf8')));
}

/** New path to old path. */
function renamesSince(git, base) {
  const fields = zeroSeparated(git('diff', '-M', '-l0', '--diff-filter=R', '--name-status', '-z', base));
  const renames = new Map();
  for (let i = 0; i < fields.length; i += 3) renames.set(fields[i + 2], fields[i + 1]);
  return renames;
}

/** Entries whose count is above the one in the same list, for the same file, at the base. */
function grown(git, base, baseFiles, entries) {
  const renames = renamesSince(git, base);
  const before = new Map(
    baseFiles
      .filter((file) => file.endsWith(LIST_SUFFIX))
      .flatMap((list) => entriesOf(list, git('show', `${base}:${list}`), `${base}:${list}`))
      .map(({ list, file, rules }) => [JSON.stringify([list, file]), rules[RULE_ELEMENT]?.count ?? 0])
  );
  return entries.flatMap(({ list, file, rules }) => {
    const count = rules[RULE_ELEMENT]?.count ?? 0;
    const was = before.get(JSON.stringify([renames.get(list) ?? list, renames.get(file) ?? file])) ?? 0;
    return count > was ? [`${file}: ${count} raw element(s) in ${list}, ${was} at the base.`] : [];
  });
}

/** Tracked source files with a directive naming `shared-ui/exception`, which can hide its own lint report. */
function hidingDirectives({ root, git }) {
  const found = answer(git, 1, 'grep', '-z', '-l', '--no-color', '--fixed-strings', RULE_EXCEPTION, '--', ...SOURCES);
  if (found === null) return [];
  const { parser } = require('typescript-eslint');
  return zeroSeparated(found).flatMap((file) => {
    let comments;
    try {
      const filePath = path.join(root, file);
      ({ comments } = parser.parseForESLint(readFileSync(filePath, 'utf8'), {
        filePath,
        ecmaFeatures: { jsx: true },
      }).ast);
    } catch (error) {
      throw new Error(`cannot parse ${file}, which mentions ${RULE_EXCEPTION}: ${error.message}`);
    }
    return comments
      .filter((comment) => readDirective(comment)?.rules.includes(RULE_EXCEPTION))
      .map((comment) => `${file}:${comment.loc.start.line}: a directive names ${RULE_EXCEPTION}. Remove it.`);
  });
}

function check() {
  const { values } = parseArgs({ options: { base: { type: 'string' } } });
  const repo = repository();
  const { root, git } = repo;
  if (!existsSync(path.join(root, MARKER))) {
    throw new Error(`${MARKER} is missing from the repo root. Adopting the check adds it; never delete it.`);
  }
  const base = baseCommit(git, values.base);
  const baseFiles = zeroSeparated(git('ls-tree', '-r', '-z', '--name-only', base));
  const adopted = baseFiles.includes(MARKER);
  const entries = currentEntries(repo);

  const failures = hidingDirectives(repo);
  for (const { list, file, rules } of entries) {
    if (rules[RULE_EXCEPTION]) failures.push(`${file}: ${list} lists ${RULE_EXCEPTION}, which is never suppressed.`);
    if (rules[RULE_ELEMENT] && !existsSync(path.join(root, file))) {
      failures.push(`${file}: ${list} lists a file that no longer exists. Run eslint --prune-suppressions.`);
    }
  }
  if (adopted) failures.push(...grown(git, base, baseFiles, entries));

  if (failures.length) {
    process.stderr.write(`shared-ui-ratchet: failed against ${base}\n${failures.join('\n')}\n`);
    return 1;
  }
  const total = entries.reduce((sum, { rules }) => sum + (rules[RULE_ELEMENT]?.count ?? 0), 0);
  const note = adopted ? '' : ' (first adoption, counts accepted)';
  process.stdout.write(`shared-ui-ratchet: OK against ${base}${note}; ${total} raw element(s) listed.\n`);
  return 0;
}

try {
  process.exitCode = check();
} catch (error) {
  process.stderr.write(`shared-ui-ratchet: ${error.stderr?.trim() || error.message}\n`);
  process.exitCode = 2;
}
