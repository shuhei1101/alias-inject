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

desired=$(sed -n '3p' README.md)
call "repos/$REPO" --jq '.description // ""' || fail "説明文" "gh api repos/$REPO --jq .description"
[ "$out" = "$desired" ] || fail "説明文" "gh api repos/$REPO --jq .description"
echo "説明文（$out）: ok"
