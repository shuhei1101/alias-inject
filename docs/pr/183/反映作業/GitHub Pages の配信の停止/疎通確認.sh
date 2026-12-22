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

# Pages の設定を読み取れるか
read_pages || fail "Pages の設定" "gh api repos/$REPO/pages"
echo "Pages の設定（$out）: ok"

# 管理者の権限があるか（変更に要る）
call "repos/$REPO" --jq .permissions.admin || fail "管理者の権限" "gh api repos/$REPO --jq .permissions.admin"
[ "$out" = "true" ] || fail "管理者の権限" "gh api repos/$REPO --jq .permissions.admin"
echo "管理者の権限: ok"
