import type { EngineInterface } from 'claude-code'
import type { ResolvedAlias } from './alias'
import type { ConfigLocation } from './config'
import { isRecord, isStringArray } from './guard'
import { createFileCache, expandHome, matchPathGlob, parentDir, parseYaml, readCached, resolvePath } from './loader'

/** project-index の端末の設定の場所 */
export const SOURCE_SETTINGS_LOCATION = {
  envName: 'PROJECT_INDEX_CONFIG',
  file: 'project-index/settings.yaml',
} as const satisfies ConfigLocation

/** `sources` の 1 行から取り出した `config` と `scope.read` */
export type SourceRow = {
  /** `config`（文字列か文字列の並び）の各値の先頭の `~` をホームに展開したパス */
  configs: string[]
  /** `scope.read` の各 glob の先頭の `~` をホームに展開したもの。`scope.read` が無い・空の行は空の並び */
  readPatterns: string[]
}

/** project-index の端末の設定から取り出した配信元の行と、除外した行の理由 */
export type SourceSettings = {
  /** 型の誤りの無い `sources` の行（並びの順） */
  sources: SourceRow[]
  /** `config` か `scope.read` の型が誤っている行の理由。呼び出し元が debug log に出す */
  warnings: string[]
}

/** project-index の端末の設定が無い・読み込めない・書式が誤っていることを、パスと理由つきで伝える例外 */
export class SourceSettingsError extends Error {
  readonly path: string
  readonly reason: string
  readonly mtimeMs: number | undefined

  constructor(path: string, reason: string, mtimeMs: number | undefined) {
    super(`${path}: ${reason}`)
    this.name = 'SourceSettingsError'
    this.path = path
    this.reason = reason
    this.mtimeMs = mtimeMs
  }
}

const messageOf = (error: unknown): string => {
  return error instanceof Error ? error.message : String(error)
}

// `config` の値を空でない文字列の並びにする。型が誤っていれば undefined
const configsOf = (value: unknown): string[] | undefined => {
  const values = typeof value === 'string' ? [value] : value
  if (!isStringArray(values) || values.length === 0) return undefined
  return values.every((item) => item.trim() !== '') ? values : undefined
}

// `scope.read` の値。無いときは空の並び、型が誤っていれば undefined
const readPatternsOf = (scope: unknown): string[] | undefined => {
  if (scope === undefined || scope === null) return []
  if (!isRecord(scope)) return undefined
  if (scope['read'] === undefined || scope['read'] === null) return []
  return isStringArray(scope['read']) ? scope['read'] : undefined
}

/** project-index の端末の設定の文字列から、`sources` の各行の `config` と `scope.read` を取り出す */
export const parseSourceSettings = ({ text, path, home }: { text: string; path: string; home: string }): SourceSettings => {
  const parsed = parseYaml(text)
  if (!parsed.ok) throw new SourceSettingsError(path, parsed.reason, undefined)

  // 空の入力と `sources` を持たないマッピングは、行 0 件として扱う。他のキーは参照しない
  const { value } = parsed
  if (value === null) return { sources: [], warnings: [] }
  if (!isRecord(value)) throw new SourceSettingsError(path, '最上位がマッピングではありません', undefined)
  if (value['sources'] === undefined) return { sources: [], warnings: [] }
  if (!Array.isArray(value['sources'])) throw new SourceSettingsError(path, 'sources が並びではありません', undefined)

  const sources: SourceRow[] = []
  const warnings: string[] = []
  for (const [index, row] of value['sources'].entries()) {
    const configs = configsOf(isRecord(row) ? row['config'] : undefined)
    if (configs === undefined) {
      warnings.push(`sources[${index}]: config が文字列でも文字列の並びでもありません`)
      continue
    }
    const readPatterns = readPatternsOf(isRecord(row) ? row['scope'] : undefined)
    if (readPatterns === undefined) {
      warnings.push(`sources[${index}]: scope.read が文字列の並びではありません`)
      continue
    }
    sources.push({
      configs: configs.map((config) => expandHome({ path: config, home })),
      readPatterns: readPatterns.map((pattern) => expandHome({ path: pattern, home })),
    })
  }
  return { sources, warnings }
}

const sourceSettingsCache = createFileCache<SourceSettings>()

