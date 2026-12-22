# 開発ドキュメントのサイドバーに、欠けている MOD-18〜MOD-22 と LIB-5〜LIB-8 を並べる

## 概要

dev-docs の画面で alias-inject の設計書を参照する人が、モジュール構成と外部ライブラリの全ての設計書をサイドバーから開けるようになる。

## 背景

[Issue #178](https://github.com/shuhei1101/alias-inject/issues/178) の要望。
[project-index.yaml](https://github.com/shuhei1101/alias-inject/blob/develop/project-index.yaml) の `nav` は設計書を `page` で 1 件ずつ並べており、後から追加された MOD-18〜MOD-22 と LIB-5〜LIB-8 の行が無い。
今のグループは [#119](https://github.com/shuhei1101/alias-inject/pull/119) と [#145](https://github.com/shuhei1101/alias-inject/pull/145) で定義した。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理・追加先のグループ・変更箇所の由来 |
