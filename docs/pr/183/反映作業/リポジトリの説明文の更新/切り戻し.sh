#!/bin/sh
set -eu

. "$(dirname "$0")/common.sh"

# リポジトリの説明文
observe() {
  request "repos/$REPO" --jq '.description // ""' || return 1
  STATE=$BODY
}

# 実行が書き込んだ説明文と、書き換える前の説明文
NEW='会話に出た用語や文書の別名の説明を Claude Code のモデルへ自動で追加し、毎回説明する手間を無くすプラグイン。'
OLD='入力の語（用語・文書のエイリアス・コマンド・URL）を設定の YAML と照合し、引用の文脈として Claude Code に足すプラグイン'

read_with_retry "説明文の書き戻し" observe
if [ "$STATE" = "$OLD" ]; then
  echo "説明文の書き戻し: skipped"
  exit 0
fi
if [ "$STATE" != "$NEW" ]; then
  echo "説明文の書き戻し: failed"
  echo "実行の後に別の説明文（$STATE）へ変わっているため、書き戻しません"
  exit 1
fi
write_with_retry "説明文の書き戻し" "$OLD" -X PATCH "repos/$REPO" -f description="$OLD"
echo "説明文の書き戻し: changed"
