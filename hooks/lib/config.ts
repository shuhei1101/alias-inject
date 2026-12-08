import type { EngineInterface, PromptOrigin } from 'claude-code'
import { dedupeAliases, parseAliases } from './alias'
import type { AliasConfig, ResolvedAlias } from './alias'
import { expandHome, parentDir, resolvePath } from './loader'
import { filterItems, validateSchema } from './schema'
import type { SETTINGS_SCHEMA } from './settings-schema'

type ScopeSchema = (typeof SETTINGS_SCHEMA)['$defs']['scope']['properties']

/** 設定の `origins` に記載できる値 */
export type OriginKey = ScopeSchema['origins']['items']['enum'][number]

/** 検証を通った有効な `repositories` の 1 要素 */
export type RepositoryConfig = {
  /** `project-index.yaml` のパス。設定ファイルに記載したまま（解決は実効の設定の組み立てで行う） */
  config: string
  /** 相対パスの基準。`global` の要素は設定ファイルのフォルダ、`projects` の要素は起動したプロジェクトの直下 */
  baseDir: 'config' | 'project'
}

/** `global` と `projects` の要素に共通するキーの、検証した値。キーは設定ファイルのスキーマの `$defs.scope.properties` のキーと同じ */
export type ScopeValues = {
  /** 全体のオンオフ */
  enabled: boolean
  /** 参照するリポジトリのうち有効で検証を通ったもの */
  repositories: RepositoryConfig[]
  /** `aliases` のうち有効でスキーマの検証を通ったもの */
  aliases: AliasConfig[]
  /** 対象にする出所。null はすべての出所が対象 */
  origins: OriginKey[] | null
  /** 1 回に追加する単語の上限 */
  max_items: number
  /** 1 回に追加する文脈の文字数の上限 */
  max_chars: number
  /** 照合しない単語（正規化前のまま） */
  exclude: string[]
  /** 結果を照合しないツールの名前 */
  exclude_tools: string[]
  /** 文脈の先頭の見出し */
  heading: string
  /** 追加した単語を利用者の画面に表示するか */
  show_added: boolean
}

// ScopeValues のキーの集合がスキーマの `$defs.scope.properties` のキーと一致しないと、型の確認が失敗する
type SameKeys<A, B> = [Exclude<A, B>, Exclude<B, A>] extends [never, never] ? true : false
export const SCOPE_KEYS_MATCH: SameKeys<keyof ScopeValues, keyof ScopeSchema> = true

type ListKey = 'repositories' | 'aliases' | 'exclude' | 'exclude_tools'

/** 検証を通った `projects` の 1 要素。並びのキーは記載しないとき []、他のキーは記載しないとき・誤った値のとき undefined */
export type ProjectConfig = Partial<ScopeValues> & Pick<ScopeValues, ListKey> & { match: string }

/** 検証して既定値を適用した設定ファイルの内容 */
export type Config = ScopeValues & {
  /** `projects` のうち `match` を持つ要素（設定ファイルの順） */
  projects: ProjectConfig[]
  /** 除外した要素と無視した値の理由。呼び出し元が debug log に出す */
  warnings: string[]
}

/** 起動したプロジェクトに該当する projects を重ね、パスを絶対パスにした設定 */
export type Settings = Omit<ScopeValues, 'repositories' | 'aliases'> & {
  /** 参照する `project-index.yaml` の絶対パス。global の後ろに該当した projects を並べ、同じパスは先の 1 つだけを残す */
  repositories: string[]
  /** 設定ファイルの `aliases` の要素。global の後ろに該当した projects を並べ、先の要素と `id` が重なる要素を除外したもの */
  aliases: ResolvedAlias[]
  /** `id` が重なって除外した `aliases` の要素の理由。呼び出し元が debug log に出す */
  warnings: string[]
}

/** 設定ファイルの最上位がマッピングでないことを伝える例外 */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConfigError'
  }
}

// 既定のパスの基準のフォルダと、その下の設定ファイル
const DEFAULT_CONFIG_HOME = '~/.config'
const CONFIG_FILE = 'alias-inject/settings.yaml'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

