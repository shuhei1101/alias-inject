# 配信元の設定で PR ドキュメント（docs/pr/**）を配信する

## 概要

作業 PR の本文の PR ドキュメント・進捗のリンクから、dev-docs の画面で PR ドキュメントとタスク一覧を開けるようになる。

## 背景

[Issue #146](https://github.com/shuhei1101/alias-inject/issues/146) の要望。
[project-index.yaml](https://github.com/shuhei1101/alias-inject/blob/9e6217f/project-index.yaml#L45) の `repo` の行の `exclude` が `docs/pr/**` を除外していて、PR ドキュメントを配信していない。配信していない文書のリンクは GitHub のファイルになる。
[shuhei1101/ai-monitor#3868](https://github.com/shuhei1101/ai-monitor/issues/3868) の作業 PR [shuhei1101/ai-monitor#3880](https://github.com/shuhei1101/ai-monitor/pull/3880) のスコープ外から切り出した。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
