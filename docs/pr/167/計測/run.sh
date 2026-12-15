#!/bin/sh
# 作業ツリーのプラグインを一時のフォルダへコピーし、既存のテストを除いて、このフォルダの *.measure.ts を 1 つずつ tests/measure/*.test.ts として配置し、`claude plugin test` で実行する
# 使い方: sh run.sh {リポジトリの直下}（省略したら作業ディレクトリ）
set -eu
root=$(cd "${1:-.}" && pwd)
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d /tmp/alias-inject-measure-XXXXXX)
trap 'rm -rf "$work"' EXIT
cp -r "$root/.claude-plugin" "$root/hooks" "$root/tests" "$root/package.json" "$root/tsconfig.json" "$work/"
find "$work/tests" -name '*.test.ts' -delete
mkdir -p "$work/tests/measure"
uname -sr
claude --version
rc=0
for file in "$here"/*.measure.ts; do
  rm -f "$work/tests/measure/"*.test.ts
  cp "$file" "$work/tests/measure/$(basename "$file" .measure.ts).test.ts"
  claude plugin test "$work" || rc=1
done
exit $rc
