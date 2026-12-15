# 実装済みの設計書の行から status: planned を除く

## 概要

実装済みの関数・定数・非機能要件の設計書の行から `status: planned` を除き、設計書の状態を実装に合わせる。

## 背景

[Issue #164](https://github.com/shuhei1101/alias-inject/issues/164) の要望。
MOD-5 の `collectArgumentStrings`・`documentPathOf`・`joinArgumentText` は develop の `hooks/lib/tool.ts` に実装済みだが、`status: planned` が残っている。
[PR #163](https://github.com/shuhei1101/alias-inject/pull/163)（[Issue #162](https://github.com/shuhei1101/alias-inject/issues/162)）では、同じ MOD-5 の `excludeReadingDocuments` の `status: planned` だけを除き、この 3 行をスコープ外にした。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [プラグイン](./プラグイン.mark.md) | プラグインの計画書 |
