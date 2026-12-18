# tsconfig と typescript-eslint を規約の厳しい設定にそろえ、ESLint の既存の違反を抑止の一覧に記録する

## 概要

`hooks/`・`tests/` の TypeScript の型検査と ESLint を、knowledge の規約『TypeScript のスタイル』の設定で動かし、Any の流入・理由の無い抑止・値の閉じた分岐の漏れで失敗させる。
ESLint の既存の違反は抑止の一覧に記録し、新規の違反だけで失敗させる。

## 背景

[Issue #172](https://github.com/shuhei1101/alias-inject/issues/172) の要望。
knowledge の規約（[a777d2a](https://github.com/shuhei1101/knowledge/commit/a777d2ac850c9031a552cefba6325c6bc4e1116b)）で型検査の設定を決定したが、develop の `tsconfig.json` は継承元（Claude Code が書き出す `.claude-plugin/types/tsconfig.json`）を `extends` するだけで、`eslint.config.js` は [PR #155](https://github.com/shuhei1101/alias-inject/pull/155) で入れた `tseslint.configs.base` のままになっている。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [プラグイン](./プラグイン.mark.md) | プラグインの計画書 |
