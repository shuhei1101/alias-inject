import { loadAliasEntries } from '../../../../hooks/lib/entry'
import { clearCache, expandPatterns } from '../../../../hooks/lib/loader'
import { loadRepositoryAliases } from '../../../../hooks/lib/repository'
import { loadAliasSchema } from '../../../../hooks/lib/schema'
import { HOME, PLUGIN_DATA, createFakeEngine, userSettingsWithConfig } from '../../../unit/hooks/support/engine'
import { MemoryFs } from '../../../unit/hooks/support/memory-fs'

/** 設定ファイルの絶対パス */
export const CONFIG_PATH = '/home/u/.config/alias-inject/settings.yaml'

/** 設定ファイルのフォルダ */
export const CONFIG_DIR = '/home/u/.config/alias-inject'

/** 参照するリポジトリのフォルダ */
export const KNOWLEDGE_DIR = '/repo/knowledge'

/** 参照するリポジトリの project-index.yaml の絶対パス */
export const DEV_DOCS_PATH = `${KNOWLEDGE_DIR}/project-index.yaml`

/** 用語の YAML を配置するフォルダ */
export const TERMS_DIR = `${KNOWLEDGE_DIR}/terms`

/** `alias_type` を持たない行の YAML を配置するフォルダ */
export const DOCS_DIR = `${KNOWLEDGE_DIR}/docs`

/** `ALIAS_INJECT_CONFIG` で設定ファイルを指すユーザースコープの settings */
export const SETTINGS = userSettingsWithConfig('~/.config/alias-inject/settings.yaml')

/** 行の先頭に空白を `width` 個置く */
export const indent = (lines: string[], width: number): string[] => {
  return lines.map((line) => `${' '.repeat(width)}${line}`)
}

/** エイリアスの元の行 1 つの行。`- id:` を字下げなしで始める。行の `alias_type` を `type` の値にする */
export const aliasLines = (options: {
  id: string
  /** 行の `alias_type` の値（引用の種類にない値も記載できる） */
  type: string
  paths: string
  /** `false` のとき、この行を使用しない */
  enabled?: boolean
  /** 文書の並びを持つ配列のキー */
  records?: string
  /** `records` の要素の本文のファイルのパスを持つ列の名前 */
  bodyFile?: string
  /** `metadata` に追加するキーの行（字下げなし）。無ければ `metadata` を記載しない */
  metadata?: string[]
}): string[] => {
  return [
    `- id: ${options.id}`,
    `  paths: [${options.paths}]`,
    `  alias_type: ${options.type}`,
    ...(options.records === undefined ? [] : [`  records: ${options.records}`]),
    ...(options.bodyFile === undefined ? [] : [`  body_file: ${options.bodyFile}`]),
    ...(options.enabled === undefined ? [] : [`  enabled: ${options.enabled}`]),
    ...(options.metadata === undefined ? [] : ['  metadata:', ...indent(options.metadata, 4)]),
  ]
}

/** 用語の行（既定は `id: terms`・`paths: [terms/*.yaml]`）の行 */
export const termAliasLines = (options: { id?: string; paths?: string; enabled?: boolean } = {}): string[] => {
  return aliasLines({ id: options.id ?? 'terms', type: 'term', paths: options.paths ?? 'terms/*.yaml', ...(options.enabled === undefined ? {} : { enabled: options.enabled }) })
}

/**
 * 端末の設定ファイルの本文。参照するリポジトリを `global.repositories` に持つ。
 * `repositories`・`aliases` は字下げなしの要素の行で指定し、`global` の行と `projects` の行も指定できる
 */
export const makeConfig = (
  options: { globalExtra?: string[]; repositories?: string[]; aliases?: string[]; projects?: string[] } = {},
): string => {
  return [
    'global:',
    ...indent(options.globalExtra ?? [], 2),
    '  repositories:',
    ...indent(options.repositories ?? [`- config: ${DEV_DOCS_PATH}`], 4),
    ...(options.aliases === undefined ? [] : ['  aliases:', ...indent(options.aliases, 4)]),
    ...(options.projects === undefined ? [] : ['projects:', ...indent(options.projects, 2)]),
  ].join('\n')
}

