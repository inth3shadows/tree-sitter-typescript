#!/usr/bin/env bash
# Builds what a GitHub release ships: a Wasm file per grammar and a tarball of the
# committed source. Uses the tree-sitter CLI pinned in package-lock.json (run `npm ci`
# first), so a new CLI release can't change or break a release here.
#
# Usage: scripts/release-assets.sh NAME   (writes *.wasm and NAME.tar.gz to the repo root)
set -euo pipefail

name=${1:?usage: $0 NAME}
cd "$(git rev-parse --show-toplevel)"

for grammar in typescript tsx; do
  npx --no-install tree-sitter build --wasm "$grammar"
done
git ls-files -z | tar -czf "$name.tar.gz" --null -T -
ls -l ./*.wasm "$name.tar.gz"
