#!/usr/bin/env node
/**
 * Does a grammar change make any code parse worse? Parses the same files with two builds of
 * the grammar and judges every file whose tree changed, with tsc's parser as the judge.
 *
 * Usage:
 *   npm run compare -- --old REV [--new REV] [options] PATH...
 *   --old, --new   a git revision, or a directory with the grammar's sources (it must start
 *                  with `.` or `/`). --new defaults to this checkout, uncommitted changes included
 *   PATH           a file, or a folder searched for .ts, .tsx, .mts and .cts files
 *   --files LIST   more paths, one per line, relative to LIST's directory
 *   --accepted F   the accepted losses (default scripts/tree-compare.accepted.json)
 *   --timeout S    seconds one parse may take (default 30)
 *   --jobs N       worker processes (default: the CPUs minus one, at most 8)
 *   --show N       reasons printed per file (default 3)
 *   --json F       write the full result to F
 *
 * Exit code:
 *   0  nothing worse and nothing unjudged
 *   1  something is worse (this wins over 2 and 3)
 *   2  a file could not be read, both builds crashed or timed out on one, or the run failed
 *   3  no file is worse, but some changes could not be judged: read them yourself
 *
 * The rules are in docs/compare.md.
 */
import {execFile, execFileSync, spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {CATEGORIES, EXTS, contentEnd, tscNodes, tscSpans, tsNodes, tsSpans} from './tree-accuracy.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'), 'tree-sitter-typescript-compare');
const TS_LIB = path.join(ROOT, 'node_modules/tree-sitter/vendor/tree-sitter/lib');
const DIALECTS = {ts: ['typescript', 'tree_sitter_typescript'], tsx: ['tsx', 'tree_sitter_tsx']};
const sha256 = (...parts) => {
  const h = crypto.createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest('hex');
};

// --- builds -------------------------------------------------------------------------------

// Compile into the cache under a name made from the inputs, so a finished file is always right.
const compiling = new Map();
function compile(name, inputs, args) {
  const out = path.join(CACHE, `${name}-${sha256(...inputs, args.join(' ')).slice(0, 20)}`);
  if (!compiling.has(out)) {
    compiling.set(out, (async () => {
      if (fs.existsSync(out)) return out;
      const tmp = `${out}.${process.pid}`;
      await promisify(execFile)('cc', [...args, '-o', tmp, '-ldl'], {maxBuffer: 1 << 28});
      fs.renameSync(tmp, out);
      return out;
    })());
  }
  return compiling.get(out);
}

function buildDiffer() {
  if (!fs.existsSync(TS_LIB)) throw new Error('tree-sitter is not in node_modules; run `npm ci`');
  const source = path.join(ROOT, 'scripts/tree-diff.c');
  const version = fs.readFileSync(path.join(ROOT, 'node_modules/tree-sitter/package.json'));
  return compile('tree-diff', [fs.readFileSync(source), version],
    ['-O2', '-w', '-std=gnu11', `-I${TS_LIB}/include`, `-I${TS_LIB}/src`, source, `${TS_LIB}/src/lib.c`]);
}

// A build's sources: a directory as it is, or a revision's files copied out of git.
function sourceDir(rev) {
  if (/^[./]/.test(rev)) {
    const dir = path.resolve(rev);
    if (!fs.existsSync(path.join(dir, 'typescript/src/parser.c'))) throw new Error(`${rev} has no typescript/src/parser.c`);
    return {dir, name: rev};
  }
  let commit;
  try {
    commit = execFileSync('git', ['rev-parse', '--verify', '--quiet', '--end-of-options', `${rev}^{commit}`], {cwd: ROOT, encoding: 'utf8'}).trim();
  } catch {
    throw new Error(`${rev} is not a commit here (a directory must start with . or /)`);
  }
  const dir = path.join(CACHE, 'src', commit);
  if (!fs.existsSync(dir)) {
    const tmp = `${dir}.${process.pid}`;
    fs.mkdirSync(tmp, {recursive: true});
    const tar = execFileSync('git', ['archive', commit, 'typescript/src', 'tsx/src', 'common'], {cwd: ROOT, maxBuffer: 1 << 30});
    execFileSync('tar', ['-x', '-C', tmp], {input: tar});
    try {
      fs.renameSync(tmp, dir);
    } catch (e) {
      // another run got there first
      if (!fs.existsSync(dir)) throw e;
      fs.rmSync(tmp, {recursive: true});
    }
  }
  return {dir, name: `${rev} (${commit.slice(0, 7)})`};
}

