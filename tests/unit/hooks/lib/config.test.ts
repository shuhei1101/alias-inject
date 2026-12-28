import { expect, test } from 'claude-code/testing'
import {
  COMMON_WORDS,
  CONFIG_LOCATION,
  ConfigError,
  isOriginAllowed,
  matchProject,
  parseConfig,
  parseScope,
  readConfigPath,
  resolveSettings,
} from '../../../../hooks/lib/config'
import { SETTINGS_SCHEMA } from '../../../../hooks/lib/settings-schema'
import { createFakeEngine, userSettingsWithConfig } from '../support/engine'
import { MemoryFs } from '../support/memory-fs'
import { thrown } from '../support/thrown'

// 指定した id と paths の term の aliases の行（設定ファイルに記載する構造）
const rawAlias = (id: string, path: string) => {
  return {
    id,
    paths: [path],
    alias_type: 'term',
  }
}

// 設定ファイルの値を検証して Config にする
const parse = (value: unknown) => {
  return parseConfig(value, SETTINGS_SCHEMA)
}

// warnings に、prefix で始まる理由があるか
const hasWarning = (warnings: string[], prefix: string, suffix = ''): boolean => {
  return warnings.some((warning) => warning.startsWith(prefix) && warning.endsWith(suffix))
}

const IGNORED = '記載しなかったものとして扱います'

const WHERE = {
  configPath: '/home/u/.config/alias-inject/settings.yaml',
  projectRoot: '/repo/sample',
  repoRoot: '/repo/sample',
  home: '/home/u',
}

// `~` を展開したパスを返却する（正常系）
test('test_read_config_path', async () => {
  // 準備
  const { $ } = createFakeEngine({
    settings: userSettingsWithConfig('~/.config/alias-inject/settings.yaml'),
    home: '/home/u',
  })

  // 実行
  const result = await readConfigPath($, { location: CONFIG_LOCATION })

  // 検証
  expect(result).toBe('/home/u/.config/alias-inject/settings.yaml')
})

// 値が無く、既定のパスにファイルが無いときは null を返却する（正常系）
test('test_read_config_path_when_missing', async () => {
  // 準備
  const settingsList = [{}, { env: {} }, { env: { ALIAS_INJECT_CONFIG: '' } }, { env: { ALIAS_INJECT_CONFIG: 5 } }]
  const envList = [undefined, { ALIAS_INJECT_CONFIG: '' }, { ALIAS_INJECT_CONFIG: '  ' }]

  // 実行
  const results = []
  for (const settings of settingsList) {
    for (const env of envList) {
      results.push(await readConfigPath(createFakeEngine({ settings, env }).$, { location: CONFIG_LOCATION }))
    }
  }

  // 検証
  expect(results).toEqual(new Array(settingsList.length * envList.length).fill(null))
})

// settings に値が無いときは環境変数の値を返却する（正常系）
test('test_read_config_path_when_shell_env', async () => {
  // 準備
  const { $ } = createFakeEngine({ env: { ALIAS_INJECT_CONFIG: '~/shell/settings.yaml' }, home: '/home/u' })

  // 実行
  const result = await readConfigPath($, { location: CONFIG_LOCATION })

  // 検証
  expect(result).toBe('/home/u/shell/settings.yaml')
})

// settings と環境変数の両方に値があるときは settings の値を返却する（正常系）
test('test_read_config_path_when_settings_preferred', async () => {
  // 準備
  const { $ } = createFakeEngine({
    settings: userSettingsWithConfig('/a/settings.yaml'),
    env: { ALIAS_INJECT_CONFIG: '/b/settings.yaml' },
  })

  // 実行
  const result = await readConfigPath($, { location: CONFIG_LOCATION })

  // 検証
  expect(result).toBe('/a/settings.yaml')
})

// ALIAS_INJECT_CONFIG が無いときは既定のパスを返却する（正常系）
test('test_read_config_path_when_default_path', async () => {
  // 準備
  const cases: { env?: Record<string, string>; path: string }[] = [
    { env: { XDG_CONFIG_HOME: '/xdg' }, path: '/xdg/alias-inject/settings.yaml' },
    { env: { XDG_CONFIG_HOME: '' }, path: '/home/u/.config/alias-inject/settings.yaml' },
    { path: '/home/u/.config/alias-inject/settings.yaml' },
    { env: { XDG_CONFIG_HOME: '~/xdg' }, path: '/home/u/xdg/alias-inject/settings.yaml' },
  ]

  // 実行
  const results = []
  for (const { env, path } of cases) {
    const fs = new MemoryFs({ [path]: 'global: {}' })
    results.push(await readConfigPath(createFakeEngine({ env, fs, home: '/home/u' }).$, { location: CONFIG_LOCATION }))
  }

  // 検証
  expect(results).toEqual(cases.map(({ path }) => path))
})

