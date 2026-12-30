import type { EngineInterface, PromptOrigin } from 'claude-code'
import { dedupeAliases, parseAliases } from './alias'
import type { AliasConfig, ResolvedAlias } from './alias'
import { expandHome, parentDir, resolvePath } from './loader'
import { filterItems, validateSchema } from './schema'
import { SETTINGS_SCHEMA } from './settings-schema'
import { isRecord } from './guard'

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

type TimeoutSchema = ScopeSchema['timeouts']['properties']

/** 子プロセスを待つ上限（ミリ秒）。キーは設定ファイルのスキーマの `timeouts` のキーと同じ */
export type Timeouts = {
  /** 変数参照の値を取得する `env` の子プロセスを待つ上限 */
  variable_reference_ms: number
  /** フォルダの一覧を取得する `find` の子プロセスを待つ上限 */
  folder_listing_ms: number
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
  /** 同梱する一般の単語の既定の一覧も照合しないか */
  exclude_common_words: boolean
  /** 子プロセスを待つ上限 */
  timeouts: Timeouts
}

// ScopeValues・Timeouts のキーの集合がスキーマの同じ階層の `properties` のキーと一致しないと、型の確認が失敗する
type SameKeys<A, B> = [Exclude<A, B>, Exclude<B, A>] extends [never, never] ? true : false
export const SCOPE_KEYS_MATCH: SameKeys<keyof ScopeValues, keyof ScopeSchema> = true
export const TIMEOUT_KEYS_MATCH: SameKeys<keyof Timeouts, keyof TimeoutSchema> = true

type ListKey = 'repositories' | 'aliases' | 'exclude' | 'exclude_tools'

/** `global` と `projects` の要素の共通のキーを検証した値。並びのキーは記載しないとき []、他のキー（`timeouts` は中のキー）は記載しないとき・誤った値のとき undefined */
export type ScopeOverrides = { [K in Exclude<keyof ScopeValues, ListKey | 'timeouts'>]: ScopeValues[K] | undefined } & Pick<ScopeValues, ListKey> & {
    timeouts: { [K in keyof Timeouts]: number | undefined }
  }

/** 検証を通った `projects` の 1 要素 */
export type ProjectConfig = ScopeOverrides & { match: string }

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

/** 設定ファイルのパスを決める環境変数の名前 */
export type ConfigEnvName = 'ALIAS_INJECT_CONFIG' | 'PROJECT_INDEX_CONFIG'

/** 設定ファイルのパスを決める環境変数の名前と、既定のパスの `XDG_CONFIG_HOME` からの相対パス */
export type ConfigLocation = {
  /** ユーザースコープの settings の `env` と環境変数で参照するキー */
  envName: ConfigEnvName
  /** 既定のパスの、`XDG_CONFIG_HOME`（無ければ `~/.config`）からの相対パス */
  file: string
}

/** exclude_common_words が true のとき照合しない、用語や文書の名前になりやすい一般の単語（正規化前） */
export const COMMON_WORDS: readonly string[] = ['タブ', 'キー', 'スキーマ', 'バージョン', 'プレビュー', 'tab', 'key', 'schema', 'version', 'preview']

/** alias-inject の設定ファイルの場所 */
export const CONFIG_LOCATION = { envName: 'ALIAS_INJECT_CONFIG', file: 'alias-inject/settings.yaml' } as const satisfies ConfigLocation

const TIMEOUT_PROPERTIES = SETTINGS_SCHEMA.$defs.scope.properties.timeouts.properties

/** 設定を読み込めない場合に使用する待ちの上限 */
export const DEFAULT_TIMEOUTS: Timeouts = {
  variable_reference_ms: TIMEOUT_PROPERTIES.variable_reference_ms.default,
  folder_listing_ms: TIMEOUT_PROPERTIES.folder_listing_ms.default,
}

// 既定のパスの基準のフォルダ
const DEFAULT_CONFIG_HOME = '~/.config'

const isNonEmptyString = (value: unknown): value is string => {
  return typeof value === 'string' && value.trim() !== ''
}

// 環境変数の値。`$.env.get` は名前をリテラルで受けるため、名前ごとに呼び分ける
async function readEnvValue($: EngineInterface, envName: ConfigEnvName): Promise<string | undefined> {
  switch (envName) {
    case 'ALIAS_INJECT_CONFIG':
      return $.env.get('ALIAS_INJECT_CONFIG')
    case 'PROJECT_INDEX_CONFIG':
      return $.env.get('PROJECT_INDEX_CONFIG')
    default: {
      const unknownName: never = envName
      throw new Error(`知らない環境変数の名前です: ${String(unknownName)}`)
    }
  }
}