/** ユーザースコープの settings の `env.ALIAS_INJECT_CONFIG`、環境変数 `ALIAS_INJECT_CONFIG`、既定のパスの順に設定ファイルのパスを決め、`~` を展開した絶対パスを返却する */
export async function readConfigPath($: EngineInterface): Promise<string | null> {
  const settings: unknown = await $.settings.read({ source: 'user' })
  const env = isRecord(settings) ? settings.env : undefined
  const fromSettings = isRecord(env) ? env.ALIAS_INJECT_CONFIG : undefined
  const home = await $.env.get('HOME')
  if (home === undefined) throw new Error('環境変数 HOME がありません')

  const explicit = [fromSettings, await $.env.get('ALIAS_INJECT_CONFIG')].find(isNonEmptyString)
  if (explicit !== undefined) return expandHome({ path: explicit, home })

  const xdgConfigHome = await $.env.get('XDG_CONFIG_HOME')
  const base = isNonEmptyString(xdgConfigHome) ? xdgConfigHome.replace(/\/+$/, '') : DEFAULT_CONFIG_HOME
  const defaultPath = expandHome({ path: `${base}/${CONFIG_FILE}`, home })
  try {
    await $.fs.stat(defaultPath)
  } catch {
    return null
  }
  return defaultPath
}

const IGNORED = '記載しなかったものとして扱います'

type Json = Record<string, unknown>

function asJson(value: unknown): Json {
  return isRecord(value) ? value : {}
}

// 記載しなかったキーの値。useDefaults が true ならスキーマの `default`（`origins` は null）、false なら並びのキーは []（`origins` は undefined）
function omittedValue(key: string, schema: Json, useDefaults: boolean): unknown {
  if (key === 'origins') return useDefaults ? null : undefined
  if (useDefaults) return Array.isArray(schema.default) ? [...schema.default] : schema.default
  return schema.type === 'array' ? [] : undefined
}

// 並びのキーの値を検証する。並びでなければ undefined（記載しなかったもの）にする
function parseListKey({
  key,
  value,
  schema,
  root,
  path,
  baseDir,
  warnings,
}: {
  key: string
  value: unknown
  schema: Json
  root: Json
  path: string
  baseDir: 'config' | 'project'
  warnings: string[]
}): unknown {
  if (!Array.isArray(value)) {
    warnings.push(`${validateSchema({ root, schema: { type: 'array' }, value, path }).join('、')}。${IGNORED}`)
    return undefined
  }
  if (key === 'aliases') {
    const parsed = parseAliases({ items: value, root, schema: asJson(root.$defs).alias, path })
    warnings.push(...parsed.warnings)
    return parsed.aliases
  }
  const filtered = filterItems({ root, schema: schema.items, items: value, path })
  warnings.push(...filtered.warnings)
  const values = filtered.items.map((item) => item.value)
  if (key === 'repositories') return values.map((item) => ({ config: asJson(item).config as string, baseDir }))
  if (key === 'origins') {
    const unique = [...new Set(values)]
    return unique.length > 0 ? unique : null
  }
  return values
}

/** `global` か `projects` の 1 要素の共通のキーを、設定ファイルのスキーマのキーごとに検証する。誤った値は記載しなかったものとして理由を残す */
export function parseScope({
  value,
  root,
  path,
  baseDir,
  useDefaults,
}: {
  value: Json
  root: Json
  path: string
  baseDir: 'config' | 'project'
  useDefaults: boolean
}): { values: Partial<ScopeValues>; warnings: string[] } {
  const properties = asJson(asJson(asJson(root.$defs).scope).properties)
  const values: Json = {}
  const warnings: string[] = []

  for (const [key, child] of Object.entries(properties)) {
    const schema = asJson(child)
    const keyPath = `${path}.${key}`
    let parsed: unknown
    if (value[key] !== undefined) {
      if (schema.type === 'array') {
        parsed = parseListKey({ key, value: value[key], schema, root, path: keyPath, baseDir, warnings })
      } else {
        const reasons = validateSchema({ root, schema, value: value[key], path: keyPath })
        if (reasons.length > 0) warnings.push(`${reasons.join('、')}。${IGNORED}`)
        else parsed = value[key]
      }
    }
    values[key] = parsed === undefined ? omittedValue(key, schema, useDefaults) : parsed
  }
  return { values: values as Partial<ScopeValues>, warnings }
}

