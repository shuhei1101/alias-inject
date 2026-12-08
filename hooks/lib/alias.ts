import { matchPathGlob } from './loader'
import { ALIAS_TYPE_DEFINITIONS } from './alias-types'
import type { AliasType } from './alias-types'
import { filterItems } from './schema'

/** `metadata` に記載できるエイリアスのキー */
export const ALIAS_KEYS = [
  'id',
  'name',
  'aliases',
  'description',
  'related',
  'command',
  'cwd',
  'url',
  'avoid',
  'skill',
  'tool',
  'path',
  'port',
  'replacement',
  'inject_when',
] as const

export type AliasKey = (typeof ALIAS_KEYS)[number]

/** 行の `metadata` のうち、エイリアスのキーだけを持つもの。各キーの値は値を取る文書の列の名前（入れ子の列は `.` でつなぐ）。記載しないキーは同じ名前の列から取る */
export type AliasMetadata = Partial<Record<AliasKey, string>>

/** スキーマの検証を通った有効なエイリアスの元の行 */
export type AliasConfig = {
  id: string
  /** 参照する YAML のパスか glob。記載したまま（解決は参照する側が行う） */
  paths: string[]
  /** 行の引用の種類 */
  alias_type: AliasType
  /** 文書の並びを持つ配列のキー。記載しないときは各ファイルが 1 件の文書 */
  records?: string | undefined
  /** `records` の要素の本文のファイルのパスを持つ列の名前。`name` が空の要素の名前に使用する */
  body_file?: string | undefined
  metadata: AliasMetadata
  /** 行を照合に使用する作業場所の glob。記載したまま（解決は参照する側が行う）。記載しないときは undefined */
  scope?: { cwd: string[] } | undefined
}

/** 出所を持ち、`paths` を絶対パスにしたエイリアスの元の行 */
export type ResolvedAlias = AliasConfig & {
  /** 行を記載した `project-index.yaml` か設定ファイルの絶対パス */
  origin: string
  /** `paths` を解決した絶対パスの glob */
  patterns: string[]
  /** `scope.cwd` を `paths` と同じ基準で解決した絶対パスの glob。`scope` を記載しない行は undefined */
  cwdPatterns?: string[] | undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// 値が空でない文字列・数値・真偽値のいずれかか
function hasValue(value: unknown): boolean {
  if (typeof value === 'string') return value.trim() !== ''
  return typeof value === 'number' || typeof value === 'boolean'
}

/** 行の並びの各行をスキーマで検証し、有効な行を取り出す。合わない行は除外して理由を残す */
export function parseAliases({
  items,
  root,
  schema,
  path,
  aliasTypeOnly = false,
}: {
  items: readonly unknown[]
  /** `$ref` を解くスキーマのルート */
  root: Record<string, unknown>
  /** 行のスキーマ */
  schema: unknown
  path: string
  /** true のとき、`alias_type` を持たない行を検証せずに飛ばし、`alias_type` を持たず `metadata.alias_type` を持つ行を旧構造として除外する */
  aliasTypeOnly?: boolean
}): { aliases: AliasConfig[]; warnings: string[] } {
  // `metadata.alias_type` を持つ行は旧構造のため、移し替えが要ることが分かる理由を残す。それ以外はエイリアスの行ではない
  const precheck = aliasTypeOnly
    ? (item: unknown) => {
        if (isRecord(item) && 'alias_type' in item) return null
        if (isRecord(item) && isRecord(item.metadata) && 'alias_type' in item.metadata) {
          return '旧構造の行です。metadata.alias_type を行の alias_type へ移してください'
        }
        return 'skip'
      }
    : undefined
  const filtered = filterItems({ root, schema, items, path, precheck })

  const aliases = filtered.items.map(({ value }) => {
    // スキーマの検証を通っているため、必須のキーは型どおりの値を持つ
    const valid = value as Record<string, unknown>
    const written = (valid.metadata ?? {}) as Record<string, unknown>
    const metadata: Record<string, unknown> = {}
    for (const key of ALIAS_KEYS) {
      if (key in written) metadata[key] = written[key]
    }
    return {
      id: valid.id as string,
      paths: valid.paths as string[],
      alias_type: valid.alias_type as AliasType,
      records: valid.records as string | undefined,
      body_file: valid.body_file as string | undefined,
      metadata: metadata as AliasMetadata,
      scope: valid.scope as { cwd: string[] } | undefined,
    }
  })
  return { aliases, warnings: filtered.warnings }
}

/** 同じ出所の行のうち、先の行と `id` が重なる行を除外する */
export function dedupeAliases<T extends { id: string }>(aliases: readonly T[]): { aliases: T[]; warnings: string[] } {
  const kept: T[] = []
  const warnings: string[] = []
  const ids = new Set<string>()

  for (const alias of aliases) {
    if (ids.has(alias.id)) {
      warnings.push(`${alias.id}: id が先の要素と重なります`)
      continue
    }
    ids.add(alias.id)
    kept.push(alias)
  }
  return { aliases: kept, warnings }
}

/** 参照する行のうち、作業場所が `scope.cwd` のどの glob にも該当しない行を除外する */
export function filterByScope({ aliases, cwd }: { aliases: readonly ResolvedAlias[]; cwd: string }): ResolvedAlias[] {
  return aliases.filter(
    (alias) => alias.cwdPatterns === undefined || alias.cwdPatterns.some((pattern) => matchPathGlob({ pattern, path: cwd })),
  )
}

/** 文書から列の名前が指す値を取る。`.` を含む列の名前は入れ子の列をたどり、途中でマッピングでない値に到達すれば undefined */
export function getColumn(document: Record<string, unknown>, column: string): unknown {
  let value: unknown = document
  for (const part of column.split('.')) value = isRecord(value) ? value[part] : undefined
  return value
}

/** 1 件の文書について、エイリアスのキーごとの値を行の `metadata` が指す列から取る。記載しないキーは同じ名前の列から取る */
export function resolveMetadata(metadata: AliasMetadata, document: Record<string, unknown>): Record<AliasKey, unknown> {
  const values = {} as Record<AliasKey, unknown>
  for (const key of ALIAS_KEYS) values[key] = getColumn(document, metadata[key] ?? key)
  return values
}

/** 解決した値のうち、種類の必須のキーで値が空のものを返却する */
export function missingKeys(type: AliasType, values: Record<AliasKey, unknown>): string[] {
  const { requiredKeys, oneOrMoreKeys }: { requiredKeys: readonly AliasKey[]; oneOrMoreKeys: readonly AliasKey[] } =
    ALIAS_TYPE_DEFINITIONS[type]
  const missing: string[] = requiredKeys.filter((key) => !hasValue(values[key]))
  if (oneOrMoreKeys.length > 0 && !oneOrMoreKeys.some((key) => hasValue(values[key]))) missing.push(...oneOrMoreKeys)
  return missing
}
