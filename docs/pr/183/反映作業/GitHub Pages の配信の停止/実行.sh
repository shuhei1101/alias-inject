#!/bin/sh
set -eu

REPO=shuhei1101/alias-inject

# gh api を実行する。通信エラーと HTTP 5xx は、5 秒おきに 3 回まで実行する
call() {
  n=1
  while :; do
    if out=$(gh api "$@" 2>&1); then return 0; fi
    case "$out" in *"HTTP 4"*) return 1 ;; esac
    if [ $n -ge 3 ]; then return 1; fi
    n=$((n + 1))
    sleep 5
  done
}

fail() {
  echo "$1: failed"
  echo "$2"
  echo "$out"
  exit 1
}

# Pages の設定（{ブランチ} {フォルダ}）。サイトが無ければ「無し」
read_pages() {
  if call "repos/$REPO/pages" --jq '.source.branch + " " + .source.path'; then return 0; fi
  case "$out" in *"HTTP 404"*) out=無し; return 0 ;; esac
  return 1
}

# 前提確認
if [ $# -gt 1 ] || { [ $# -eq 1 ] && [ "$1" != "--dry-run" ]; }; then
  echo "前提確認: failed"
  exit 1
fi
read_pages || fail "前提確認" "gh api repos/$REPO/pages"
current=$out
# 切り戻しが再作成する配信元と同じ設定のときのみ削除する
if [ "$current" != "無し" ] && [ "$current" != "develop /docs" ]; then
  fail "前提確認" "Pages の配信元が develop の /docs ではありません"
fi
echo "前提確認: ok"

# 計画（--dry-run もここを通る）
if [ "$current" = "無し" ]; then
  echo "Pages のサイトの削除: skipped"
  exit 0
fi
echo "--- repos/$REPO/pages"
echo "-$current"
echo "+無し"
if [ "${1:-}" = "--dry-run" ]; then
  echo "Pages のサイトの削除: changed"
  exit 0
fi

# 適用
if ! call -X DELETE "repos/$REPO/pages"; then
  # 通信エラーの前に削除が済んでいた場合は 404 が返る
  case "$out" in *"HTTP 404"*) ;; *) fail "Pages のサイトの削除" "gh api -X DELETE repos/$REPO/pages" ;; esac
fi
echo "Pages のサイトの削除: changed"