// ALIAS_INJECT_CONFIG が指すファイルが無くても既定のパスへ切り替えない（正常系）
test('test_read_config_path_when_explicit_file_missing', async () => {
  // 準備
  const fs = new MemoryFs({ '/home/u/.config/alias-inject/settings.yaml': 'global: {}' })
  const { $ } = createFakeEngine({ settings: userSettingsWithConfig('/missing/settings.yaml'), fs, home: '/home/u' })

  // 実行
  const result = await readConfigPath($, { location: CONFIG_LOCATION })

  // 検証
  expect(result).toBe('/missing/settings.yaml')
})

// location の環境変数の名前と既定のパスで決める（正常系）
test('test_read_config_path_when_other_location', async () => {
  // 準備
  const location = { envName: 'PROJECT_INDEX_CONFIG', file: 'project-index/settings.yaml' } as const
  const explicit = createFakeEngine({ settings: { env: { PROJECT_INDEX_CONFIG: '~/pi.yaml' } }, home: '/home/u' })
  const fs = new MemoryFs({ '/xdg/project-index/settings.yaml': 'sources: []' })
  const fallback = createFakeEngine({ env: { XDG_CONFIG_HOME: '/xdg' }, fs, home: '/home/u' })

  // 実行
  const results = [await readConfigPath(explicit.$, { location }), await readConfigPath(fallback.$, { location })]

  // 検証
  expect(results).toEqual(['/home/u/pi.yaml', '/xdg/project-index/settings.yaml'])
})

// 全キーを記載した設定を読み込む（正常系）
test('test_parse_config', () => {
  // 準備
  const termAlias = {
    id: 'glossary',
    paths: ['terms/*.yaml'],
    alias_type: 'term',
    records: 'terms',
    body_file: 'path',
    metadata: {
      name: 'title',
      aliases: 'aliases',
      description: 'description',
      related: 'related',
      avoid: 'avoid',
    },
  }
  const value = {
    global: {
      enabled: false,
      repositories: [{ config: '../knowledge/project-index.yaml' }, { config: '~/old/project-index.yaml', enabled: false }],
      aliases: [termAlias],
      origins: ['user', 'plugin'],
      max_items: 5,
      max_chars: 100,
      exclude: ['x'],
      exclude_tools: ['Bash'],
      heading: '見出し',
      show_added: false,
      timeouts: { variable_reference_ms: 3000, folder_listing_ms: 800 },
    },
    projects: [
      {
        match: 'sample',
        repositories: [{ config: 'project-index.yaml' }],
        aliases: [rawAlias('commands', 'docs/*.yaml')],
      },
    ],
  }

  // 実行
  const config = parse(value)

  // 検証
  expect(config.enabled).toBe(false)
  expect(config.repositories).toEqual([{ config: '../knowledge/project-index.yaml', baseDir: 'config' }])
  expect(config.aliases).toEqual([termAlias])
  expect(config.origins).toEqual(['user', 'plugin'])
  expect(config.max_items).toBe(5)
  expect(config.max_chars).toBe(100)
  expect(config.exclude).toEqual(['x'])
  expect(config.exclude_tools).toEqual(['Bash'])
  expect(config.heading).toBe('見出し')
  expect(config.show_added).toBe(false)
  expect(config.timeouts).toEqual({ variable_reference_ms: 3000, folder_listing_ms: 800 })
  expect(config.projects.length).toBe(1)
  expect(config.projects[0]?.match).toBe('sample')
  expect(config.projects[0]?.repositories).toEqual([{ config: 'project-index.yaml', baseDir: 'project' }])
  expect(config.projects[0]?.aliases.map((alias) => alias.id)).toEqual(['commands'])
  expect(config.warnings).toEqual([])
})

