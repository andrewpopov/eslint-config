#!/usr/bin/env node
'use strict';

/**
 * The growth check for `sharedUi()`: a listed count of raw elements may only fall.
 * See the README "Shared UI parts" section.
 *
 * The base is read from git, or from the copies the merge train attaches where there is no history.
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
/** Where merge-train writes the base copies; never part of the checkout. */
const TRAIN_BASE_ROOT = '.train-base/';
const TRAIN_SETTING = 'prCi.baseFiles in .train.json';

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
const outsideTrainBase = (file) => !file.startsWith(TRAIN_BASE_ROOT);
const keyOf = (list, file) => JSON.stringify([list, file]);
const rawCount = ({ rules }) => rules[RULE_ELEMENT]?.count ?? 0;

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

/** Every file of the checkout by git's exact spelling, which a case-insensitive disk does not check. */
function checkoutFiles({ root, git }) {
  return zeroSeparated(git('ls-files', '-z', '--cached', '--others', '--exclude-standard')).filter(
    (file) => outsideTrainBase(file) && existsSync(path.join(root, file))
  );
}

/** New path to old path. */
function renamesSince(git, base) {
  const fields = zeroSeparated(git('diff', '-M', '-l0', '--diff-filter=R', '--name-status', '-z', base));
  const renames = new Map();
  for (let i = 0; i < fields.length; i += 3) renames.set(fields[i + 2], fields[i + 1]);
  return renames;
}

/** Entries whose count is above the one they are matched with at the base. */
function grown({ entriesAtBase, baseKeyOf }, entries) {
  const before = new Map(entriesAtBase.map((entry) => [keyOf(entry.list, entry.file), rawCount(entry)]));
  return entries.flatMap((entry) => {
    const count = rawCount(entry);
    const was = before.get(baseKeyOf(entry)) ?? 0;
    return count > was ? [`${entry.file}: ${count} raw element(s) in ${entry.list}, ${was} at the base.`] : [];
  });
}

/** First match wins. */
function baseSource(asked) {
  const {
    TRAIN_BASE_FILES_MANIFEST: manifest,
    TRAIN_BASE_FILES_DIR: dir,
    TRAIN_BASE_FILES_REASON: reason,
    TRAIN_TIER: tier,
    TRAIN_TIP: tip,
  } = process.env;
  if (asked !== undefined) return { from: 'git' };
  if (manifest || dir) {
    if (!manifest || !dir) {
      throw new Error(
        `only one of TRAIN_BASE_FILES_MANIFEST and TRAIN_BASE_FILES_DIR is set. The train sets both from ${TRAIN_SETTING}.`
      );
    }
    return { from: 'train', manifest, dir };
  }
  if (reason) throw new Error(`the train could not attach the files of ${TRAIN_SETTING}: ${reason}`);
  if (!tier) return { from: 'git' };
  if (tier !== 'pr') return { from: 'nothing', why: `no comparison on tier ${tier}` };
  if (!tip) return { from: 'nothing', why: 'no comparison: the train named no change, as when it tests the base alone' };
  throw new Error(`the train attached no base files. Set ${TRAIN_SETTING} to ["${MARKER}", "${LIST_SUFFIX}"].`);
}

function gitBase({ git }, asked) {
  const commit = baseCommit(git, asked);
  const files = zeroSeparated(git('ls-tree', '-r', '-z', '--name-only', commit));
  return {
    label: `against ${commit}`,
    adopted: files.includes(MARKER),
    load() {
      const renames = renamesSince(git, commit);
      return {
        entriesAtBase: files
          .filter((file) => file.endsWith(LIST_SUFFIX))
          .flatMap((list) => entriesOf(list, git('show', `${commit}:${list}`), `${commit}:${list}`)),
        baseKeyOf: ({ list, file }) => keyOf(renames.get(list) ?? list, renames.get(file) ?? file),
      };
    },
  };
}

/**
 * Without history there is no rename detection. An entry with no match at the base is matched with the same file
 * in a list that is gone, whatever its count; failing that, it may take the count of one file that is gone.
 * Each base entry is taken once.
 */
