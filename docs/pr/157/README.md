# 作業場所の scope に入る配信元の単語だけを照合し、同じ名前の文書を 1 行にまとめる

## 概要

利用者が、作業場所に関係する配信元の単語だけの引用の文脈を受け取り、同じ名前の文書を 1 行で受け取れるようにする。

## 背景

[Issue #156](https://github.com/shuhei1101/alias-inject/issues/156) の要望。
MindStella の動画作成のワークスペースで作業すると、作業に関係の無い配信元（claude-balancer・AI Monitor・mdmark）の用語と、配信元ごとに同じ名前の文書（「非機能要件」「アーキテクチャ図」など）が、ツールの結果のたびに数十行ずつ追加され、文脈を圧迫している。
今の照合は、エイリアスの元の行の `scope.cwd`（[Issue #62](https://github.com/shuhei1101/alias-inject/issues/62)・[PR #64](https://github.com/shuhei1101/alias-inject/pull/64)）だけで作業場所を絞り、`scope.cwd` の無い行は全ての作業場所で照合する。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [プラグイン](./プラグイン.mark.md) | プラグインの計画書 |
