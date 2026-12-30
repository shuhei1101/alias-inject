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

// ファイル記述子の既定の上限 1024 から、Claude Code が開く数の実測の最大 69 を引き、安全率 20% を除いた値
/** `$.fs.read`・`$.fs.stat` を同時に呼ぶ数の上限 */
export const FS_CONCURRENCY = 764

// `$.fs.list` の 1 項目
type FsListEntry = Awaited<ReturnType<EngineInterface['fs']['list']>>[number]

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

// 一覧が取れないフォルダは、その枝を空として扱う
async function listOrEmpty($: EngineInterface, folder: string): Promise<FsListEntry[]> {
  try {
    return await $.fs.list(folder)
  } catch {
    return []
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
  for (const entry of await listOrEmpty($, root)) {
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

// 1 つのフォルダの子のうち区切りに該当するもの。最後の区切りならファイルを files へ入れ、それ以外はフォルダを返却する
async function matchChildren(
  $: EngineInterface,
  { folder, segment, isLast, files }: { folder: string; segment: string; isLast: boolean; files: Map<string, FileStamp> },
): Promise<string[]> {
  const next: string[] = []
  for (const entry of await listOrEmpty($, folder)) {
    const matched = segment.includes('*') ? matchSegment(entry.name, segment) : entry.name === segment
    if (!matched) continue
    const path = `${folder === '/' ? '' : folder}/${entry.name}`
    const info = await inspect($, path, entry)
    if (info === undefined) continue
    if (isLast && info.kind === 'file') files.set(path, { path, mtimeMs: info.mtimeMs })
    if (!isLast && info.kind === 'dir') next.push(path)
  }
  return next
}

// `*` を含む最初の区切りより前を起点のフォルダ、それ以降を区切りの並びとする
const splitGlob = (pattern: string): { base: string; segments: string[] } => {
  const parts = pattern.split('/')
  const firstStar = parts.findIndex((part) => part.includes('*'))
  return { base: parts.slice(0, firstStar).join('/') || '/', segments: parts.slice(firstStar) }
}

/** 絶対パスの glob に該当するファイルを、更新時刻つきでパスの順に返却する */
export async function expandFiles($: EngineInterface, { pattern }: { pattern: string }): Promise<FileStamp[]> {
  if (!pattern.includes('*')) return await statFile($, pattern)

  const { base, segments } = splitGlob(pattern)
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

// 起点のフォルダをまとめて `find` を 1 回呼ぶ単位。`maxDepth` が undefined なら深さを限らない
type FindGroup = { bases: string[]; maxDepth: number | undefined; patterns: string[] }

// `find` の出力の 1 件
type FoundEntry = { type: string; mtimeMs: number; path: string }

const FIND_FORMAT = '%y\\t%T@\\t%s\\t%p\\0'

// パスがフォルダの配下にあるか
const isUnder = (path: string, folder: string): boolean => {
  return folder === '/' ? path.startsWith('/') && path !== '/' : path.startsWith(`${folder}/`)
}

// `*` を含む pattern を、`**` を含まない pattern（浅い起点）と含む pattern（深い起点）の 2 つの単位に分ける
const groupPatterns = (patterns: readonly string[]): FindGroup[] => {
  const shallow: FindGroup = { bases: [], maxDepth: 0, patterns: [] }
  const deep: FindGroup = { bases: [], maxDepth: undefined, patterns: [] }
  for (const pattern of patterns) {
    const { base, segments } = splitGlob(pattern)
    const group = segments.includes('**') ? deep : shallow
    group.patterns.push(pattern)
    if (!group.bases.includes(base)) group.bases.push(base)
    if (group === shallow) shallow.maxDepth = Math.max(shallow.maxDepth ?? 0, segments.length)
  }
  // 深い起点は、ほかの深い起点の配下にあるものを除く
  deep.bases = deep.bases.filter((base) => !deep.bases.some((other) => other !== base && isUnder(base, other)))
  return [shallow, deep].filter((group) => group.bases.length > 0)
}

// `find` の出力を 1 件ずつに分ける。`%T@` は秒のため 1000 倍し、マイクロ秒で丸める
const parseFound = (stdout: string): FoundEntry[] => {
  const found: FoundEntry[] = []
  for (const record of stdout.split('\0')) {
    const [type, seconds, , ...rest] = record.split('\t')
    if (type === undefined || seconds === undefined || rest.length === 0) continue
    found.push({ type, mtimeMs: Math.round(Number(seconds) * 1_000_000) / 1000, path: rest.join('\t') })
  }
  return found
}

// 出力に配下の項目が無く、`$.fs.stat` が例外になる起点の数
async function countMissingBases($: EngineInterface, bases: string[], found: FoundEntry[]): Promise<number> {
  let missing = 0
  for (const base of bases) {
    if (found.some((entry) => isUnder(entry.path, base))) continue
    try {
      await $.fs.stat(base, { resolve: true })
    } catch {
      missing += 1
    }
  }
  return missing
}

// `find` の代わりに `$.fs.list` で取得する理由を debug log に出す。handlers.ts がこのファイルを import するため、logDebug は使用できない
function logFindFailure($: EngineInterface, reason: string): void {
  $.ui.log(`alias-inject: find でフォルダの一覧を取得できないため、$.fs.list で取得します: ${reason}`, { to: 'debug' })
}

// 一覧はキャッシュしない。`$.fs.stat` でフォルダと配下のファイルを確認して前の一覧を使用するより、取り直すほうが速い
// 1 つの単位で `find` を呼び、受け入れられる出力なら項目を、受け入れられなければ理由を debug log に出して undefined を返却する
async function runFind(
  $: EngineInterface,
  { group, timeoutMs }: { group: FindGroup; timeoutMs: number },
): Promise<FoundEntry[] | undefined> {
  const depth = group.maxDepth === undefined ? [] : ['-maxdepth', String(group.maxDepth)]
  const argv = ['find', '-H', '--', ...group.bases, '-mindepth', '1', ...depth, '-printf', FIND_FORMAT]
  let result: Awaited<ReturnType<EngineInterface['process']['run']>>
  try {
    result = await $.process.run(argv, { timeoutMs })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    logFindFailure($, `${reason}（待ちの上限 ${String(timeoutMs)}ms、設定のキー timeouts.folder_listing_ms）`)
    return undefined
  }
  if (result.isStdoutTruncated || result.isStderrTruncated) {
    logFindFailure($, '出力が上限で切れました')
    return undefined
  }
  const found = parseFound(result.stdout)
  if (result.exitCode === 0) return found
  if (result.exitCode === 1) {
    // 無い起点のフォルダだけが失敗した回は、ほかの起点の出力を使用する
    const errorLines = result.stderr.split('\n').filter((line) => line.trim() !== '').length
    if (errorLines === (await countMissingBases($, group.bases, found))) return found
  }
  logFindFailure($, `終了コード ${String(result.exitCode)}`)
  return undefined
}

// 起点のフォルダ → その起点を持つ pattern の並び
const indexByBase = (patterns: readonly string[]): Map<string, string[]> => {
  const index = new Map<string, string[]>()
  for (const pattern of patterns) {
    const { base } = splitGlob(pattern)
    index.set(base, [...(index.get(base) ?? []), pattern])
  }
  return index
}

// パスの祖先のフォルダを、近い順に `/` まで並べる
const ancestorsOf = (path: string): string[] => {
  const ancestors: string[] = []
  for (let at = path.lastIndexOf('/'); at > 0; at = path.lastIndexOf('/', at - 1)) ancestors.push(path.slice(0, at))
  ancestors.push('/')
  return ancestors
}

// pattern ごとのファイルの表のうち、起点がパスの祖先にある pattern だけを照合し、該当する pattern にファイルを入れる
const addMatched = (files: Map<string, Map<string, FileStamp>>, byBase: Map<string, string[]>, stamp: FileStamp): void => {
  for (const ancestor of ancestorsOf(stamp.path)) {
    for (const pattern of byBase.get(ancestor) ?? []) {
      if (matchPathGlob({ pattern, path: stamp.path })) files.get(pattern)?.set(stamp.path, stamp)
    }
  }
}

// リンクの指す先。指す先が無いリンクは undefined
async function resolveLinks($: EngineInterface, links: FoundEntry[]) {
  return mapWithLimit({
    items: links,
    limit: FS_CONCURRENCY,
    run: async (link) => {
      try {
        return await $.fs.stat(link.path, { resolve: true })
      } catch {
        return undefined
      }
    },
  })
}

// `find` の項目のうち pattern に該当するファイルを files へ入れ、フォルダへのリンクを配下に持つ pattern を返却する
async function collectFound(
  $: EngineInterface,
  { group, found, files }: { group: FindGroup; found: FoundEntry[]; files: Map<string, Map<string, FileStamp>> },
): Promise<string[]> {
  const byBase = indexByBase(group.patterns)
  for (const entry of found) {
    if (entry.type === 'f') addMatched(files, byBase, { path: entry.path, mtimeMs: entry.mtimeMs })
  }
  const links = found.filter((entry) => entry.type === 'l')
  const targets = await resolveLinks($, links)
  const fallback = new Set<string>()
  for (const [index, link] of links.entries()) {
    const target = targets[index]
    if (target?.kind === 'file') addMatched(files, byBase, { path: link.path, mtimeMs: target.mtimeMs })
    if (target?.kind !== 'dir') continue
    for (const pattern of group.patterns) if (isUnder(link.path, splitGlob(pattern).base)) fallback.add(pattern)
  }
  return [...fallback]
}

/** 絶対パスの glob の並びを、起点のフォルダをまとめた `find` の子プロセスで展開し、pattern ごとに該当するファイルを更新時刻つきで返却する */
export async function expandPatterns(
  $: EngineInterface,
  { patterns, timeoutMs }: { patterns: readonly string[]; timeoutMs: number },
): Promise<Map<string, FileStamp[]>> {
  const unique = [...new Set(patterns)]
  const files = new Map(unique.map((pattern) => [pattern, new Map<string, FileStamp>()]))
  const fallback = unique.filter((pattern) => !pattern.includes('*'))

  const groups = groupPatterns(unique.filter((pattern) => pattern.includes('*')))
  const results = await Promise.all(groups.map((group) => runFind($, { group, timeoutMs })))
  for (const [index, group] of groups.entries()) {
    const found = results[index]
    if (found === undefined) fallback.push(...group.patterns)
    else fallback.push(...(await collectFound($, { group, found, files })))
  }

  // `find` で取れない pattern は `$.fs.list` でたどる
  const expanded = await mapWithLimit({
    items: fallback,
    limit: FS_CONCURRENCY,
    run: (pattern) => expandFiles($, { pattern }),
  })
  for (const [index, pattern] of fallback.entries()) {
    const stamps = files.get(pattern)
    for (const stamp of expanded[index] ?? []) stamps?.set(stamp.path, stamp)
  }
  return new Map(
    [...files].map(([pattern, stamps]) => [pattern, [...stamps.values()].sort((a, b) => (a.path < b.path ? -1 : 1))]),
  )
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