// 記載しないキーはスキーマの既定値になる（正常系）
test('test_parse_config_when_keys_omitted', () => {
  // 実行
  const config = parse({ global: {} })

  // 検証
  expect(config.enabled).toBe(true)
  expect(config.show_added).toBe(true)
  expect(config.repositories).toEqual([])
  expect(config.aliases).toEqual([])
  expect(config.origins).toBeNull()
  expect(config.max_items).toBe(20)
  expect(config.max_chars).toBe(4000)
  expect(config.timeouts).toEqual({ variable_reference_ms: 10000, folder_listing_ms: 500 })
  expect(config.exclude).toEqual([])
  expect(config.exclude_tools).toEqual([])
  expect(config.heading).toBe('この発言に出る用語')
  expect(config.projects).toEqual([])
  expect(config.warnings).toEqual([])
})

// スキーマに合わない aliases の要素と、並びでない repositories・aliases は除外して理由を残す（正常系）
test('test_parse_config_when_alias_invalid', () => {
  // 準備
  const invalid = { id: 'bad', paths: ['a.yaml'], alias_type: 'memo' }

  // 実行
  const config = parse({
    global: { aliases: [invalid, rawAlias('good', 'a.yaml')] },
    projects: [{ match: 'sample', repositories: 'a', aliases: 'b' }],
  })

  // 検証
  expect(config.aliases.map((alias) => alias.id)).toEqual(['good'])
  expect(config.projects[0]?.repositories).toEqual([])
  expect(config.projects[0]?.aliases).toEqual([])
  expect(hasWarning(config.warnings, 'global.aliases[0]')).toBe(true)
  expect(hasWarning(config.warnings, 'projects[0].repositories')).toBe(true)
  expect(hasWarning(config.warnings, 'projects[0].aliases')).toBe(true)
})

// 空の並び・許可する値の無い並びはすべての出所が対象になる（正常系）
test('test_parse_config_when_origins_empty', () => {
  // 実行
  const empty = parse({ global: { origins: [] } })
  const unknownOnly = parse({ global: { origins: ['foo'] } })
  const mixed = parse({ global: { origins: ['user', 'foo', 'user'] } })

  // 検証
  expect(empty.origins).toBeNull()
  expect(unknownOnly.origins).toBeNull()
  expect(hasWarning(unknownOnly.warnings, 'global.origins[0]')).toBe(true)
  expect(mixed.origins).toEqual(['user'])
  expect(hasWarning(mixed.warnings, 'global.origins[1]')).toBe(true)
})

// 誤った上限は既定値を使用し、理由を warnings に残す（正常系）
test('test_parse_config_when_limit_invalid', () => {
  // 準備
  const invalidItems = [0, -1, 1.5, '10']

  // 実行
  const itemConfigs = invalidItems.map((value) => parse({ global: { max_items: value } }))
  const charConfig = parse({ global: { max_chars: 0 } })

  // 検証
  for (const config of itemConfigs) {
    expect(config.max_items).toBe(20)
    expect(hasWarning(config.warnings, 'global.max_items', IGNORED)).toBe(true)
  }
  expect(charConfig.max_chars).toBe(4000)
  expect(hasWarning(charConfig.warnings, 'global.max_chars', IGNORED)).toBe(true)
})

// 誤った待ちの上限は、キーごとに既定値を使用する（正常系）
test('test_parse_config_when_timeouts_invalid', () => {
  // 準備
  const cases = [
    {
      timeouts: { variable_reference_ms: 0, folder_listing_ms: 800 },
      expected: { variable_reference_ms: 10000, folder_listing_ms: 800 },
      prefix: 'global.timeouts.variable_reference_ms',
    },
    {
      timeouts: { folder_listing_ms: '800' },
      expected: { variable_reference_ms: 10000, folder_listing_ms: 500 },
      prefix: 'global.timeouts.folder_listing_ms',
    },
    { timeouts: 'a', expected: { variable_reference_ms: 10000, folder_listing_ms: 500 }, prefix: 'global.timeouts' },
  ]

  for (const { timeouts, expected, prefix } of cases) {
    // 実行
    const config = parse({ global: { timeouts } })

    // 検証
    expect(config.timeouts).toEqual(expected)
    expect(config.warnings.length).toBe(1)
    expect(hasWarning(config.warnings, prefix, IGNORED)).toBe(true)
  }
})

