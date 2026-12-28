import { expect, test } from 'claude-code/testing'
import {
  clearCache,
  createFileCache,
  createKeyedCache,
  expandFiles,
  expandPatterns,
  expandHome,
  mapWithLimit,
  matchPathGlob,
  matchSegment,
  parentDir,
  parseYaml,
  readCached,
  resolvePath,
} from '../../../../hooks/lib/loader'
import { createFakeEngine, runOnFiles } from '../support/engine'
import { MemoryFs } from '../support/memory-fs'

// 先頭の `~/` をホームに展開する（正常系）
test('test_expand_home', () => {
  // 実行
  const result = expandHome({ path: '~/.config/a.yaml', home: '/home/u' })

  // 検証
  expect(result).toBe('/home/u/.config/a.yaml')
})

// `~` だけはホームになる（正常系）
test('test_expand_home_when_tilde_only', () => {
  // 実行
  const result = expandHome({ path: '~', home: '/home/u' })

  // 検証
  expect(result).toBe('/home/u')
})

// `~` で始まらないパスと `~user` は変えない（正常系）
test('test_expand_home_when_not_tilde', () => {
  // 実行
  const absolute = expandHome({ path: '/etc/a.yaml', home: '/home/u' })
  const otherUser = expandHome({ path: '~other/a.yaml', home: '/home/u' })

  // 検証
  expect(absolute).toBe('/etc/a.yaml')
  expect(otherUser).toBe('~other/a.yaml')
})

// 相対パスを基準のフォルダから解決する（正常系）
test('test_resolve_path', () => {
  // 実行
  const result = resolvePath({ path: './docs/command/*.yaml', home: '/home/u', baseDir: '/repo/sample/' })

  // 検証
  expect(result).toBe('/repo/sample/docs/command/*.yaml')
})

// 絶対パスと `~` は基準のフォルダを使用しない（正常系）
test('test_resolve_path_when_absolute', () => {
  // 実行
  const absolute = resolvePath({ path: '/a/b.yaml', home: '/home/u', baseDir: '/repo/sample' })
  const home = resolvePath({ path: '~/b.yaml', home: '/home/u', baseDir: '/repo/sample' })

  // 検証
  expect(absolute).toBe('/a/b.yaml')
  expect(home).toBe('/home/u/b.yaml')
})

// `.`・`..` の区切りを畳む（正常系）
test('test_resolve_path_when_dot_segments', () => {
  // 実行
  const relative = resolvePath({
    path: '../knowledge/./project-index.yaml',
    home: '/home/u',
    baseDir: '/home/u/.config/alias-inject',
  })
  const aboveRoot = resolvePath({ path: '/../a/**/*.yaml', home: '/home/u', baseDir: '/repo/sample' })

  // 検証
  expect(relative).toBe('/home/u/.config/knowledge/project-index.yaml')
  expect(aboveRoot).toBe('/a/**/*.yaml')
})

// `*` が任意の文字列にヒットする（正常系）
test('test_match_segment', () => {
  // 実行
  const results = ['term-a.yaml', 'term-.yaml', 'rule-a.yaml', 'term-a.yml'].map((name) =>
    matchSegment(name, 'term-*.yaml'),
  )

  // 検証
  expect(results).toEqual([true, true, false, false])
})

// 複数の `*` は順に重ならずにヒットさせる（正常系）
test('test_match_segment_when_multiple_stars', () => {
  // 実行
  const results = ['axbyc', 'abc', 'acb'].map((name) => matchSegment(name, 'a*b*c'))

  // 検証
  expect(results).toEqual([true, true, false])
})

// 区切りの `*` にヒットするファイルだけを、パスの順に更新時刻つきで返却する（正常系）
test('test_expand_files', async () => {
  // 準備
  const fs = new MemoryFs({
    '/d/term/a.yaml': 'a',
    '/d/term/b.yaml': 'b',
    '/d/term/c.md': 'c',
    '/d/term/x.yaml/inner.txt': 'x',
  })
  const { $ } = createFakeEngine({ fs })

  // 実行
  const result = await expandFiles($, { pattern: '/d/term/*.yaml' })

  // 検証
  expect(result).toEqual([
    { path: '/d/term/a.yaml', mtimeMs: fs.mtime('/d/term/a.yaml') },
    { path: '/d/term/b.yaml', mtimeMs: fs.mtime('/d/term/b.yaml') },
  ])
})

