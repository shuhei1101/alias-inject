# NFR-9・NFR-10 の待ち時間を測って確認の記録を残し、status: planned を除く

## 概要

ツールの呼び出しとモデルへの要求ごとに増える待ち時間（NFR-9・NFR-10）を測り方のとおりに測って確認の記録を残し、`status: planned` を除く。

## 背景

[Issue #166](https://github.com/shuhei1101/alias-inject/issues/166) の要望。
`docs/nonfunctional/NFR-1.yaml` の NFR-9・NFR-10 は `measurement`（測り方）を持つが `verification`（確認の記録）が無く、`status: planned` が残っている。
[PR #165](https://github.com/shuhei1101/alias-inject/pull/165)（[Issue #164](https://github.com/shuhei1101/alias-inject/issues/164)）で同じファイルの NFR-6・NFR-7・NFR-8 から `status: planned` を除いたとき、確認の記録が無い NFR-9・NFR-10 はスコープ外にした。

## 計画書

| ファイル | 中身 |
| --- | --- |
| [要件](./要件.mark.md) | 要望の整理 |
| [プラグイン](./プラグイン.mark.md) | プラグインの計画書 |
