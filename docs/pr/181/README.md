# 開発ドキュメントの「はじめに」タブの先頭に、リポジトリ直下の README.md を並べる

## 概要

dev-docs の画面で alias-inject を初めて参照する人が、「はじめに」タブの先頭からリポジトリの概要を開けるようになる。

## 背景

[Issue #180](https://github.com/shuhei1101/alias-inject/issues/180) の要望。
knowledge の規約『開発ドキュメントのナビゲーション』（`dev-docs-navigation`）は「はじめに」タブの先頭に `README.md` を並べると定めているが、[project-index.yaml](https://github.com/shuhei1101/alias-inject/blob/develop/project-index.yaml) の `nav` に `README.md` の `page` が無い。
[Issue #178](https://github.com/shuhei1101/alias-inject/issues/178) の現状調査で見つけ、要望に含まれないため切り出した。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理と変更箇所の由来 |
