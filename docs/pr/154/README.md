# 引用の種類ごとの定義を 1 つの表にまとめ、設定ファイルのスキーマを作る

## 概要

開発者が、引用の種類（`alias_type`）を 1 件追加するときは種類ごとの定義の表とスキーマに行を追加するだけで、設定のキーを 1 つ追加するときは設定ファイルのスキーマに追加するだけで、検証・既定値・型・文脈の書式がそろうようにする。

## 背景

[Issue #153](https://github.com/shuhei1101/alias-inject/issues/153) の要望で、子 Issue [#150](https://github.com/shuhei1101/alias-inject/issues/150)・[#151](https://github.com/shuhei1101/alias-inject/issues/151) をまとめた束。
[#148](https://github.com/shuhei1101/alias-inject/issues/148) の点検（[PR #149](https://github.com/shuhei1101/alias-inject/pull/149)）で、引用の種類ごとの定義と設定ファイルのキーが、コード・スキーマ・設計書・サンプルに分かれて別々に持たれ、一致を確認するテストも無いことが分かった。
設定ファイルにスキーマが無いことは、knowledge の規約『YAML』（`dev-yaml` の `schema-01`）にも沿っていない。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [プラグイン](./プラグイン.mark.md) | プラグインの計画書 |
