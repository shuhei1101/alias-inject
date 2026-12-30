import type { EngineInterface } from 'claude-code'
import type { ResolvedDocument } from './entry'
import { isRecord } from './guard'
import { createKeyedCache } from './loader'

// `$.store` は合計 4 MiB の上限があり、行の数で増える保存に使用できないため、プラグインのデータのフォルダのファイルに保存する

/** 保存の中身（`SavedRow`・`SavedFile`・`ResolvedDocument`）の構造を変えたら上げる番号 */
export const SAVED_FORMAT_VERSION = 1

/** 1 つの YAML について解決した文書と、除外した文書の理由 */
export type SavedFile = {
  /** 解決したときの YAML の更新時刻 */
  mtimeMs: number
  /** YAML の文書ごとに解決した値（ファイルの中の順） */
  documents: ResolvedDocument[]
  /** 書式の誤り・必須の値が空・照合条件が誤っている文書の理由 */
  failures: { path: string; reason: string }[]
}

/** 保存のファイル 1 つの中身。1 つの行の YAML ごとの解決した文書 */
export type SavedRow = {
  version: number
  /** 行の出所と `id` を NUL でつないだ値 */
  key: string
  /** 組み立てた行の値（`ResolvedAlias` を JSON にした文字列） */
  signature: string
  /** YAML の絶対パスごとの保存 */
  files: Record<string, SavedFile>
}

// FNV-1a（32 ビット）の基準値と素数
const FNV_OFFSET = 0x811c9dc5
const FNV_PRIME = 0x01000193

// 取得したプラグインのデータのフォルダ。キーは固定の 1 つ
const dataDirCache = createKeyedCache<string>()
const DATA_DIR_KEY = 'CLAUDE_PLUGIN_DATA'

// 例外の理由の文字列
const reasonOf = (error: unknown): string => {
  return error instanceof Error ? error.message : String(error)
}

/** 行のキーから、プラグインのデータのフォルダの下の保存のファイルの絶対パスを作る */
export const savedRowPath = (dataDir: string, key: string): string => {
  let hash = FNV_OFFSET
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index)
    hash = Math.imul(hash, FNV_PRIME) >>> 0
  }
  return `${dataDir}/entries/${hash.toString(16).padStart(8, '0')}.json`
}

// `CLAUDE_PLUGIN_DATA` は `$.env.get` で取得できない
/** `$.process.hookEnv` の `CLAUDE_PLUGIN_DATA` を返却する。取れないときは undefined */
export async function pluginDataDir($: EngineInterface): Promise<string | undefined> {
  const cached = dataDirCache.get(DATA_DIR_KEY)
  if (cached !== undefined) return cached
  let reason: string
  try {
    const dataDir = (await $.process.hookEnv())['CLAUDE_PLUGIN_DATA']
    if (dataDir !== undefined && dataDir !== '') {
      dataDirCache.set(DATA_DIR_KEY, dataDir)
      return dataDir
    }
    reason = 'CLAUDE_PLUGIN_DATA が空です'
  } catch (error) {
    reason = reasonOf(error)
  }
  $.ui.log(`alias-inject: 単語の保存のフォルダを取得できません: ${reason}`, { to: 'debug' })
  return undefined
}

// JSON の値が行の保存の構造か。files の各値の中身は確認しない（書き込んだのはこのモジュールだけ）
const isSavedRow = (value: unknown): value is SavedRow => {
  return (
    isRecord(value) &&
    typeof value['version'] === 'number' &&
    typeof value['key'] === 'string' &&
    typeof value['signature'] === 'string' &&
    isRecord(value['files'])
  )
}

/** 行の保存のファイルを読み込み、使用できる YAML ごとの保存を返却する。使用できないときは空 */
export async function readSavedRow(
  $: EngineInterface,
  { key, signature }: { key: string; signature: string },
): Promise<Map<string, SavedFile>> {
  const dataDir = await pluginDataDir($)
  if (dataDir === undefined) return new Map()
  const path = savedRowPath(dataDir, key)
  let text: string
  try {
    text = await $.fs.read(path)
  } catch {
    // 保存が無い（初めての使用）を含む
    return new Map()
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    $.ui.log(`alias-inject: 単語の保存を使用できません（${path}）: ${reasonOf(error)}`, { to: 'debug' })
    return new Map()
  }
  if (!isSavedRow(parsed)) {
    $.ui.log(`alias-inject: 単語の保存を使用できません（${path}）: 保存の構造が合いません`, { to: 'debug' })
    return new Map()
  }
  if (parsed.version !== SAVED_FORMAT_VERSION || parsed.key !== key || parsed.signature !== signature) return new Map()
  return new Map(Object.entries(parsed.files))
}

/** 行の保存を一時のファイルへ書き込み、保存のファイルへ 1 回で置き換える。失敗しても例外を投げない */
export async function writeSavedRow(
  $: EngineInterface,
  { key, signature, files }: { key: string; signature: string; files: Map<string, SavedFile> },
): Promise<void> {
  const dataDir = await pluginDataDir($)
  if (dataDir === undefined) return
  const path = savedRowPath(dataDir, key)
  const row: SavedRow = { version: SAVED_FORMAT_VERSION, key, signature, files: Object.fromEntries(files) }
  const temporary = `${path}.${await $.session.id()}.tmp`
  try {
    await $.fs.write(temporary, JSON.stringify(row))
    await $.fs.rename(temporary, path)
  } catch (error) {
    $.ui.log(`alias-inject: 単語を保存できません（${path}）: ${reasonOf(error)}`, { to: 'debug' })
    try {
      await $.fs.remove(temporary)
    } catch {
      // 一時のファイルが無い（書き込みの前に失敗した）を含む
    }
  }
}