// `match` の無い projects の要素は除外し、残した要素は記載したキーだけを持つ（正常系）
test('test_parse_config_when_project_without_match', () => {
  // 実行
  const config = parse({
    global: {},
    projects: [{ max_items: 3 }, { match: 'sample', max_items: 5, max_chars: 0 }],
  })

  // 検証
  expect(config.projects.length).toBe(1)
  const project = config.projects[0]
  expect(project?.match).toBe('sample')
  expect(project?.max_items).toBe(5)
  expect(project?.max_chars).toBeUndefined()
  expect(project?.heading).toBeUndefined()
  expect(project?.origins).toBeUndefined()
  expect(project?.enabled).toBeUndefined()
  expect(project?.show_added).toBeUndefined()
  expect(project?.repositories).toEqual([])
  expect(project?.aliases).toEqual([])
  expect(project?.exclude).toEqual([])
  expect(project?.exclude_tools).toEqual([])
  expect(config.warnings.some((warning) => warning.startsWith('projects[0]') && warning.includes('match'))).toBe(true)
  expect(hasWarning(config.warnings, 'projects[1].max_chars')).toBe(true)
})

// 並びでない projects は記載しなかったものとして扱う（正常系）
test('test_parse_config_when_projects_not_array', () => {
  // 実行
  const config = parse({ global: {}, projects: 'a' })

  // 検証
  expect(config.projects).toEqual([])
  expect(config.warnings.length).toBe(1)
  expect(hasWarning(config.warnings, 'projects')).toBe(true)
})

// enabled: false の projects の要素は飛ばさず、enabled を置き換える値として持つ（正常系）
test('test_parse_config_when_project_disabled', () => {
  // 実行
  const config = parse({ global: {}, projects: [{ match: 'sample', enabled: false }] })

  // 検証
  expect(config.projects.map((project) => [project.match, project.enabled])).toEqual([['sample', false]])
  expect(config.warnings).toEqual([])
})

// 最上位がマッピングでなければ例外を投げる（異常系）
test('test_parse_config_when_not_mapping', () => {
  // 実行
  const errors = [null, [], 'text'].map((value) => thrown(() => parse(value)))

  // 検証
  for (const error of errors) expect(error).toBeInstanceOf(ConfigError)
})

// 絶対パスは同じパスと配下にヒットする（正常系）
test('test_match_project_when_absolute', () => {
  // 実行
  const results = ['/repo/sample', '/repo/sample/sub', '/repo/sample2'].map((repoRoot) =>
    matchProject('/repo/sample', repoRoot, '/home/u'),
  )

  // 検証
  expect(results).toEqual([true, true, false])
})

// プロジェクト名はフォルダ名の一致でヒットする（正常系）
test('test_match_project_when_name', () => {
  // 実行
  const results = ['/repo/sample', '/repo/other'].map((repoRoot) => matchProject('sample', repoRoot, '/home/u'))

  // 検証
  expect(results).toEqual([true, false])
})

// 該当した projects の repositories と aliases だけを後ろに重ねる（正常系）
test('test_resolve_settings', () => {
  // 準備
  const config = parse({
    global: {
      repositories: [{ config: '/repo/g/project-index.yaml' }],
      aliases: [rawAlias('global', 'g/*.yaml')],
    },
    projects: [
      {
        match: 'sample',
        repositories: [{ config: '/repo/s/project-index.yaml' }],
        aliases: [rawAlias('sample', 's/*.yaml')],
      },
      {
        match: 'other',
        repositories: [{ config: '/repo/o/project-index.yaml' }],
        aliases: [rawAlias('other', 'o/*.yaml')],
      },
    ],
  })

  // 実行
  const settings = resolveSettings(config, { where: WHERE })

  // 検証
  expect(settings.repositories).toEqual(['/repo/g/project-index.yaml', '/repo/s/project-index.yaml'])
  expect(settings.aliases.map((alias) => alias.id)).toEqual(['global', 'sample'])
  expect(settings.aliases.every((alias) => alias.origin === WHERE.configPath)).toBe(true)
  expect(settings.warnings).toEqual([])
})

// 相対パスは global では設定ファイルのフォルダ、projects では起動したプロジェクトの直下から解決する（正常系）
test('test_resolve_settings_when_relative_paths', () => {
  // 準備
  const config = parse({
    global: {
      repositories: [{ config: '../knowledge/project-index.yaml' }],
      aliases: [rawAlias('global', 'terms/*.yaml')],
    },
    projects: [
      {
        match: 'sample',
        repositories: [{ config: 'project-index.yaml' }],
        aliases: [rawAlias('sample', 'docs/command/*.yaml')],
      },
    ],
  })

  // 実行
  const settings = resolveSettings(config, { where: { ...WHERE, projectRoot: '/repo/sample/wt' } })

  // 検証
  expect(settings.repositories).toEqual(['/home/u/.config/knowledge/project-index.yaml', '/repo/sample/wt/project-index.yaml'])
  expect(settings.aliases[0]?.patterns).toEqual(['/home/u/.config/alias-inject/terms/*.yaml'])
  expect(settings.aliases[1]?.patterns).toEqual(['/repo/sample/wt/docs/command/*.yaml'])
})