/** ユーザースコープの settings の `env` の値、同じ名前の環境変数、既定のパスの順に設定ファイルのパスを決め、`~` を展開した絶対パスを返却する */
export async function readConfigPath($: EngineInterface, { location }: { location: ConfigLocation }): Promise<string | null> {
  const settings: unknown = await $.settings.read({ source: 'user' })
  const env = isRecord(settings) ? settings['env'] : undefined
  const fromSettings = isRecord(env) ? env[location.envName] : undefined
  const home = await $.env.get('HOME')
  if (home === undefined) throw new Error('環境変数 HOME がありません')

  const explicit = [fromSettings, await readEnvValue($, location.envName)].find(isNonEmptyString)
  if (explicit !== undefined) return expandHome({ path: explicit, home })

  const xdgConfigHome = await $.env.get('XDG_CONFIG_HOME')
  const base = isNonEmptyString(xdgConfigHome) ? xdgConfigHome.replace(/\/+$/, '') : DEFAULT_CONFIG_HOME
  const defaultPath = expandHome({ path: `${base}/${location.file}`, home })
  try {
    await $.fs.stat(defaultPath)
  } catch {
    // ファイルが無い場合と権限が無い場合を見分けられない。既定のパスは利用者の指定ではないため、どちらも設定なしにする
    return null
  }
  return defaultPath
}

const IGNORED = '記載しなかったものとして扱います'

type Json = Record<string, unknown>

const asJson = (value: unknown): Json => {
  return isRecord(value) ? value : {}
}

// 設定の `origins` に記載できる値の並び
const ORIGIN_KEYS = SETTINGS_SCHEMA.$defs.scope.properties.origins.items.enum

const isOriginKey = (value: unknown): value is OriginKey => {
  return ORIGIN_KEYS.some((origin) => origin === value)
}

const isBoolean = (value: unknown): value is boolean => {
  return typeof value === 'boolean'
}

const isNumber = (value: unknown): value is number => {
  return typeof value === 'number'
}

const isString = (value: unknown): value is string => {
  return typeof value === 'string'
}

// 共通のキーの値を検証するときの、検証する要素と理由の記録先
type ScopeContext = {
  value: Json
  root: Json
  path: string
  properties: Json
  useDefaults: boolean
  warnings: string[]
}

// 並びでないキーの値を検証する。誤った値は理由を残し、誤った値と記載しなかった値は、useDefaults が true ならスキーマの `default`、false なら undefined にする
const scalarOf = <T>(
  context: ScopeContext,
  key: keyof ScopeValues | keyof Timeouts,
  guard: (value: unknown) => value is T,
): T | undefined => {
  const { value, root, path, properties, useDefaults, warnings } = context
  const schema = asJson(properties[key])
  const raw = value[key]
  if (raw !== undefined) {
    const reasons = validateSchema({
      root,
      schema,
      value: raw,
      path: `${path}.${key}`,
    })
    if (reasons.length > 0) warnings.push(`${reasons.join('、')}。${IGNORED}`)
    else if (guard(raw)) return raw
  }
  return useDefaults && guard(schema['default']) ? schema['default'] : undefined
}

// 並びのキーの要素。並びでない値は理由を残し、誤った値と記載しなかった値は undefined にする
const itemsOf = (context: ScopeContext, key: keyof ScopeValues): unknown[] | undefined => {
  const { value, root, path, warnings } = context
  const raw = value[key]
  if (raw === undefined) return undefined
  if (Array.isArray(raw)) return raw
  warnings.push(
    `${validateSchema({ root, schema: { type: 'array' }, value: raw, path: `${path}.${key}` }).join('、')}。${IGNORED}`,
  )
  return undefined
}

// 並びのキーの要素をスキーマの `items` で検証し、合う要素の値を残す。合わない要素は理由を残す
const filteredOf = (context: ScopeContext, key: keyof ScopeValues): unknown[] | undefined => {
  const items = itemsOf(context, key)
  if (items === undefined) return undefined
  const { root, path, properties, warnings } = context
  const filtered = filterItems({
    root,
    schema: asJson(properties[key])['items'],
    items,
    path: `${path}.${key}`,
  })
  warnings.push(...filtered.warnings)
  return filtered.items.map((item) => item.value)
}

// `aliases` の要素を検証し、有効な要素を残す
const aliasesOf = (context: ScopeContext): AliasConfig[] => {
  const items = itemsOf(context, 'aliases')
  if (items === undefined) return []
  const { root, path, warnings } = context
  const parsed = parseAliases({
    items,
    root,
    schema: asJson(root['$defs'])['alias'],
    path: `${path}.aliases`,
  })
  warnings.push(...parsed.warnings)
  return parsed.aliases
}