/** `alias_type` を持たない `documents` の行（エイリアスの行ではない） */
const PLAIN_DOCUMENT_LINES = ['- id: docs', '  paths: [docs/*.yaml]', '  metadata:', '    title: name']

/** `project-index.yaml` の本文。`documents` に用語の行と `alias_type` を持たない行を持ち、字下げなしの行で他の行を追加できる */
export const makeDevDocs = (options: { documentsExtra?: string[]; rootExtra?: string[] } = {}): string => {
  return [
    'documents:',
    ...indent([...termAliasLines(), ...PLAIN_DOCUMENT_LINES, ...(options.documentsExtra ?? [])], 2),
    ...(options.rootExtra ?? []),
  ].join('\n')
}

/** 用語の YAML の本文。`name` を省くと `name` の列を持たない */
export const termYaml = (options: { id: string; name?: string; aliases?: string[]; description?: string }): string => {
  return [
    `id: ${options.id}`,
    ...(options.name === undefined ? [] : [`name: ${options.name}`]),
    ...(options.aliases === undefined ? [] : [`aliases: [${options.aliases.join(', ')}]`]),
    `description: ${options.description ?? `説明 ${options.name ?? options.id}`}`,
    '',
  ].join('\n')
}

/** 設定ファイルと、参照するリポジトリの project-index.yaml と用語の YAML（term-a・term-b。term-b は `name` を持たない）と文書の YAML（doc-z）を持つファイル表 */
export const makeFs = (config: string = makeConfig(), devDocs: string = makeDevDocs()): MemoryFs => {
  return new MemoryFs({
    [CONFIG_PATH]: config,
    [DEV_DOCS_PATH]: devDocs,
    [`${TERMS_DIR}/term-a.yaml`]: termYaml({ id: 'term-a', name: 'Term-A', aliases: ['用語エー'] }),
    [`${TERMS_DIR}/term-b.yaml`]: termYaml({ id: 'term-b' }),
    [`${DOCS_DIR}/doc-z.yaml`]: 'name: doc-z\n',
  })
}

/** 照合条件を持つ term-c の YAML の本文。`and` の束に、React か tsx を含む条件と Python を含まない条件を並べる */
export const TERM_C_WITH_CONDITION = [
  termYaml({ id: 'term-c', name: 'term-c' }).trimEnd(),
  'inject_when:',
  '  and:',
  '    - field: text',
  '      op: contains',
  '      values: [React, tsx]',
  '      match: any',
  '    - field: text',
  '      op: not_contains',
  '      values: [Python]',
  '',
].join('\n')

/** 作業場所で絞った行のテストの、起動したプロジェクトの直下（worktree のパス） */
export const SCOPED_PROJECT_ROOT = '/repo/sample/.claude/worktrees/feat-x'

/** 作業場所で絞った行のテストの URL の YAML のパス */
export const SCOPED_LINKS = {
  sample: '/repo/links/sample.yaml',
  other: '/repo/links/other.yaml',
  root: '/repo/links/root.yaml',
} as const

/** `scope.cwd` の glob で絞った URL の行（sample-links・other-links・root-links）の `aliases` の行 */
export const CWD_SCOPED_ALIASES = [
  ...aliasLines({ id: 'sample-links', type: 'url', paths: SCOPED_LINKS.sample, records: 'links' }),
  '  scope:',
  '    cwd: [/repo/sample/**]',
  ...aliasLines({ id: 'other-links', type: 'url', paths: SCOPED_LINKS.other, records: 'links' }),
  '  scope:',
  '    cwd: [/repo/other/**]',
  ...aliasLines({ id: 'root-links', type: 'url', paths: SCOPED_LINKS.root, records: 'links' }),
  '  scope:',
  '    cwd: [/repo/sample]',
]

