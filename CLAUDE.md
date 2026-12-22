# alias-inject

入力の単語（用語・文書のエイリアス・コマンド・URL・スキル・ツール・パス・環境・使用しない単語）を設定の YAML と照合し、引用の文脈として Claude Code に追加するプラグイン

ツールで参照した本文も同じ YAML と照合し、引用の文脈を追加する。
参照した本文の `!{名前}` には、同じ名前の環境変数の値も文脈として追加する。

## ドキュメント

実体は [docs/](./docs/) の種類のフォルダにあり、設計書の Schema は `project-index.yaml` の各行が参照する knowledge の `schemas/design/` にある。
使い方の手順書は [guide](./docs/guide/) の機能ごとのフォルダ、設定のキーは [設定の設計書](./docs/config/CFG-1.yaml) にある。

着手前に索引を作成して参照する。

```bash
PROJECT_ROOT="$PWD" PYTHONPATH="$AI_MONITOR_HOME/src" python3 -m ai_monitor.inject.build_docs_index
```