async function buildGrammar({dir}, dialect) {
  const src = path.join(dir, DIALECTS[dialect][0], 'src');
  const inputs = [];
  for (const d of [src, path.join(dir, 'common')]) {
    for (const f of fs.readdirSync(d, {recursive: true}).sort()) {
      const p = path.join(d, f);
      if (!/\.(js|json|mak)$/.test(f) && fs.statSync(p).isFile()) inputs.push(f, '\0', fs.readFileSync(p));
    }
  }
  return compile(`${dialect}.so`, inputs, ['-O2', '-w', '-shared', '-fPIC', `-I${src}`, path.join(src, 'parser.c'), path.join(src, 'scanner.c')]);
}

// --- trees --------------------------------------------------------------------------------

// The part of web-tree-sitter's node that the rules in tree-accuracy.mjs use.
class Node {
  constructor(id, parent, [, named, missing, start, end, field, type], offset) {
    this.id = id;
    this.parent = parent;
    this.type = type;
    this.isNamed = named === '1';
    this.isMissing = missing === '1';
    this.startIndex = offset(+start);
    this.endIndex = offset(+end);
    this.field = field;
    this.children = [];
    this.namedChildren = [];
  }
  get childCount() {
    return this.children.length;
  }
  get namedChildCount() {
    return this.namedChildren.length;
  }
  child(i) {
    return this.children[i];
  }
  namedChild(i) {
    return this.namedChildren[i];
  }
  childForFieldName(name) {
    return this.children.find((c) => c.field === name) ?? null;
  }
}

function readTree(dump, offset) {
  const nodes = [];
  const open = [];
  for (const line of dump.split('\n')) {
    if (!line) continue;
    const fields = line.split('\t');
    const depth = +fields[0];
    const parent = depth ? open[depth - 1] : null;
    const node = new Node(nodes.length, parent, fields, offset);
    if (parent) {
      parent.children.push(node);
      if (node.isNamed) parent.namedChildren.push(node);
    }
    open[depth] = node;
    nodes.push(node);
  }
  return {rootNode: nodes[0], nodes, walk: () => ({delete() {}})};
}

// UTF-8 byte offset -> UTF-16 offset
function offsets(bytes, text) {
  if (bytes.length === text.length) return (n) => n;
  const map = new Uint32Array(bytes.length + 1);
  let units = 0;
  let lead = 0;
  for (let i = 0; i < bytes.length; i++) {
    map[i] = units;
    const next = bytes[i + 1];
    if ((bytes[i] & 0xC0) !== 0x80) lead = bytes[i];
    if ((next & 0xC0) !== 0x80) units += lead >= 0xF0 ? 2 : 1;
  }
  map[bytes.length] = units;
  return (n) => map[n];
}

// --- the judgement ------------------------------------------------------------------------

const JSX = new Set(['jsx_element', 'jsx_self_closing_element']);
const range = (key) => key.split(':').slice(-2).map(Number);

// What tsc has and what it does not, for one tree. Keys end in `:start:end`. A wrong span has no
// kind in its key, so a new name alone does not make a new wrong node; a wrong category does.
function measure(tree, text, want, wantSpans) {
  const matched = new Set();
  const wrong = new Map();
  for (const key of tsNodes(tree).out) want.has(key) ? matched.add(key) : wrong.set(key, key.split(':')[0]);
  for (const [key, type] of tsSpans(tree, text)) wantSpans.has(key) ? matched.add(`span:${key}`) : wrong.set(`span:${key}`, `span ${type}`);
  const errors = tree.nodes.filter((n) => n.type === 'ERROR' || n.isMissing);
  return {matched, wrong, errors};
}

