#!/bin/sh
# 利用者の端末の設定で hooks モジュールの中の最初の読み込みの内訳（run-session.sh の breakdown）を測り、
# 続けて同じ YAML を hooks モジュールの外（node・bun・node --jitless）で参照・解析して、同じ負荷の下で比べる
# 使い方: sh run-parse-compare.sh {リポジトリの直下} {条件 real の作業場所}
set -eu
root=$(cd "${1:-.}" && pwd)
here=$(cd "$(dirname "$0")" && pwd)
rm -f /tmp/alias-inject-measure-files.txt
sh "$here/run-session.sh" "$root" 2 real breakdown "$2" | grep -E 'alias-inject-measure|負荷平均|計測の条件|作業場所|Claude Code|Linux'
echo "負荷平均（外の前） $(cat /proc/loadavg)"
for runtime in "node" "bun" "node --jitless"; do
  printf '%s: ' "$runtime"
  $runtime "$here/parse-outside.mjs" "$root"
done
echo "負荷平均（外の後） $(cat /proc/loadavg)"
