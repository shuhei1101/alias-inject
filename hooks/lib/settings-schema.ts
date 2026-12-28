// schemas/settings.schema.yaml から scripts/gen-schemas.mjs が生成する。直接編集しない
export const SETTINGS_SCHEMA = {
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "title": "設定ファイル",
  "description": "alias-inject の設定ファイルの構造。最上位は global と projects で、global と projects の要素は共通のキー（scope）を持つ。スキーマに合わないキーの値は記載しなかったものとして扱い、並びの要素は合わない要素だけを除外する。",
  "type": "object",
  "properties": {
    "global": {
      "title": "全体の設定",
      "description": "どのプロジェクトでも使用する設定。記載しないキーは default を使用する。",
      "$ref": "#/$defs/scope"
    },
    "projects": {
      "title": "プロジェクトごとの設定",
      "description": "match に該当したプロジェクトで global に重ねる設定の並び。repositories・aliases・exclude・exclude_tools は global の後ろに追加し、timeouts は記載したキーのみを置き換え、他のキーは記載した値で置き換える。",
      "type": "array",
      "items": {
        "allOf": [
          {
            "$ref": "#/$defs/project_key"
          },
          {
            "$ref": "#/$defs/scope"
          }
        ]
      }
    }
  },
  "$defs": {
    "scope": {
      "title": "共通のキー",
      "description": "global と projects の要素に共通するキー。",
      "type": "object",
      "properties": {
        "enabled": {
          "title": "全体のオンオフ",
          "description": "false のとき何も追加しない。",
          "type": "boolean",
          "default": true
        },
        "repositories": {
          "title": "参照するリポジトリ",
          "description": "参照するリポジトリの project-index.yaml の並び。各リポジトリの documents のうち alias_type を持つ行が照合の定義になる。",
          "type": "array",
          "items": {
            "$ref": "#/$defs/repository"
          },
          "default": []
        },
        "aliases": {
          "title": "端末のエイリアス",
          "description": "端末だけのエイリアスの行の並び。要素は aliases.schema.yaml のエイリアスの元の行と同じ構造。",
          "type": "array",
          "items": {
            "$ref": "#/$defs/alias"
          },
          "default": []
        },
        "origins": {
          "title": "対象にする入力の出所",
          "description": "文脈を追加する入力の出所。記載しないとき・空の並びのときは、すべての出所の入力が対象。",
          "type": "array",
          "items": {
            "enum": [
              "user",
              "plugin"
            ]
          },
          "examples": [
            [
              "user"
            ]
          ]
        },
        "max_items": {
          "title": "1 回に追加する単語の上限",
          "description": "1 回の入力に文脈を追加する単語の数の上限。",
          "type": "integer",
          "minimum": 1,
          "default": 20
        },
        "max_chars": {
          "title": "1 回に追加する文脈の文字数の上限",
          "description": "1 回の入力に追加する文脈（見出しを含む文字列全体）の文字数の上限。",
          "type": "integer",
          "minimum": 1,
          "default": 4000
        },
        "exclude": {
          "title": "照合から除外する単語",
          "description": "照合から除外する単語。exclude_common_words が true のときは、プラグインが同梱する一般の単語の既定の一覧と合わせて除外する。入力・単語と同じ正規化をしてから比べる。",
          "type": "array",
          "items": {
            "type": "string"
          },
          "default": []
        },
        "exclude_common_words": {
          "title": "一般の単語の除外",
          "description": "true のとき、プラグインが同梱する一般の単語の既定の一覧を exclude と合わせて照合から除外する。false のときは exclude の単語だけを除外する。",
          "type": "boolean",
          "default": true
        },
        "exclude_tools": {
          "title": "結果を照合しないツール",
          "description": "結果の本文と引数を照合から除外するツールの名前。",
          "type": "array",
          "items": {
            "type": "string"
          },
          "default": []
        },
        "heading": {
          "title": "見出し",
          "description": "追加する文脈の先頭に配置する見出し。",
          "type": "string",
          "minLength": 1,
          "default": "この発言に出る用語"
        },
        "show_added": {
          "title": "追加した単語の表示",
          "description": "引用の文脈を追加したとき、追加した単語を選んだ順に「, 」でつないで利用者の画面に 1 行表示するか。",
          "type": "boolean",
          "default": true
        },
        "timeouts": {
          "title": "待ちの上限",
          "description": "子プロセスの完了を待つ上限（ミリ秒）を、待機対象ごとのキーで持つ。",
          "type": "object",
          "examples": [
            {
              "folder_listing_ms": 2000
            }
          ],
          "properties": {
            "variable_reference_ms": {
              "title": "変数参照の値を取得する待ちの上限",
              "description": "変数参照の値を取得する env の子プロセスを待つ上限（ミリ秒）。超えた場合は、値を追加しない。",
              "type": "integer",
              "minimum": 1,
              "default": 10000
            },
            "folder_listing_ms": {
              "title": "フォルダの一覧を取得する待ちの上限",
              "description": "フォルダの一覧を取得する find の子プロセスを待つ上限（ミリ秒）。超えた場合は、別の方法で一覧を取得する。",
              "type": "integer",
              "minimum": 1,
              "default": 500
            }
          }
        }
      }
    },
    "project_key": {
      "title": "プロジェクトの一致の条件",
      "description": "projects の要素が持つ、共通のキー以外のキー。",
      "type": "object",
      "required": [
        "match"
      ],
      "properties": {
        "match": {
          "title": "プロジェクトの一致の条件",
          "description": "絶対パスかプロジェクト名。絶対パスは起動したプロジェクトの直下がそのパスかその配下のとき、プロジェクト名はリポジトリのフォルダ名が一致したときに該当する。",
          "type": "string",
          "minLength": 1,
          "examples": [
            "sample"
          ]
        }
      }
    },
    "repository": {
      "title": "参照するリポジトリ",
      "description": "参照するリポジトリの project-index.yaml。",
      "type": "object",
      "required": [
        "config"
      ],
      "properties": {
        "config": {
          "title": "参照する project-index.yaml",
          "description": "project-index.yaml のパス。global の中の相対パスは設定ファイルのフォルダから、projects の中の相対パスは起動したプロジェクトの直下から解決する。",
          "type": "string",
          "minLength": 1,
          "examples": [
            "~/repo/knowledge/project-index.yaml"
          ]
        },
        "enabled": {
          "title": "リポジトリの有効",
          "description": "false のとき、このリポジトリを参照しない。",
          "type": "boolean",
          "default": true
        }
      }
    },
    "alias": {
      "title": "エイリアスの元の行",
      "description": "paths に該当する各ファイルを 1 件の文書にし、alias_type で引用の種類を決め、metadata でエイリアスのキーごとに値を取る列の名前を定義する行。records を記載した行は、ファイルのその配列の各要素を 1 件の文書にする。id の一意はスキーマで表せないため、参照する側が確認する。行と metadata は他のキー（schema・body_file・tags・status など）も記載できる。",
      "type": "object",
      "required": [
        "id",
        "paths",
        "alias_type"
      ],
      "properties": {
        "id": {
          "title": "行の ID",
          "description": "行の主キー。",
          "type": "string",
          "minLength": 1,
          "examples": [
            "terms"
          ]
        },
        "enabled": {
          "title": "有効",
          "description": "false のとき、この行を使用しない。",
          "type": "boolean",
          "default": true,
          "examples": [
            true
          ]
        },
        "paths": {
          "title": "参照する YAML",
          "description": "参照する YAML のパスか glob。ファイルと glob を混ぜてよい。",
          "type": "array",
          "minItems": 1,
          "items": {
            "type": "string",
            "minLength": 1
          },
          "examples": [
            [
              "terms/*.yaml"
            ]
          ]
        },
        "alias_type": {
          "title": "引用の種類",
          "description": "行の全文書に同じ引用の種類を使用する。文脈に並べる列とセクションが種類ごとに決まる。",
          "enum": [
            "term",
            "doc",
            "command",
            "url",
            "skill",
            "tool",
            "path",
            "env",
            "avoid"
          ],
          "examples": [
            "term"
          ]
        },
        "records": {
          "title": "文書の並びのキー",
          "description": "文書の並びを持つ配列のキー。記載しないとき、各ファイルを 1 件の文書にする。",
          "type": "string",
          "minLength": 1,
          "examples": [
            "terms"
          ]
        },
        "body_file": {
          "title": "本文のファイルの列",
          "description": "records の要素の本文のファイルのパスを持つ列の名前。name が空の要素の名前に、その列の値のファイル名（拡張子を除く）を使用する。",
          "type": "string",
          "minLength": 1,
          "examples": [
            "path"
          ]
        },
        "scope": {
          "title": "行の使用範囲",
          "description": "行を照合に使用する範囲。cwd に作業場所の glob を並べた行は、セッションを起動したプロジェクトの直下がどれかの glob に該当するときだけ照合に使用する。/** で終わる glob はそのフォルダと配下のフォルダ、/** を付けないパスはそのフォルダだけに該当する。記載しないとき、全ての作業場所で使用する。",
          "type": "object",
          "additionalProperties": false,
          "required": [
            "cwd"
          ],
          "properties": {
            "cwd": {
              "title": "行を使用する作業場所",
              "description": "作業場所の glob の並び。先頭の ~ と相対パスは paths と同じ基準で解決する。",
              "type": "array",
              "minItems": 1,
              "items": {
                "type": "string",
                "minLength": 1
              },
              "examples": [
                [
                  "~/repo/aituber/**"
                ]
              ]
            }
          },
          "examples": [
            {
              "cwd": [
                "~/repo/aituber/**"
              ]
            }
          ]
        },
        "metadata": {
          "title": "エイリアスのキーの列",
          "description": "エイリアスのキーごとに、値を取る文書の列の名前を記載する。記載しないキーは、同じ名前の列から取る。入れ子の列は meta.summary のように . でつなぐ。",
          "type": "object",
          "properties": {
            "id": {
              "title": "文書の ID の列",
              "description": "文書の ID を取る列の名前。どの引用の種類でも必須。id の列を持たない要素の並び（files.yaml）を参照する行は、id にする列を記載する。",
              "type": "string",
              "minLength": 1,
              "examples": [
                "path"
              ]
            },
            "name": {
              "title": "文脈に出す単語の列",
              "description": "文脈に出す単語を取る列の名前。aliases と合わせて、照合する単語にもなる。どの引用の種類でも必須。",
              "type": "string",
              "minLength": 1,
              "examples": [
                "title"
              ]
            },
            "aliases": {
              "title": "別名の列",
              "description": "照合する単語（別名）を取る列の名前。列の値は文字列か文字列の並び。文脈には出さない。",
              "type": "string",
              "minLength": 1,
              "examples": [
                "aliases"
              ]
            },
            "description": {
              "title": "説明の列",
              "description": "文書の説明を取る列の名前。term と doc では必須。",
              "type": "string",
              "minLength": 1,
              "examples": [
                "meta.summary"
              ]
            },
            "related": {
              "title": "関連する文書の列",
              "description": "term の関連する文書の並び（各要素の to が ID）を取る列の名前。",
              "type": "string",
              "minLength": 1,
              "examples": [
                "related"
              ]
            },
            "command": {
              "title": "コマンドの列",
              "description": "command のコマンドを取る列の名前。command では必須。",
              "type": "string",
              "minLength": 1,
              "examples": [
                "command"
              ]
            },
            "cwd": {
              "title": "実行する場所の列",
              "description": "command のコマンドを実行するフォルダを取る列の名前。",
              "type": "string",
              "minLength": 1,
              "examples": [
                "cwd"
              ]
            },
            "url": {
              "title": "URL の列",
              "description": "url と env の URL を取る列の名前。url では必須。env では port と合わせて 1 つ以上が必須。",
              "type": "string",
              "minLength": 1,
              "examples": [
                "url"
              ]
            },
            "avoid": {
              "title": "使用しない単語の列",
              "description": "term の用語ごとのやめた言い方を取る列の名前。列の値は文字列か文字列の並び。やめた言い方を照合し、avoid と同じ使用しない単語として用語の単語を案内する。",
              "type": "string",
              "minLength": 1,
              "examples": [
                "avoid"
              ]
            },
            "skill": {
              "title": "スキルの列",
              "description": "skill のスキル名を取る列の名前。skill では必須。",
              "type": "string",
              "minLength": 1,
              "examples": [
                "skill"
              ]
            },
            "tool": {
              "title": "ツールの列",
              "description": "tool の MCP のツール名を取る列の名前。tool では必須。",
              "type": "string",
              "minLength": 1,
              "examples": [
                "tool"
              ]
            },
            "path": {
              "title": "パスの列",
              "description": "path のファイルかフォルダのパスを取る列の名前。path では必須。",
              "type": "string",
              "minLength": 1,
              "examples": [
                "path"
              ]
            },
            "port": {
              "title": "ポートの列",
              "description": "env のポートを取る列の名前。env では url と合わせて 1 つ以上が必須。",
              "type": "string",
              "minLength": 1,
              "examples": [
                "port"
              ]
            },
            "replacement": {
              "title": "正しい単語の列",
              "description": "avoid のやめた言い方に代えて使用する正しい単語を取る列の名前。avoid では必須。",
              "type": "string",
              "minLength": 1,
              "examples": [
                "replacement"
              ]
            },
            "inject_when": {
              "title": "照合条件の列",
              "description": "文書の照合条件（条件か and・or・not の束）を取る列の名前。name・aliases がヒットしても、照合した本文が照合条件に該当しない文書は追加しない。どの引用の種類でも任意。",
              "type": "string",
              "minLength": 1,
              "examples": [
                "inject_when"
              ]
            }
          },
          "examples": [
            {
              "name": "title"
            }
          ]
        }
      }
    }
  }
} as const
