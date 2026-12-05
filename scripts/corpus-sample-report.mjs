#!/usr/bin/env node
/**
 * The tracking issue body for weekly sampled differential runs (.github/workflows/corpus-sample.yml).
 *
 *   node scripts/corpus-sample-report.mjs --week 2026-W49 --sample sample.json --results out.json
 *        [--run-url URL] [--previous body.md] [--keep 8] > body.md
 *
 * --sample is the drawn corpora (corpus-pool.mjs draw), --results the differential's --json
 * output. --previous merges the weekly sections of the current body: a section for the same
 * week is replaced, sections are ordered newest week first, and at most --keep are kept, fewer
 * if the body would pass GitHub's 65,536-character limit.
 */

import * as fs from 'node:fs';

const HEADER = [
  '# Weekly corpus sample',
  '',
  'Each week `scripts/corpus-pool.mjs draw` picks 20 pinned repositories from `scripts/ts-differential.pool.json`',
  'and the tsc differential runs on them (docs/differential.md, "Sampled runs"). A divergent file is one tsc',
  'parses with no syntax error and tree-sitter parses with an error: minimize it, confirm it with tsc, and file',
  'one issue per cause. This body is rewritten by the workflow; the newest week is first.',
  '',
].join('\n');

function args(argv) {
  const o = { keep: 8 };
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i].replace(/^--/, '').replace(/-(\w)/g, (_, c) => c.toUpperCase());
    if (argv[i + 1] === undefined) throw new Error(`${argv[i]} needs a value`);
    o[k] = argv[i + 1];
  }
  for (const k of ['week', 'sample', 'results']) if (!o[k]) throw new Error(`--${k} is required`);
  o.keep = Number(o.keep);
  return o;
}

// GitHub rejects an issue body over 65,536 characters; keep a margin.
const MAX_BODY = 60000;

// A file path from a third-party repository, as inline code that nothing in the path can
// close early (a backtick would let `@user` out of the span and mention them) and that
// stays on one line (a newline could forge a `## week` heading).
function code(text) {
  const t = text.replace(/[\r\n\u2028\u2029]/g, '\u2424');
  const fence = '`'.repeat(Math.max(0, ...(t.match(/`+/g) ?? []).map((r) => r.length)) + 1);
  return fence.length > 1 ? `${fence} ${t} ${fence}` : `\`${t}\``;
}

const o = args(process.argv.slice(2));
if (!/^\d{4}-W\d{2}$/.test(o.week)) throw new Error(`--week must look like 2026-W49, got ${o.week}`);
const sample = JSON.parse(fs.readFileSync(o.sample, 'utf8'));
const out = JSON.parse(fs.readFileSync(o.results, 'utf8'));
const byName = new Map(sample.map((c) => [c.name, c]));
const files = out.report.reduce((n, r) => n + r.files, 0);
const divergent = [];
for (const [corpus, rows] of Object.entries(out.results)) {
  const c = byName.get(corpus);
  for (const r of rows) {
    // r.path is relative to the checkout's root (it includes the subdir)
    if (r.cls === 'DIVERGENT') divergent.push(`${c ? `${c.repo}@${c.sha.slice(0, 12)}` : corpus}:${r.path}:${r.row ?? '?'}`);
  }
}

const section = [
  `## ${o.week}`,
  '',
  `${sample.length} repositories, ${files} files, ${divergent.length} divergent (tsc ${out.tsc}, web-tree-sitter ${out.webTreeSitter})${o.runUrl ? `: [run](${o.runUrl})` : ''}.`,
  '',
  ...(divergent.length ? divergent.slice(0, 50).map((d) => `- [ ] ${code(d)}`) : ['No divergent file.']),
  ...(divergent.length > 50 ? [`- ... ${divergent.length - 50} more in the run's artifact`] : []),
  '',
  `<details><summary>Repositories</summary>\n\n${sample.map((c) => `- ${c.repo}@${c.sha}${c.subdir ? ` (${c.subdir})` : ''}`).join('\n')}\n\n</details>`,
  '',
].join('\n');

let earlier = [];
if (o.previous && fs.existsSync(o.previous)) {
  // A body edited in the web UI can come back with CRLF line ends.
  const prev = fs.readFileSync(o.previous, 'utf8').replace(/\r\n/g, '\n');
  earlier = prev.split(/^(?=## \d{4}-W\d{2}$)/m).slice(1).filter((s) => !s.startsWith(`## ${o.week}\n`));
}
// Newest week first, whatever order the weeks were run in (a hand-run old week sorts below).
const weekOf = (s) => s.slice(3, 11);
let sections = [section, ...earlier].sort((a, b) => weekOf(b).localeCompare(weekOf(a)));
const render = () => [HEADER, ...sections].join('\n').replace(/\n{3,}/g, '\n\n');
// Drop the oldest other weeks until --keep sections are left and the body fits; this run's
// section always stays.
while (sections.length > 1 && (sections.length > Math.max(1, o.keep) || render().length > MAX_BODY)) {
  const others = sections.filter((s) => s !== section);
  const oldest = others.reduce((m, s) => (weekOf(s) < weekOf(m) ? s : m));
  sections = sections.filter((s) => s !== oldest);
}
process.stdout.write(render());
