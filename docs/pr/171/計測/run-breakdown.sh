#!/bin/sh
# プラグインを一時のフォルダへコピーして入口を register.breakdown.tsx に差し替え、claude-balancer で借りたアカウントの `claude -p` に Read を繰り返させて、
# 最初の prompt.submit と、Read のたびに呼ぶ 2 回目以降の prompt.submit の待ち時間を debug log から集める。
# 単語 2,500 個の用語の YAML（1 単語 1 ファイル）と設定は PR #167 の gen-data.mjs で作り、コピーの readConfigPath が返却するパスだけを計測用の設定に書き換える
# 使い方: sh run-session.sh {リポジトリの直下}（省略したら作業ディレクトリ） {Read させる回数（既定 5）}
set -eu
root=$(cd "${1:-.}" && pwd)
count=${2:-5}
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d /tmp/alias-inject-measure-XXXXXX)
trap 'rm -rf "$work"' EXIT
cp -r "$root/.claude-plugin" "$root/hooks" "$root/package.json" "$work/"
cp "$root/docs/pr/171/計測/register.breakdown.tsx" "$work/hooks/register.tsx"
sed -i "s#const explicit = \[fromSettings, await readEnvValue(\$, location.envName)\].find(isNonEmptyString)#const explicit = location.envName === 'ALIAS_INJECT_CONFIG' ? '$work/data/settings.yaml' : '$work/data/project-index-settings.yaml'#" "$work/hooks/lib/config.ts"
grep -q "const explicit = location.envName === 'ALIAS_INJECT_CONFIG'" "$work/hooks/lib/config.ts"
node "$root/docs/pr/167/計測/gen-data.mjs" "$work/data"
uname -sr
claude --version
cd "$work/data"
echo "負荷平均（前） $(cat /proc/loadavg)（CPU $(nproc) 個）"
claude-balancer exec --client ai-monitor --kind short -- \
  claude -p --model haiku --plugin-dir "$work" --allowedTools Read --debug-file "$work/debug.log" \
  "Use the Read tool to read $work/data/sample.txt $count times. Make exactly one Read call per response and never batch calls. After the last read, reply with just: done" < /dev/null > "$work/answer.txt" 2>&1 || true
echo "負荷平均（後） $(cat /proc/loadavg)"
cat "$work/answer.txt"
grep 'alias-inject' "$work/debug.log" | grep -v 'alias-inject-measure' | grep -i -E 'failed|読み込めません|できません' | head -10 || true
grep -o 'alias-inject-measure.*' "$work/debug.log" || { echo '計測の行がありません'; exit 1; }
