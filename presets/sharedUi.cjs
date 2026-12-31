'use strict';

const { createRequire } = require('node:module');
const { DEFAULT_TEST_GLOBS } = require('./maxLines.cjs');

const WEB_ELEMENTS = ['button', 'input', 'select', 'textarea', 'table', 'dialog'];
const NATIVE_ELEMENTS = [
  'Pressable',
  'TouchableOpacity',
  'TouchableHighlight',
  'TouchableWithoutFeedback',
  'TouchableNativeFeedback',
  'Button',
  'TextInput',
  'Modal',
];

const RULE_ELEMENT = 'shared-ui/no-raw-element';
const RULE_EXCEPTION = 'shared-ui/exception';

const ROLE_ELEMENTS = { button: 'button', dialog: 'dialog', alertdialog: 'dialog' };
const NATIVE_SOURCES = ['react-native', 'react-native-gesture-handler'];
const ADMIN_FIELD_CONTROLS = ['input', 'select', 'textarea'];

const RAW_OK = /^[\s*]*raw-ok(?![\w-])/;
const RAW_OK_WITH_REASON = /^[\s*]*raw-ok:[\s*]*[^\s*]/;

let commentParser;

// ESLint's own directive grammar, taken from the copy of @eslint/plugin-kit that the
// installed ESLint depends on. Loaded on first use so requiring this kit needs no ESLint.
function parser() {
  if (!commentParser) {
    const fromEslint = createRequire(require.resolve('eslint/package.json'));
    const { ConfigCommentParser } = fromEslint('@eslint/plugin-kit');
    commentParser = new ConfigCommentParser();
  }
  return commentParser;
}

/**
 * The rules a disable or inline-config comment names, or null when ESLint would not
 * read the comment as one.
 *
 * @param {{ type: string, value: string }} comment
 * @returns {{ label: string, rules: string[] } | null}
 */
function readDirective({ type, value }) {
  const directive = parser().parseDirective(value);
  if (!directive) return null;
  const { label, value: body } = directive;
  const lineScoped = label === 'eslint-disable-line' || label === 'eslint-disable-next-line';
  const blockScoped = type === 'Block' && (label === 'eslint-disable' || label === 'eslint');
  if (!lineScoped && !blockScoped) return null;
  if (label !== 'eslint') return { label, rules: Object.keys(parser().parseListConfig(body)) };
  const parsed = parser().parseJSONLikeConfig(body);
  return { label, rules: parsed.ok ? Object.keys(parsed.config) : [] };
}

/** `{ source, imported }` when a JSX name resolves to an import; `imported` is '*' for a namespace. */
function importOf(sourceCode, name) {
  if (name.type === 'JSXMemberExpression') {
    const object = name.object.type === 'JSXIdentifier' && importOf(sourceCode, name.object);
    return object && object.imported === '*' ? { source: object.source, imported: name.property.name } : null;
  }
  if (name.type !== 'JSXIdentifier') return null;
  let scope = sourceCode.getScope(name.parent);
  while (scope && !scope.set.has(name.name)) scope = scope.upper;
  const def = scope?.set.get(name.name).defs[0];
  if (def?.type !== 'ImportBinding' || !def.parent.source) return null;
  const { imported } = def.node;
  return { source: def.parent.source.value, imported: imported ? (imported.name ?? imported.value) : '*' };
}

/** The string value of an attribute written as `x="y"`, `x={'y'}` or a plain template, else null. */
function literalAttribute(node, attributeName) {
  const attribute = node.attributes.findLast(
    (entry) => entry.type === 'JSXAttribute' && entry.name.name === attributeName
  );
  let value = attribute?.value;
  if (value?.type === 'JSXExpressionContainer') value = value.expression;
  if (value?.type === 'TemplateLiteral' && !value.expressions.length) return value.quasis[0].value.cooked;
  return value?.type === 'Literal' && typeof value.value === 'string' ? value.value : null;
}

function insideAdminField(sourceCode, node) {
  for (let parent = node.parent.parent; parent; parent = parent.parent) {
    if (parent.type !== 'JSXElement') continue;
    const binding = importOf(sourceCode, parent.openingElement.name);
    if (binding?.imported === 'AdminField' && /^@andrewpopov\/admin-kit(\/|$)/.test(binding.source)) {
      return true;
    }
  }
  return false;
}

/** The `elements` entry this opening tag is a raw use of, with how to name it, or null. */
function rawElement(sourceCode, node, { elements, allowInputTypes }) {
  const { name } = node;
  if (name.type === 'JSXIdentifier' && /^[a-z]/.test(name.name)) {
    const tag = name.name;
    if (elements.includes(tag)) {
      if (tag === 'input') {
        const type = literalAttribute(node, 'type');
        if (type !== null && allowInputTypes.includes(type.toLowerCase())) return null;
      }
      if (ADMIN_FIELD_CONTROLS.includes(tag) && insideAdminField(sourceCode, node)) return null;
      return { element: tag, shown: `<${tag}>` };
    }
    // Only a role is a token list that ignores padding; a padded input type is a text input.
    const role = literalAttribute(node, 'role')?.trim();
    const element = Object.hasOwn(ROLE_ELEMENTS, role ?? '') ? ROLE_ELEMENTS[role] : null;
    return elements.includes(element) ? { element, shown: `<${tag} role="${role}">` } : null;
  }
  const binding = importOf(sourceCode, name);
  if (!binding || !NATIVE_SOURCES.includes(binding.source) || !elements.includes(binding.imported)) return null;
  return { element: binding.imported, shown: `<${binding.imported}>` };
}