/** 配列 `links` に `id` の要素を 1 つ持つ URL の YAML の本文 */
export const linksYaml = (id: string): string => {
  return `links:\n  - id: ${id}\n    url: https://example.com/${id}\n`
}

/** `CWD_SCOPED_ALIASES` の行を設定ファイルに持ち、それぞれの URL の YAML（link-a・link-b・link-c）を加えたファイル表 */
export const makeCwdScopedFs = (): MemoryFs => {
  const fs = makeFs(makeConfig({ aliases: CWD_SCOPED_ALIASES }))
  fs.write(SCOPED_LINKS.sample, linksYaml('link-a'))
  fs.write(SCOPED_LINKS.other, linksYaml('link-b'))
  fs.write(SCOPED_LINKS.root, linksYaml('link-c'))
  return fs
}

/** 配信元の scope で絞った行のテストの、project-index の端末の設定のパス（`PROJECT_INDEX_CONFIG` の値） */
export const SOURCE_SETTINGS_PATH = '/pi/settings.yaml'

/** 配信元の scope で絞った行のテストの、Git の作業ツリーに含まれない起動したプロジェクトの直下 */
export const SOURCE_SCOPED_ROOT = '/work/task'

/** 配信元の scope で絞った行のテストの、参照するリポジトリのフォルダ（`knowledge` は既定のリポジトリ） */
export const SOURCE_REPOSITORY_DIRS = { r: '/repo/r', n: '/repo/n' } as const

/**
 * 配信元の scope で絞った行のテストの project-index の端末の設定の本文。
 * knowledge の配信元は `scope.read` が `/work/**`、r の配信元は `rRead`（既定は `/repo/r/**`）で、n の配信元の行は持たない
 */
export const sourceSettingsYaml = (rRead: string[] = ['/repo/r/**']): string => {
  return [
    'sources:',
    `  - config: [${DEV_DOCS_PATH}]`,
    '    scope:',
    '      read: [/work/**]',
    `  - config: ${SOURCE_REPOSITORY_DIRS.r}/project-index.yaml`,
    '    scope:',
    `      read: [${rRead.join(', ')}]`,
    "      write: ['/**']",
    '',
  ].join('\n')
}

/**
 * 設定ファイルの `global.repositories` に knowledge・r・n の `project-index.yaml` を並べ、
 * r と n に用語の YAML（term-r・term-n）を加えたファイル表。project-index の端末の設定は配置しない
 */
export const makeSourceScopedFs = (): MemoryFs => {
  const repositories = [DEV_DOCS_PATH, ...Object.values(SOURCE_REPOSITORY_DIRS).map((dir) => `${dir}/project-index.yaml`)]
  const fs = makeFs(makeConfig({ repositories: repositories.map((path) => `- config: ${path}`) }))
  for (const [name, dir] of Object.entries(SOURCE_REPOSITORY_DIRS)) {
    fs.write(`${dir}/project-index.yaml`, makeDevDocs())
    fs.write(`${dir}/terms/term-${name}.yaml`, termYaml({ id: `term-${name}`, name: `term-${name}` }))
  }
  return fs
}


/**
 * 前のセッションの hooks モジュールが単語を保存した状態にする。
 * テストの `$` の hooks モジュールとは別のモジュールで、参照するリポジトリの行の YAML を読み込み、行ごとの保存をファイル表のプラグインのデータのフォルダへ書き込む
 */
export const saveInPreviousSession = async (fs: MemoryFs): Promise<void> => {
  const { $ } = createFakeEngine({ fs, pluginData: PLUGIN_DATA })
  const { aliases } = await loadRepositoryAliases($, { path: DEV_DOCS_PATH, schema: loadAliasSchema(), home: HOME })
  const listed = await expandPatterns($, { patterns: aliases.flatMap((alias) => alias.patterns), timeoutMs: 500 })
  for (const [index, alias] of aliases.entries()) await loadAliasEntries($, alias, index, listed)
  clearCache()
}