// 同じ project-index.yaml は 1 つにし、同じ id の aliases の要素は後を除外する（正常系）
test('test_resolve_settings_when_duplicated', () => {
  // 準備
  const config = parse({
    global: {
      repositories: [{ config: '/repo/knowledge/project-index.yaml' }],
      aliases: [rawAlias('terms', 'g/*.yaml')],
    },
    projects: [
      {
        match: 'sample',
        repositories: [{ config: '/repo/sample/../knowledge/project-index.yaml' }],
        aliases: [rawAlias('terms', 's/*.yaml')],
      },
    ],
  })

  // 実行
  const settings = resolveSettings(config, { where: WHERE })

  // 検証
  expect(settings.repositories).toEqual(['/repo/knowledge/project-index.yaml'])
  expect(settings.aliases.length).toBe(1)
  expect(settings.aliases[0]?.patterns).toEqual(['/home/u/.config/alias-inject/g/*.yaml'])
  expect(settings.warnings.length).toBe(1)
  expect(settings.warnings[0]).toContain('terms')
})

// `scope.cwd` を `paths` と同じ基準で解決し、記載しない行は undefined（正常系）
test('test_resolve_settings_when_cwd_scope', () => {
  // 準備
  const config = parse({
    global: {
      aliases: [{ ...rawAlias('home-scoped', 'a/*.yaml'), scope: { cwd: ['~/repo/a/**'] } }, rawAlias('unscoped', 'b/*.yaml')],
    },
    projects: [{ match: 'sample', aliases: [{ ...rawAlias('project-scoped', 'c/*.yaml'), scope: { cwd: ['sub/**'] } }] }],
  })

  // 実行
  const settings = resolveSettings(config, { where: { ...WHERE, projectRoot: '/repo/sample/wt' } })

  // 検証
  expect(settings.aliases.map((alias) => alias.cwdPatterns)).toEqual([
    ['/home/u/repo/a/**'],
    undefined,
    ['/repo/sample/wt/sub/**'],
  ])
})

// 該当した要素の exclude・exclude_tools は追加し、max_items は置き換え、記載しないキーは global のままにする（正常系）
test('test_resolve_settings_when_project_overrides', () => {
  // 準備
  const config = parse({
    global: { exclude: ['a'], exclude_tools: ['Bash'], origins: ['user'] },
    projects: [
      { match: 'sample', exclude: ['b'], exclude_tools: ['Grep'], max_items: 5 },
      { match: 'sample', max_items: 3, origins: [] },
    ],
  })

  // 実行
  const settings = resolveSettings(config, { where: WHERE })

  // 検証
  expect(settings.exclude).toEqual([...COMMON_WORDS, 'a', 'b'])
  expect(settings.exclude_tools).toEqual(['Bash', 'Grep'])
  expect(settings.max_items).toBe(3)
  expect(settings.origins).toBeNull()
  expect(settings.heading).toBe('この発言に出る用語')
})

// 該当した projects に記載した待ちの上限のキーのみを置き換える（正常系）
test('test_resolve_settings_when_project_timeouts', () => {
  // 準備
  const config = parse({
    global: { timeouts: { variable_reference_ms: 3000, folder_listing_ms: 800 } },
    projects: [
      { match: 'sample', timeouts: { folder_listing_ms: 2000 } },
      { match: 'other', timeouts: { variable_reference_ms: 1 } },
    ],
  })

  // 実行
  const settings = resolveSettings(config, { where: WHERE })

  // 検証
  expect(settings.timeouts).toEqual({ variable_reference_ms: 3000, folder_listing_ms: 2000 })
})

// 出所を origins に対応づける（正常系）
test('test_is_origin_allowed', () => {
  // 実行
  const pluginOnly = (['composer', 'plugin', 'bridge'] as const).map((kind) => isOriginAllowed(['plugin'], kind))
  const userOnly = (['sdk', 'task-notification'] as const).map((kind) => isOriginAllowed(['user'], kind))

  // 検証
  expect(pluginOnly).toEqual([false, true, false])
  expect(userOnly).toEqual([true, false])
})

