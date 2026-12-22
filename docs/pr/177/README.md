# 管理用の YAML に欠けている hooks・tests のファイルの行を追加し、該当しない関連を解消する

## 概要

`hooks/files.yml`・`tests/files.yml` に行が無いファイルの行を追加し、project-index の `check_project` が出す、該当しない関連（`unresolved_related`）を 0 件にする。

## 背景

[Issue #176](https://github.com/shuhei1101/alias-inject/issues/176) の要望。
`tests/files.yml` の `unit/hooks/lib/alias-types.test.ts` が `hooks/lib/alias-types.ts` を関連で指すが、`hooks/files.yml` にその行が無い。
依頼元は [ai-monitor#3699](https://github.com/shuhei1101/ai-monitor/issues/3699)（作業 PR [ai-monitor#4027](https://github.com/shuhei1101/ai-monitor/pull/4027)）。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [プラグイン](./プラグイン.mark.md) | プラグインの計画書 |
