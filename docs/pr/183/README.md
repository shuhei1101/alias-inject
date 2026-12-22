# 使い方を機能ごとの手順書に、リファレンスを設計書に置き換え、README をテンプレートの構成に合わせる

## 概要

開発ドキュメントサーバー（dev-docs）で alias-inject を開いた人が、README で用途を判断し、機能ごとの手順書で操作し、設計書で設定のキーを調べられるようにする。

## 背景

[Issue #182](https://github.com/shuhei1101/alias-inject/issues/182) の要望。
[Issue #180](https://github.com/shuhei1101/alias-inject/issues/180)（[PR #181](https://github.com/shuhei1101/alias-inject/pull/181)）が「はじめに」タブに README を並べた際に、残りの規約との差を別の Issue に分けた。
公開サイト（GitHub Pages）は同じ `docs/guide/` の Markdown をビルドしているため、手順書を YAML にすると今の方式では表示できない。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理・公開サイトの扱い・変更箇所の由来 |
| [プラグイン](./プラグイン.mark.md) | 設定の設計書・手順書の変換・公開サイトの配信の計画書 |
| [反映作業](./反映作業/index.yaml) | GitHub Pages の配信元の切り替え・配信の workflow の確認・リポジトリの説明文の更新 |