const selfKey = (n) => `${n.type}\0${n.isNamed}\0${n.isMissing}\0${n.startIndex}\0${n.endIndex}`;
const placeKey = (n) => `${selfKey(n)}\0${n.field}\0${n.parent?.type}`;
function only(a, b, key) {
  const count = new Map();
  for (const n of b.nodes) count.set(key(n), (count.get(key(n)) ?? 0) + 1);
  return a.nodes.filter((n) => {
    const left = count.get(key(n)) ?? 0;
    if (left) count.set(key(n), left - 1);
    return !left;
  });
}

// What differs, as {node, tree, at}: a node only one tree has, or a node of the new tree that had
// another parent or field in the old one. `at` is the node that has to explain the change: the
// node itself, or its new parent.
function changes(oldTree, newTree) {
  const added = new Set(only(newTree, oldTree, selfKey));
  const moved = only(newTree, oldTree, placeKey).filter((n) => !added.has(n));
  return [
    ...only(oldTree, newTree, selfKey).map((node) => ({node, tree: oldTree, at: node})),
    ...[...added].map((node) => ({node, tree: newTree, at: node})),
    ...moved.map((node) => ({node, tree: newTree, at: node.parent ?? node})),
  ];
}

// The smallest node of `tree` around [start, end]
function smallestAround(tree, start, end) {
  let n = tree.rootNode;
  for (;;) {
    let lo = 0;
    let hi = n.children.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (n.children[mid].endIndex < end) lo = mid + 1;
      else hi = mid;
    }
    const c = n.children[lo];
    if (!c || c.startIndex > start) return n;
    n = c;
  }
}

function inJsx(n) {
  while (n && !JSX.has(n.type)) n = n.parent;
  return !!n;
}

/**
 * Judge one file's two trees.
 *   rejected  tsc does not accept the file, so there is nothing to compare with
 *   worse     an ERROR or MISSING outside the old ERRORs, a node that matched tsc and no longer
 *             does, or a new wrong node outside the old ERRORs
 *   unjudged  a change that nothing explains, or a changed part that still differs from tsc
 *   better    every change is explained, and what changed is now what tsc has
 * Every loss counts by itself: a fix elsewhere in the file never cancels it.
 *
 * A change that touches an ERROR or MISSING node of the new tree is never explained. Any other
 * change is explained if it is inside an old ERROR, or if the smallest node around it that is
 * compared with tsc did not match before and does now. A larger node that newly matches explains
 * nothing about the parts inside it that are compared themselves. In JSX, which the rules leave
 * out, only an old ERROR explains a change.
 */
