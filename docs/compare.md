# Comparing two versions of the grammar

`scripts/tree-compare.mjs` answers one question about a grammar change: does any code parse worse
than before? It parses the same files with two versions of the grammar, finds every file whose
tree changed, and looks for a loss in each one with the TypeScript parser (typescript 5.9.3) as the
judge. It never says that a change is good. Rules for that let bad changes through each time they
were reviewed, so every other changed file is left for you to read.

The [tsc differential](differential.md) finds ERRORs in one version, and
[tree accuracy](accuracy.md) measures one version against tsc. Neither says which files changed.

```sh
npm ci
npm run compare -- --old origin/main path/to/typescript/code
```

`--old` and `--new` take a commit, or a directory that starts with `.` or `/`. `--new` is this
checkout by default, so run `npx tree-sitter generate` in `typescript` and `tsx` first. It needs a
C compiler on Linux. Compiled parsers are kept in `~/.cache/tree-sitter-typescript-compare`. Every
option is listed at the top of the script. In a folder, links, `node_modules` and `.git` are skipped,
and files with the same content are compared once.

## Verdicts

A file whose tree changed gets one of these:

- **worse**: tsc accepts the file, and one of these is true:
  - there is a new ERROR or MISSING node outside the old ERRORs;
  - a node that matched tsc no longer does;
  - there is a new wrong node outside the old ERRORs.

  Each loss counts by itself, so a fix on one line never hides a loss on another. A file on which
  only the new version crashes, or takes over 30 seconds, is worse too.
- **accepted**: worse, but listed in `scripts/tree-compare.accepted.json`.
- **read**: no loss was found, but the tree changed, so read it yourself. This is what a good fix gets.
  So does a bad change that the rules do not see: a wrong tree where an ERROR was, a node with a new
  name that the rules do not compare, or anything in JSX or a mapped type. The same goes for a file
  that could not be judged, or on which only the old version crashed or ran out of time.
- **broken**: both versions crash or run out of time.
- **rejected**: tsc does not accept the file, so there is nothing to compare with.

Nodes are matched by the rules of [tree accuracy](accuracy.md#method), its span check included.

| Exit code | Meaning |
|---|---|
| 0 | no tree changed, except in accepted losses and in files that tsc rejects |
| 1 | something is worse |
| 2 | a file could not be read, both versions failed on one, or the run itself failed |
| 3 | no loss was found, but trees changed: read those files |

## Accepting a loss

An entry in `scripts/tree-compare.accepted.json` holds the sha256 of the file, of its old tree and
of its new tree (`--json` prints all three), with the reason, the pull request and who accepted it.
If the file, or either tree, is ever different, the entry no longer applies and the loss counts
again. Accept a loss only when the maintainer has ruled on it.

## Limits

- It finds only what the files you give it contain. In #184 and #185, real code showed none of the
  regressions that reviews and generated code found.
- tsc's nodes have no field names, so a missing or renamed field on a node that newly matches is not
  reported as a loss. The corpus tests check fields.
- A change that touches many files leaves many to read. Under each one is the number of nodes that
  newly match tsc, but that is only a hint about where to start. Every node that differs is kept for
  `--json`, so a change to most nodes of a large set takes a lot of memory.
- Judging has no time limit. Real files take milliseconds; a made-up chain of 10,000 `.b` took 12 s.
- Files that tsc rejects are parsed and counted, but never judged, so a change there does not affect
  the exit code.
- A parser that ends its own process with `exit(0)` is not noticed: the file is left out of the count.
- The trees come from the tree-sitter version in `node_modules` (0.25.1), for both versions of the
  grammar. The pull request checks use web-tree-sitter 0.27.1.

## Tests

`npm run compare:test` runs the comparer on two versions of #185, one of which is known to be bad,
and on parsers broken on purpose. #185 was not merged, so the versions are patches in
`test/tree-compare`, and the tests generate their parsers first. It is not part of CI.