// `repositories` の要素を検証し、相対パスの基準を添えて残す
const repositoriesOf = (context: ScopeContext, baseDir: RepositoryConfig['baseDir']): RepositoryConfig[] => {
  return (filteredOf(context, 'repositories') ?? []).flatMap((item) =>
    isRecord(item) && typeof item['config'] === 'string' ? [{ config: item['config'], baseDir }] : [],
  )
}

// `origins` の要素を検証し、重なりを除く。空なら null。記載しなかったときは、useDefaults が true なら null、false なら undefined
const originsOf = (context: ScopeContext): OriginKey[] | null | undefined => {
  const values = filteredOf(context, 'origins')
  if (values === undefined) return context.useDefaults ? null : undefined
  const unique = [...new Set(values.filter(isOriginKey))]
  return unique.length > 0 ? unique : null
}

// `timeouts` の中のキーごとの値。マッピングでない値は理由を残し、記載しなかったものとする
const timeoutsOf = (context: ScopeContext): ScopeOverrides['timeouts'] => {
  const { value, root, path, properties, warnings } = context
  const raw = value['timeouts']
  if (raw !== undefined && !isRecord(raw)) {
    warnings.push(
      `${validateSchema({ root, schema: { type: 'object' }, value: raw, path: `${path}.timeouts` }).join('、')}。${IGNORED}`,
    )
  }
  const nested = {
    ...context,
    value: asJson(raw),
    path: `${path}.timeouts`,
    properties: asJson(asJson(properties['timeouts'])['properties']),
  }
  return {
    variable_reference_ms: scalarOf(nested, 'variable_reference_ms', isNumber),
    folder_listing_ms: scalarOf(nested, 'folder_listing_ms', isNumber),
  }
}

/** `global` か `projects` の 1 要素の共通のキーを、設定ファイルのスキーマのキーごとに検証する。誤った値は記載しなかったものとして理由を残す */
export const parseScope = ({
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
}): {
  values: ScopeOverrides
  warnings: string[]
} => {
  const properties = asJson(asJson(asJson(root['$defs'])['scope'])['properties'])
  const warnings: string[] = []
  const context: ScopeContext = {
    value,
    root,
    path,
    properties,
    useDefaults,
    warnings,
  }
  // 理由の並びがスキーマのキーの順になるよう、キーの順に検証する
  const values = {
    enabled: scalarOf(context, 'enabled', isBoolean),
    repositories: repositoriesOf(context, baseDir),
    aliases: aliasesOf(context),
    origins: originsOf(context),
    max_items: scalarOf(context, 'max_items', isNumber),
    max_chars: scalarOf(context, 'max_chars', isNumber),
    exclude: (filteredOf(context, 'exclude') ?? []).filter(isString),
    exclude_tools: (filteredOf(context, 'exclude_tools') ?? []).filter(isString),
    heading: scalarOf(context, 'heading', isString),
    show_added: scalarOf(context, 'show_added', isBoolean),
    exclude_common_words: scalarOf(context, 'exclude_common_words', isBoolean),
    timeouts: timeoutsOf(context),
  }
  return { values, warnings }
}

// `global` の値は記載しなかったキーもスキーマの `default` を持つ。`default` の欠けたスキーマは例外にする
const completeScope = (values: ScopeOverrides): ScopeValues => {
  const { enabled, origins, max_items, max_chars, heading, show_added, exclude_common_words } = values
  const { variable_reference_ms, folder_listing_ms } = values.timeouts
  if (
    enabled === undefined ||
    origins === undefined ||
    max_items === undefined ||
    max_chars === undefined ||
    heading === undefined ||
    show_added === undefined ||
    exclude_common_words === undefined ||
    variable_reference_ms === undefined ||
    folder_listing_ms === undefined
  ) {
    throw new ConfigError('設定ファイルのスキーマの global の default が欠けています')
  }
  return {
    ...values,
    enabled,
    origins,
    max_items,
    max_chars,
    heading,
    show_added,
    exclude_common_words,
    timeouts: { variable_reference_ms, folder_listing_ms },
  }
}

