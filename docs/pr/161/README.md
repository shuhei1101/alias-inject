# 一般の単語を照合から除外する既定の一覧を持たせる

## 概要

利用者が、設定の `exclude` に記載しなくても、一般の単語（タブ・キー・スキーマ・バージョン・プレビュー など）の引用の文脈を受け取らないようにする。

## 背景

[Issue #158](https://github.com/shuhei1101/alias-inject/issues/158) の要望。
他のリポジトリの用語として登録された一般の単語が、ほぼ全ての入力・ツールの結果・応答の文に引用の文脈として追加される。
今は照合から除外できる単語は利用者が設定に記載する `exclude`（`global.exclude`・`projects[].exclude`）だけで、既定は空の並び。
[PR #157](https://github.com/shuhei1101/alias-inject/pull/157)（[Issue #156](https://github.com/shuhei1101/alias-inject/issues/156)）のスコープ外から切り出した。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
| [プラグイン](./プラグイン.mark.md) | プラグインの計画書 |
