/**
 * Tests for tree-compare.mjs, on two versions of the fix for `(unknown) => void` in #185, which
 * was never merged. They are kept as patches in test/tree-compare:
 *   BASE f86bcd8  the commit they are based on
 *   BAD           the first version, which broke generic arrows after `<`
 *   GOOD          the second version, whose two losses are in test/tree-compare/accepted.json
 * Not part of CI: `npm run compare:test`, which needs the history, a full `npm ci` (its scripts
 * install the tree-sitter CLI), `patch` and a C compiler.
 */
import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, before, describe, test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {patchedGrammar} from './patched-grammar.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CASES = path.join(ROOT, 'test/tree-compare');
const ACCEPTED = path.join(CASES, 'accepted.json');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'tree-compare-'));
const [BASE, BAD, GOOD] = ['f86bcd8', path.join(TMP, 'bad'), path.join(TMP, 'good')];
before(() => Promise.all([
  patchedGrammar(BAD, BASE, 'test/tree-compare/185-first-version.patch'),
  patchedGrammar(GOOD, BASE, 'test/tree-compare/185-second-version.patch'),
]));
after(() => fs.rmSync(TMP, {recursive: true}));

let runs = 0;
function compareIn(env, ...args) {
  const json = path.join(TMP, `out-${runs++}.json`);
  return new Promise((resolve) => execFile('npm', ['run', '-s', 'compare', '--', '--json', json, ...args], {cwd: ROOT, env: {...process.env, ...env}}, (error, stdout, stderr) => {
    const result = fs.existsSync(json) ? JSON.parse(fs.readFileSync(json, 'utf8')) : null;
    const verdicts = Object.fromEntries((result?.changed ?? []).map((c) => [path.basename(c.file), c.verdict]));
    resolve({code: error ? error.code : 0, out: stdout + stderr, result, verdicts});
  }));
}
const compare = (...args) => compareIn({}, ...args);
const file = (name, text) => {
  const f = path.join(TMP, name);
  fs.writeFileSync(f, text);
  return f;
};
// a version's sources with one edit
const SCAN = 'return external_scanner_scan(payload, lexer, valid_symbols);';
const onTilde = (what) => `if (lexer->lookahead == '~') { ${what} } ${SCAN}`;
function broken(name, source, from, to, rev = GOOD) {
  const dir = path.join(TMP, name);
  fs.mkdirSync(dir);
  const sources = ['typescript/src', 'tsx/src', 'common'];
  if (path.isAbsolute(rev)) for (const s of sources) fs.cpSync(path.join(rev, s), path.join(dir, s), {recursive: true});
  else execFileSync('tar', ['-x', '-C', dir], {input: execFileSync('git', ['archive', rev, ...sources], {cwd: ROOT, maxBuffer: 1 << 30})});
  const f = path.join(dir, source);
  const text = fs.readFileSync(f, 'utf8');
  assert.ok(text.includes(from));
  fs.writeFileSync(f, text.replaceAll(from, to));
  return dir;
}

