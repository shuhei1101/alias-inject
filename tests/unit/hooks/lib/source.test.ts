import { expect, test } from 'claude-code/testing'
import type { ResolvedAlias } from '../../../../hooks/lib/alias'
import { clearCache } from '../../../../hooks/lib/loader'
import {
  SourceSettingsError,
  filterBySource,
  findGitCommonDir,
  findOwnOrigins,
  loadSourceSettings,
  parseSourceSettings,
} from '../../../../hooks/lib/source'
import { createFakeEngine } from '../support/engine'
import { MemoryFs } from '../support/memory-fs'
import type { StatResult } from '../support/memory-fs'
import { thrown, thrownAsync } from '../support/thrown'

const HOME = '/home/u'
const SETTINGS_PATH = '/home/u/.config/project-index/settings.yaml'

// `stat` の呼ばれた回数を数え、指定したパスの `read` を例外にするファイル表
class CountingFs extends MemoryFs {
  statCount = 0
  readonly unreadable = new Set<string>()

  override stat(path: string, resolve = false): StatResult {
    this.statCount += 1
    return super.stat(path, resolve)
  }

  override read(path: string): string {
    if (this.unreadable.has(path)) throw new Error(`EACCES: permission denied, open '${path}'`)
    return super.read(path)
  }
}

// フォルダとして `.git` を配置する
const writeGitDir = (fs: MemoryFs, dir: string): void => {
  fs.write(`${dir}/.git/HEAD`, 'ref: refs/heads/develop\n')
}

// worktree の `.git` のファイルと、それが指すフォルダの commondir を配置する
const writeWorktree = (fs: MemoryFs, { repo, name, dir }: { repo: string; name: string; dir: string }): void => {
  fs.write(`${dir}/.git`, `gitdir: ${repo}/.git/worktrees/${name}\n`)
  fs.write(`${repo}/.git/worktrees/${name}/commondir`, '../..\n')
}

// 出所を指定した term の行
const makeAlias = (origin: string): ResolvedAlias => {
  return { id: 'terms', paths: ['terms/*.yaml'], alias_type: 'term', metadata: {}, origin, patterns: [`${origin}/terms/*.yaml`] }
}

// config の文字列と並びの両方を取り出し、`~` を展開する（正常系）
test('test_parse_source_settings', () => {
  // 準備
  const text = [
    'sources:',
    '  - config: ~/r/project-index.yaml',
    '    scope:',
    '      read: [~/r/**]',
    '  - config: [/a/project-index.yaml, /b/project-index.yaml]',
    '    scope:',
    '      read: [/work/**]',
    "      write: ['/**']",
    '',
  ].join('\n')

  // 実行
  const result = parseSourceSettings({ text, path: SETTINGS_PATH, home: HOME })

  // 検証
  expect(result).toEqual({
    sources: [
      { configs: ['/home/u/r/project-index.yaml'], readPatterns: ['/home/u/r/**'] },
      { configs: ['/a/project-index.yaml', '/b/project-index.yaml'], readPatterns: ['/work/**'] },
    ],
    warnings: [],
  })
})

// scope が無い・scope.read が無い・空の行は readPatterns を空にして残す（正常系）
test('test_parse_source_settings_when_scope_read_missing', () => {
  // 準備
  const text = [
    'sources:',
    '  - config: /a/project-index.yaml',
    '  - config: /b/project-index.yaml',
    '    scope:',
    "      write: ['/**']",
    '  - config: /c/project-index.yaml',
    '    scope:',
    '      read: []',
    '',
  ].join('\n')

  // 実行
  const result = parseSourceSettings({ text, path: SETTINGS_PATH, home: HOME })

  // 検証
  expect(result.sources.map((source) => source.readPatterns)).toEqual([[], [], []])
  expect(result.warnings).toEqual([])
})

// config・scope.read の型が誤っている行だけを除外して理由を返却する（正常系）
test('test_parse_source_settings_when_row_invalid', () => {
  // 準備
  const text = [
    'sources:',
    '  - scope:',
    '      read: [/work/**]',
    '  - config: 1',
    '  - config: /c/project-index.yaml',
    '    scope:',
    '      read: /work/**',
    '  - config: /d/project-index.yaml',
    '    scope:',
    '      read: [/work/**]',
    '',
  ].join('\n')

  // 実行
  const result = parseSourceSettings({ text, path: SETTINGS_PATH, home: HOME })

  // 検証
  expect(result.sources).toEqual([{ configs: ['/d/project-index.yaml'], readPatterns: ['/work/**'] }])
  expect(result.warnings.length).toBe(3)
  for (const prefix of ['sources[0]', 'sources[1]', 'sources[2]']) {
    expect(result.warnings.some((warning) => warning.startsWith(prefix))).toBe(true)
  }
})

