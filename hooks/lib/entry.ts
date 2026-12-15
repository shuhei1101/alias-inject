import type { EngineInterface } from 'claude-code'
import { getColumn, missingKeys, resolveMetadata } from './alias'
import type { AliasKey, ResolvedAlias } from './alias'
import { ALIAS_TYPE_DEFINITIONS } from './alias-types'
import type { AliasType, AliasTypeDefinition } from './alias-types'
import {
  type FileStamp,
  type YamlResult,
  FS_CONCURRENCY,
  createFileCache,
  createKeyedCache,
  readCached,
  mapWithLimit,
  parseYaml,
} from './loader'
import { parseCondition } from './condition'
import type { Condition } from './condition'
import { normalize } from './match'

/** 行が指す YAML の 1 文書。照合する単語と、文脈に並べる列 */
export type Entry = {
  /** 参照する行の並びでの位置 */
  aliasIndex: number
  /** 行の中の文書の並び（ファイルのパスの順、ファイルの中の `records` の順） */
  itemIndex: number
  /** 行を記載した `project-index.yaml` か設定ファイルの絶対パス */
  origin: string
  aliasId: string
  type: AliasType
  id: string
  /** 文脈に出す単語 */
  word: string
  /** 照合する単語（`name` と `aliases`。やめた言い方の単語は、そのやめた言い方）を正規化したもの。空文字と重複を除く */
  keys: string[]
  /** 文脈の箇条書きの子に並べる列。type ごとの順で、値のあるものだけ */
  fields: { name: string; value: string }[]
  /** 文書を持つ YAML の絶対パス */
  path: string
  /** `records` の要素で、行の `body_file` が指す列の値（記載したまま）。それ以外は undefined */
  bodyFile: string | undefined
  /** 解決した `inject_when` の値に照合条件の検査を適用したもの。値が無い・null なら undefined */
  condition: Condition | undefined
  /** 用語の `avoid` のやめた言い方から作った単語のとき、そのやめた言い方（記載したまま）。それ以外は undefined */
  avoid: string | undefined
}

/** 1 つの行から作った単語と、読み込めなかった YAML・除外した文書 */
export type LoadedEntries = {
  entries: Entry[]
  /** 読み込めない・書式の誤った YAML と、必須の値が空の文書・照合条件が誤っている文書の、YAML の絶対パスと理由。呼び出し元が debug log に出す */
  failures: { path: string; reason: string }[]
}

/** YAML から取り出した 1 件の文書と、その出所 */
export type SourceDocument = {
  /** 文書を持つ YAML の絶対パス */
  path: string
  /** `records` の並びでの位置。ファイルを 1 件の文書にしたときは null */
  index: number | null
  /** 文書（ファイルの最上位か `records` の要素のマッピング） */
  value: Record<string, unknown>
}

type Item = Record<string, unknown>

