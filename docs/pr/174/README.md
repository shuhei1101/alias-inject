# 入力の照合で追加した文脈を Claude に届け、表示の行を単語だけを , でつないだ書式にする

## 概要

入力の照合（`prompt.submit`）でヒットした単語の引用の文脈を Claude の入力に入れ、利用者の画面の表示の行を単語だけを `, ` でつないだ書式にする。

## 背景

[Issue #173](https://github.com/shuhei1101/alias-inject/issues/173) の要望。
Claude Code 2.1.348 のセッションで、入力の照合でヒットした単語の表示の行は会話の記録に残ったが、その単語の文脈は Claude の入力にも添付にも無かった。
ツールの結果（`tool.call`）と応答の文（`turn.step`）の照合で追加した文脈は届いている。
表示の行は [PR #133](https://github.com/shuhei1101/alias-inject/pull/133)・[PR #138](https://github.com/shuhei1101/alias-inject/pull/138) で 3 つの経路に作り、[PR #141](https://github.com/shuhei1101/alias-inject/pull/141) で行の頭の `文脈を追加: ` を削除したが、[Issue #140](https://github.com/shuhei1101/alias-inject/issues/140) が挙げた ID の削除と `, ` の区切りは入っていない。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理・変更箇所の由来 |
| [プラグイン](./プラグイン.mark.md) | プラグインの計画書 |
