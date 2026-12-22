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

# 書き換える前の説明文
BEFORE='入力の語（用語・文書のエイリアス・コマンド・URL）を設定の YAML と照合し、引用の文脈として Claude Code に足すプラグイン'

call -X PATCH "repos/$REPO" -f description="$BEFORE" ||
  fail "説明文の書き戻し" "gh api -X PATCH repos/$REPO -f description=$BEFORE"
echo "説明文の書き戻し: changed"