const isItem = (value: unknown): value is Item => {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// 列の値から空でない文字列を取り出す。並びなら要素ごと
const stringsOf = (value: unknown): string[] => {
  if (typeof value === 'string') return value.trim() === '' ? [] : [value]
  if (Array.isArray(value))
    return value.filter((element): element is string => typeof element === 'string' && element.trim() !== '')
  return []
}

// 文脈の値にする文字列。数値・真偽値は文字列にし、改行は空白 1 つにする
const textOf = (value: unknown): string | undefined => {
  const text =
    typeof value === 'string'
      ? value
      : typeof value === 'number' || typeof value === 'boolean'
        ? String(value)
        : undefined
  const flattened = text?.replace(/\s*\r?\n\s*/g, ' ').trim()
  return flattened === undefined || flattened === '' ? undefined : flattened
}

/** 1 つの YAML のパースの結果から、行の `records` に沿って文書を取り出す */
export const parseDocuments = (
  value: unknown,
  records: string | undefined,
): { ok: true; documents: Item[] } | { ok: false; reason: string } => {
  if (records === undefined) {
    return isItem(value) ? { ok: true, documents: [value] } : { ok: false, reason: '最上位がマッピングではありません' }
  }
  const list = isItem(value) ? value[records] : undefined
  if (!Array.isArray(list)) return { ok: false, reason: `${records} の並びがありません` }
  return { ok: true, documents: list.filter(isItem) }
}

// related の各要素の `to` を `{ID}（{名前}）` にして `, ` でつなぐ
const relatedText = (value: unknown, wordOfId: Map<string, string>): string | undefined => {
  if (!Array.isArray(value)) return undefined
  const texts = value
    .map((element) => (isItem(element) ? textOf(element.to) : undefined))
    .filter((to): to is string => to !== undefined)
    .map((to) => {
      const name = wordOfId.get(to)
      return name === undefined ? to : `${to}（${name}）`
    })
  return texts.length === 0 ? undefined : texts.join(', ')
}

// 種類の定義の並べるキーの順に、値のある列を作る。インラインコードのキーは値をバッククォートで囲む
const buildFields = (type: AliasType, values: Partial<Record<AliasKey, unknown>>, wordOfId: Map<string, string>) => {
  const definition: AliasTypeDefinition = ALIAS_TYPE_DEFINITIONS[type]
  return definition.contextKeys.flatMap((key) => {
    const value = key === 'related' ? relatedText(values.related, wordOfId) : textOf(values[key])
    if (value === undefined) return []
    return [
      {
        name: key,
        value: definition.codeKeys.includes(key) ? `\`${value}\`` : value,
      },
    ]
  })
}

// 拡張子を除いたファイル名
const baseName = (path: string): string => {
  const file = path.split('/').pop() ?? ''
  const dot = file.lastIndexOf('.')
  return dot <= 0 ? file : file.slice(0, dot)
}

// 用語のやめた言い方ごとに、使用しない単語のセクションの項目を作る。空・重なり・用語の照合する単語と同じものは作らない
const avoidEntries = (term: Entry, value: unknown): Entry[] => {
  const seen = new Set(term.keys)
  const entries: Entry[] = []
  for (const avoid of stringsOf(value)) {
    const key = normalize(avoid)
    if (key === '' || seen.has(key)) continue
    seen.add(key)
    entries.push({ ...term, type: 'avoid', word: avoid, keys: [key], fields: [{ name: 'replacement', value: term.word }], avoid })
  }
  return entries
}

type KeptDocument = {
  itemIndex: number
  values: Partial<Record<AliasKey, unknown>>
  path: string
  bodyFile: string | undefined
  condition: Condition | undefined
}

// name が空なら、ファイルの文書はファイル名、records の要素は body_file の列のファイル名、それも空なら id を使用する
const fallbackName = (document: SourceDocument, bodyFile: string | undefined, id: unknown): string | undefined => {
  if (document.index === null) return baseName(document.path)
  return bodyFile === undefined ? textOf(id) : baseName(bodyFile)
}

// 1 つの文書の値を解決する。必須の値が空か照合条件が誤っていれば、除外する理由を返却する
const resolveDocument = (
  document: SourceDocument,
  alias: ResolvedAlias,
  itemIndex: number,
): { ok: true; kept: KeptDocument } | { ok: false; failure: LoadedEntries['failures'][number] } => {
  const values = resolveMetadata(alias.metadata, document.value)
  const bodyFile =
    document.index === null || alias.body_file === undefined
      ? undefined
      : textOf(getColumn(document.value, alias.body_file))
  if (textOf(values.name) === undefined) values.name = fallbackName(document, bodyFile, values.id)

  const id = textOf(values.id)
  // id が空のファイルの文書は、文書の名前と `: ` を付けない
  const name =
    id ?? (alias.records !== undefined && document.index !== null ? `${alias.records}[${document.index}]` : undefined)
  const label = name === undefined ? '' : `${name}: `
  const missing = missingKeys(alias.alias_type, values)
  if (missing.length > 0) {
    return { ok: false, failure: { path: document.path, reason: `${label}${missing.join('、')} が空です` } }
  }
  if (values.inject_when === undefined || values.inject_when === null) {
    return { ok: true, kept: { itemIndex, values, path: document.path, bodyFile, condition: undefined } }
  }
  const parsed = parseCondition(values.inject_when)
  if (!parsed.ok) {
    return { ok: false, failure: { path: document.path, reason: `${label}${parsed.path}: ${parsed.reason}` } }
  }
  return { ok: true, kept: { itemIndex, values, path: document.path, bodyFile, condition: parsed.condition } }
}

/** 1 つの行の全ての文書から `metadata` の値を解決し、照合する単語と文脈に並べる列を持つ単語を作る。必須の値が空の文書と照合条件が誤っている文書は除外する */
export const buildEntries = (documents: SourceDocument[], alias: ResolvedAlias, aliasIndex: number): LoadedEntries => {
  const failures: LoadedEntries['failures'] = []
  const kept: KeptDocument[] = []
  for (const [itemIndex, document] of documents.entries()) {
    const resolved = resolveDocument(document, alias, itemIndex)
    if (resolved.ok) kept.push(resolved.kept)
    else failures.push(resolved.failure)
  }

  // 関連する文書の名前を取得するため、この行の残った文書の ID から単語を取得する表を作る
  const wordOfId = new Map<string, string>()
  for (const { values } of kept) wordOfId.set(String(values.id), textOf(values.name) ?? '')

  const entries = kept.flatMap(({ itemIndex, values, path, bodyFile, condition }) => {
    const entry: Entry = {
      aliasIndex,
      itemIndex,
      origin: alias.origin,
      aliasId: alias.id,
      type: alias.alias_type,
      id: String(values.id),
      word: textOf(values.name) ?? '',
      keys: [...new Set([...stringsOf(values.name), ...stringsOf(values.aliases)].map(normalize).filter((key) => key !== ''))],
      fields: buildFields(alias.alias_type, values, wordOfId),
      path,
      bodyFile,
      condition,
      avoid: undefined,
    }
    return alias.alias_type === 'term' ? [entry, ...avoidEntries(entry, values.avoid)] : [entry]
  })
  return { entries, failures }
}

// 読み込んだ YAML を文書に分ける。書式の誤りと records の配列が無い YAML は、その YAML だけを除外する理由を返却する
const documentsOf = (
  result: YamlResult,
  path: string,
  records: string | undefined,
): { ok: true; documents: SourceDocument[] } | { ok: false; reason: string } => {
  if (!result.ok) return { ok: false, reason: result.reason }
  const parsed = parseDocuments(result.value, records)
  if (!parsed.ok) return { ok: false, reason: parsed.reason }
  return {
    ok: true,
    documents: parsed.documents.map((value, index) => ({ path, index: records === undefined ? null : index, value })),
  }
}

// 行が指す YAML の読み込み
const yamlCache = createFileCache<YamlResult>()

// 行ごとに組み立てた単語。キーは行の origin と id、signature は行の値・位置・ファイルのパスと更新時刻
const entriesCache = createKeyedCache<{ signature: string; loaded: LoadedEntries }>()

// 1 ファイルの読み込み。例外は理由にする
async function readYaml(
  $: EngineInterface,
  file: { path: string; mtimeMs: number },
): Promise<{ ok: true; result: YamlResult } | { ok: false; reason: string }> {
  try {
    return { ok: true, result: await readCached($, { cache: yamlCache, file, convert: parseYaml }) }
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) }
  }
}