describe('tree-compare', {concurrency: 4}, () => {
  test('a regression is worse, in JSX and beside fixes too', async () => {
    const r = await compare('--old', BASE, '--new', BAD, '--accepted', ACCEPTED, CASES);
    assert.equal(r.code, 1, r.out);
    assert.deepEqual(r.verdicts, {
      'comparison-then-arrow.ts': 'accepted', // the same tree as in GOOD
      'fixed.ts': 'read',
      'fixes-and-a-loss.ts': 'worse',
      'generic-arrow-in-jsx.tsx': 'worse',
      'generic-arrow.ts': 'worse',
      'generic-arrow.tsx': 'worse',
      'type-then-plus.ts': 'accepted',
    });
  });

  test('an accepted loss is reported and does not fail', async () => {
    const losses = ['comparison-then-arrow.ts', 'type-then-plus.ts'].map((f) => path.join(CASES, f));
    const without = await compare('--old', BASE, '--new', GOOD, ...losses);
    assert.equal(without.code, 1, without.out);
    assert.equal(without.result.count.worse, 2);
    const r = await compare('--old', BASE, '--new', GOOD, '--accepted', ACCEPTED, ...losses);
    assert.equal(r.code, 0, r.out);
    assert.equal(r.verdicts['comparison-then-arrow.ts'], 'accepted');
    assert.equal(r.result.count.accepted, 2);
    assert.match(r.out, /ACCEPTED test\/tree-compare\/comparison-then-arrow\.ts/);
    // the fixes next to them still have to be read
    const all = await compare('--old', BASE, '--new', GOOD, '--accepted', ACCEPTED, CASES);
    assert.equal(all.code, 3, all.out);
  });

  test('an accepted loss covers only the tree that was accepted', async () => {
    const dir = broken('error', 'typescript/src/parser.c', 'ACCEPT_TOKEN(anon_sym_EQ_GT);', 'ACCEPT_TOKEN(anon_sym_AT);');
    const r = await compare('--old', BASE, '--new', dir, '--accepted', ACCEPTED, path.join(CASES, 'comparison-then-arrow.ts'));
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /new ERROR/);
  });

  test('a crash or an endless loop is worse only when the old build is fine', async () => {
    const crash = broken('crash', 'typescript/src/scanner.c', SCAN, onTilde('__builtin_trap();'));
    const hang = broken('hang', 'typescript/src/scanner.c', SCAN, onTilde('for (volatile int i = 0;; i++) {}'));
    const paths = [file('tilde.ts', 'a;~1;\n'), file('plain.ts', 'b;\n'), path.join(CASES, 'unchanged.ts')];
    const run = (a, b) => compare('--old', a, '--new', b, '--timeout', '1', '--jobs', '1', ...paths);

    for (const [dir, what] of [[crash, 'crash'], [hang, 'timeout']]) {
      const r = await run(GOOD, dir);
      assert.equal(r.code, 1, r.out);
      assert.match(r.out, new RegExp(`WORSE .*tilde\\.ts\n {2}line 1: ${what} in the new build only`));
      assert.equal(r.result.compared, 3);
    }
    const both = await run(hang, crash);
    assert.equal(both.code, 2, both.out);
    assert.match(both.out, /BROKEN .*tilde\.ts\n {2}line 1: both builds failed: timeout and crash/);
    assert.equal(both.result.compared, 3);
    // there is no old tree to compare with
    const fixed = await run(crash, GOOD);
    assert.equal(fixed.code, 3, fixed.out);
    assert.deepEqual(fixed.verdicts, {'tilde.ts': 'read'});
  });

  test('a file that cannot be read, or nothing to compare, exits 2', async () => {
    const missing = await compare('--old', BASE, '--new', GOOD, path.join(TMP, 'missing.ts'), path.join(CASES, 'unchanged.ts'));
    assert.equal(missing.code, 2, missing.out);
    assert.match(missing.out, /UNREADABLE .*missing\.ts: ENOENT/);
    const locked = file('locked.ts', 'a;\n');
    fs.chmodSync(locked, 0);
    if (process.getuid() !== 0) assert.equal((await compare('--old', BASE, '--new', GOOD, locked)).code, 2);
    const empty = path.join(TMP, 'empty');
    fs.mkdirSync(empty);
    assert.equal((await compare('--old', BASE, '--new', GOOD, empty)).code, 2);
    assert.equal((await compare('--old', 'no-such-rev', CASES)).code, 2);
    const noTsx = broken('no-tsx', 'typescript/src/scanner.c', SCAN, SCAN);
    fs.rmSync(path.join(noTsx, 'tsx'), {recursive: true});
    assert.equal((await compare('--old', BASE, '--new', noTsx, path.join(CASES, 'generic-arrow.tsx'))).code, 2);
    assert.equal((await compare(CASES)).code, 2);
  });

  test('a change without a loss exits 3, and what tsc rejects is counted apart', async () => {
    // `21e095a` is before the mapped type fix; tsc's MappedType has no counterpart in the rules
    const mapped = await compare('--old', '21e095a', '--new', BASE, file('mapped.ts', 'type M = { [namespace in K]: X };\n'));
    assert.equal(mapped.code, 3, mapped.out);
    // the rules leave JSX out
    const jsx = await compare('--old', '6cd14b4', '--new', BASE, file('jsx.tsx', 'const e = <this/>;\n'));
    assert.equal(jsx.code, 3, jsx.out);
    const rejected = await compare('--old', BASE, '--new', GOOD, file('rejected.ts', 'type A = (unknown) => void;\nlet = = ;\n'));
    assert.equal(rejected.code, 0, rejected.out);
    assert.deepEqual(rejected.verdicts, {'rejected.ts': 'rejected'});
    const latin1 = await compare('--old', BASE, '--new', GOOD, file('latin1.ts', Buffer.from('type A = (unknown) => void; // \xe9\n', 'latin1')));
    assert.equal(latin1.code, 3, latin1.out);
  });

  test('offsets are right after multi-byte text, and copies count once', async () => {
    const text = 'const s = "é € 😀";\ntype A = (unknown) => void;\n';
    const r = await compare('--old', BASE, '--new', GOOD, file('wide.ts', text), file('wide-copy.ts', text));
    assert.equal(r.code, 3, r.out);
    assert.equal(r.result.compared, 1);
    assert.equal(r.result.duplicates, 1);
    assert.ok(r.result.changed[0].reasons.some((x) => x.text === '(unknown) => void' && x.line === 2), r.out);
  });

  test('a change inside an ERROR that is still there has to be read', async () => {
    // valid for tsc's parser, an ERROR in every version of this grammar
    const wrap = (body) => `for (var a: number in expr) { ${body} }\n`;
    const lost = await compare('--old', BASE, '--new', '21e095a', file('error-stays.ts', wrap('type M = { [namespace in K]: X };')));
    assert.equal(lost.code, 3, lost.out);
    const jsx = await compare('--old', BASE, '--new', '6cd14b4', file('error-stays.tsx', wrap('const e = <this/>;')));
    assert.equal(jsx.code, 3, jsx.out);
    // a node around the ERROR newly matches
    const renamed = broken('renamed-object', 'typescript/src/parser.c', '= "object",', '= "some_object",');
    const around = 'const f = (a: (unknown) => void) => { for (var a: number in (expr as string)) {} };\n';
    const within = await compare('--old', BASE, '--new', renamed, file('error-stays-within.ts', around));
    assert.equal(within.code, 3, within.out);
  });

  test('a change next to a fix, or deep inside one, has to be read, and so does the fix', async () => {
    const renamed = broken('renamed', 'typescript/src/parser.c', '= "predefined_type",', '= "type_identifier",');
    const beside = file('beside.ts', 'type A = (unknown) => void;\nfunction g() {}\nfor (var a: number in expr) { let q: string; }\n');
    const within = file('within.ts', 'type A = (unknown) => { a: string; b: Foo };\n');
    const r = await compare('--old', BASE, '--new', renamed, beside, within);
    assert.deepEqual(r.verdicts, {'beside.ts': 'read', 'within.ts': 'read'}, r.out);
    assert.equal(r.code, 3, r.out);
    const fine = await compare('--old', BASE, '--new', GOOD, beside, within);
    assert.deepEqual(fine.verdicts, {'beside.ts': 'read', 'within.ts': 'read'}, fine.out);
  });

  test('a fix that gives a node the wrong kind, or drops it, has to be read', async () => {
    const alias = file('kind.ts', 'type A = (unknown) => void;\n');
    const parameter = file('kind-within.ts', 'function f(a: (unknown) => void) { return a; }\n');
    const renamed = broken('renamed-function', 'typescript/src/parser.c', '= "function_type",', '= "some_type",');
    const hidden = broken('hidden-function', 'typescript/src/parser.c', '[sym_function_type] = {\n    .visible = true,', '[sym_function_type] = {\n    .visible = false,');
    for (const dir of [renamed, hidden]) {
      const r = await compare('--old', BASE, '--new', dir, alias, parameter);
      assert.equal(r.code, 3, r.out);
      assert.deepEqual(r.verdicts, {'kind.ts': 'read', 'kind-within.ts': 'read'}, r.out);
    }
    const fine = await compare('--old', BASE, '--new', GOOD, alias, parameter);
    assert.equal(fine.verdicts['kind.ts'], 'read', fine.out);
  });

  test('a new name for a node that never matched has to be read', async () => {
    const renamed = broken('renamed-wrong', 'typescript/src/parser.c', '= "computed_property_name",', '= "some_name",', '21e095a');
    const r = await compare('--old', '21e095a', '--new', renamed, file('wrong-twice.ts', 'type M = { [namespace in K]: X };\n'));
    assert.equal(r.code, 3, r.out);
  });

  // The comparer once called a file better when it could explain every change. Each of these
  // got through that: a bad change that is no loss by the rules.
  test('a changed tree never exits 0', async () => {
    const scanner = 'common/scanner.h';
    const at = '    bool at_end = lexer->eof(lexer);\n';
    // `static` before a line break: an ERROR in the first, two members in the second
    const error = broken('error-before', scanner, at, `${at}    if (valid_symbols[MODIFIER_MARKER] && !at_end && is_identifier_start(lexer->lookahead)) { lexer->result_symbol = TERNARY_QMARK; return true; }\n`, BASE);
    const split = broken('split-after', scanner, at, `${at}    if (!at_end && !valid_symbols[LOGICAL_OR] && valid_symbols[MODIFIER_MARKER]) return true;\n`, BASE);
    const kind = broken('kind-beside', 'typescript/src/parser.c', '= "predefined_type",', '= "type_identifier",');
    const span = broken('same-span', 'typescript/src/parser.c', '= "formal_parameters",', '= "some_parameters",');
    const cases = [
      [error, split, file('static.ts', 'class C {\n  static\n  x = 1;\n}\n')],
      [BASE, kind, file('beside-fix.ts', 'let f: (unknown) => void = g;\n')],
      [BASE, span, file('same-span.ts', 'let v: (unknown) => void;\n')],
      [BASE, GOOD, path.join(CASES, 'fixed.ts')],
    ];
    const codes = {};
    for (const [a, b, f] of cases) {
      const r = await compare('--old', a, '--new', b, f);
      assert.equal(r.result.changed.length, 1, r.out);
      codes[path.basename(f)] = r.code;
    }
    assert.deepEqual(codes, {'static.ts': 3, 'beside-fix.ts': 3, 'same-span.ts': 3, 'fixed.ts': 3});
  });

  test('one file that cannot be judged does not stop the others', async () => {
    const loss = path.join(CASES, 'generic-arrow.ts');
    const deep = file('deep.ts', `x = ${'('.repeat(1e5)}1${')'.repeat(1e5)};\ntype A = (unknown) => void;\n`);
    const r = await compare('--old', BASE, '--new', BAD, deep, loss);
    assert.equal(r.code, 1, r.out);
    assert.deepEqual(r.verdicts, {'deep.ts': 'read', 'generic-arrow.ts': 'worse'});

    // fails only when the trees are printed
    const whenDumping = 'char s[4096] = {0}; FILE *f = fopen("/proc/self/cmdline", "r"); size_t n = fread(s, 1, 4095, f); fclose(f);' +
      ' if (memmem(s, n, "dump", 4)) __builtin_trap();';
    const dir = broken('dump', 'typescript/src/scanner.c', SCAN, onTilde(whenDumping), BAD);
    const scanner = path.join(dir, 'typescript/src/scanner.c');
    fs.writeFileSync(scanner, `#define _GNU_SOURCE\n#include <stdio.h>\n#include <string.h>\n${fs.readFileSync(scanner, 'utf8')}`);
    const again = await compare('--old', BASE, '--new', dir, file('again.ts', 'a;~1;\ntype A = (unknown) => void;\n'), loss);
    assert.equal(again.code, 1, again.out);
    assert.deepEqual(again.verdicts, {'again.ts': 'read', 'generic-arrow.ts': 'worse'});

    // deletes the file after the comparison, before it is judged
    const gone = file('gone.ts', 'a;~1;\ntype A = (unknown) => void;\n');
    const remove = broken('remove', 'typescript/src/scanner.c', SCAN, onTilde(`unlink(${JSON.stringify(gone)});`), BAD);
    const unlinker = path.join(remove, 'typescript/src/scanner.c');
    fs.writeFileSync(unlinker, `#include <unistd.h>\n${fs.readFileSync(unlinker, 'utf8')}`);
    const deleted = await compare('--old', BASE, '--new', remove, gone, loss);
    assert.equal(deleted.code, 1, deleted.out);
    assert.deepEqual(deleted.verdicts, {'gone.ts': 'read', 'generic-arrow.ts': 'worse'});
  });

  test('a file whose parse is killed from outside is named', async () => {
    const dir = broken('killed', 'typescript/src/scanner.c', SCAN, onTilde('raise(SIGKILL);'));
    const scanner = path.join(dir, 'typescript/src/scanner.c');
    fs.writeFileSync(scanner, `#include <signal.h>\n${fs.readFileSync(scanner, 'utf8')}`);
    const r = await compare('--old', GOOD, '--new', dir, file('killed.ts', 'a;~1;\n'));
    assert.equal(r.code, 2, r.out);
    assert.match(r.out, /killed\.ts/);
  });

  test('one unreadable subfolder does not hide the rest', async () => {
    if (process.getuid() === 0) return;
    const dir = path.join(TMP, 'tree');
    fs.mkdirSync(path.join(dir, 'locked'), {recursive: true});
    fs.copyFileSync(path.join(CASES, 'generic-arrow.ts'), path.join(dir, 'loss.ts'));
    fs.chmodSync(path.join(dir, 'locked'), 0);
    const r = await compare('--old', BASE, '--new', BAD, dir);
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /UNREADABLE .*locked: EACCES/);
  });

  test('the cache follows every header, and one version can be both sides', async () => {
    const env = {XDG_CACHE_HOME: path.join(TMP, 'cache')};
    const same = await compareIn(env, '--old', GOOD, '--new', GOOD, path.join(CASES, 'unchanged.ts'));
    assert.equal(same.code, 0, same.out);
    const dir = broken('header', 'typescript/src/scanner.c', SCAN, onTilde('if (EXTRA) __builtin_trap();'));
    const scanner = path.join(dir, 'typescript/src/scanner.c');
    fs.writeFileSync(scanner, `#include "../../common/extra.h"\n${fs.readFileSync(scanner, 'utf8')}`);
    const tilde = file('header.ts', 'a;~1;\n');
    for (const [extra, code] of [[0, 0], [1, 1]]) {
      fs.writeFileSync(path.join(dir, 'common/extra.h'), `#define EXTRA ${extra}\n`);
      const r = await compareIn(env, '--old', GOOD, '--new', dir, tilde);
      assert.equal(r.code, code, r.out);
    }
  });
});
