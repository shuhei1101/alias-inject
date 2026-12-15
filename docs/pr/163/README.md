# ツールの結果の照合から Write・Edit と通知を除き、handleToolCall などの設計書の行の status: planned を除く

## 概要

利用者が、Claude Code 自身が Write・Edit で書き込んだ内容とバックグラウンドの通知に引用の文脈を受け取らず、利用者の入力と Read・Bash・MCP のツールの結果には今のまま受け取れるようにする。
あわせて、実装済みの設計書の行に残る `status: planned` を除く。

## 背景

束の親 [Issue #162](https://github.com/shuhei1101/alias-inject/issues/162) の要望で、子は次の 2 件。

| Issue | 事象 |
| --- | --- |
| [#159](https://github.com/shuhei1101/alias-inject/issues/159) | エージェント自身が記載した本文（Write・Edit の引数・結果）と、バックグラウンドの通知にも引用の文脈が追加される。照合の範囲は [#159 の確認事項](https://github.com/shuhei1101/alias-inject/issues/159#issuecomment-7732359432) でユーザーが案 A（Write・Edit と通知だけを除く）を選び、利用者の入力は必ず照合すると補足した |
| [#160](https://github.com/shuhei1101/alias-inject/issues/160) | CFG-1 の `global.exclude_tools`・`global.show_added` と、MOD-1 の `handleToolCall`・`handleTurnStep` は実装済みだが、`status: planned` が残っている |

Write・Edit の引数は [PR #134](https://github.com/shuhei1101/alias-inject/pull/134)（[Issue #132](https://github.com/shuhei1101/alias-inject/issues/132)）で照合の対象に加えた。
通知は入力のイベント（`prompt.submit`）で届き、`global.origins` を記載しないときは通知を含む全ての出所を照合する。
どちらの子も [PR #157](https://github.com/shuhei1101/alias-inject/pull/157)（[Issue #156](https://github.com/shuhei1101/alias-inject/issues/156)）のスコープ外から切り出した。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [プラグイン](./プラグイン.mark.md) | プラグインの計画書 |