export function judge(text, isTsx, oldTree, newTree) {
  const want = tscNodes(text, isTsx);
  if (!want) return {verdict: 'rejected', reasons: []};
  const wantSpans = tscSpans(want.sf);
  const before = measure(oldTree, text, want, wantSpans);
  const after = measure(newTree, text, want, wantSpans);
  const inAnOldError = ([start, end]) => before.errors.some((e) => !e.isMissing && start >= e.startIndex && end <= e.endIndex);

  const worse = [];
  const hadError = new Set(before.errors.map(selfKey));
  for (const n of after.errors) {
    const at = [n.startIndex, n.endIndex];
    if (!hadError.has(selfKey(n)) && !inAnOldError(at)) worse.push({what: n.isMissing ? `new MISSING ${n.type}` : 'new ERROR', at});
  }
  for (const key of before.matched) if (!after.matched.has(key)) worse.push({what: `lost ${key.split(':')[0]}`, at: range(key)});
  for (const [key, what] of after.wrong) if (!before.wrong.has(key) && !inAnOldError(range(key))) worse.push({what: `wrong ${what}`, at: range(key)});
  if (worse.length) return {verdict: 'worse', reasons: worse};

  const touches = (n, errors) => errors.some((e) => n.startIndex <= e.endIndex && n.endIndex >= e.startIndex);
  const within = (n, errors) => errors.some((e) => n.startIndex >= e.startIndex && n.endIndex <= e.endIndex);
  const memo = new Map();
  // whether the smallest compared node around `n` is one that newly matches tsc
  const newlyMatches = (n, tree) => {
    let p = tree === newTree ? n : smallestAround(newTree, n.startIndex, n.endIndex);
    for (; p; p = p.parent) {
      const ends = [`:${p.startIndex}:${p.endIndex}`, `:${p.startIndex}:${contentEnd(p, memo)}`];
      const keys = [`span${ends[1]}`, ...CATEGORIES.map((c) => c + ends[0])];
      if (keys.some((key) => after.wrong.has(key))) return false;
      const matches = keys.filter((key) => after.matched.has(key));
      if (matches.length) return matches.some((key) => !before.matched.has(key));
    }
    return false;
  };
  const all = changes(oldTree, newTree);
  const explained = ({node, tree, at}) => !touches(node, after.errors) &&
    (within(node, before.errors) || (!inJsx(node) && newlyMatches(at, tree)));
  const open = all.filter((change) => !explained(change)).map(({node}) => ({what: node.type, at: [node.startIndex, node.endIndex]}));
  // a changed part has to be all right now: nothing wrong in it that is new, nothing of tsc's missing
  for (const [key, what] of after.wrong) if (!before.wrong.has(key)) open.push({what: `wrong ${what}`, at: range(key)});
  for (const key of [...want, ...[...wantSpans.keys()].map((k) => `span:${k}`)]) {
    const [start, end] = range(key);
    if (after.matched.has(key) || !all.some(({node}) => start >= node.startIndex && end <= node.endIndex)) continue;
    open.push({what: `no match for tsc's ${key.split(':')[0]}`, at: [start, end]});
  }
  const gained = [...after.matched].filter((key) => !before.matched.has(key));
  const wrongGone = [...before.wrong.keys()].filter((key) => !after.wrong.has(key)).length;
  const note = `${gained.length} more nodes match tsc, ${wrongGone} wrong ones gone`;
  if (!all.length) return {verdict: 'unjudged', note, reasons: [{what: 'the same nodes in another order', at: [0, 0]}]};
  if (open.length) return {verdict: 'unjudged', note, reasons: open};
  return {verdict: 'better', note, reasons: gained.map((key) => ({what: `matches ${key.split(':')[0]}`, at: range(key)}))};
}

// --- the accepted list --------------------------------------------------------------------

export function readAccepted(file) {
  const {accepted} = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const e of accepted) {
    for (const k of ['file', 'old', 'new']) if (!/^[0-9a-f]{64}$/.test(e[k])) throw new Error(`${file}: an entry's "${k}" is not a sha256`);
    for (const k of ['reason', 'pr', 'ruling']) if (!e[k]) throw new Error(`${file}: an entry has no "${k}"`);
  }
  return new Map(accepted.map((e) => [`${e.file}:${e.old}:${e.new}`, e]));
}

// --- the run ------------------------------------------------------------------------------

function parseArgs(argv) {
  const a = {old: null, new: ROOT, paths: [], lists: [], accepted: path.join(ROOT, 'scripts/tree-compare.accepted.json'), timeout: 30,
    jobs: Math.max(1, Math.min(8, os.availableParallelism() - 1)), show: 3, json: null};
  const number = (k, v) => {
    if (!/^\d+$/.test(v) || (k !== '--show' && +v < 1)) throw new Error(`${k} needs a whole number`);
    return +v;
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (!k.startsWith('--')) {
      a.paths.push(path.resolve(k)); continue;
    }
    if (i + 1 >= argv.length) throw new Error(`${k} needs a value`);
    const v = argv[++i];
    if (k === '--old' || k === '--new') a[k.slice(2)] = v;
    else if (k === '--accepted' || k === '--json') a[k.slice(2)] = path.resolve(v);
    else if (k === '--timeout' || k === '--jobs' || k === '--show') a[k.slice(2)] = number(k, v);
    else if (k === '--files') a.lists.push(v);
    else throw new Error(`unknown argument ${k}`);
  }
  if (!a.old) throw new Error('--old REV is required');
  for (const list of a.lists) {
    const lines = fs.readFileSync(list, 'utf8').split(/\r?\n/).filter(Boolean);
    for (const line of lines) a.paths.push(path.resolve(path.dirname(list), line));
  }
  return a;
}