// `**` は 0 階層以上のフォルダにヒットする（正常系）
test('test_expand_files_when_double_star', async () => {
  // 準備
  const fs = new MemoryFs({
    '/d/a.yaml': 'a',
    '/d/x/b.yaml': 'b',
    '/d/x/y/c.yaml': 'c',
  })
  const { $ } = createFakeEngine({ fs })

  // 実行
  const result = await expandFiles($, { pattern: '/d/**/*.yaml' })

  // 検証
  expect(result.map((file) => file.path)).toEqual(['/d/a.yaml', '/d/x/b.yaml', '/d/x/y/c.yaml'])
})

// `*` の無いパスはそのファイルだけを返却する（正常系）
test('test_expand_files_when_no_star', async () => {
  // 準備
  const fs = new MemoryFs({ '/d/a.yaml': 'a', '/d/dir/inner.yaml': 'i' })
  const { $ } = createFakeEngine({ fs })

  // 実行
  const existing = await expandFiles($, { pattern: '/d/a.yaml' })
  const missing = await expandFiles($, { pattern: '/d/none.yaml' })
  const folder = await expandFiles($, { pattern: '/d/dir' })

  // 検証
  expect(existing.map((file) => file.path)).toEqual(['/d/a.yaml'])
  expect(missing).toEqual([])
  expect(folder).toEqual([])
})

// 起点のフォルダが無いときは空を返却する（正常系）
test('test_expand_files_when_dir_missing', async () => {
  // 準備
  const { $ } = createFakeEngine({ fs: new MemoryFs({ '/d/a.yaml': 'a' }) })

  // 実行
  const result = await expandFiles($, { pattern: '/none/*.yaml' })

  // 検証
  expect(result).toEqual([])
})

// シンボリックリンクは指す先の種類で判定し、無限にたどらない（正常系）
test('test_expand_files_when_symlink', async () => {
  // 準備
  const fs = new MemoryFs({
    '/t/target.yaml': 'target',
    '/t/folder/b.yaml': 'b',
  })
  // ファイルへのリンク・フォルダへのリンク・指す先の無いリンク・自分の親へのリンク
  fs.link('/d/a.yaml', '/t/target.yaml')
  fs.link('/d/x', '/t/folder')
  fs.link('/d/c.yaml', '/t/none.yaml')
  fs.link('/d/loop', '/d')
  const { $ } = createFakeEngine({ fs })

  // 実行
  const result = await expandFiles($, { pattern: '/d/**/*.yaml' })

  // 検証
  expect(result.map((file) => file.path)).toEqual(['/d/a.yaml', '/d/x/b.yaml'])
  expect(result[0]?.mtimeMs).toBe(fs.mtime('/t/target.yaml'))
})

// 更新時刻が変わったフォルダは一覧を再取得する（正常系）
test('test_expand_files_when_folder_changed', async () => {
  // 準備
  clearCache()
  const fs = new MemoryFs({ '/d/term/a.yaml': 'a', '/d/term/b.yaml': 'b' })
  const { $ } = createFakeEngine({ fs })
  await expandFiles($, { pattern: '/d/term/*.yaml' })

  // 実行
  fs.write('/d/term/c.yaml', 'c')
  const second = await expandFiles($, { pattern: '/d/term/*.yaml' })

  // 検証
  expect(fs.lists).toEqual(['/d/term', '/d/term'])
  expect(second.map((file) => file.path)).toEqual(['/d/term/a.yaml', '/d/term/b.yaml', '/d/term/c.yaml'])
})

// 一覧を取ったフォルダが無くなったら前の一覧を破棄して空を返却する（正常系）
test('test_expand_files_when_folder_removed', async () => {
  // 準備
  clearCache()
  const fs = new MemoryFs({ '/d/term/a.yaml': 'a', '/d/term/b.yaml': 'b' })
  const { $ } = createFakeEngine({ fs })
  await expandFiles($, { pattern: '/d/term/*.yaml' })

  // 実行
  fs.removeDir('/d/term')
  const second = await expandFiles($, { pattern: '/d/term/*.yaml' })

  // 検証
  expect(second).toEqual([])
})

// `clearCache` で空に戻る（正常系）
test('test_create_keyed_cache', () => {
  // 準備
  const cache = createKeyedCache<number>()
  cache.set('a', 1)

  // 実行
  clearCache()

  // 検証
  expect(cache.size).toBe(0)
})