/** 行の `patterns` に該当する YAML（`listed` の展開の結果）を更新時刻が変わったものだけ再読み込みし、単語の一覧を返却する */
export async function loadAliasEntries(
  $: EngineInterface,
  alias: ResolvedAlias,
  aliasIndex: number,
  listed: Map<string, FileStamp[]>,
): Promise<LoadedEntries> {
  const stamps = new Map<string, FileStamp>()
  for (const pattern of alias.patterns) {
    for (const stamp of listed.get(pattern) ?? []) stamps.set(stamp.path, stamp)
  }
  const files = [...stamps.values()].sort((a, b) => (a.path < b.path ? -1 : 1))

  const key = `${alias.origin}\u0000${alias.id}`
  const signature = JSON.stringify({ alias, aliasIndex, files })
  const cached = entriesCache.get(key)
  if (cached?.signature === signature) return cached.loaded

  const reads = await mapWithLimit({ items: files, limit: FS_CONCURRENCY, run: (file) => readYaml($, file) })
  const documents: SourceDocument[] = []
  const failures: LoadedEntries['failures'] = []
  let readFailed = false
  for (const [index, file] of files.entries()) {
    // 読み込めない・書式の誤った YAML だけを除外して続ける
    const read = reads[index]
    if (read === undefined || !read.ok) {
      readFailed = true
      failures.push({ path: file.path, reason: read?.reason ?? '読み込めません' })
      continue
    }
    const parsed = documentsOf(read.result, file.path, alias.records)
    if (parsed.ok) documents.push(...parsed.documents)
    else failures.push({ path: file.path, reason: parsed.reason })
  }

  const built = buildEntries(documents, alias, aliasIndex)
  const loaded = { entries: built.entries, failures: [...failures, ...built.failures] }
  // 読み込めなかったファイルは次の入力の送信で読み直すため、組み立てた単語を残さない
  if (readFailed) entriesCache.delete(key)
  else entriesCache.set(key, { signature, loaded })
  return loaded
}