/** パースした設定ファイルの値を検証し、既定値を適用する。誤った要素は除外して理由を残す */
export function parseConfig(value: unknown, schema: Json): Config {
  if (!isRecord(value)) throw new ConfigError('設定ファイルの最上位がマッピングではありません')
  const global = parseScope({
    value: isRecord(value.global) ? value.global : {},
    root: schema,
    path: 'global',
    baseDir: 'config',
    useDefaults: true,
  })
  const warnings = [...global.warnings]

  let items: unknown[] = []
  if (value.projects !== undefined) {
    if (Array.isArray(value.projects)) items = value.projects
    else {
      const reasons = validateSchema({ root: schema, schema: { type: 'array' }, value: value.projects, path: 'projects' })
      warnings.push(`${reasons.join('、')}。${IGNORED}`)
    }
  }
  const filtered = filterItems({
    root: schema,
    schema: asJson(schema.$defs).project_key,
    items,
    path: 'projects',
    skipDisabled: false,
  })
  warnings.push(...filtered.warnings)

  const projects: ProjectConfig[] = filtered.items.map(({ value: item, index }) => {
    const raw = asJson(item)
    const scope = parseScope({ value: raw, root: schema, path: `projects[${index}]`, baseDir: 'project', useDefaults: false })
    warnings.push(...scope.warnings)
    return { ...(scope.values as Partial<ScopeValues> & Pick<ScopeValues, ListKey>), match: raw.match as string }
  })

  return { ...(global.values as ScopeValues), projects, warnings }
}

/** `projects[].match` が起動したプロジェクトに該当するかを判定する */
export function matchProject(match: string, repoRoot: string, home: string): boolean {
  const expanded = expandHome({ path: match, home }).replace(/\/+$/, '')
  const root = repoRoot.replace(/\/+$/, '')
  if (expanded.startsWith('/')) return root === expanded || root.startsWith(`${expanded}/`)
  return root.split('/').pop() === expanded
}

/** 該当した projects の要素を global に重ね、`repositories` と `aliases` のパスを絶対パスに解決する */
export function resolveSettings(
  config: Config,
  { where }: { where: { configPath: string; projectRoot: string; repoRoot: string; home: string } },
): Settings {
  const matched = config.projects.filter((project) => matchProject(project.match, where.repoRoot, where.home))

  let { enabled, origins, max_items, max_chars, heading, show_added } = config
  const exclude = [...config.exclude]
  const exclude_tools = [...config.exclude_tools]
  const repositories = [...config.repositories]
  // 相対パスの基準を決めるため、aliases は記載した場所（global か projects）とあわせて持つ
  const scopedAliases: { alias: AliasConfig; baseDir: 'config' | 'project' }[] = config.aliases.map((alias) => ({
    alias,
    baseDir: 'config',
  }))
  // repositories・aliases・exclude・exclude_tools は後ろに追加し、それ以外は記載した値で置き換える
  for (const project of matched) {
    repositories.push(...project.repositories)
    scopedAliases.push(...project.aliases.map((alias) => ({ alias, baseDir: 'project' as const })))
    exclude.push(...project.exclude)
    exclude_tools.push(...project.exclude_tools)
    if (project.enabled !== undefined) enabled = project.enabled
    if (project.origins !== undefined) origins = project.origins
    if (project.max_items !== undefined) max_items = project.max_items
    if (project.max_chars !== undefined) max_chars = project.max_chars
    if (project.heading !== undefined) heading = project.heading
    if (project.show_added !== undefined) show_added = project.show_added
  }

  const baseDirOf = (baseDir: 'config' | 'project') => (baseDir === 'config' ? parentDir(where.configPath) : where.projectRoot)
  const resolvedAliases: ResolvedAlias[] = scopedAliases.map(({ alias, baseDir }) => ({
    ...alias,
    origin: where.configPath,
    patterns: alias.paths.map((path) => resolvePath({ path, home: where.home, baseDir: baseDirOf(baseDir) })),
    cwdPatterns: alias.scope?.cwd.map((path) => resolvePath({ path, home: where.home, baseDir: baseDirOf(baseDir) })),
  }))
  const deduped = dedupeAliases(resolvedAliases)

  return {
    enabled,
    repositories: [
      ...new Set(
        repositories.map((repository) =>
          resolvePath({ path: repository.config, home: where.home, baseDir: baseDirOf(repository.baseDir) }),
        ),
      ),
    ],
    aliases: deduped.aliases,
    origins,
    max_items,
    max_chars,
    exclude,
    exclude_tools,
    heading,
    show_added,
    warnings: deduped.warnings,
  }
}

/** 入力の出所が `origins` の対象かを判定する */
export function isOriginAllowed(origins: OriginKey[] | null, kind: PromptOrigin['kind']): boolean {
  if (origins === null) return true
  if (kind === 'composer' || kind === 'bridge' || kind === 'sdk') return origins.includes('user')
  if (kind === 'plugin') return origins.includes('plugin')
  return false
}
