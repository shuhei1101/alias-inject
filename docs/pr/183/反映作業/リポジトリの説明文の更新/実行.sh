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

# 前提確認
if [ $# -gt 1 ] || { [ $# -eq 1 ] && [ "$1" != "--dry-run" ]; }; then
  echo "前提確認: failed"
  exit 1
fi
# README の見出しの直下の 1 文
desired=$(sed -n '3p' README.md)
if [ "$(sed -n '1p' README.md)" != "# alias-inject" ] || [ -z "$desired" ]; then
  echo "前提確認: failed"
  echo "README.md の 1 行目が見出し、3 行目が説明の 1 文ではありません"
  exit 1
fi
call "repos/$REPO" --jq '.description // ""' || fail "前提確認" "gh api repos/$REPO --jq .description"
current=$out
echo "前提確認: ok"

# 計画（--dry-run もここを通る）
if [ "$current" = "$desired" ]; then
  echo "説明文の書き換え: skipped"
  exit 0
fi
echo "--- repos/$REPO description"
echo "-$current"
echo "+$desired"
if [ "${1:-}" = "--dry-run" ]; then
  echo "説明文の書き換え: changed"
  exit 0
fi

# 適用
call -X PATCH "repos/$REPO" -f description="$desired" ||
  fail "説明文の書き換え" "gh api -X PATCH repos/$REPO -f description={README の 1 文}"
echo "説明文の書き換え: changed"
