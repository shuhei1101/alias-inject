# project-index.yaml から、該当する文書が無い種類 module の記載を削除する

## 概要

配信元 `alias-inject` の設定から、該当する文書が無い種類 `module` の記載を削除する。

## 背景

[Issue #199](https://github.com/shuhei1101/alias-inject/issues/199) の要望。
モジュール構成の設計書は [#198](https://github.com/shuhei1101/alias-inject/pull/198) で全て削除した。
`id: module` の行は、AI Monitor が設計書のスキーマのバージョンの判別に使用していたため残していた。
[ai-monitor#4287](https://github.com/shuhei1101/ai-monitor/issues/4287) で、判別に使用する行が `id: scenario` に変わり、不要になった。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理・着手前の確認・変更箇所の由来 |
| [プラグイン](./プラグイン.mark.md) | プラグインの計画書（配信元の設定・反映作業を含む） |
