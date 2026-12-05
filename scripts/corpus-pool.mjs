#!/usr/bin/env node
/**
 * A stratified pool of pinned TypeScript repositories for sampled differential runs
 * (docs/differential.md, "Sampled runs").
 *
 *   build   search GitHub by stratum, pin each pick to its default branch's HEAD, write the pool
 *   refresh re-pin every entry of an existing pool to its current HEAD (keeps the draw order)
 *   draw    write the corpora for one ISO week: a fixed slice of the pool's seeded shuffle,
 *           so every repository is drawn once per cycle and any week can be replayed
 *
 * Usage:
 *   node scripts/corpus-pool.mjs build   [--out FILE] [--per-stratum N] [--seed S]
 *   node scripts/corpus-pool.mjs refresh [--pool FILE]
 *   node scripts/corpus-pool.mjs draw    [--pool FILE] [--week YYYY-Www] [--n N] --out FILE
 *
 * Pool file (default scripts/ts-differential.pool.json):
 *   { version, built: "YYYY-MM-DD", seed, entries: [{ name, repo, sha, subdir, stratum, license }] }
 * The draw writes a plain corpora array that `ts-differential.mjs --corpora FILE` reads.
 * build and refresh call the GitHub API through `gh` (GH_TOKEN or a gh login).
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const POOL_PATH = path.join(ROOT, 'scripts', 'ts-differential.pool.json');
const CORPORA_PATH = path.join(ROOT, 'scripts', 'ts-differential.corpora.json');
const POOL_VERSION = 1;

// Each stratum is one GitHub search; BASE bounds activity and checkout size (KB).
const BASE = 'language:TypeScript fork:false archived:false size:<150000';
const STRATA = {
  'stars-20-200': 'stars:20..200',
  'stars-200-2k': 'stars:201..2000',
  'stars-2k-20k': 'stars:2001..20000',
  'stars-20k+': 'stars:>20000',
  react: 'topic:react stars:>50',
  decorators: 'topic:nestjs stars:>20',
  angular: 'topic:angular stars:>20',
  deno: 'topic:deno stars:>20',
  types: 'topic:typescript-definitions stars:>5',
};

function die(msg) {
  process.stderr.write(`corpus-pool: ${msg}\n`);
  process.exit(2);
}

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  const o = { cmd, out: null, pool: POOL_PATH, perStratum: 20, seed: null, week: null, n: 20 };
  const valued = { '--out': 'out', '--pool': 'pool', '--per-stratum': 'perStratum', '--seed': 'seed', '--week': 'week', '--n': 'n' };
  for (let i = 0; i < rest.length; i++) {
    const k = valued[rest[i]];
    const v = rest[i + 1];
    if (!k) die(`unknown argument: ${rest[i]}`);
    if (v === undefined || v.startsWith('--')) die(`${rest[i]} needs a value`);
    o[k] = v;
    i++;
  }
  for (const k of ['perStratum', 'n']) {
    o[k] = Number(o[k]);
    if (!Number.isInteger(o[k]) || o[k] < 1) die(`--${k === 'n' ? 'n' : 'per-stratum'} must be a positive integer`);
  }
  if (!['build', 'refresh', 'draw'].includes(cmd)) die('usage: corpus-pool.mjs build|refresh|draw [options] (see the header)');
  return o;
}

// mulberry32 over a string hash: a small seeded PRNG, the same on every platform.
function rng(seedText) {
  let h = 1779033703 ^ seedText.length;
  for (let i = 0; i < seedText.length; i++) {
    h = Math.imul(h ^ seedText.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(items, rand) {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function gh(args) {
  try {
    return JSON.parse(execFileSync('gh', ['api', ...args], { encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] }));
  } catch (e) {
    throw new Error(`gh api ${args.join(' ')} failed: ${(e.stderr || e.message).toString().trim().split('\n')[0]}`);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function headSha(repo) {
  const r = gh([`repos/${repo}/commits/HEAD`]);
  if (!/^[0-9a-f]{40}$/.test(r.sha ?? '')) throw new Error(`no 40-char HEAD sha for ${repo}`);
  return r.sha;
}

function nameFor(repo) {
  return repo.toLowerCase().replace(/[^a-z0-9._-]+/g, '-');
}

function isoDate(d) {
  return d.toISOString().slice(0, 10);
}

async function build(o) {
  const seed = o.seed ?? isoDate(new Date());
  const rand = rng(`pool:${seed}`);
  const since = isoDate(new Date(Date.now() - 180 * 864e5));
  // Repositories the corpora already pin are not searched again; the expansion set joins as is.
  const corpora = JSON.parse(fs.readFileSync(CORPORA_PATH, 'utf8')).filter((c) => c.repo);
  const seen = new Set(corpora.map((c) => c.repo.toLowerCase()));
  // The expansion set joins the pool as its own stratum, with its pins and subdirs.
  const entries = corpora.filter((c) => c.set === 'expansion')
    .map(({ name, repo, sha, subdir }) => ({ name, repo, sha, subdir: subdir ?? '', stratum: 'curated', license: null }));
  for (const [stratum, q] of Object.entries(STRATA)) {
    const query = `${BASE} pushed:>${since} ${q}`;
    const first = gh(['-X', 'GET', 'search/repositories', '-f', `q=${query}`, '-f', 'per_page=100', '-f', 'page=1']);
    const pages = Math.max(1, Math.min(10, Math.ceil(first.total_count / 100)));
    const candidates = [];
    // Two random result pages per stratum (search has no random order and caps at 1,000).
    for (const page of shuffle([...Array(pages).keys()].map((i) => i + 1), rand).slice(0, 2)) {
      const res = page === 1 ? first : gh(['-X', 'GET', 'search/repositories', '-f', `q=${query}`, '-f', 'per_page=100', '-f', `page=${page}`]);
      candidates.push(...res.items);
      await sleep(2500); // search API: 30 requests a minute
    }
    let got = 0;
    for (const item of shuffle(candidates, rand)) {
      if (got >= o.perStratum) break;
      const repo = item.full_name;
      if (seen.has(repo.toLowerCase())) continue;
      seen.add(repo.toLowerCase());
      let sha;
      try {
        sha = headSha(repo);
      } catch (e) {
        process.stderr.write(`skip ${repo}: ${e.message}\n`);
        continue;
      }
      let name = nameFor(repo);
      if (entries.some((e) => e.name === name)) name = `${name}-${sha.slice(0, 7)}`;
      entries.push({ name, repo, sha, subdir: '', stratum, license: item.license?.spdx_id ?? null });
      got++;
    }
    process.stderr.write(`[${stratum}] ${got} of ${candidates.length} candidates (${first.total_count} matches)\n`);
  }
  const out = o.out ?? POOL_PATH;
  fs.writeFileSync(out, JSON.stringify({ version: POOL_VERSION, built: isoDate(new Date()), seed, entries }, null, 1) + '\n');
  process.stderr.write(`wrote ${entries.length} entries to ${path.relative(process.cwd(), out)}\n`);
}

function readPool(file) {
  const p = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (p.version !== POOL_VERSION || !Array.isArray(p.entries) || !p.entries.length || !p.built || p.seed === undefined) {
    die(`${file} is not a version ${POOL_VERSION} pool with entries, built and seed`);
  }
  return p;
}

function refresh(o) {
  const p = readPool(o.pool);
  let moved = 0;
  let kept = 0;
  const failed = [];
  for (const e of p.entries) {
    // Curated entries copy the expansion set's pins and subdirs (some pin a release
    // branch, such as TypeScript's src/ on release-5.9): they move with corpora.json only.
    if (e.stratum === 'curated') {
      kept++;
      continue;
    }
    // A repository that is gone, empty or unreachable keeps its pin; the rest still move.
    try {
      const sha = headSha(e.repo);
      if (sha !== e.sha) moved++;
      e.sha = sha;
    } catch (err) {
      failed.push(`${e.name}: ${err.message}`);
    }
  }
  fs.writeFileSync(o.pool, JSON.stringify(p, null, 1) + '\n');
  process.stderr.write(`re-pinned ${p.entries.length - kept - failed.length} entries (${moved} moved); kept ${kept} curated pins\n`);
  if (failed.length) {
    process.stderr.write(`kept the old pin of ${failed.length} entries that failed:\n  ${failed.join('\n  ')}\n`);
    process.exit(1);
  }
}

// ISO 8601 week -> the Monday it starts on (UTC).
function weekStart(week) {
  const m = /^(\d{4})-W(\d{2})$/.exec(week);
  if (!m) die(`--week must look like 2026-W49, got ${week}`);
  const [year, wk] = [Number(m[1]), Number(m[2])];
  const monday = (y) => {
    const jan4 = new Date(Date.UTC(y, 0, 4));
    return new Date(jan4.getTime() - ((jan4.getUTCDay() + 6) % 7) * 864e5);
  };
  // A year has 52 or 53 ISO weeks: as many as fit before next year's week 1.
  const weeks = Math.round((monday(year + 1) - monday(year)) / (7 * 864e5));
  if (wk < 1 || wk > weeks) die(`${week} does not exist: ${year} has ${weeks} ISO weeks`);
  return new Date(monday(year).getTime() + (wk - 1) * 7 * 864e5);
}

function draw(o) {
  if (!o.out) die('draw needs --out FILE');
  const p = readPool(o.pool);
  const week = o.week ?? isoWeek(new Date());
  const k = Math.floor((weekStart(week) - weekStart(isoWeek(new Date(`${p.built}T00:00:00Z`)))) / (7 * 864e5));
  if (k < 0) die(`${week} is before the pool was built (${p.built})`);
  const order = shuffle(p.entries, rng(`draw:${p.seed}`));
  const n = Math.min(o.n, order.length);
  const start = (k * n) % order.length;
  const picked = [...order, ...order].slice(start, start + n);
  fs.writeFileSync(o.out, JSON.stringify(picked.map(({ name, repo, sha, subdir }) => ({ name, repo, sha, subdir })), null, 1) + '\n');
  process.stderr.write(`${week}: week ${k} of the pool built ${p.built}, entries ${start}..${start + n - 1} (mod ${order.length}) -> ${o.out}\n`);
}

// The ISO 8601 week a date falls in, as YYYY-Www.
function isoWeek(date) {
  const t = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  t.setUTCDate(t.getUTCDate() + 3 - ((t.getUTCDay() + 6) % 7)); // the week's Thursday
  const year = t.getUTCFullYear();
  const wk = 1 + Math.round((t - weekStart(`${year}-W01`)) / (7 * 864e5));
  return `${year}-W${String(wk).padStart(2, '0')}`;
}

const o = parseArgs(process.argv.slice(2));
try {
  if (o.cmd === 'build') await build(o);
  else if (o.cmd === 'refresh') refresh(o);
  else draw(o);
} catch (e) {
  die(e.message);
}
