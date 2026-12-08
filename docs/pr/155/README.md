# lint の層に ESLint（typescript-eslint）を追加し、TypeScript の規約への違反を修正する

## 概要

開発者が lint の層を回すと、knowledge の TypeScript の規約のうち機械で判定できる項目への違反が ESLint で止まるようにし、残っている違反を修正する。

## 背景

[Issue #152](https://github.com/shuhei1101/alias-inject/issues/152) の要望。
[#148](https://github.com/shuhei1101/alias-inject/issues/148) の点検（[PR #149](https://github.com/shuhei1101/alias-inject/pull/149)）で、規約『TypeScript のスタイル』（`typescript-core-style`）が「機械で判定できる規則は ESLint（typescript-eslint）で止める」と定めているのに、テスト実行方法（TP-1）の lint の層に linter が無く、`function` 宣言・`as` の断定などの違反が残っていることが分かった。
依存の [#150](https://github.com/shuhei1101/alias-inject/issues/150)・[#151](https://github.com/shuhei1101/alias-inject/issues/151) は [PR #154](https://github.com/shuhei1101/alias-inject/pull/154) でマージ済み。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [プラグイン](./プラグイン.mark.md) | プラグインの計画書 |
