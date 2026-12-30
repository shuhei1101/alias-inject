# ファイル単位のモジュール構成を廃止し、設計書のスキーマを design-schemas/v17.0.0 以降へ変更する

## 概要

モジュール構成の設計書を全て廃止し、残る設計書を `design-schemas/v17.0.0` のスキーマに合わせて、変更後の工程で開発できるようにする。

## 背景

[Issue #197](https://github.com/shuhei1101/alias-inject/issues/197) の要望。
実装ファイルと 1 対 1 の設計書による無駄が大きいため、[knowledge#802](https://github.com/shuhei1101/knowledge/issues/802) でスキーマを変更した。
[rule-inject#300](https://github.com/shuhei1101/rule-inject/pull/300) の試行の結果、利用者が全リポジトリへの展開を[承認した](https://github.com/shuhei1101/rule-inject/pull/300#discussion_r5093966264)。
その後、利用者が機能単位の全体構成も不要と判断した（[knowledge#819](https://github.com/shuhei1101/knowledge/issues/819)）。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理・影響調査の結果・変更箇所の由来 |
| [プラグイン](./プラグイン.mark.md) | プラグインの計画書（配信元の設定・設計書の移行・反映作業を含む） |