// 同時に動かす数が上限を超えず、結果が要素の順に並ぶ（正常系）
test('test_map_with_limit', async () => {
  // 準備
  const items = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
  const resolvers = new Map<number, () => void>()
  let active = 0
  let maxActive = 0
  const run = async (item: number): Promise<number> => {
    active += 1
    maxActive = Math.max(maxActive, active)
    await new Promise<void>((resolve) => resolvers.set(item, resolve))
    active -= 1
    return item * 10
  }
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 10; i += 1) await Promise.resolve()
  }

  // 実行
  const pending = mapWithLimit({ items, limit: 3, run })
  for (let done = 0; done < items.length; done += 1) {
    await flush()
    // 動いている処理のうち、要素の位置の大きい方から終わらせる
    const last = Math.max(...resolvers.keys())
    const resolve = resolvers.get(last)
    resolvers.delete(last)
    resolve?.()
  }
  const result = await pending

  // 検証
  expect(maxActive).toBe(3)
  expect(result).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90])
})

// 更新時刻が同じうちは再読み込みしない（正常系）
test('test_read_cached', async () => {
  // 準備
  clearCache()
  const fs = new MemoryFs({ '/d/a.yaml': 'one' })
  const { $ } = createFakeEngine({ fs })
  const cache = createFileCache<{ text: string }>()
  const file = { path: '/d/a.yaml', mtimeMs: fs.mtime('/d/a.yaml') }
  const convert = (text: string) => ({ text })

  // 実行
  const first = await readCached($, { cache, file, convert })
  const second = await readCached($, { cache, file, convert })

  // 検証
  expect(fs.reads).toEqual(['/d/a.yaml'])
  expect(second).toBe(first)
})

// 更新時刻が変わると再読み込みする（正常系）
test('test_read_cached_when_mtime_changed', async () => {
  // 準備
  clearCache()
  const fs = new MemoryFs({ '/d/a.yaml': 'one' })
  const { $ } = createFakeEngine({ fs })
  const cache = createFileCache<{ text: string }>()
  const convert = (text: string) => ({ text })
  const first = await readCached($, { cache, file: { path: '/d/a.yaml', mtimeMs: fs.mtime('/d/a.yaml') }, convert })

  // 実行
  fs.write('/d/a.yaml', 'two')
  const second = await readCached($, { cache, file: { path: '/d/a.yaml', mtimeMs: fs.mtime('/d/a.yaml') }, convert })

  // 検証
  expect(first.text).toBe('one')
  expect(second.text).toBe('two')
  expect(fs.reads).toEqual(['/d/a.yaml', '/d/a.yaml'])
})

// キャッシュが違えば同じファイルでも別に参照して変換する（正常系）
test('test_read_cached_per_cache', async () => {
  // 準備
  clearCache()
  const fs = new MemoryFs({ '/d/a.yaml': 'one' })
  const { $ } = createFakeEngine({ fs })
  const configCache = createFileCache<{ config: string }>()
  const aliasCache = createFileCache<{ ok: boolean; value: string }>()
  const file = { path: '/d/a.yaml', mtimeMs: fs.mtime('/d/a.yaml') }

  // 実行
  const asConfig = await readCached($, { cache: configCache, file, convert: (text) => ({ config: text }) })
  const asAlias = await readCached($, { cache: aliasCache, file, convert: (text) => ({ ok: true, value: text }) })

  // 検証
  expect(fs.reads).toEqual(['/d/a.yaml', '/d/a.yaml'])
  expect(asConfig).toEqual({ config: 'one' })
  expect(asAlias).toEqual({ ok: true, value: 'one' })
})

// ブロック・フロー・複数行の文字列を読み込む（正常系）
test('test_parse_yaml', () => {
  // 準備
  const text = ['a: |', '  line1', '  line2', 'b: >-', '  folded', '  text', 'c: [1, two, {k: v}]'].join('\n')

  // 実行
  const result = parseYaml(text)

  // 検証
  expect(result).toEqual({
    ok: true,
    value: { a: 'line1\nline2\n', b: 'folded text', c: [1, 'two', { k: 'v' }] },
  })
})

// 空・コメントだけ・BOM だけの入力は null になる（正常系）
test('test_parse_yaml_when_empty', () => {
  // 準備
  const inputs = ['', '# only comment\n', '  # indented\n', '---\n# memo\n...\n', '﻿']

  // 実行
  const results = inputs.map((input) => parseYaml(input))

  // 検証
  for (const result of results) expect(result).toEqual({ ok: true, value: null })
})

