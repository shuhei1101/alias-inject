import type { EngineInterface } from 'claude-code'
import { YAMLException, load } from '../vendor/js-yaml.mjs'

/** glob を展開して見つけたファイルのパスと更新時刻 */
export type FileStamp = {
  path: string
  mtimeMs: number
}

/** パースした値か、読み込めなかった理由 */
export type YamlResult = { ok: true; value: unknown } | { ok: false; reason: string }

// 作った読み込みのキャッシュの並び。clearCache が全てを空に戻す
const caches: { clear: () => void }[] = []

const BOM = '﻿'

/** `$.fs.read`・`$.fs.stat` を同時に呼ぶ数の上限 */
export const FS_CONCURRENCY = 764

/** `$.fs.list` の 1 項目 */
export type FsListEntry = Awaited<ReturnType<EngineInterface['fs']['list']>>[number]

/** 作った全ての読み込みのキャッシュを空にする */
export const clearCache = (): void => {
  for (const cache of caches) cache.clear()
}

/** 先頭の `~` をホームのパスへ置き換える */
export const expandHome = ({ path, home }: { path: string; home: string }): string => {
  if (path === '~') return home
  if (path.startsWith('~/')) return `${home}${path.slice(1)}`
  return path
}

/** `~` を展開し、相対パスを基準のフォルダからの絶対パスにする */
export const resolvePath = ({ path, home, baseDir }: { path: string; home: string; baseDir: string }): string => {
  const expanded = expandHome({ path, home })
  const joined = expanded.startsWith('/') ? expanded : `${baseDir.replace(/\/+$/, '')}/${expanded}`

  // 空の区切りと `.` を除き、`..` は直前の区切りと一緒に除く（直前が無ければ `..` だけを除く）
  const segments: string[] = []
  for (const segment of joined.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') segments.pop()
    else segments.push(segment)
  }
  return `/${segments.join('/')}`
}

/** 絶対パスのファイルを配置したフォルダを返却する */
export const parentDir = (path: string): string => {
  const index = path.lastIndexOf('/')
  return index <= 0 ? '/' : path.slice(0, index)
}

/** ファイル名が `*` を含む glob の 1 区切りに該当するかを判定する */
export const matchSegment = (name: string, segment: string): boolean => {
  const pieces = segment.split('*')
  if (pieces.length === 1) return name === segment
  const first = pieces[0] ?? ''
  const last = pieces[pieces.length - 1] ?? ''
  if (name.length < first.length + last.length) return false
  if (!name.startsWith(first) || !name.endsWith(last)) return false
  // 間の片を、先頭の片と末尾の片に重ならない範囲で順に探す
  const end = name.length - last.length
  let position = first.length
  for (const piece of pieces.slice(1, -1)) {
    const found = name.indexOf(piece, position)
    if (found < 0 || found + piece.length > end) return false
    position = found + piece.length
  }
  return true
}

// 区切りの並びの `index` 以降が、パスの区切りの並びの `position` 以降に該当するか
const matchSegments = (patternParts: string[], index: number, pathParts: string[], position: number): boolean => {
  const part = patternParts[index]
  if (part === undefined) return position === pathParts.length
  if (part === '**') {
    // `**` は 0 個以上の区切りに該当する
    for (let next = position; next <= pathParts.length; next++) {
      if (matchSegments(patternParts, index + 1, pathParts, next)) return true
    }
    return false
  }
  const name = pathParts[position]
  if (name === undefined) return false
  const matched = part.includes('*') ? matchSegment(name, part) : name === part
  return matched && matchSegments(patternParts, index + 1, pathParts, position + 1)
}

/** 絶対パスのフォルダが、`*`・`**` を含む絶対パスの glob に該当するかを判定する */
export const matchPathGlob = ({ pattern, path }: { pattern: string; path: string }): boolean => {
  const split = (value: string) => value.split('/').filter((part) => part !== '')
  return matchSegments(split(pattern), 0, split(path), 0)
}

// リンクの指す先まで調べた項目の種類と更新時刻。指す先が無いリンクは undefined
async function inspect(
  $: EngineInterface,
  path: string,
  entry: { kind: 'file' | 'dir' | 'other'; mtimeMs: number; isLink: boolean },
): Promise<{ kind: 'file' | 'dir' | 'other'; mtimeMs: number; realPath: string } | undefined> {
  if (!entry.isLink) return { kind: entry.kind, mtimeMs: entry.mtimeMs, realPath: path }
  try {
    const target = await $.fs.stat(path, { resolve: true })
    return {
      kind: target.kind,
      mtimeMs: target.mtimeMs,
      realPath: target.realPath ?? path,
    }
  } catch {
    return undefined
  }
}

