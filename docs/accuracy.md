# Tree accuracy against tsc

The [tsc differential](differential.md) asks whether a file has a parse error. It cannot see a
wrong tree that has no ERROR in it, such as `a + b!` read as `(a + b)!`, and most of this fork's
recent fixes were wrong trees of that kind. `scripts/tree-accuracy.mjs` measures them: it compares
the nodes this grammar builds with the nodes the TypeScript parser builds for the same file.
To see which files a grammar change affects, and which of them get worse, see [comparing two versions](compare.md).

## Method

- **Oracle**: `ts.createSourceFile` (typescript 5.9.3, pinned in `package-lock.json`). It is the
  TypeScript parser itself, with no type check.
- **Files**: every `.ts`/`.tsx`/`.mts`/`.cts` file in the differential's pinned corpora that tsc
  parses with no diagnostics: 14,533 files from Effect, Zod, Excalidraw and VS Code `src/`.
  The differential's extra set is left out unless `--set extra` is given (see
  [Extra corpora](#extra-corpora)).
- **Unit**: a node as `(category, start, end)`. Each side's node kinds map to shared categories
  (binary, unary, await, non_null, member, subscript, call, new, cast, type_assertion, ternary,
  instantiation, arrow, parenthesized, yield, spread, and the union, intersection, function,
  constructor, conditional, array, tuple, operator, predicate, parenthesized and import types). Spans are
  exact UTF-16 offsets on both sides.
- **Precision** = matched / nodes this grammar emits. **Recall** = matched / nodes tsc emits.
  A wrong nesting costs both: the wrong node is unmatched and tsc's node is missing.

A few differences are conventions the grammar cannot change. They are left out on both sides:
comma expressions, `typeof` operands in types, JSX, interface `extends` and `implements` lists
(types here, expressions in tsc), statement conditions (`if (x)` is parenthesized here), inner
union or intersection nodes (tsc's are flat), the inner parts of a qualified name (`a.b` and
`a.b.c` in `a.b.c.d.E` are `member_expression`s here, from the JavaScript grammar, and
`QualifiedName`s in tsc), and the predicate inside `asserts x is T` (one `TypePredicate` in tsc,
an `asserts` around a `type_predicate` here, counted once). What remains is a small constant
floor, so the change between builds is the signal.

One difference is mapped instead: in a destructuring assignment (`[a = 1, ...b] = x`,
`({p: a = 1} = x)`, `for ([a] of x)`), tsc builds an array or object literal whose defaults are
`=` BinaryExpressions and whose rests are spread elements, and this grammar builds a pattern.
There, an `assignment_pattern` counts as `binary` and a `rest_pattern` as `spread`, so both
sides are still compared (a declaration's or parameter's pattern is tsc's binding pattern and
is not counted).

### Span check

`--spans` adds a second, kind-agnostic comparison as a triage aid: every tsc node and every
named node here, compared by span alone. It finds wrong trees in node kinds the categories do
not cover. Leaves, list wrappers that only one side has, and the layout conventions of each
grammar (decorators beside a method, `?:` annotations, `for (let …;` declaration lists, a
same-line comment after a statement, and others listed in the script) are left out on both
sides. A comment after the `}` of a method, function expression, arrow or static block body
still counts: there it belongs outside the body (#115); after a function declaration it is
the statement convention. `--show-span KINDS` prints up to `--show N` (default
5) unmatched spans of each named kind, by tree-sitter or tsc kind name. Span numbers are not
part of the results below; on the corpora, every unmatched span the check found was either a
convention, now filtered, or a bug that is now fixed (#115).

`--files LIST` measures the files named in a list instead of the corpora: one path per line,
relative to the list's directory, identical content measured once per dialect. Files it leaves
out (no TypeScript extension, unreadable, over 2 MB) are reported, and a list with nothing to
measure is an error. Over 41,591 parse-clean local TypeScript files, with the
#116 build, it finds 2 wrong and 2 missed nodes and 2 unmatched spans on each side, all from
one fixture's `unique symbol[]`, a type tsc's checker rejects.

## Results

Each row is a build of that commit's committed `src/`, measured over 6,219,008 tsc nodes.
"Wrong" counts nodes this grammar emits that tsc does not have. "Missed" counts tsc nodes this
grammar does not reproduce. "Error files" counts files tsc accepts that contain an ERROR or
MISSING node.

| Build | Commit | Precision % | Recall % | Wrong | Missed | Error files |
|---|---|---|---|---|---|---|
| upstream v0.23.2 | f975a62 | 99.721 | 99.790 | 17,344 | 13,071 | 231 |
| fork seed (marionebl base) | 53071c9 | 99.868 | 99.881 | 8,214 | 7,371 | 17 |
| fork v0.24.0 | aabbc68 | 99.880 | 99.886 | 7,480 | 7,090 | 1 |
| #81 readonly precedence | 85f779e | 99.916 | 99.921 | 5,241 | 4,892 | 1 |
| #86, #89 asserts | 31f7f61 | 99.916 | 99.921 | 5,241 | 4,892 | 1 |
| #91 prefix op before `f<T>(x)` | 4fbb2d0 | 99.957 | 99.962 | 2,655 | 2,355 | 1 |
| #94 `await x as T` | 79cc301 | 99.963 | 99.968 | 2,271 | 1,971 | 1 |
| #96 `as` / `satisfies` precedence | 84574d1 | 99.965 | 99.970 | 2,171 | 1,871 | 1 |
| #99 `a + b!` | 713d1ba | 99.990 | 99.995 | 636 | 336 | 1 |
| #102 `x as a.b.C` | 3d86d76 | 99.995 | 99.997 | 290 | 178 | 1 |
| #107 `([B?])` | 43fed12 | 99.997 | 99.998 | 187 | 96 | 0 |
| #110 `import('m').A` type | a0bcea7 | 100.000 | 100.000 | 9 | 7 | 0 |
| #111 `import_type` node | 24749bf | 100.000 | 100.000 | 9 | 7 | 0 |
| #112 `new A!()` | d558bd2 | 100.000 | 100.000 | 1 | 1 | 0 |
| #116 comments after a body | 2387388 | 100.000 | 100.000 | 0 | 0 | 0 |
| `main` on 2026-12-28 | 21ca5ca | 100.000 | 100.000 | 0 | 0 | 0 |

Every merged fix either improved both numbers or left them unchanged. #86 and #89 fixed `asserts`
forms that these corpora do not use. From upstream v0.23.2 to #116, wrong nodes fell from
17,344 to 0 and missed nodes from 13,071 to 0, and no file tsc accepts has an ERROR. The raw
numbers, per category, are in `scripts/tree-accuracy.history.json`. The rows up to #116 were
re-measured on 2026-11-18, when the `asserts` predicate and the deeper parts of qualified names became
conventions (the latter changes only plewg's row: 33 member nodes inside its parse errors,
where its error recovery builds a `nested_identifier`; it matters for longer names in other
code); builds before #110 have no import-type node, so each misses tsc's 89 `ImportType`s.

The last mismatches went as follows: 40 `type_predicate`s were the `asserts` convention, now
counted once; #112 fixed `new a.b!.C()` (#100), which accounted for the `new`, `non_null`,
`call` and `member` pairs; and #116 fixed the last one, an arrow function whose span took in
the comment after it (#115). The [span check](#span-check) finds no
remaining mismatch on the corpora either.

## Extra corpora

`--set extra` measures the second pinned set: Angular `packages/` (250ca07), NestJS (bbbfaf1),
Vue core (148fdac) and TanStack Query (816a0aa), 9,632 files tsc parses cleanly. It was added
after the history below, so it is kept out of the default numbers. Since #124 (before it, at
a93e19a, NestJS had 4 wrong, 10 missed and 2 error files, all from `@((…) => …)` decorators).
Measured again at 21ca5ca on 2026-12-28, with the same numbers:

| Corpus | Files | Wrong | Missed | Error files |
|---|---|---|---|---|
| angular | 4,712 | 0 | 0 | 0 |
| nest | 2,351 | 0 | 0 | 0 |
| vue | 493 | 0 | 0 | 0 |
| query | 2,076 | 0 | 0 | 0 |

Angular's last two error files parse now: `abstract override input: any` since #139 (#133), and
`new InjectionToken<<T>(…) => T>(…)` since #140 (#62), which also removed all 6 wrong and
2 missed nodes (they were all in that file).

## TypeScript test suite

`scripts/ts-suite.mjs` (`npm run ts-suite`) turns TypeScript's own tests into a corpus for
`--files`. It fetches microsoft/TypeScript v5.9.3 (c63de15) into the differential's cache,
`tests/cases/compiler` and `tests/cases/conformance` only, and splits each test on its
`// @filename:` directives into one file per part. Lines break as in TypeScript's test harness
(at CRLF if the file has one, else at LF, else at CR), and a byte-order mark does not hide a
directive on line 1, so the parts are tsc's units for all but one test. Each part keeps its
bytes, including the `// @option` lines tsc drops; in a test with mixed line breaks such a
line can hold code tsc did not compile. It writes two lists:

- `list.txt`: every part with a TypeScript extension.
- `list-clean.txt`: the parts of tests with no `.errors.txt` baseline, which compile with no
  errors. An error file in this list is a grammar bug. In `list.txt`, it may instead be a
  construct tsc's parser accepts and its checker rejects, such as a misplaced modifier.

Run it with a bigger stack, because a few stress tests nest deeply enough to overflow the
tree walkers:

```sh
npm run ts-suite
node --liftoff-only --stack-size=60000 scripts/tree-accuracy.mjs --spans \
  --files ~/.cache/tree-sitter-typescript-differential/typescript-suite-c63de15a992d-split/list-clean.txt
```

Grammar at 9ebf7b4 (#135), measured with the destructuring-assignment mapping above (#136):

| List | Files tsc parses cleanly | Precision % | Recall % | Wrong | Missed | Error files |
|---|---|---|---|---|---|---|
| `list.txt` | 12,700 | 99.839 | 99.880 | 246 | 184 | 297 |
| `list-clean.txt` | 6,997 | 99.956 | 99.959 | 30 | 28 | 20 |

Unlike the corpora, these files test edge cases on purpose, so the numbers are a list of
constructs to check, not a measure of real-world accuracy. #122 to #128 came from the
error files in `list-clean.txt`. In its 6,975 files whose tree has no ERROR or MISSING node
(`rootNode.hasError` false; the Error files column above misses a missing anonymous token, as
in #106, and counts 20), 5 nodes are wrong and 2 missed. Before the destructuring-assignment mapping (see [Method](#method)),
every such default and rest counted as missed: about 280 nodes in this list.

The numbers above are for 9ebf7b4. The same lists, measured again later:

| List | Commit | Precision % | Recall % | Wrong | Missed | Error files |
|---|---|---|---|---|---|---|
| `list-clean.txt` | 81dfd72 (after #161) | 99.980 | 99.981 | 14 | 13 | 7 |
| `list-clean.txt` | 21ca5ca (2026-12-28) | 99.991 | 99.987 | 6 | 9 | 6 |
| `list.txt` | 21ca5ca (2026-12-28) | 99.860 | 99.897 | 214 | 158 | 235 |

#155, #160 and #161 each left the `list-clean.txt` counts unchanged.

## Other forks

Measured 2026-12-28 with the rules above, with the same files
and tsc as above. The table includes upstream `master` and every fork on GitHub whose default
branch has a grammar that differs from upstream: 18 of the 206 forks listed that day. The others
are upstream as it was at some past commit. grammar-grove is listed too: its README says it was
forked from upstream and detached from the fork network, so GitHub doesn't list it. Each row is
the tip of the default branch with its committed `typescript/src` and `tsx/src` compiled to wasm
(tree-sitter-cli 0.25.10). Rows are sorted by wrong + missed. A fork's work on other branches is
not measured.

| Fork | Branch | Commit | Committed | Precision % | Recall % | Wrong | Missed | Error files |
|---|---|---|---|---|---|---|---|---|
| **this fork, main** | `main` | 21ca5ca | 2026-12-28 | 100.000 | 100.000 | 0 | 0 | 0 |
| dokimasia | `master` | 839d520 | 2026-10-21 | 99.897 | 99.906 | 6,392 | 5,822 | 127 |
| grammar-grove (detached, see above) | `main` | 5525e5a | 2026-12-26 | 99.883 | 99.887 | 7,258 | 7,023 | 1 |
| volarized | `rift` | e61e859 | 2026-12-08 | 99.871 | 99.882 | 8,037 | 7,361 | 135 |
| marionebl | `master` | 53071c9 | 2026-03-27 | 99.868 | 99.881 | 8,214 | 7,371 | 17 |
| lzehrung | `codegraph-main` | 3329094 | 2026-12-27 | 99.862 | 99.872 | 8,572 | 7,984 | 11 |
| dive2Pro | `master` | a867410 | 2026-01-13 | 99.847 | 99.859 | 9,546 | 8,776 | 162 |
| TobiasBak | `parse-fixes` | 795c315 | 2026-11-10 | 99.779 | 99.833 | 13,756 | 10,378 | 168 |
| vincentkoc | `master` | 2ec69f5 | 2026-11-03 | 99.725 | 99.807 | 17,107 | 11,986 | 247 |
| vmikhailov | `master` | 4f96ecd | 2026-11-10 | 99.733 | 99.794 | 16,625 | 12,801 | 224 |
| bavovna | `master` | e0a41f4 | 2026-10-24 | 99.729 | 99.794 | 16,862 | 12,811 | 231 |
| CaptainEmpower | `master` | 986ee89 | 2026-12-11 | 99.726 | 99.790 | 17,082 | 13,061 | 216 |
| jkrinke | `semclore-1.1` | 372ca0a | 2026-12-14 | 99.726 | 99.790 | 17,082 | 13,063 | 222 |
| tree-sitter (upstream) | `master` | 75b3874 | 2025-01-30 | 99.721 | 99.790 | 17,344 | 13,071 | 231 |
| QuiltLang | `master` | 25f4db1 | 2026-06-12 | 99.721 | 99.790 | 17,344 | 13,071 | 231 |
| HerringtonDarkholme | `master` | c6a1b87 | 2025-04-29 | 99.721 | 99.790 | 17,344 | 13,071 | 229 |
| NzSN | `master` | ad3165c | 2025-02-14 | 99.721 | 99.790 | 17,344 | 13,071 | 231 |
| etchpad | `development` | bf45087 | 2026-03-06 | 99.766 | 99.744 | 14,567 | 15,900 | 239 |
| BrokkAi | `master` | bb76a11 | 2026-10-16 | 99.721 | 99.789 | 17,390 | 13,124 | 224 |
| SegaraRai | `master` | 82b3609 | 2026-09-02 | 99.704 | 99.766 | 18,439 | 14,560 | 180 |
| plewg | `master` | 051c106 | 2026-08-20 | 98.755 | 97.713 | 76,601 | 142,212 | 6,698 |

- marionebl's tip is the commit this fork started from, and its numbers match the fork-seed row
  above exactly. Upstream `master` matches the v0.23.2 release.
- Since the measurement of 2026-11-18, lzehrung's branch moved from f0a42fe (8,865 wrong, 8,019
  missed, 141 error files), and CaptainEmpower, grammar-grove, jkrinke and volarized are new. The
  other 15 rows are the same commits, with the same counts except etchpad's: 2 fewer missed,
  because a rest in a destructuring assignment now counts as tsc's spread.
- Several forks change only queries, packaging or one construct, so their totals equal upstream.
- plewg's committed parser may not have been regenerated from its grammar. That was not checked,
  so treat its row as a measurement of what the branch ships, not of its grammar.
- The full numbers, per category, are in `scripts/tree-accuracy.forks.json`.

## Reproduce

```sh
npm run differential          # once: fetches the pinned corpora into the cache
npm run build:wasm
npm run accuracy              # this checkout
node scripts/tree-accuracy.mjs \
  --build main=tree-sitter-typescript.wasm,tree-sitter-tsx.wasm \
  --build other=/path/other-ts.wasm,/path/other-tsx.wasm \
  --json out.json             # several builds in one pass; tsc parses each file once
```

`--corpus NAME` (repeatable) limits the run to the named corpora, from any set, and
`--set extra` measures the [extra corpora](#extra-corpora) instead of the default ones (and
`--set expansion` the 37-repository expansion set described in [differential.md](differential.md)); `--set`
does not combine with `--corpus` or `--files`. `--show N --show-category CAT` prints mismatched
nodes with their source text. `--spans`, `--show-span KINDS` and `--files LIST` are described
under [Span check](#span-check). A full run of one build takes about two minutes.