// 書式の誤りは行と列つきの理由で返却し、例外にならない（異常系）
test('test_parse_yaml_when_malformed', () => {
  // 準備
  const inputs = ['a: [1, 2', 'a: 1\na: 2', 'a: !foo bar']

  // 実行
  const results = inputs.map((input) => parseYaml(input))

  // 検証
  for (const result of results) {
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.reason).toMatch(/\d+:\d+/)
  }
})

// `__proto__` のキーで `Object.prototype` を汚染しない（正常系）
test('test_parse_yaml_when_proto_key', () => {
  // 実行
  parseYaml('__proto__: {polluted: 1}')

  // 検証
  expect(Object.prototype).not.toHaveProperty('polluted')
})

// ファイルを配置したフォルダを返却する（正常系）
test('test_parent_dir', () => {
  // 実行
  const nested = parentDir('/repo/knowledge/project-index.yaml')
  const root = parentDir('/project-index.yaml')

  // 検証
  expect(nested).toBe('/repo/knowledge')
  expect(root).toBe('/')
})

// `/**` で終わる glob はそのフォルダと配下のフォルダにヒットする（正常系）
test('test_match_path_glob_when_descendants', () => {
  // 実行
  const results = ['/repo/sample', '/repo/sample/.claude/worktrees/feat-x', '/repo/sample2', '/repo'].map((path) =>
    matchPathGlob({ pattern: '/repo/sample/**', path }),
  )

  // 検証
  expect(results).toEqual([true, true, false, false])
})

// `/**` を付けないパスはそのフォルダだけにヒットする（正常系）
test('test_match_path_glob_when_folder_only', () => {
  // 実行
  const results = ['/repo/sample', '/repo/sample/sub'].map((path) => matchPathGlob({ pattern: '/repo/sample/', path }))

  // 検証
  expect(results).toEqual([true, false])
})

// `*` は 1 つの区切り、途中の `**` は任意の深さにヒットする（正常系）
test('test_match_path_glob_when_stars', () => {
  // 実行
  const single = ['/repo/a/docs', '/repo/a/b/docs'].map((path) => matchPathGlob({ pattern: '/repo/*/docs', path }))
  const deep = ['/repo/wt', '/repo/a/b/wt', '/repo/a/wt2'].map((path) => matchPathGlob({ pattern: '/repo/**/wt', path }))

  // 検証
  expect(single).toEqual([true, false])
  expect(deep).toEqual([true, true, false])
})

// 浅い起点と深い起点の glob の並びに、テストで使用するファイル表
const patternsFs = (): MemoryFs => {
  return new MemoryFs({
    '/d/term/a.yaml': 'a',
    '/d/term/c.md': 'c',
    '/d/cmd/b.yaml': 'b',
    '/e/x/y/c.yaml': 'c',
    '/f/one.yaml': 'one',
  })
}

// `find` の待ちの上限（既定値と違う値）
const TIMEOUT_MS = 300

const PATTERNS = ['/d/term/*.yaml', '/d/cmd/*.yaml', '/e/**/*.yaml', '/f/one.yaml']

// 4 つの pattern の期待するファイル
const expectedFiles = (fs: MemoryFs): Map<string, { path: string; mtimeMs: number }[]> => {
  return new Map([
    ['/d/term/*.yaml', [{ path: '/d/term/a.yaml', mtimeMs: fs.mtime('/d/term/a.yaml') }]],
    ['/d/cmd/*.yaml', [{ path: '/d/cmd/b.yaml', mtimeMs: fs.mtime('/d/cmd/b.yaml') }]],
    ['/e/**/*.yaml', [{ path: '/e/x/y/c.yaml', mtimeMs: fs.mtime('/e/x/y/c.yaml') }]],
    ['/f/one.yaml', [{ path: '/f/one.yaml', mtimeMs: fs.mtime('/f/one.yaml') }]],
  ])
}

const FORMAT = '%y\\t%T@\\t%s\\t%p\\0'

// 浅い起点と深い起点を `find` それぞれ 1 回で展開する（正常系）
test('test_expand_patterns', async () => {
  // 準備
  const fs = patternsFs()
  const { $, runs } = createFakeEngine({ fs })

  // 実行
  const result = await expandPatterns($, { patterns: PATTERNS, timeoutMs: TIMEOUT_MS })

  // 検証
  expect(result).toEqual(expectedFiles(fs))
  expect(runs).toEqual([
    {
      argv: ['find', '-H', '--', '/d/term', '/d/cmd', '-mindepth', '1', '-maxdepth', '1', '-printf', FORMAT],
      timeoutMs: TIMEOUT_MS,
    },
    { argv: ['find', '-H', '--', '/e', '-mindepth', '1', '-printf', FORMAT], timeoutMs: TIMEOUT_MS },
  ])
  expect(fs.lists).toEqual([])
})

