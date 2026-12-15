#!/bin/sh
# プラグインを一時のフォルダへコピーして入口を register.session.tsx に差し替え、claude-balancer で借りたアカウントの `claude -p` に Read を繰り返させて、
# tool.call・turn.step の待ち時間と区間ごとの内訳（patch-handlers.py・patch-entry.py）を debug log から集める。
# 利用者の settings の env（ALIAS_INJECT_CONFIG・PROJECT_INDEX_CONFIG）は Claude Code の環境変数にも入るため、コピーの readConfigPath が返却するパスだけを計測用の設定に書き換える
# 計測の前後の負荷平均を出し、環境変数 MEASURE_DEBUG_COPY にパスがあれば debug log をそのパスへコピーする（区間を超えた回の前後の Claude Code の動きを時刻で確認するため）
# 使い方: sh run-session.sh {リポジトリの直下}（省略したら作業ディレクトリ） {Read させる回数（既定 20）}
set -eu
root=$(cd "${1:-.}" && pwd)
count=${2:-20}
here=$(cd "$(dirname "$0")" && pwd)
work=$(mktemp -d /tmp/alias-inject-measure-XXXXXX)
trap 'rm -rf "$work"' EXIT
cp -r "$root/.claude-plugin" "$root/hooks" "$root/package.json" "$work/"
cp "$here/register.session.tsx" "$work/hooks/register.tsx"
python3 "$here/patch-handlers.py" "$work/hooks/handlers.ts"
python3 "$here/patch-entry.py" "$work/hooks/lib/entry.ts"
sed -i "s#const explicit = \[fromSettings, await readEnvValue(\$, location.envName)\].find(isNonEmptyString)#const explicit = location.envName === 'ALIAS_INJECT_CONFIG' ? '$work/data/settings.yaml' : '$work/data/project-index-settings.yaml'#" "$work/hooks/lib/config.ts"
grep -q "const explicit = location.envName === 'ALIAS_INJECT_CONFIG'" "$work/hooks/lib/config.ts"
node "$here/gen-data.mjs" "$work/data"
uname -sr
claude --version
cd "$work/data"
echo "負荷平均（前） $(cat /proc/loadavg)（CPU $(nproc) 個）"
claude-balancer exec --client ai-monitor --kind short -- \
  claude -p --model haiku --plugin-dir "$work" --allowedTools Read --debug-file "$work/debug.log" \
  "Use the Read tool to read $work/data/sample.txt $count times. Make exactly one Read call per response and never batch calls. After the last read, reply with just: done" < /dev/null > "$work/answer.txt" 2>&1 || true
echo "負荷平均（後） $(cat /proc/loadavg)"
cat "$work/answer.txt"
if [ -n "${MEASURE_DEBUG_COPY:-}" ]; then cp "$work/debug.log" "$MEASURE_DEBUG_COPY"; fi
grep 'alias-inject' "$work/debug.log" | grep -v 'alias-inject-measure' | grep -i -E 'failed|読み込めません|できません' | head -10 || true
grep -o 'alias-inject-measure.*' "$work/debug.log" || { echo '計測の行がありません'; exit 1; }
