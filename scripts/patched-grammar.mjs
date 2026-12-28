// For the tests: a commit's grammar with a patch to `common/define-grammar.js`, generated again.
// Versions that were never merged are kept this way, so the tests need no unmerged commit.
import {execFile, execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {promisify} from 'node:util';

const ROOT = path.resolve(import.meta.dirname, '..');

export async function patchedGrammar(dir, rev, patch) {
  const cli = path.join(ROOT, 'node_modules/tree-sitter-cli/tree-sitter');
  if (!fs.existsSync(cli)) throw new Error('the tree-sitter CLI is missing: run `npm ci` without --ignore-scripts');
  fs.mkdirSync(dir);
  const files = ['common', 'typescript', 'tsx', 'package.json', 'tree-sitter.json'];
  execFileSync('tar', ['-x', '-C', dir], {input: execFileSync('git', ['archive', rev, ...files], {cwd: ROOT, maxBuffer: 1 << 30})});
  execFileSync('patch', ['-s', '-p1', '-i', path.join(ROOT, patch)], {cwd: dir});
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'));
  await Promise.all(['typescript', 'tsx'].map((d) => promisify(execFile)(cli, ['generate'], {cwd: path.join(dir, d)})));
  return dir;
}