// 無い起点のフォルダだけが失敗した `find` の出力を使用する（正常系）
test('test_expand_patterns_when_base_missing', async () => {
  // 準備
  const fs = patternsFs()
  const { $, runs } = createFakeEngine({ fs })

  // 実行
  const result = await expandPatterns($, { patterns: ['/d/term/*.yaml', '/none/*.yaml'], timeoutMs: TIMEOUT_MS })

  // 検証
  expect(result).toEqual(
    new Map([
      ['/d/term/*.yaml', [{ path: '/d/term/a.yaml', mtimeMs: fs.mtime('/d/term/a.yaml') }]],
      ['/none/*.yaml', []],
    ]),
  )
  expect(runs.length).toBe(1)
  expect(fs.lists).toEqual([])
})

// `find` で取れない回の pattern は `$.fs.list` でたどり、切り替えた理由を debug log に出す（異常系）
test('test_expand_patterns_when_find_failed', async () => {
  // 準備: 例外・無い起点の数より多い行のエラーと終了コード 1・出力が上限で切れた の 3 通り
  const failures: { fail: (fs: MemoryFs, argv: readonly string[]) => ReturnType<typeof runOnFiles>; reason: string; hasLimit: boolean }[] = [
    {
      fail: () => {
        throw new Error('find still running after 300ms')
      },
      reason: 'find still running after 300ms',
      hasLimit: true,
    },
    {
      fail: (fs, argv) => ({ ...runOnFiles(fs, argv), exitCode: 1, stderr: "find: '/d/term': Permission denied\n" }),
      reason: '終了コード 1',
      hasLimit: false,
    },
    { fail: (fs, argv) => ({ ...runOnFiles(fs, argv), isStdoutTruncated: true }), reason: '出力が上限で切れました', hasLimit: false },
  ]

  for (const { fail, reason, hasLimit } of failures) {
    const fs = patternsFs()
    const { $, logs } = createFakeEngine({ fs, processRun: (argv) => fail(fs, argv) })

    // 実行
    const result = await expandPatterns($, { patterns: PATTERNS, timeoutMs: TIMEOUT_MS })

    // 検証
    expect(result).toEqual(expectedFiles(fs))
    expect(fs.lists).toContain('/d/term')
    expect(fs.lists).toContain('/d/cmd')
    expect(fs.lists).toContain('/e')
    // 浅い起点と深い起点の 2 回とも失敗する
    expect(logs.map((line) => line.to)).toEqual(['debug', 'debug'])
    for (const { text } of logs) {
      expect(text).toContain(reason)
      expect(text.includes(`待ちの上限 ${String(TIMEOUT_MS)}ms`)).toBe(hasLimit)
      expect(text.includes('timeouts.folder_listing_ms')).toBe(hasLimit)
    }
  }
})

// リンクは指す先で判定し、フォルダへのリンクを配下に持つ pattern は `$.fs.list` でたどる（正常系）
test('test_expand_patterns_when_symlink', async () => {
  // 準備
  const fs = new MemoryFs({
    '/t/target.yaml': 'target',
    '/t/folder/b.yaml': 'b',
    '/t/gfolder/k.yaml': 'k',
    '/d/term/keep.md': 'k',
    '/e/z.md': 'z',
  })
  // ファイルへのリンク・指す先の無いリンク・フォルダへのリンク・リンクの起点
  fs.link('/d/term/l.yaml', '/t/target.yaml')
  fs.link('/d/term/c.yaml', '/t/none.yaml')
  fs.link('/e/x', '/t/folder')
  fs.link('/g', '/t/gfolder')
  const { $ } = createFakeEngine({ fs })

  // 実行
  const result = await expandPatterns($, { patterns: ['/d/term/*.yaml', '/e/**/*.yaml', '/g/*.yaml'], timeoutMs: TIMEOUT_MS })

  // 検証
  expect(result.get('/d/term/*.yaml')).toEqual([{ path: '/d/term/l.yaml', mtimeMs: fs.mtime('/t/target.yaml') }])
  expect(result.get('/e/**/*.yaml')?.map((file) => file.path)).toEqual(['/e/x/b.yaml'])
  expect(result.get('/g/*.yaml')?.map((file) => file.path)).toEqual(['/g/k.yaml'])
  expect(fs.lists).toContain('/e')
  expect(fs.lists).not.toContain('/g')
})