function movedKeys(files, entriesAtBase, entries) {
  const present = new Set(files);
  const gone = (file) => !present.has(file);
  const known = new Set(entriesAtBase.map(({ list, file }) => keyOf(list, file)));
  const free = entriesAtBase.filter(({ list, file }) => gone(file) || gone(list));
  const taken = new Map();
  const unmatched = entries
    .filter((entry) => rawCount(entry) > 0 && !known.has(keyOf(entry.list, entry.file)))
    .sort((a, b) => rawCount(b) - rawCount(a));
  const take = (entry, fits) => {
    const at = free.findIndex(fits);
    if (at === -1) return false;
    const [was] = free.splice(at, 1);
    taken.set(keyOf(entry.list, entry.file), keyOf(was.list, was.file));
    return true;
  };
  unmatched
    .filter((entry) => !take(entry, (was) => was.file === entry.file))
    .forEach((entry) => take(entry, (was) => gone(was.file) && rawCount(was) >= rawCount(entry)));
  return ({ list, file }) => taken.get(keyOf(list, file)) ?? keyOf(list, file);
}

/** The base as merge-train attached it: `state<TAB>path` lines, and the bytes of each `present` path under `dir`. */
function trainBase({ root }, { manifest, dir }, files, lists) {
  const read = (file) => {
    try {
      return readFileSync(path.join(root, file), 'utf8');
    } catch (error) {
      throw new Error(`cannot read ${file}, which the train should have attached: ${error.message}`);
    }
  };
  const states = new Map(
    read(manifest)
      .split('\n')
      .filter(Boolean)
      .map((line) => line.split('\t'))
      .map(([state, file]) => [file, state])
  );
  const stateOf = (file) => {
    const state = states.get(file);
    if (state === 'present' || state === 'absent') return state;
    if (state === 'skipped') throw new Error(`the train skipped ${file}: it is not a regular file at the base.`);
    throw new Error(`${manifest} has no line for ${file}. Add that path to ${TRAIN_SETTING}.`);
  };
  const adopted = stateOf(MARKER) === 'present';
  const copyOf = (file) => path.posix.join(dir, file);
  if (adopted) read(copyOf(MARKER));
  lists.forEach(stateOf);
  const baseLists = [...states.keys()].filter((file) => file.endsWith(LIST_SUFFIX) && stateOf(file) === 'present');
  const entriesAtBase = baseLists.flatMap((list) => entriesOf(list, read(copyOf(list)), copyOf(list)));
  return {
    label: "against the train's base files",
    adopted,
    load: (entries) => ({ entriesAtBase, baseKeyOf: movedKeys(files, entriesAtBase, entries) }),
  };
}

/** Tracked source files with a directive naming `shared-ui/exception`, which can hide its own lint report. */
function hidingDirectives({ root, git }) {
  const found = answer(git, 1, 'grep', '-z', '-l', '--no-color', '--fixed-strings', RULE_EXCEPTION, '--', ...SOURCES);
  if (found === null) return [];
  const { parser } = require('typescript-eslint');
  return zeroSeparated(found).filter(outsideTrainBase).flatMap((file) => {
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
  const { root } = repo;
  if (!existsSync(path.join(root, MARKER))) {
    throw new Error(`${MARKER} is missing from the repo root. Adopting the check adds it; never delete it.`);
  }
  const source = baseSource(values.base);
  const files = checkoutFiles(repo);
  const lists = files.filter((file) => file.endsWith(LIST_SUFFIX));
  const base =
    source.from === 'git'
      ? gitBase(repo, values.base)
      : source.from === 'train'
        ? trainBase(repo, source, files, lists)
        : { label: `with ${source.why}` };
  const entries = lists.flatMap((list) => entriesOf(list, readFileSync(path.join(root, list), 'utf8')));

  const failures = hidingDirectives(repo);
  for (const { list, file, rules } of entries) {
    if (rules[RULE_EXCEPTION]) failures.push(`${file}: ${list} lists ${RULE_EXCEPTION}, which is never suppressed.`);
    if (rules[RULE_ELEMENT] && !existsSync(path.join(root, file))) {
      failures.push(`${file}: ${list} lists a file that no longer exists. Run eslint --prune-suppressions.`);
    }
  }
  if (base.adopted) failures.push(...grown(base.load(entries), entries));

  if (failures.length) {
    process.stderr.write(`shared-ui-ratchet: failed ${base.label}\n${failures.join('\n')}\n`);
    return 1;
  }
  const total = entries.reduce((sum, entry) => sum + rawCount(entry), 0);
  const note = base.adopted === false ? ' (first adoption, counts accepted)' : '';
  process.stdout.write(`shared-ui-ratchet: OK ${base.label}${note}; ${total} raw element(s) listed.\n`);
  return 0;
}

try {
  process.exitCode = check();
} catch (error) {
  process.stderr.write(`shared-ui-ratchet: ${error.stderr?.trim() || error.message}\n`);
  process.exitCode = 2;
}
