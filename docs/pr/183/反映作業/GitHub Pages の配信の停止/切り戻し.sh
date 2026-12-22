#!/bin/sh
set -eu

. "$(dirname "$0")/common.sh"

# Pages の配信元（{ブランチ} {フォルダ}）。サイトが無ければ「無し」
observe() {
  if request "repos/$REPO/pages" --jq '.source.branch + " " + .source.path'; then
    STATE=$BODY
  elif [ "$STATUS" = 404 ]; then
    STATE=無し
  else
    return 1
  fi
}

read_with_retry "Pages のサイトの再作成" observe
if [ "$STATE" = "develop /docs" ]; then
  echo "Pages のサイトの再作成: skipped"
  exit 0
fi
if [ "$STATE" != "無し" ]; then
  echo "Pages のサイトの再作成: failed"
  echo "実行の後に別の配信元（$STATE）が設定されているため、再作成しません"
  exit 1
fi
write_with_retry "Pages のサイトの再作成" "develop /docs" \
  -X POST "repos/$REPO/pages" -f build_type=legacy -f 'source[branch]=develop' -f 'source[path]=/docs'
echo "Pages のサイトの再作成: changed"
