// scripts/gen-schemas.mjs が Node の型の除去で直接 import するため、値の import を持たない
import type { AliasKey } from './alias'

/** 1 つの引用の種類の、文脈のセクションと文書のキーの扱い */
export type AliasTypeDefinition = {
  /** 文脈のセクションの見出し */
  heading: string
  /** 文書で値が空であってはならないキー */
  requiredKeys: readonly AliasKey[]
  /** 1 つ以上に値を求めるキーの組。求めない種類は空 */
  oneOrMoreKeys: readonly AliasKey[]
  /** 文脈の箇条書きの子に並べるキー（並べる順） */
  contextKeys: readonly AliasKey[]
  /** contextKeys のうち、値をバッククォートで囲むキー */
  codeKeys: readonly AliasKey[]
}

// 種類ごとの違いはこの表に持たせ、用語のやめた言い方の展開を除き、ほかのファイルで種類ごとに分岐しない
/** 種類をキーにした引用の種類の定義。キーの並びが文脈のセクションの順 */
export const ALIAS_TYPE_DEFINITIONS = {
  term: {
    heading: '用語',
    requiredKeys: ['id', 'name', 'description'],
    oneOrMoreKeys: [],
    contextKeys: ['description', 'related'],
    codeKeys: [],
  },
  doc: {
    heading: '文書',
    requiredKeys: ['id', 'name', 'description'],
    oneOrMoreKeys: [],
    contextKeys: ['description'],
    codeKeys: [],
  },
  command: {
    heading: 'コマンド',
    requiredKeys: ['id', 'name', 'command'],
    oneOrMoreKeys: [],
    contextKeys: ['command', 'cwd', 'description'],
    codeKeys: ['command'],
  },
  url: {
    heading: 'URL',
    requiredKeys: ['id', 'name', 'url'],
    oneOrMoreKeys: [],
    contextKeys: ['url', 'description'],
    codeKeys: [],
  },
  skill: {
    heading: 'スキル',
    requiredKeys: ['id', 'name', 'skill'],
    oneOrMoreKeys: [],
    contextKeys: ['skill', 'description'],
    codeKeys: ['skill'],
  },
  tool: {
    heading: 'ツール',
    requiredKeys: ['id', 'name', 'tool'],
    oneOrMoreKeys: [],
    contextKeys: ['tool', 'description'],
    codeKeys: ['tool'],
  },
  path: {
    heading: 'パス',
    requiredKeys: ['id', 'name', 'path'],
    oneOrMoreKeys: [],
    contextKeys: ['path', 'description'],
    codeKeys: ['path'],
  },
  env: {
    heading: '環境',
    requiredKeys: ['id', 'name'],
    oneOrMoreKeys: ['url', 'port'],
    contextKeys: ['url', 'port', 'description'],
    codeKeys: [],
  },
  avoid: {
    heading: '使用しない単語',
    requiredKeys: ['id', 'name', 'replacement'],
    oneOrMoreKeys: [],
    contextKeys: ['replacement'],
    codeKeys: [],
  },
} as const satisfies Record<string, AliasTypeDefinition>

/** 行の `alias_type` の値。文脈に並べる列とセクションが種類ごとに決まる */
export type AliasType = keyof typeof ALIAS_TYPE_DEFINITIONS

/** 値が ALIAS_TYPE_DEFINITIONS のキーのどれかかを判定し、AliasType に絞る */
export const isAliasType = (value: unknown): value is AliasType => {
  return typeof value === 'string' && Object.hasOwn(ALIAS_TYPE_DEFINITIONS, value)
}

/** 引用の種類の並び（文脈のセクションの順） */
export const ALIAS_TYPES: readonly AliasType[] = Object.keys(ALIAS_TYPE_DEFINITIONS).filter(isAliasType)