// origins を記載しないときは通知を除くすべての出所が対象になる（正常系）
test('test_is_origin_allowed_when_origins_null', () => {
  // 実行
  const results = (['composer', 'plugin', 'task-notification'] as const).map((kind) => isOriginAllowed(null, kind))

  // 検証
  expect(results).toEqual([true, true, false])
})

// show_added は真偽値だけを参照し、それ以外は既定の true（正常系）
test('test_parse_config_show_added', () => {
  // 実行
  const off = parse({ global: { show_added: false } })
  const omitted = parse({ global: {} })
  const invalid = parse({ global: { show_added: 'no' } })

  // 検証
  expect(off.show_added).toBe(false)
  expect(omitted.show_added).toBe(true)
  expect(invalid.show_added).toBe(true)
})

// 該当した projects の show_added で置き換える（正常系）
test('test_resolve_settings_when_project_show_added', () => {
  // 準備
  const config = parse({ global: { show_added: true }, projects: [{ match: 'sample', show_added: false }] })

  // 実行
  const settings = resolveSettings(config, { where: WHERE })

  // 検証
  expect(settings.show_added).toBe(false)
})

// exclude_common_words が true なら exclude の先頭に既定の一覧を並べ、該当した projects の false で置き換わる（正常系）
test('test_resolve_settings_when_common_words', () => {
  // 準備
  const matched = parse({
    global: { exclude: ['a'], exclude_common_words: true },
    projects: [{ match: 'sample', exclude_common_words: false }],
  })
  const unmatched = parse({
    global: { exclude: ['a'], exclude_common_words: true },
    projects: [{ match: 'other', exclude_common_words: false }],
  })

  // 実行
  const disabled = resolveSettings(matched, { where: WHERE })
  const enabled = resolveSettings(unmatched, { where: WHERE })

  // 検証
  expect(disabled.exclude).toEqual(['a'])
  expect(disabled.exclude_common_words).toBe(false)
  expect(enabled.exclude).toEqual([...COMMON_WORDS, 'a'])
  expect(enabled.exclude_common_words).toBe(true)
})

// 誤った値は記載しなかったものとし、理由を残す（正常系）
test('test_parse_scope_when_invalid', () => {
  // 準備
  const value = {
    max_items: 0,
    heading: '',
    enabled: 'no',
    exclude: 'a',
    origins: ['user', 'foo', 'user'],
    repositories: [{ config: 'a' }, { config: '' }],
  }

  // 実行
  const { values, warnings } = parseScope({ value, root: SETTINGS_SCHEMA, path: 'global', baseDir: 'config', useDefaults: true })

  // 検証
  expect(values.max_items).toBe(20)
  expect(values.heading).toBe('この発言に出る用語')
  expect(values.enabled).toBe(true)
  expect(values.exclude).toEqual([])
  expect(values.origins).toEqual(['user'])
  expect(values.repositories).toEqual([{ config: 'a', baseDir: 'config' }])
  expect(warnings.length).toBe(6)
  for (const prefix of ['global.max_items', 'global.heading', 'global.enabled', 'global.exclude']) {
    expect(hasWarning(warnings, prefix, IGNORED)).toBe(true)
  }
  expect(hasWarning(warnings, 'global.origins[1]')).toBe(true)
  expect(hasWarning(warnings, 'global.repositories[1]')).toBe(true)
})

// useDefaults が false のときは記載しないキーを undefined か [] にする（正常系）
test('test_parse_scope_without_defaults', () => {
  // 実行
  const { values, warnings } = parseScope({
    value: { max_items: 5 },
    root: SETTINGS_SCHEMA,
    path: 'projects[0]',
    baseDir: 'project',
    useDefaults: false,
  })

  // 検証
  expect(values.max_items).toBe(5)
  for (const key of ['max_chars', 'heading', 'enabled', 'show_added', 'exclude_common_words', 'origins'] as const) {
    expect(values[key]).toBeUndefined()
  }
  expect(values.timeouts).toEqual({ variable_reference_ms: undefined, folder_listing_ms: undefined })
  for (const key of ['repositories', 'aliases', 'exclude', 'exclude_tools'] as const) expect(values[key]).toEqual([])
  expect(warnings).toEqual([])
})