/** 要素ごとの非同期の処理を、同時に動かす数を上限までにして実行し、結果を要素の順に返却する */
export const mapWithLimit = async <T, R>({
  items,
  limit,
  run,
}: {
  items: readonly T[]
  limit: number
  run: (item: T) => Promise<R>
}): Promise<R[]> => {
  const results: R[] = []
  // 全ての worker が同じ反復子から次の要素を取る
  const iterator = items.entries()
  const worker = async (): Promise<void> => {
    for (const [index, item] of iterator) results[index] = await run(item)
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
  return results
}

/** フォルダの更新時刻が前回と同じうちは前の一覧を返却し、変わったときだけ一覧を再取得する。一覧が取れないフォルダは空にする */
export async function listCached(
  $: EngineInterface,
  folder: string,
): Promise<{ entries: FsListEntry[]; reused: boolean }> {
  let mtimeMs: number
  try {
    mtimeMs = (await $.fs.stat(folder, { resolve: true })).mtimeMs
  } catch {
    listCache.delete(folder)
    return { entries: [], reused: false }
  }
  const cached = listCache.get(folder)
  if (cached !== undefined && cached.mtimeMs === mtimeMs) return { entries: cached.value, reused: true }
  try {
    const entries = await $.fs.list(folder)
    listCache.set(folder, { mtimeMs, value: entries })
    return { entries, reused: false }
  } catch {
    listCache.delete(folder)
    return { entries: [], reused: false }
  }
}

// フォルダ自身と配下の全てのフォルダ。同じ実体（realPath）のフォルダは 2 度たどらない
async function withDescendants($: EngineInterface, root: string, visited: Set<string>): Promise<string[]> {
  let real: string
  try {
    real = (await $.fs.stat(root, { resolve: true })).realPath ?? root
  } catch {
    return []
  }
  if (visited.has(real)) return []
  visited.add(real)
  const folders = [root]
  for (const entry of (await listCached($, root)).entries) {
    const child = `${root === '/' ? '' : root}/${entry.name}`
    const info = await inspect($, child, entry)
    if (info?.kind !== 'dir') continue
    folders.push(...(await withDescendants($, child, visited)))
  }
  return folders
}

// glob を含まないパス。ファイルならその 1 件、無いかファイルでなければ空
async function statFile($: EngineInterface, path: string): Promise<FileStamp[]> {
  try {
    const stat = await $.fs.stat(path, { resolve: true })
    return stat.kind === 'file' ? [{ path, mtimeMs: stat.mtimeMs }] : []
  } catch {
    return []
  }
}

// 前の一覧から取ったファイルの今の更新時刻。無くなったファイルは undefined
async function currentStamp($: EngineInterface, path: string): Promise<FileStamp | undefined> {
  try {
    const stat = await $.fs.stat(path, { resolve: true })
    return stat.kind === 'file' ? { path, mtimeMs: stat.mtimeMs } : undefined
  } catch {
    return undefined
  }
}

// フォルダの子のうち区切りに該当するものの、パスとリンクの指す先まで調べた種類・更新時刻。指す先が無いリンクは除く
async function matchedChildren(
  $: EngineInterface,
  { folder, segment, entries }: { folder: string; segment: string; entries: FsListEntry[] },
): Promise<{ path: string; kind: 'file' | 'dir' | 'other'; mtimeMs: number }[]> {
  const children: { path: string; kind: 'file' | 'dir' | 'other'; mtimeMs: number }[] = []
  for (const entry of entries) {
    const matched = segment.includes('*') ? matchSegment(entry.name, segment) : entry.name === segment
    if (!matched) continue
    const path = `${folder === '/' ? '' : folder}/${entry.name}`
    const info = await inspect($, path, entry)
    if (info !== undefined) children.push({ path, kind: info.kind, mtimeMs: info.mtimeMs })
  }
  return children
}

// 1 つのフォルダの子のうち区切りに該当するもの。最後の区切りならファイルを files へ入れ、それ以外はフォルダを返却する
async function matchChildren(
  $: EngineInterface,
  { folder, segment, isLast, files }: { folder: string; segment: string; isLast: boolean; files: Map<string, FileStamp> },
): Promise<string[]> {
  const { entries, reused } = await listCached($, folder)
  const children = await matchedChildren($, { folder, segment, entries })
  if (!isLast) return children.filter((child) => child.kind === 'dir').map((child) => child.path)
  const found = children.filter((child) => child.kind === 'file')
  // 前の一覧の更新時刻は古いため、今の更新時刻を取る
  const stamps = reused
    ? await mapWithLimit({ items: found, limit: FS_CONCURRENCY, run: (child) => currentStamp($, child.path) })
    : found.map((child) => ({ path: child.path, mtimeMs: child.mtimeMs }))
  for (const stamp of stamps) if (stamp !== undefined) files.set(stamp.path, stamp)
  return []
}

/** 絶対パスの glob に該当するファイルを、更新時刻つきでパスの順に返却する */
export async function expandFiles($: EngineInterface, { pattern }: { pattern: string }): Promise<FileStamp[]> {
  if (!pattern.includes('*')) return await statFile($, pattern)

  // `*` を含む最初の区切りより前を起点のフォルダ、それ以降を区切りの並びとする
  const parts = pattern.split('/')
  const firstStar = parts.findIndex((part) => part.includes('*'))
  const base = parts.slice(0, firstStar).join('/') || '/'
  const segments = parts.slice(firstStar)

  let folders = [base]
  const files = new Map<string, FileStamp>()
  for (const [index, segment] of segments.entries()) {
    const isLast = index === segments.length - 1
    const next: string[] = []
    const visited = new Set<string>()
    for (const folder of folders) {
      if (segment === '**') next.push(...(await withDescendants($, folder, visited)))
      else next.push(...(await matchChildren($, { folder, segment, isLast, files })))
    }
    folders = [...new Set(next)]
  }
  return [...files.values()].sort((a, b) => (a.path < b.path ? -1 : 1))
}

/** パス → 更新時刻と変換した値のキャッシュ */
export type FileCache<T> = Map<string, { mtimeMs: number; value: T }>

/** キャッシュを持つ読み込みが使用する空のキャッシュを、値の型ごとに作る。呼び出し元のモジュールの最上位で 1 度だけ作る */
export const createFileCache = <T>(): FileCache<T> => {
  const cache: FileCache<T> = new Map()
  caches.push(cache)
  return cache
}

/** 更新時刻を持たない値をキーごとに持つ空のキャッシュを作る。`clearCache` で空に戻る */
export const createKeyedCache = <T>(): Map<string, T> => {
  const cache = new Map<string, T>()
  caches.push(cache)
  return cache
}

// フォルダの一覧。値は `$.fs.list` の項目
const listCache = createFileCache<FsListEntry[]>()

/** 更新時刻が前回と同じファイルは参照せずにキャッシュの値を返却し、変わったときだけ参照して変換する */
export async function readCached<T>(
  $: EngineInterface,
  { cache, file, convert }: { cache: FileCache<T>; file: FileStamp; convert: (text: string) => T },
): Promise<T> {
  const cached = cache.get(file.path)
  if (cached !== undefined && cached.mtimeMs === file.mtimeMs) return cached.value
  const value = convert(await $.fs.read(file.path))
  cache.set(file.path, { mtimeMs: file.mtimeMs, value })
  return value
}

// 空・コメントだけの入力は js-yaml の load が例外を投げるため、呼ぶ前に見分ける
const isBlankYaml = (text: string): boolean => {
  return text.split('\n').every((line) => {
    const trimmed = line.trim()
    return trimmed === '' || trimmed.startsWith('#') || trimmed === '---' || trimmed === '...'
  })
}

/** YAML の文字列を値にし、書式の誤りを例外ではなく理由で返却する */
export const parseYaml = (text: string): YamlResult => {
  const body = text.startsWith(BOM) ? text.slice(1) : text
  if (isBlankYaml(body)) return { ok: true, value: null }
  try {
    return { ok: true, value: load(body) }
  } catch (error) {
    if (error instanceof YAMLException && error.mark !== undefined) {
      return {
        ok: false,
        reason: `${error.reason}（${error.mark.line + 1}:${error.mark.column + 1}）`,
      }
    }
    return {
      ok: false,
      reason: error instanceof Error ? error.message : String(error),
    }
  }
}
