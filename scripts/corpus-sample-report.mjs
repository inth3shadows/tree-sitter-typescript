#!/usr/bin/env node
/**
 * The tracking issue body for weekly sampled differential runs (.github/workflows/corpus-sample.yml).
 *
 *   node scripts/corpus-sample-report.mjs --week 2026-W49 --sample sample.json --results out.json
 *        [--run-url URL] [--previous body.md] [--keep 8] > body.md
 *
 * --sample is the drawn corpora (corpus-pool.mjs draw), --results the differential's --json
 * output. The new week's section goes first; --previous keeps up to --keep - 1 earlier weekly
 * sections from the current body (a section for the same week is replaced).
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

const o = args(process.argv.slice(2));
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
  ...(divergent.length ? divergent.slice(0, 50).map((d) => `- [ ] \`${d}\``) : ['No divergent file.']),
  ...(divergent.length > 50 ? [`- ... ${divergent.length - 50} more in the run's artifact`] : []),
  '',
  `<details><summary>Repositories</summary>\n\n${sample.map((c) => `- ${c.repo}@${c.sha}${c.subdir ? ` (${c.subdir})` : ''}`).join('\n')}\n\n</details>`,
  '',
].join('\n');

let earlier = [];
if (o.previous && fs.existsSync(o.previous)) {
  const prev = fs.readFileSync(o.previous, 'utf8');
  earlier = prev.split(/^(?=## \d{4}-W\d{2}$)/m).slice(1).filter((s) => !s.startsWith(`## ${o.week}\n`));
}
process.stdout.write([HEADER, section, ...earlier.slice(0, Math.max(0, o.keep - 1))].join('\n').replace(/\n{3,}/g, '\n\n'));
