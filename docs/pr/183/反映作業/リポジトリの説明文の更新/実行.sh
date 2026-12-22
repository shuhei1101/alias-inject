#!/bin/sh
set -eu

. "$(dirname "$0")/common.sh"

NEW='会話に出た用語や文書の別名の説明を Claude Code のモデルへ自動で追加し、毎回説明する手間を無くすプラグイン。'

# リポジトリの説明文
observe() {
  request "repos/$REPO" --jq '.description // ""' || return 1
  STATE=$BODY
}

# 前提確認
check_arguments "$@"
# 書き換えた README を取り込んだブランチでのみ実行する
if ! grep -qxF "$NEW" README.md; then
  echo "前提確認: failed"
  echo "README.md に「$NEW」の行がありません"
  exit 1
fi
read_with_retry "前提確認" observe
echo "前提確認: ok"

# 計画（--dry-run もここを通る）
if [ "$STATE" = "$NEW" ]; then
  echo "説明文の書き換え: skipped"
  exit 0
fi
echo "--- repos/$REPO description"
echo "-$STATE"
echo "+$NEW"
if [ "${1:-}" = "--dry-run" ]; then
  echo "説明文の書き換え: changed"
  exit 0
fi

# 適用
write_with_retry "説明文の書き換え" "$NEW" -X PATCH "repos/$REPO" -f description="$NEW"
echo "説明文の書き換え: changed"