/** パースした設定ファイルの値を検証し、既定値を適用する。誤った要素は除外して理由を残す */
export const parseConfig = (value: unknown, schema: Json): Config => {
  if (!isRecord(value)) throw new ConfigError('設定ファイルの最上位がマッピングではありません')
  const global = parseScope({
    value: isRecord(value['global']) ? value['global'] : {},
    root: schema,
    path: 'global',
    baseDir: 'config',
    useDefaults: true,
  })
  const warnings = [...global.warnings]

  let items: unknown[] = []
  if (value['projects'] !== undefined) {
    if (Array.isArray(value['projects'])) items = value['projects']
    else {
      const reasons = validateSchema({ root: schema, schema: { type: 'array' }, value: value['projects'], path: 'projects' })
      warnings.push(`${reasons.join('、')}。${IGNORED}`)
    }
  }
  const filtered = filterItems({
    root: schema,
    schema: asJson(schema['$defs'])['project_key'],
    items,
    path: 'projects',
    skipDisabled: false,
  })
  warnings.push(...filtered.warnings)

  const projects: ProjectConfig[] = filtered.items.flatMap(({ value: item, index }) => {
    const raw = asJson(item)
    const scope = parseScope({ value: raw, root: schema, path: `projects[${index}]`, baseDir: 'project', useDefaults: false })
    warnings.push(...scope.warnings)
    // `match` はスキーマの検証で必須の文字列
    return typeof raw['match'] === 'string' ? [{ ...scope.values, match: raw['match'] }] : []
  })

  return { ...completeScope(global.values), projects, warnings }
}

/** `projects[].match` が起動したプロジェクトに該当するかを判定する */
export const matchProject = (match: string, repoRoot: string, home: string): boolean => {
  const expanded = expandHome({ path: match, home }).replace(/\/+$/, '')
  const root = repoRoot.replace(/\/+$/, '')
  if (expanded.startsWith('/')) return root === expanded || root.startsWith(`${expanded}/`)
  return root.split('/').pop() === expanded
}

/** 該当した projects の要素を global に重ね、`repositories` と `aliases` のパスを絶対パスに解決する */
export const resolveSettings = (
  config: Config,
  {
    where,
  }: {
    where: {
      configPath: string
      projectRoot: string
      repoRoot: string
      home: string
    }
  },
): Settings => {
  const matched = config.projects.filter((project) => matchProject(project.match, where.repoRoot, where.home))

  let { enabled, origins, max_items, max_chars, heading, show_added, exclude_common_words, timeouts } = config
  const exclude = [...config.exclude]
  const exclude_tools = [...config.exclude_tools]
  const repositories = [...config.repositories]
  // 相対パスの基準を決めるため、aliases は記載した場所（global か projects）とあわせて持つ
  const scopedAliases: { alias: AliasConfig; baseDir: 'config' | 'project' }[] = config.aliases.map((alias) => ({
    alias,
    baseDir: 'config',
  }))
  // repositories・aliases・exclude・exclude_tools は後ろに追加し、それ以外（timeouts は中のキーごと）は記載した値で置き換える
  for (const project of matched) {
    repositories.push(...project.repositories)
    scopedAliases.push(
      ...project.aliases.map((alias) => ({
        alias,
        baseDir: 'project' as const,
      })),
    )
    exclude.push(...project.exclude)
    exclude_tools.push(...project.exclude_tools)
    // origins は null でも置き換えるため undefined だけを比べる。他のキーは null を持たない
    if (project.origins !== undefined) origins = project.origins
    enabled = project.enabled ?? enabled
    max_items = project.max_items ?? max_items
    max_chars = project.max_chars ?? max_chars
    heading = project.heading ?? heading
    show_added = project.show_added ?? show_added
    exclude_common_words = project.exclude_common_words ?? exclude_common_words
    timeouts = {
      variable_reference_ms: project.timeouts.variable_reference_ms ?? timeouts.variable_reference_ms,
      folder_listing_ms: project.timeouts.folder_listing_ms ?? timeouts.folder_listing_ms,
    }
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
          resolvePath({
            path: repository.config,
            home: where.home,
            baseDir: baseDirOf(repository.baseDir),
          }),
        ),
      ),
    ],
    aliases: deduped.aliases,
    origins,
    max_items,
    max_chars,
    exclude: exclude_common_words ? [...COMMON_WORDS, ...exclude] : exclude,
    exclude_tools,
    heading,
    show_added,
    exclude_common_words,
    timeouts,
    warnings: deduped.warnings,
  }
}

/** 入力の出所が `origins` の対象かを判定する */
export const isOriginAllowed = (origins: OriginKey[] | null, kind: PromptOrigin['kind']): boolean => {
  if (kind === 'task-notification') return false
  if (origins === null) return true
  if (kind === 'composer' || kind === 'bridge' || kind === 'sdk') return origins.includes('user')
  if (kind === 'plugin') return origins.includes('plugin')
  return false
}