/** Whether a `raw-ok: <reason>` comment covers this opening tag. */
function marked(sourceCode, node) {
  const { lines } = sourceCode;
  const firstLine = node.loc.start.line;
  return sourceCode.getAllComments().some((comment) => {
    if (!RAW_OK_WITH_REASON.test(comment.value)) return false;
    const { start, end } = comment.loc;
    if (comment.range[0] >= node.range[0] && comment.range[1] <= node.range[1]) return true;
    if (start.line === firstLine) return true;
    const ownLine =
      /^\s*\{?\s*$/.test(lines[start.line - 1].slice(0, start.column)) &&
      /^\s*\}?\s*$/.test(lines[end.line - 1].slice(end.column));
    return end.line === firstLine - 1 && ownLine;
  });
}

const STRINGS = { type: 'array', items: { type: 'string' } };
// Strict, so an inline-config comment with other options is a lint error, not a crash in the rule.
const OPTIONS_SCHEMA = {
  type: 'object',
  properties: {
    elements: STRINGS,
    parts: { type: 'object', additionalProperties: { type: 'string' } },
    allowInputTypes: STRINGS,
  },
  required: ['elements', 'parts', 'allowInputTypes'],
  additionalProperties: false,
};

const noRawElement = {
  meta: { type: 'problem', schema: [OPTIONS_SCHEMA] },
  create(context) {
    const { sourceCode } = context;
    const [options] = context.options;
    return {
      JSXOpeningElement(node) {
        const raw = rawElement(sourceCode, node, options);
        if (!raw || marked(sourceCode, node)) return;
        const part = options.parts[raw.element];
        const advice = part
          ? `Use ${part}.`
          : 'Use the shared part, or add it to the shared folder. Only if neither is possible: raw-ok: <reason>.';
        context.report({ node, message: `Raw ${raw.shown} outside the shared folder. ${advice}` });
      },
    };
  },
};

// Never put in the suppressions list, so these fail in old files too.
const exception = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (RAW_OK.test(comment.value) && !RAW_OK_WITH_REASON.test(comment.value)) {
            context.report({ loc: comment.loc, message: 'raw-ok needs a reason: raw-ok: <reason>.' });
          }
          const named = readDirective(comment)?.rules.filter(
            (rule) => rule === RULE_ELEMENT || rule === RULE_EXCEPTION
          );
          if (!named?.length) continue;
          // Line 1, column 0: no directive further down the file can reach it.
          context.report({
            loc: { line: 1, column: 0 },
            message: `The comment on line ${comment.loc.start.line} names ${named.join(' and ')}. Remove it; mark the element with raw-ok: <reason>.`,
          });
        }
      },
    };
  },
};

// One object for every call: ESLint refuses two different plugins under one name.
const plugin = { rules: { 'no-raw-element': noRawElement, exception } };

function fail(problem) {
  throw new Error(`@andrewpopov/eslint-config: sharedUi() ${problem}`);
}

/**
 * Refuses hand-made buttons, fields, tables and dialogs outside the shared UI folder.
 * Pair with ESLint bulk suppressions (`eslint --suppress-rule shared-ui/no-raw-element`)
 * so old cases are listed once. See the README "Shared UI parts" section.
 *
 * @param {{ sharedDirs: string[], files?: string[], elements?: string[], parts?: Record<string, string>,
 *   allowInputTypes?: string[], exemptTests?: boolean, testGlobs?: string[] }} opts
 * @returns {import('eslint').Linter.Config[]}
 */
function sharedUi(opts = {}) {
  const {
    sharedDirs,
    files = ['**/*.{tsx,jsx}'],
    elements = WEB_ELEMENTS,
    parts = {},
    allowInputTypes = ['hidden', 'file'],
    exemptTests = true,
    testGlobs = [...DEFAULT_TEST_GLOBS, '**/*.stories.*'],
  } = opts;

  if (!sharedDirs?.length) fail('needs `sharedDirs`: the globs of the shared UI folder.');
  if (!files.length) fail('got an empty `files`.');
  if (!elements.length) fail('got an empty `elements`.');
  const unknown = [...elements, ...Object.keys(parts)].filter(
    (name) => !WEB_ELEMENTS.includes(name) && !NATIVE_ELEMENTS.includes(name)
  );
  if (unknown.length) fail(`does not know the element(s): ${unknown.join(', ')}.`);

  const options = { elements, parts, allowInputTypes: allowInputTypes.map((type) => type.toLowerCase()) };
  return [
    { files, languageOptions: { parserOptions: { ecmaFeatures: { jsx: true } } } },
    {
      files,
      ignores: [...sharedDirs, ...(exemptTests ? testGlobs : [])],
      plugins: { 'shared-ui': plugin },
      rules: { [RULE_ELEMENT]: ['error', options], [RULE_EXCEPTION]: 'error' },
    },
  ];
}

module.exports = sharedUi;
module.exports.WEB_ELEMENTS = WEB_ELEMENTS;
module.exports.NATIVE_ELEMENTS = NATIVE_ELEMENTS;
module.exports.readDirective = readDirective;
