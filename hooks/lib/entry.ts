import type { EngineInterface } from 'claude-code'
import { getColumn, missingKeys, resolveMetadata } from './alias'
import type { AliasKey, ResolvedAlias } from './alias'
import { ALIAS_TYPE_DEFINITIONS } from './alias-types'
import type { AliasType, AliasTypeDefinition } from './alias-types'
import { type FileStamp, type YamlResult, FS_CONCURRENCY, createKeyedCache, mapWithLimit, parseYaml } from './loader'
import { parseCondition } from './condition'
import type { Condition } from './condition'
import { normalize } from './match'
import { readSavedRow, writeSavedRow } from './saved'
import type { SavedFile } from './saved'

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

/** 1 件の文書の `metadata` を解決した値。JSON にでき、行の保存にそのまま書き込む */
export type ResolvedDocument = {
  /** `records` の並びでの位置。ファイルを 1 件の文書にしたときは null */
  index: number | null
  /** 解決した値。`name` は空なら補った値。JSON にできない値は除く */
  values: Partial<Record<AliasKey, unknown>>
  /** `records` の要素で、行の `body_file` が指す列の値。それ以外は undefined */
  bodyFile: string | undefined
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
    .map((element) => (isItem(element) ? textOf(element['to']) : undefined))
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

// JSON にできない値（Date・undefined・関数・有限でない数値）を配下まで除く。除いた値は undefined
const toJsonValue = (value: unknown): unknown => {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (Array.isArray(value)) return value.map(toJsonValue).filter((element) => element !== undefined)
  if (!isItem(value)) return undefined
  const prototype: unknown = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) return undefined
  return jsonEntries(value)
}

// マッピングの値から JSON にできない値を除く
const jsonEntries = (value: Record<string, unknown>): Record<string, unknown> => {
  const entries = Object.entries(value).flatMap(([name, element]) => {
    const converted = toJsonValue(element)
    return converted === undefined ? [] : [[name, converted] as const]
  })
  return Object.fromEntries(entries)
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
): { ok: true; resolved: ResolvedDocument } | { ok: false; failure: LoadedEntries['failures'][number] } => {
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
  if (values.inject_when !== undefined && values.inject_when !== null) {
    const parsed = parseCondition(values.inject_when)
    if (!parsed.ok) {
      return { ok: false, failure: { path: document.path, reason: `${label}${parsed.path}: ${parsed.reason}` } }
    }
  }
  return { ok: true, resolved: { index: document.index, values: jsonEntries(values), bodyFile } }
}

/** 1 つの YAML の文書から `metadata` の値を解決し、必須の値が空の文書と照合条件が誤っている文書を除外する */
export const resolveDocuments = (
  documents: SourceDocument[],
  alias: ResolvedAlias,
): { documents: ResolvedDocument[]; failures: LoadedEntries['failures'] } => {
  const resolved: ResolvedDocument[] = []
  const failures: LoadedEntries['failures'] = []
  for (const document of documents) {
    const result = resolveDocument(document, alias)
    if (result.ok) resolved.push(result.resolved)
    else failures.push(result.failure)
  }
  return { documents: resolved, failures }
}

// 解決済みの照合条件。resolveDocuments で検査済みのため、誤っていれば undefined
const conditionOf = (value: unknown): Condition | undefined => {
  if (value === undefined || value === null) return undefined
  const parsed = parseCondition(value)
  return parsed.ok ? parsed.condition : undefined
}

/** 1 つの行の全ての YAML の解決した文書から、照合する単語と文脈に並べる列を持つ単語を作る */
export const assembleEntries = (
  files: { path: string; documents: ResolvedDocument[] }[],
  alias: ResolvedAlias,
  aliasIndex: number,
): Entry[] => {
  const kept = files.flatMap(({ path, documents }) => documents.map((document) => ({ path, document })))

  // 関連する文書の名前を取得するため、この行の残った文書の ID から単語を取得する表を作る
  const wordOfId = new Map<string, string>()
  for (const { document } of kept) wordOfId.set(String(document.values.id), textOf(document.values.name) ?? '')

  return kept.flatMap(({ path, document }, itemIndex) => {
    const { values, bodyFile } = document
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
      condition: conditionOf(values.inject_when),
      avoid: undefined,
    }
    return alias.alias_type === 'term' ? [entry, ...avoidEntries(entry, values.avoid)] : [entry]
  })
}

