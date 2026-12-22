# テスト実行方法の `run_runner` で、`gh run watch` が途中で停止しても実行の終了まで待機を再開してから結果を取得する

## 概要

テスト実行方法の `run_runner` でテストをランナーで実行するときに、`gh run watch` が途中で停止しても、実行の終了後のログと正しい成否を受け取れるようにする。

## 背景

[Issue #191](https://github.com/shuhei1101/alias-inject/issues/191) の要望。
`gh run watch` は GitHub API の一時的なエラーで実行の終了前に停止することがあり、現在の `run_runner` は終了を確認せずにログを取得して終了コード 1 で終わる。
テスト実行方法のスキーマの記載ルールと記載例には、[knowledge の PR #760](https://github.com/shuhei1101/knowledge/pull/760) で同じ修正が入っている。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [プラグイン](./プラグイン.mark.md) | プラグインの計画書 |
