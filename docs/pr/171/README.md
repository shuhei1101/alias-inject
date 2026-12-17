# テストの mcp__ のツール名を Claude Code v2.1.347 の型に合わせ、NFR-3 を単語の数の条件で測り直す

## 概要

Claude Code v2.1.347 の型で `npm run typecheck` が通るようにテストの `mcp__` のツール名を修正し、NFR-3（入力の送信で増える待ち時間）を照合する単語の数を定めた条件で測り直す。

## 背景

[Issue #170](https://github.com/shuhei1101/alias-inject/issues/170) の要望で、子 Issue [#168](https://github.com/shuhei1101/alias-inject/issues/168)・[#169](https://github.com/shuhei1101/alias-inject/issues/169) をまとめる。
どちらも [PR #167](https://github.com/shuhei1101/alias-inject/pull/167) の作業中に見つかった。
#168 は、v2.1.347 が書き出す `.claude-plugin/types` で既存のテストの 7 か所が TS2322 になり、作業 PR の lint が通らない。
#169 は、NFR-3 の `measurement` が単語の数を定めておらず、単語 2,500 個の設定では最初の `prompt.submit` の単語の読み込みだけで 3,583ms かかった。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理・変更箇所の由来 |
| [プラグイン](./プラグイン.mark.md) | プラグインの計画書 |