// 空の入力と sources を持たないマッピングは行 0 件（正常系）
test('test_parse_source_settings_when_empty', () => {
  // 準備
  const texts = ['', '# コメント\n', 'port: 8000\n']

  // 実行
  const results = texts.map((text) => parseSourceSettings({ text, path: SETTINGS_PATH, home: HOME }))

  // 検証
  for (const result of results) expect(result).toEqual({ sources: [], warnings: [] })
})

// 書式の誤り・最上位がマッピングでない・sources が並びでないときは例外（異常系）
test('test_parse_source_settings_when_invalid', () => {
  // 準備
  const texts = ['sources: [', '- a', 'sources: a']

  // 実行
  const errors = texts.map((text) => thrown(() => parseSourceSettings({ text, path: SETTINGS_PATH, home: HOME })))

  // 検証
  for (const error of errors) {
    expect(error).toBeInstanceOf(SourceSettingsError)
    expect(error).toMatchObject({ path: SETTINGS_PATH })
  }
})

// 更新時刻が変わらなければ再読み込みしない（正常系）
test('test_load_source_settings_when_unchanged', async () => {
  // 準備
  clearCache()
  const fs = new MemoryFs({ [SETTINGS_PATH]: 'sources:\n  - config: /a/project-index.yaml\n' })
  const { $ } = createFakeEngine({ fs })
  const args = { path: SETTINGS_PATH, home: HOME }

  // 実行
  const first = await loadSourceSettings($, args)
  const second = await loadSourceSettings($, args)
  const readsAfterSecond = fs.reads.length
  fs.write(SETTINGS_PATH, 'sources:\n  - config: /b/project-index.yaml\n')
  const third = await loadSourceSettings($, args)

  // 検証
  expect(second).toBe(first)
  expect(readsAfterSecond).toBe(1)
  expect(third.sources.map((source) => source.configs)).toEqual([['/b/project-index.yaml']])
  expect(fs.reads).toEqual([SETTINGS_PATH, SETTINGS_PATH])
})

// ファイルが無いときはパスつきの例外（異常系）
test('test_load_source_settings_when_missing', async () => {
  // 準備
  clearCache()
  const { $ } = createFakeEngine({ fs: new MemoryFs() })

  // 実行
  const error = await thrownAsync(() => loadSourceSettings($, { path: SETTINGS_PATH, home: HOME }))

  // 検証
  expect(error).toBeInstanceOf(SourceSettingsError)
  expect(error).toMatchObject({ path: SETTINGS_PATH, mtimeMs: undefined })
})

// scope.read に該当しない配信元の行だけを除外する（正常系）
test('test_filter_by_source', () => {
  // 準備
  const configPath = '/home/u/.config/alias-inject/settings.yaml'
  const aliases = [
    makeAlias('/repo/k/project-index.yaml'),
    makeAlias('/repo/r/project-index.yaml'),
    makeAlias('/repo/n/project-index.yaml'),
    makeAlias(configPath),
  ]
  const sources = [
    { configs: ['/repo/k/project-index.yaml'], readPatterns: ['/work/**'] },
    { configs: ['/repo/r/project-index.yaml'], readPatterns: ['/repo/r/**'] },
  ]

  // 実行
  const result = filterBySource({ aliases, sources, cwd: '/work/task' })

  // 検証
  expect(result.map((alias) => alias.origin)).toEqual(['/repo/k/project-index.yaml', '/repo/n/project-index.yaml', configPath])
})

// scope.read が空の配信元の行は除外する（正常系）
test('test_filter_by_source_when_scope_read_empty', () => {
  // 準備
  const aliases = [makeAlias('/repo/k/project-index.yaml')]
  const sources = [{ configs: ['/repo/k/project-index.yaml'], readPatterns: [] }]

  // 実行
  const result = filterBySource({ aliases, sources, cwd: '/work/task' })

  // 検証
  expect(result).toEqual([])
})

// 同じ config を持つ配信元の行が 2 つあるときは並びで先の行で判定する（正常系）
test('test_filter_by_source_when_first_source', () => {
  // 準備
  const aliases = [makeAlias('/repo/k/project-index.yaml')]
  const sources = [
    { configs: ['/repo/k/project-index.yaml'], readPatterns: ['/other/**'] },
    { configs: ['/repo/k/project-index.yaml'], readPatterns: ['/work/**'] },
  ]

  // 実行
  const result = filterBySource({ aliases, sources, cwd: '/work/task' })

  // 検証
  expect(result).toEqual([])
})

// 上のフォルダの `.git` のフォルダを返却する（正常系）
test('test_find_git_common_dir', async () => {
  // 準備
  const fs = new MemoryFs()
  writeGitDir(fs, '/repo/a')
  fs.write('/repo/a/docs/sub/note.md', 'note')
  const { $ } = createFakeEngine({ fs })

  // 実行
  const result = await findGitCommonDir($, { dir: '/repo/a/docs/sub', home: HOME })

  // 検証
  expect(result).toBe('/repo/a/.git')
})

