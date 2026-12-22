# alias-inject

会話に出た用語や文書の別名の説明を Claude Code のモデルへ自動で追加し、毎回説明する手間を無くすプラグイン。

[使い方](./docs/guide/) ・ [導入](./docs/guide/導入/guide-setup-install.yaml) ・ [変更履歴](./docs/guide/変更履歴.md)

```mermaid
flowchart LR
  register[用語を YAML に登録する] --> input[用語を含む文を<br>Claude Code に入力する]
  input --> inject[用語の説明が<br>モデルに追加される]
  inject --> answer[用語の意味に沿った<br>回答が返る]
```

## 主な機能

- [用語・エイリアスを登録する](./docs/guide/引用の文脈/guide-context-register.yaml): 入力・ツールの結果・モデルの応答に出た用語の説明を、会話ごとに 1 回追加する
- [照合する単語と作業場所を絞る](./docs/guide/引用の文脈/guide-context-narrow.yaml): 単語・作業場所・本文の条件で、関係の無い説明を除く
- [変数参照の値を追加する](./docs/guide/変数参照の値/guide-variable-add.yaml): 参照した文書の `!{名前}` に、同じ名前の環境変数の値を追加する
- [設定ファイルを作成する](./docs/guide/導入/guide-setup-settings.yaml): スキルの質問に回答して、参照するリポジトリと用語集を指定する

## 仕組み

```mermaid
flowchart LR
  user([利用者])

  subgraph pc[利用者の端末]
    cc[Claude Code]
    plugin[プラグイン alias-inject]
    settings[(設定ファイル)]
    repo[(参照するリポジトリ<br>project-index.yaml)]
    terms[(用語の YAML)]
  end

  model[モデル]
  admin([用語の管理者])

  user -->|入力する| cc
  cc -->|入力・ツールの結果・応答の文| plugin
  plugin -->|参照する| settings
  settings -->|場所を指す| repo
  settings -->|場所を指す| terms
  plugin -->|単語を照合する| terms
  plugin -->|該当した単語の説明| cc
  cc -->|入力と説明| model
  terms ---|用語を追加・修正する| admin
```

## 導入

```bash
claude plugin marketplace add shuhei1101/alias-inject
claude plugin install alias-inject@alias-inject --scope user
claude "/alias-inject:global-setup"  # 質問に回答して設定ファイルを作成する
```

詳しい手順は [alias-inject を導入する](./docs/guide/導入/guide-setup-install.yaml) を参照してください。

## ドキュメント

| タブ | 内容 |
| --- | --- |
| [使い方](./docs/guide/) | 機能ごとの手順書 |
| [設計書](./docs/architecture/ARCH-1.yaml) | アーキテクチャ図・シナリオ・インターフェース定義などの設計書 |
| [リファレンス](./docs/config/CFG-1.yaml) | 設定ファイルのキー・既定値・記載例 |
