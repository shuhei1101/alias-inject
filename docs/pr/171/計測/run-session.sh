#!/bin/sh
# プラグインを一時のフォルダへコピーして入口を register.session.tsx に差し替え、claude-balancer で借りたアカウントの `claude -p` に Read を繰り返させて、
# 最初の prompt.submit と、Read のたびに呼ぶ 2 回目以降の prompt.submit の待ち時間を debug log から集める。
# 条件 fixture（既定）は、単語 2,500 個の用語の YAML（1 単語 1 ファイル）と設定を PR #167 の gen-data.mjs で作り、コピーの readConfigPath が返却するパスだけを計測用の設定に書き換える。
# 条件 real は、利用者の端末の設定をそのまま読み込み、第 5 引数のフォルダ（省略したらリポジトリの直下）を作業場所にする
# 第 4 引数に breakdown を指定すると、patch-breakdown.py で区間の時刻を debug log に出す
# 環境変数 MEASURE_SESSIONS（既定 1）に 2 以上を指定すると、1 回の貸与の中で同じプラグインのコピーのセッションを続けて起動する（2 回目以降は前のセッションが単語を保存した状態）。セッションごとの行の頭に `session {番号}` を付ける
# 使い方: sh run-session.sh {リポジトリの直下}（省略したら作業ディレクトリ） {Read させる回数（既定 5）} {条件 fixture / real（既定 fixture）} {breakdown（省略可）} {条件 real の作業場所（省略可）}
set -eu
root=$(cd "${1:-.}" && pwd)
count=${2:-5}
condition=${3:-fixture}
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d /tmp/alias-inject-measure-XXXXXX)
trap 'rm -rf "$work"' EXIT
cp -r "$root/.claude-plugin" "$root/hooks" "$root/package.json" "$work/"
cp "$here/register.session.tsx" "$work/hooks/register.tsx"
if [ "${4:-}" = breakdown ]; then python3 "$here/patch-breakdown.py" "$work/hooks"; fi
mkdir -p "$work/data"
echo "計測の条件 $condition"
echo "作業場所 ${5:-$root}"
if [ "$condition" = real ]; then
  # Read させるファイルは一時のフォルダに配置する
  echo sample > "$work/data/sample.txt"
  session_dir=${5:-$root}
else
sed -i "s#const explicit = \[fromSettings, await readEnvValue(\$, location.envName)\].find(isNonEmptyString)#const explicit = location.envName === 'ALIAS_INJECT_CONFIG' ? '$work/data/settings.yaml' : '$work/data/project-index-settings.yaml'#" "$work/hooks/lib/config.ts"
grep -q "const explicit = location.envName === 'ALIAS_INJECT_CONFIG'" "$work/hooks/lib/config.ts"
node "$root/docs/pr/167/計測/gen-data.mjs" "$work/data"
session_dir=$work/data
fi
uname -sr
claude --version
cd "$session_dir"
echo "負荷平均（前） $(cat /proc/loadavg)（CPU $(nproc) 個）"
sessions=${MEASURE_SESSIONS:-1}
export work count
claude-balancer exec --client ai-monitor --kind short -- sh -c '
  i=1
  while [ "$i" -le "$0" ]; do
    claude -p --model haiku --plugin-dir "$work" --allowedTools Read --debug-file "$work/debug.$i.log" \
      "Use the Read tool to read $work/data/sample.txt $count times. Make exactly one Read call per response and never batch calls. After the last read, reply with just: done" < /dev/null > "$work/answer.$i.txt" 2>&1 || true
    i=$((i + 1))
  done' "$sessions" || true
echo "負荷平均（後） $(cat /proc/loadavg)"
i=1
while [ "$i" -le "$sessions" ]; do
  echo "session $i $(cat "$work/answer.$i.txt")"
  grep 'alias-inject' "$work/debug.$i.log" | grep -v 'alias-inject-measure' | grep -i -E 'failed|読み込めません|できません' | head -10 | sed "s/^/session $i /" || true
  grep -o 'alias-inject-measure.*' "$work/debug.$i.log" | sed "s/^/session $i /" || { echo "session $i 計測の行がありません"; exit 1; }
  i=$((i + 1))
done
