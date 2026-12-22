#!/bin/sh
set -eu

. "$(dirname "$0")/common.sh"

NEW='会話に出た用語や文書の別名の説明を Claude Code のモデルへ自動で追加し、毎回説明する手間を無くすプラグイン。'

# リポジトリの説明文
observe() {
  request "repos/$REPO" --jq '.description // ""' || return 1
  STATE=$BODY
}

read_with_retry "説明文" observe
if [ "$STATE" != "$NEW" ] || ! grep -qxF "$NEW" README.md; then
  echo "説明文（$STATE）: failed"
  exit 1
fi
echo "説明文（$STATE）: ok"