// The TypeScript files under `dir`. Links, node_modules and .git are skipped.
function walk(dir, found, unreadable) {
  let entries;
  try {
    entries = fs.readdirSync(dir, {withFileTypes: true});
  } catch (e) {
    unreadable.push({file: dir, why: e.code ?? e.message});
    return;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== 'node_modules' && e.name !== '.git') walk(p, found, unreadable);
    } else if (e.isFile() && EXTS.has(path.extname(p))) found.add(p);
  }
}

// Every named file and every file in a named folder, once per content and dialect.
function collect(paths) {
  const found = new Set();
  const unreadable = [];
  for (const p of paths) {
    try {
      if (fs.statSync(p).isDirectory()) walk(p, found, unreadable);
      else if (EXTS.has(path.extname(p))) found.add(p);
      else unreadable.push({file: p, why: 'not a .ts, .tsx, .mts or .cts file'});
    } catch (e) {
      unreadable.push({file: p, why: e.code ?? e.message});
    }
  }
  const files = {ts: [], tsx: []};
  const seen = new Set();
  let duplicates = 0;
  for (const f of [...found].sort()) {
    const dialect = f.endsWith('.tsx') ? 'tsx' : 'ts';
    let id;
    try {
      id = dialect + sha256(fs.readFileSync(f));
    } catch (e) {
      unreadable.push({file: f, why: e.code ?? e.message}); continue;
    }
    if (seen.has(id)) duplicates++;
    else files[dialect].push(f);
    seen.add(id);
  }
  return {files, unreadable, duplicates};
}

function runDiffer(differ, mode, sos, dialect, timeout, last, input) {
  const r = spawnSync(differ, [mode, ...sos, DIALECTS[dialect][1], String(timeout), String(last)], {input, maxBuffer: 1 << 30});
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`tree-diff ${mode} failed (${r.signal ?? r.status}): ${r.stderr.toString().trim()}`);
  return r.stdout.toString();
}

function judgeFile(file, dialect, differ, sos, args, accepted) {
  let text = '';
  const sha = {};
  const unjudged = (what) => ({verdict: 'unjudged', reasons: [{what, at: [0, 0]}]});
  let result;
  try {
    const bytes = fs.readFileSync(file);
    text = bytes.toString('utf8');
    sha.file = sha256(bytes);
    // both parses finished in time once; a busy machine may need longer now
    const dumps = runDiffer(differ, 'dump', sos, dialect, args.timeout * 4, file).split('\n--\n');
    [sha.old, sha.new] = dumps.map((d) => sha256(dialect, '\n', d.trim()));
    if (!Buffer.from(text, 'utf8').equals(bytes)) result = unjudged('the file is not UTF-8');
    else {
      const offset = offsets(bytes, text);
      result = judge(text, dialect === 'tsx', readTree(dumps[0], offset), readTree(dumps[1], offset));
    }
  } catch (e) {
    // whatever goes wrong with one file, the others still count
    const deep = e instanceof RangeError && /call stack/.test(e.message);
    result = unjudged(deep ? 'nested too deeply to judge' : `could not be judged: ${e.message}`);
  }
  const lineStarts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) lineStarts.push(i + 1);
  for (const r of result.reasons) {
    let lo = 0;
    let hi = lineStarts.length;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (lineStarts[mid] <= r.at[0]) lo = mid;
      else hi = mid;
    }
    r.line = lo + 1;
    r.text = text.slice(r.at[0], Math.min(r.at[1], r.at[0] + 80));
  }
  const entry = result.verdict === 'worse' && accepted.get(`${sha.file}:${sha.old}:${sha.new}`);
  return {file, sha, ...result, ...(entry && {verdict: 'accepted', entry})};
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const accepted = readAccepted(args.accepted);
  const {files, unreadable, duplicates} = collect(args.paths);
  fs.mkdirSync(path.join(CACHE, 'src'), {recursive: true});
  const builds = [sourceDir(args.old), sourceDir(args.new)];
  const dialects = Object.keys(DIALECTS).filter((d) => files[d].length);
  const [differ, ...compiled] = await Promise.all([buildDiffer(), ...dialects.map((d) => Promise.all(builds.map((b) => buildGrammar(b, d))))]);
  const total = {compared: 0, oldErrors: 0, newErrors: 0, bytes: 0};
  const results = [];
  for (const [i, dialect] of dialects.entries()) {
    const sos = compiled[i];
    const lines = runDiffer(differ, 'compare', sos, dialect, args.timeout, args.jobs, files[dialect].join('\0') + '\0').trim().split('\n');
    const done = lines.pop().split(' ');
    if (done[0] !== 'done') throw new Error('tree-diff stopped before the end');
    ['compared', 'oldErrors', 'newErrors', 'bytes'].forEach((k, n) => total[k] += +done[n + 1]);
    for (const line of lines) {
      const [index, before, after] = line.split(' ');
      const file = files[dialect][+index];
      const plain = (verdict, what) => results.push({file, verdict, reasons: [{what, at: [0, 0], line: 1, text: ''}]});
      if (before === 'unread') unreadable.push({file, why: 'could not be read'});
      else if (before !== 'ok' && after !== 'ok') plain('broken', `both builds failed: ${before} and ${after}`);
      else if (after !== 'ok') plain('worse', `${after} in the new build only`);
      else if (before !== 'ok') plain('unjudged', `${before} in the old build only, so there is no old tree to compare with`);
      else results.push(judgeFile(file, dialect, differ, sos, args, accepted));
    }
  }
  results.sort((a, b) => (a.file < b.file ? -1 : 1));
  report(args, builds, total, results, unreadable, duplicates);
}

