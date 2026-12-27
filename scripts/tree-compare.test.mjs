/**
 * Tests for tree-compare.mjs, on the versions of the `(unknown) => void` fix:
 *   BASE f86bcd8  before it
 *   BAD  72646be  its first version, which broke generic arrows after `<`
 *   GOOD 57a482b  its final version, which has two accepted losses
 * Not part of CI: `npm run compare:test`, which needs those commits, `npm ci` and a C compiler.
 */
import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {after, describe, test} from 'node:test';
import {fileURLToPath} from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CASES = path.join(ROOT, 'test/tree-compare');
const [BASE, BAD, GOOD] = ['f86bcd8', '72646be', '57a482b'];
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'tree-compare-'));
after(() => fs.rmSync(TMP, {recursive: true}));

const none = path.join(TMP, 'none.json');
fs.writeFileSync(none, '{"accepted": []}');

let runs = 0;
function compare(...args) {
  const json = path.join(TMP, `out-${runs++}.json`);
  const argv = ['--stack-size=60000', path.join(ROOT, 'scripts/tree-compare.mjs'), '--json', json, ...args];
  return new Promise((resolve) => execFile(process.execPath, argv, {cwd: ROOT}, (error, stdout, stderr) => {
    const result = fs.existsSync(json) ? JSON.parse(fs.readFileSync(json, 'utf8')) : null;
    const verdicts = Object.fromEntries((result?.changed ?? []).map((c) => [path.basename(c.file), c.verdict]));
    resolve({code: error ? error.code : 0, out: stdout + stderr, result, verdicts});
  }));
}
const file = (name, text) => {
  const f = path.join(TMP, name);
  fs.writeFileSync(f, text);
  return f;
};
// GOOD with one edit to a source file
function broken(name, source, from, to) {
  const dir = path.join(TMP, name);
  fs.mkdirSync(dir);
  execFileSync('tar', ['-x', '-C', dir], {input: execFileSync('git', ['archive', GOOD, 'typescript/src', 'tsx/src', 'common'], {cwd: ROOT, maxBuffer: 1 << 30})});
  const f = path.join(dir, source);
  const text = fs.readFileSync(f, 'utf8');
  assert.ok(text.includes(from));
  fs.writeFileSync(f, text.replaceAll(from, to));
  return dir;
}

describe('tree-compare', {concurrency: 4}, () => {
  test('a regression is worse, in JSX and beside fixes too', async () => {
    const r = await compare('--old', BASE, '--new', BAD, CASES);
    assert.equal(r.code, 1, r.out);
    assert.deepEqual(r.verdicts, {
      'comparison-then-arrow.ts': 'accepted', // the same tree as in GOOD
      'fixed.ts': 'better',
      'fixes-and-a-loss.ts': 'worse',
      'generic-arrow-in-jsx.tsx': 'worse',
      'generic-arrow.ts': 'worse',
      'generic-arrow.tsx': 'worse',
      'type-then-plus.ts': 'accepted',
    });
  });

  test('an accepted loss is reported and does not fail', async () => {
    const without = await compare('--old', BASE, '--new', GOOD, '--accepted', none, CASES);
    assert.equal(without.code, 1, without.out);
    assert.equal(without.result.count.worse, 2);
    const r = await compare('--old', BASE, '--new', GOOD, CASES);
    assert.equal(r.code, 0, r.out);
    assert.equal(r.verdicts['comparison-then-arrow.ts'], 'accepted');
    assert.equal(r.result.count.accepted, 2);
    assert.match(r.out, /ACCEPTED test\/tree-compare\/comparison-then-arrow\.ts/);
  });

  test('an accepted loss covers only the tree that was accepted', async () => {
    const dir = broken('error', 'typescript/src/parser.c', 'ACCEPT_TOKEN(anon_sym_EQ_GT);', 'ACCEPT_TOKEN(anon_sym_AT);');
    const r = await compare('--old', BASE, '--new', dir, path.join(CASES, 'comparison-then-arrow.ts'));
    assert.equal(r.code, 1, r.out);
    assert.match(r.out, /new ERROR/);
  });

  test('a crash or an endless loop is worse only when the old build is fine', async () => {
    const at = 'return external_scanner_scan(payload, lexer, valid_symbols);';
    const edit = (what) => `if (lexer->lookahead == '~') ${what} ${at}`;
    const crash = broken('crash', 'typescript/src/scanner.c', at, edit('__builtin_trap();'));
    const hang = broken('hang', 'typescript/src/scanner.c', at, edit('for (volatile int i = 0;; i++) {}'));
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
    const fixed = await run(crash, GOOD);
    assert.equal(fixed.code, 0, fixed.out);
    assert.deepEqual(fixed.verdicts, {'tilde.ts': 'better'});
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
    assert.equal((await compare(CASES)).code, 2);
  });

  test('what tsc cannot judge exits 3, and what it rejects is counted apart', async () => {
    // `21e095a` is before the mapped type fix; tsc's MappedType has no counterpart in the rules
    const mapped = await compare('--old', '21e095a', '--new', BASE, file('mapped.ts', 'type M = { [namespace in K]: X };\n'));
    assert.equal(mapped.code, 3, mapped.out);
    // the rules leave JSX out, so a change there needs a reader even when the file is better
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
    assert.equal(r.code, 0, r.out);
    assert.equal(r.result.compared, 1);
    assert.equal(r.result.duplicates, 1);
    assert.ok(r.result.changed[0].reasons.some((x) => x.text === '(unknown) => void' && x.line === 2), r.out);
  });
});