/** project-index の端末の設定を更新時刻が変わったときだけ再読み込みし、配信元の行を返却する */
export async function loadSourceSettings($: EngineInterface, { path, home }: { path: string; home: string }): Promise<SourceSettings> {
  let mtimeMs: number
  try {
    mtimeMs = (await $.fs.stat(path)).mtimeMs
  } catch (error) {
    throw new SourceSettingsError(path, messageOf(error), undefined)
  }
  try {
    return await readCached($, {
      cache: sourceSettingsCache,
      file: { path, mtimeMs },
      convert: (text) => parseSourceSettings({ text, path, home }),
    })
  } catch (error) {
    const reason = error instanceof SourceSettingsError ? error.reason : messageOf(error)
    throw new SourceSettingsError(path, reason, mtimeMs)
  }
}

/** 配信元に対応づいたリポジトリの行のうち、作業場所が配信元の `scope.read` のどの glob にも該当しない行を除外する */
export const filterBySource = ({
  aliases,
  sources,
  cwd,
}: {
  aliases: readonly ResolvedAlias[]
  sources: readonly SourceRow[]
  cwd: string
}): ResolvedAlias[] => {
  return aliases.filter((alias) => {
    const source = sources.find((row) => row.configs.includes(alias.origin))
    if (source === undefined) return true
    return source.readPatterns.some((pattern) => matchPathGlob({ pattern, path: cwd }))
  })
}

// `.git` のファイルの `gitdir:` の行の値を、`.git` のあるフォルダを基準に解決する。読み込めない・行が無いときは null
async function readGitdir($: EngineInterface, { gitPath, home }: { gitPath: string; home: string }): Promise<string | null> {
  let text: string
  try {
    text = await $.fs.read(gitPath)
  } catch {
    return null
  }
  const line = text.split('\n').find((item) => item.startsWith('gitdir:'))
  if (line === undefined) return null
  return resolvePath({ path: line.slice('gitdir:'.length).trim(), home, baseDir: parentDir(gitPath) })
}

// worktree の間で共有する共通のフォルダ。`commondir` を読み込めない・値が空なら gitdir
async function readCommonDir($: EngineInterface, { gitdir, home }: { gitdir: string; home: string }): Promise<string> {
  let text: string
  try {
    text = await $.fs.read(`${gitdir}/commondir`)
  } catch {
    return gitdir
  }
  const value = text.trim()
  return value === '' ? gitdir : resolvePath({ path: value, home, baseDir: gitdir })
}

// パスの種類。`$.fs.stat` が例外になったら undefined
async function kindOf($: EngineInterface, path: string): Promise<string | undefined> {
  try {
    return (await $.fs.stat(path)).kind
  } catch {
    return undefined
  }
}

// `$.session.repo()` はセッションの作業場所のみを返却し、任意のフォルダを判定できない
/** フォルダから上のフォルダへたどって最初に見つかる `.git` から、worktree の間で共有する Git の共通のフォルダを求める */
export async function findGitCommonDir($: EngineInterface, { dir, home }: { dir: string; home: string }): Promise<string | null> {
  for (let current = dir; ; current = parentDir(current)) {
    const gitPath = current === '/' ? '/.git' : `${current}/.git`
    const kind = await kindOf($, gitPath)
    if (kind === 'dir') return gitPath
    if (kind === 'file') {
      const gitdir = await readGitdir($, { gitPath, home })
      return gitdir === null ? null : readCommonDir($, { gitdir, home })
    }
    if (kind !== undefined || current === '/') return null
  }
}

// cwd が folder か、その配下にあるか
const isInside = (cwd: string, folder: string): boolean => {
  return cwd === folder || cwd.startsWith(folder === '/' ? '/' : `${folder}/`)
}

/** `project-index.yaml` のパスのうち、作業場所と同じリポジトリの配信元のものを返却する */
export async function findOwnOrigins(
  $: EngineInterface,
  { origins, cwd, home }: { origins: readonly string[]; cwd: string; home: string },
): Promise<Set<string>> {
  const own = new Set<string>()
  if (origins.length === 0) return own

  const cwdCommonDir = await findGitCommonDir($, { dir: cwd, home })
  for (const origin of new Set(origins)) {
    const folder = parentDir(origin)
    const originCommonDir = await findGitCommonDir($, { dir: folder, home })
    const isOwn = cwdCommonDir !== null && originCommonDir !== null ? cwdCommonDir === originCommonDir : isInside(cwd, folder)
    if (isOwn) own.add(origin)
  }
  return own
}