function report(args, builds, total, results, unreadable, duplicates) {
  const of = (verdict) => results.filter((r) => r.verdict === verdict);
  const show = (p) => {
    const rel = path.relative(process.cwd(), p);
    return rel.startsWith('..') ? p : rel;
  };
  for (const verdict of ['worse', 'accepted', 'unjudged', 'broken', 'better']) {
    for (const r of of(verdict)) {
      console.log(`${verdict.toUpperCase()} ${show(r.file)}`);
      if (r.entry) console.log(`  accepted in ${r.entry.pr}: ${r.entry.reason}`);
      if (r.note) console.log(`  ${r.note}`);
      for (const x of r.reasons.slice(0, args.show)) {
        console.log(`  line ${x.line}: ${x.what} ${x.text ? JSON.stringify(x.text) : ''}`.trimEnd());
      }
      if (r.reasons.length > args.show) console.log(`  and ${r.reasons.length - args.show} more`);
    }
  }
  for (const u of unreadable) console.log(`UNREADABLE ${show(u.file)}: ${u.why}`);
  const count = Object.fromEntries(['worse', 'accepted', 'unjudged', 'broken', 'better', 'rejected'].map((v) => [v, of(v).length]));
  const size = `${(total.bytes / 1e6).toFixed(0)} MB, ${duplicates} duplicates skipped`;
  console.log(`${builds[0].name} -> ${builds[1].name}: ${total.compared} files compared (${size})`);
  console.log(`files with an ERROR: ${total.oldErrors} -> ${total.newErrors}`);
  console.log(`changed: ${count.worse} worse, ${count.accepted} accepted losses, ${count.unjudged} unjudged, ` +
    `${count.broken} broken, ${count.better} better, ${count.rejected} that tsc rejects`);
  let code = 0;
  if (count.worse) code = 1;
  else if (unreadable.length || count.broken || !total.compared) code = 2;
  else if (count.unjudged) code = 3;
  if (!total.compared) console.log('no file was compared');
  if (args.json) {
    const full = {old: builds[0].name, new: builds[1].name, exit: code, ...total, duplicates, count, unreadable, changed: results};
    fs.writeFileSync(args.json, JSON.stringify(full, null, 1) + '\n');
  }
  process.exitCode = code;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await main();
  } catch (e) {
    console.error(`tree-compare: ${e.message}`);
    process.exitCode = 2;
  }
}