// worktree の `.git` のファイルから commondir をたどる（正常系）
test('test_find_git_common_dir_when_worktree', async () => {
  // 準備
  const fs = new MemoryFs()
  writeGitDir(fs, '/repo/a')
  writeWorktree(fs, { repo: '/repo/a', name: 'x', dir: '/repo/a/.claude/worktrees/x' })
  const relativeFs = new MemoryFs()
  writeGitDir(relativeFs, '/repo/a')
  relativeFs.write('/repo/a/.claude/worktrees/x/.git', 'gitdir: ../../../.git/worktrees/x\n')
  relativeFs.write('/repo/a/.git/worktrees/x/commondir', '../..\n')

  // 実行
  const absolute = await findGitCommonDir(createFakeEngine({ fs }).$, { dir: '/repo/a/.claude/worktrees/x', home: HOME })
  const relative = await findGitCommonDir(createFakeEngine({ fs: relativeFs }).$, { dir: '/repo/a/.claude/worktrees/x', home: HOME })

  // 検証
  expect(absolute).toBe('/repo/a/.git')
  expect(relative).toBe('/repo/a/.git')
})

// commondir が無いときは gitdir のフォルダを返却する（正常系）
test('test_find_git_common_dir_when_no_commondir', async () => {
  // 準備
  const fs = new MemoryFs({ '/w/.git': 'gitdir: /g/sub\n', '/g/sub/HEAD': 'ref: refs/heads/x\n' })
  const { $ } = createFakeEngine({ fs })

  // 実行
  const result = await findGitCommonDir($, { dir: '/w', home: HOME })

  // 検証
  expect(result).toBe('/g/sub')
})

// Git の作業ツリーに含まれない・`.git` を読み込めないときは null（正常系）
test('test_find_git_common_dir_when_outside', async () => {
  // 準備
  const noGit = new MemoryFs({ '/s/docs/note.md': 'note' })
  const unreadable = new CountingFs({ '/s/.git': 'gitdir: /g/sub\n' })
  unreadable.unreadable.add('/s/.git')
  const noGitdirLine = new MemoryFs({ '/s/.git': 'ref: refs/heads/x\n' })

  // 実行
  const results = []
  for (const fs of [noGit, unreadable, noGitdirLine]) {
    results.push(await findGitCommonDir(createFakeEngine({ fs }).$, { dir: '/s/docs', home: HOME }))
  }

  // 検証
  expect(results).toEqual([null, null, null])
})

// 同じリポジトリの別の worktree の配信元を作業場所の配信元にする（正常系）
test('test_find_own_origins', async () => {
  // 準備
  const fs = new MemoryFs()
  for (const repo of ['/repo/a', '/repo/b']) {
    writeGitDir(fs, repo)
    writeWorktree(fs, { repo, name: 'develop', dir: `${repo}/.claude/worktrees/develop` })
  }
  writeWorktree(fs, { repo: '/repo/b', name: 'feat-x', dir: '/repo/b/.claude/worktrees/feat-x' })
  const origins = ['/repo/a/.claude/worktrees/develop/project-index.yaml', '/repo/b/.claude/worktrees/develop/project-index.yaml']
  const { $ } = createFakeEngine({ fs })

  // 実行
  const result = await findOwnOrigins($, { origins, cwd: '/repo/b/.claude/worktrees/feat-x', home: HOME })

  // 検証
  expect([...result]).toEqual(['/repo/b/.claude/worktrees/develop/project-index.yaml'])
})

// どちらかが Git の作業ツリーに含まれないときは、フォルダの配下かで判定する（正常系）
test('test_find_own_origins_when_outside_git', async () => {
  // 準備
  const fs = new MemoryFs({
    '/s/project-index.yaml': 'documents: []\n',
    '/s/docs/note.md': 'note',
    '/t/project-index.yaml': 'documents: []\n',
  })
  const { $ } = createFakeEngine({ fs })

  // 実行
  const result = await findOwnOrigins($, { origins: ['/s/project-index.yaml', '/t/project-index.yaml'], cwd: '/s/docs', home: HOME })

  // 検証
  expect([...result]).toEqual(['/s/project-index.yaml'])
})

// origins が空なら `$.fs` を呼ばない（正常系）
test('test_find_own_origins_when_empty', async () => {
  // 準備
  const fs = new CountingFs()
  const { $ } = createFakeEngine({ fs })

  // 実行
  const result = await findOwnOrigins($, { origins: [], cwd: '/s/docs', home: HOME })

  // 検証
  expect(result.size).toBe(0)
  expect(fs.statCount).toBe(0)
})
