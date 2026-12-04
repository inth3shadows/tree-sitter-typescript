const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { test } = require('node:test');

// A raw NUL byte (U+0000) is template content, as tsc reads it (#61). The
// corpus format cannot hold one without git treating the file as binary, so
// these cases live here. A scanner loop at end of input never returns to
// JavaScript, so no test timeout can stop it: each dialect parses in a child
// process that is killed after TIMEOUT_MS, which turns a hang into a failure.
const TIMEOUT_MS = 10000;

// [source, node kind that must appear, text one string_fragment must equal]
const cases = [
  ['let a = `x\0y`;', 'template_string', 'x\0y'],
  ['let b = `\0`;', 'template_string', '\0'],
  ['let c = `a${1}\0b`;', 'template_string', '\0b'],
  ['let d = `a\0${1}\0`;', 'template_string', 'a\0'],
  ['let e = tag`\0`;', 'template_string', '\0'],
  ['let f = `$\0`;', 'template_string', null],
  ['type T = `a\0${string}`;', 'template_literal_type', null],
];
const unterminated = ['let a = `abc', 'let a = `abc\0', 'let a = `\0\0'];

// Runs in the child: parses each source and reports what the tests check.
function child(dialect, sources) {
  const Parser = require('tree-sitter');
  const parser = new Parser();
  parser.setLanguage(require('./')[dialect]);
  return sources.map(([source, kind]) => {
    const root = parser.parse(source).rootNode;
    return {
      hasError: root.hasError,
      tree: root.toString(),
      kindCount: kind ? root.descendantsOfType(kind).length : 0,
      fragments: root.descendantsOfType('string_fragment').map((n) => n.text),
    };
  });
}

function parseInChild(dialect, sources) {
  const script = `process.stdout.write(JSON.stringify((${child})(${JSON.stringify(dialect)}, ${JSON.stringify(sources)})))`;
  const run = spawnSync(process.execPath, ['-e', script], { cwd: __dirname, timeout: TIMEOUT_MS, encoding: 'utf8' });
  assert.equal(run.error?.code, undefined, `${dialect}: the parse did not finish in ${TIMEOUT_MS} ms (scanner hang?)`);
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout);
}

for (const dialect of ['typescript', 'tsx']) {
  test(`${dialect}: NUL bytes in templates`, () => {
    const results = parseInChild(dialect, cases);
    cases.forEach(([source, , fragment], i) => {
      const r = results[i];
      assert.equal(r.hasError, false, `${JSON.stringify(source)}: ${r.tree}`);
      assert.ok(r.kindCount > 0, `${JSON.stringify(source)}: ${r.tree}`);
      if (fragment !== null) {
        assert.ok(r.fragments.includes(fragment), `${JSON.stringify(source)}: ${JSON.stringify(r.fragments)}`);
      }
    });
  });

  test(`${dialect}: an unterminated template ends at the end of input`, () => {
    const results = parseInChild(dialect, unterminated.map((s) => [s, null]));
    unterminated.forEach((source, i) => assert.equal(results[i].hasError, true, JSON.stringify(source)));
  });
}
