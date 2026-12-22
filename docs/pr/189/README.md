# 設計書のタグを完全一致で検索できるように、project-index.yaml の設計書の行にタグの取り出し方を指定する

## 概要

alias-inject の設計書を調べるエージェントが、タグの完全一致で設計書を検索できるようになる。

## 背景

[Issue #188](https://github.com/shuhei1101/alias-inject/issues/188) の要望。
設計書はタグを `{name, main}` のオブジェクトの配列で持つが、[project-index.yaml](https://github.com/shuhei1101/alias-inject/blob/develop/project-index.yaml) の設計書の行にタグの取り出し方の指定が無く、オブジェクトのまま索引に入っている。
[PR #186](https://github.com/shuhei1101/alias-inject/pull/186) のレビューで見つかり、要望に含まれないため切り出した。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