/** 1 つの行の全ての文書から `metadata` の値を解決し、照合する単語と文脈に並べる列を持つ単語を作る。必須の値が空の文書と照合条件が誤っている文書は除外する */
export const buildEntries = (documents: SourceDocument[], alias: ResolvedAlias, aliasIndex: number): LoadedEntries => {
  const byPath = new Map<string, SourceDocument[]>()
  for (const document of documents) byPath.set(document.path, [...(byPath.get(document.path) ?? []), document])
  const files: { path: string; documents: ResolvedDocument[] }[] = []
  const failures: LoadedEntries['failures'] = []
  for (const [path, group] of byPath) {
    const resolved = resolveDocuments(group, alias)
    files.push({ path, documents: resolved.documents })
    failures.push(...resolved.failures)
  }
  return { entries: assembleEntries(files, alias, aliasIndex), failures }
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

// 1 つの YAML の本文を、パース・文書の取り出し・文書の解決で保存の値にする
const resolveFile = (text: string, file: FileStamp, alias: ResolvedAlias): SavedFile => {
  const extracted = documentsOf(parseYaml(text), file.path, alias.records)
  if (!extracted.ok) return { mtimeMs: file.mtimeMs, documents: [], failures: [{ path: file.path, reason: extracted.reason }] }
  return { mtimeMs: file.mtimeMs, ...resolveDocuments(extracted.documents, alias) }
}

// 行ごとに解決した文書。パースした値の全ては、YAML の合計と同じ規模になるため持たない。
// キーは行の origin・id とパス、row は行の値（alias を JSON にした文字列）
const resolvedCache = createKeyedCache<{ row: string; file: SavedFile }>()

// 行の保存を読み込んだ行。キーは行の origin と id、値は読み込んだときの行の値
const savedRowsRead = createKeyedCache<string>()

// 行ごとに組み立てた単語。キーは行の origin と id、signature は行の値・位置・ファイルのパスと更新時刻
const entriesCache = createKeyedCache<{ signature: string; loaded: LoadedEntries }>()

// 解決した文書のキャッシュから、行の値と更新時刻が一致するものを返却する
const cachedFile = (key: string, row: string, file: FileStamp): SavedFile | undefined => {
  const cached = resolvedCache.get(`${key}\u0000${file.path}`)
  return cached?.row === row && cached.file.mtimeMs === file.mtimeMs ? cached.file : undefined
}

// 行の保存をこの行の値でまだ読み込んでいなければ読み込み、更新時刻が一致するファイルを解決した文書のキャッシュへ入れる
async function useSavedRow(
  $: EngineInterface,
  { key, row, files }: { key: string; row: string; files: FileStamp[] },
): Promise<void> {
  if (savedRowsRead.get(key) === row) return
  savedRowsRead.set(key, row)
  const saved = await readSavedRow($, { key, signature: row })
  for (const file of files) {
    const savedFile = saved.get(file.path)
    if (savedFile?.mtimeMs === file.mtimeMs) resolvedCache.set(`${key}\u0000${file.path}`, { row, file: savedFile })
  }
}

// 1 ファイルの読み込みと解決。`$.fs.read` の例外は理由にする
async function readFile(
  $: EngineInterface,
  file: FileStamp,
  alias: ResolvedAlias,
): Promise<{ ok: true; saved: SavedFile } | { ok: false; reason: string }> {
  try {
    return { ok: true, saved: resolveFile(await $.fs.read(file.path), file, alias) }
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) }
  }
}

// 行のファイルの解決した文書を、キャッシュ・行の保存・YAML の参照の順に取り、YAML を参照したら行の保存を書き込む
async function resolveRowFiles(
  $: EngineInterface,
  { alias, key, row, files }: { alias: ResolvedAlias; key: string; row: string; files: FileStamp[] },
): Promise<{ resolved: Map<string, SavedFile>; readFailures: Map<string, string> }> {
  if (files.some((file) => cachedFile(key, row, file) === undefined)) await useSavedRow($, { key, row, files })
  const missing = files.filter((file) => cachedFile(key, row, file) === undefined)
  const reads = await mapWithLimit({ items: missing, limit: FS_CONCURRENCY, run: (file) => readFile($, file, alias) })
  const readFailures = new Map<string, string>()
  for (const [index, file] of missing.entries()) {
    const read = reads[index]
    if (read?.ok === true) resolvedCache.set(`${key}\u0000${file.path}`, { row, file: read.saved })
    else readFailures.set(file.path, read?.ok === false ? read.reason : '読み込めません')
  }

  const resolved = new Map<string, SavedFile>()
  for (const file of files) {
    const savedFile = cachedFile(key, row, file)
    if (savedFile !== undefined) resolved.set(file.path, savedFile)
  }
  if (readFailures.size < missing.length) await writeSavedRow($, { key, signature: row, files: resolved })
  return { resolved, readFailures }
}

/** 行の `patterns` に該当する YAML を、モジュールの中の解決した文書と行の保存に無いものだけ参照し、単語の一覧を返却する */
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
  const row = JSON.stringify(alias)
  const signature = JSON.stringify({ alias, aliasIndex, files })
  const cached = entriesCache.get(key)
  if (cached?.signature === signature) return cached.loaded

  const { resolved, readFailures } = await resolveRowFiles($, { alias, key, row, files })
  const failures = files.flatMap((file) => {
    const reason = readFailures.get(file.path)
    return reason === undefined ? (resolved.get(file.path)?.failures ?? []) : [{ path: file.path, reason }]
  })
  const entries = assembleEntries(
    [...resolved].map(([path, savedFile]) => ({ path, documents: savedFile.documents })),
    alias,
    aliasIndex,
  )
  const loaded = { entries, failures }
  // 読み込めなかったファイルは次の入力の送信で読み直すため、組み立てた単語を残さない
  if (readFailures.size > 0) entriesCache.delete(key)
  else entriesCache.set(key, { signature, loaded })
  return loaded
}
