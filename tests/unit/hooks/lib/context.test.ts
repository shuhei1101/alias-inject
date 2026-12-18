import { expect, test } from 'claude-code/testing'
import { entryKey, groupSameName, renderAddedLine, renderContext, selectEntries } from '../../../../hooks/lib/context'
import type { Entry } from '../../../../hooks/lib/entry'
import type { Hit } from '../../../../hooks/lib/match'

const HEADING = 'この発言に出る用語'

// テスト用の単語。説明を指定すると description の列を持つ
const makeEntry = (
  id: string,
  options: { origin?: string; aliasId?: string; type?: Entry['type']; description?: string | undefined; avoid?: string } = {},
): Entry => {
  return {
    aliasIndex: 0,
    itemIndex: 0,
    origin: options.origin ?? '/a/project-index.yaml',
    aliasId: options.aliasId ?? 'terms',
    type: options.type ?? 'term',
    id,
    word: id,
    keys: [id],
    fields: options.description === undefined ? [] : [{ name: 'description', value: options.description }],
    path: `/a/terms/${id}.yaml`,
    bodyFile: undefined,
    condition: undefined,
    avoid: options.avoid,
  }
}

// 照合の結果の構造にする
const makeHit = (entry: Entry, position: number): Hit => {
  return { entry, position, length: entry.word.length, count: 1 }
}

const LIMITS = { heading: HEADING, maxItems: 20, maxChars: 4000 }
const NO_OWN: ReadonlySet<string> = new Set()

// 出所・aliases の要素の id・項目の ID の組が違えばキーも違う（正常系）
test('test_entry_key', () => {
  // 準備
  const first = makeEntry('d', { origin: '/a', aliasId: 'b c' })
  const second = makeEntry('c d', { origin: '/a', aliasId: 'b' })
  const otherOrigin = makeEntry('d', { origin: '/b', aliasId: 'b c' })

  // 実行
  const boundaryKeys = [entryKey(first), entryKey(second)]
  const originKeys = [entryKey(first), entryKey(otherOrigin)]

  // 検証
  expect(boundaryKeys[0]).not.toBe(boundaryKeys[1])
  expect(originKeys[0]).not.toBe(originKeys[1])
})

// 用語のやめた言い方の単語は、用語とやめた言い方ごとにキーが違う（正常系）
test('test_entry_key_when_avoid', () => {
  // 準備
  const term = makeEntry('term-a', { origin: '/a', aliasId: 'terms' })
  const oldA = makeEntry('term-a', { origin: '/a', aliasId: 'terms', type: 'avoid', avoid: '旧エー' })
  const oldB = makeEntry('term-a', { origin: '/a', aliasId: 'terms', type: 'avoid', avoid: 'OldA' })

  // 実行
  const keys = [entryKey(term), entryKey(oldA), entryKey(oldB)]

  // 検証
  expect(new Set(keys).size).toBe(3)
  expect(keys[0]).toBe('/a\u0000terms\u0000term-a')
})

// 見出し・引用の種類ごとのセクション・単語ごとの箇条書きの Markdown にする（正常系）
test('test_render_context', () => {
  // 準備
  const setup: Entry = {
    aliasIndex: 1,
    itemIndex: 0,
    origin: '/mnt/c/Users/shuhe/repo/ai-monitor/project-index.yaml',
    aliasId: 'commands',
    type: 'command',
    id: 'cmd-setup',
    word: 'セットアップ',
    keys: ['セットアップ'],
    fields: [
      { name: 'command', value: '`uv sync`' },
      { name: 'cwd', value: '/mnt/c/Users/shuhe/repo/ai-monitor' },
      { name: 'description', value: '依存を入れる' },
    ],
    path: '/mnt/c/Users/shuhe/repo/ai-monitor/commands.yaml',
    bodyFile: undefined,
    condition: undefined,
    avoid: undefined,
  }
  const usecase: Entry = {
    aliasIndex: 0,
    itemIndex: 0,
    origin: '/mnt/c/Users/shuhe/repo/knowledge/project-index.yaml',
    aliasId: 'terms',
    type: 'term',
    id: 'term-single-usecase',
    word: '単一ユースケース',
    keys: ['単一ユースケース'],
    fields: [
      { name: 'description', value: '1 つの操作を始めから終わりまで記載するシナリオの単位' },
      { name: 'related', value: 'tpl-scenario（シナリオのテンプレート）' },
    ],
    path: '/mnt/c/Users/shuhe/repo/knowledge/terms/term-single-usecase.yaml',
    bodyFile: undefined,
    condition: undefined,
    avoid: undefined,
  }

  // 実行
  const text = renderContext(HEADING, [setup, usecase])

  // 検証
  expect(text).toBe(
    [
      '# この発言に出る用語',
      '',
      '## 用語',
      '',
      '- 単一ユースケース（id: term-single-usecase）',
      '  - description: 1 つの操作を始めから終わりまで記載するシナリオの単位',
      '  - related: tpl-scenario（シナリオのテンプレート）',
      '',
      '## コマンド',
      '',
      '- セットアップ（id: cmd-setup）',
      '  - command: `uv sync`',
      '  - cwd: /mnt/c/Users/shuhe/repo/ai-monitor',
      '  - description: 依存を入れる',
    ].join('\n'),
  )
})

// 別の出所の同じ ID の単語は 1 つのセクションに選んだ順で並べる（正常系）
test('test_render_context_when_same_id_in_repositories', () => {
  // 準備
  const later = makeEntry('term-a', { origin: '/b/project-index.yaml', description: 'b の説明' })
  const earlier = makeEntry('term-a', { origin: '/a/project-index.yaml', description: 'a の説明' })

  // 実行
  const text = renderContext(HEADING, [later, earlier])

  // 検証
  expect(text.split('## 用語').length - 1).toBe(1)
  expect(text.split('- term-a（id: term-a）').length - 1).toBe(2)
  expect(text.indexOf('b の説明')).toBeLessThan(text.indexOf('a の説明'))
})

// 記録済みの単語を除いて選ぶ（正常系）
test('test_select_entries', () => {
  // 準備
  const termA = makeEntry('term-a')
  const termB = makeEntry('term-b')
  const hits = [makeHit(termA, 0), makeHit(termB, 10)]

  // 実行
  const selection = selectEntries(hits, new Set([entryKey(termA)]), { limits: LIMITS, ownOrigins: NO_OWN })

  // 検証
  expect(selection?.keys).toEqual([entryKey(termB)])
  expect(selection?.text).toContain('term-b')
  expect(selection?.text).not.toContain('term-a')
})

// maxItems 個の単語で止める（正常系）
test('test_select_entries_when_over_item_limit', () => {
  // 準備
  const entries = ['term-a', 'term-b', 'term-c'].map((id) => makeEntry(id))
  const hits = entries.map((entry, index) => makeHit(entry, index * 10))

  // 実行
  const selection = selectEntries(hits, new Set(), { limits: { ...LIMITS, maxItems: 2 }, ownOrigins: NO_OWN })

  // 検証
  expect(selection?.keys).toEqual(entries.slice(0, 2).map((entry) => entryKey(entry)))
})

// 追加すると maxChars を超える単語を飛ばし、後ろの収まる単語を追加する（正常系）
test('test_select_entries_when_over_char_limit', () => {
  // 準備
  const termA = makeEntry('term-a', { description: '短い説明' })
  const termLong = makeEntry('term-long', { description: 'あ'.repeat(500) })
  const termB = makeEntry('term-b', { description: '短い説明' })
  const hits = [makeHit(termA, 0), makeHit(termLong, 10), makeHit(termB, 20)]

  // 実行
  const selection = selectEntries(hits, new Set(), { limits: { ...LIMITS, maxChars: 300 }, ownOrigins: NO_OWN })

  // 検証
  expect(selection?.keys).toEqual([entryKey(termA), entryKey(termB)])
  expect([...(selection?.text ?? '')].length).toBeLessThanOrEqual(300)
})

// 選ぶ単語が無ければ null を返却する（正常系）
test('test_select_entries_when_nothing_selected', () => {
  // 準備
  const termA = makeEntry('term-a')

  // 実行
  const noHits = selectEntries([], new Set(), { limits: LIMITS, ownOrigins: NO_OWN })
  const allRecorded = selectEntries([makeHit(termA, 0)], new Set([entryKey(termA)]), { limits: LIMITS, ownOrigins: NO_OWN })
  const headingOnly = selectEntries([makeHit(termA, 0)], new Set(), { limits: { ...LIMITS, maxChars: 5 }, ownOrigins: NO_OWN })

  // 検証
  expect(noHits).toBeNull()
  expect(allRecorded).toBeNull()
  expect(headingOnly).toBeNull()
})

// 選んだ単語を選んだ順に返却する（正常系）
test('test_select_entries_returns_entries', () => {
  // 準備
  const termA = makeEntry('term-a', { description: '短い説明' })
  const termLong = makeEntry('term-long', { description: 'あ'.repeat(500) })
  const termB = makeEntry('term-b', { description: '短い説明' })
  const hits = [makeHit(termA, 0), makeHit(termLong, 10), makeHit(termB, 20)]

  // 実行
  const selection = selectEntries(hits, new Set(), { limits: { ...LIMITS, maxChars: 300 }, ownOrigins: NO_OWN })

  // 検証
  expect(selection?.entries.map((entry) => entry.id)).toEqual(['term-a', 'term-b'])
  expect(selection?.keys).toEqual([entryKey(termA), entryKey(termB)])
})

// 同じ名前の doc の単語。出所・aliasIndex・itemIndex・名前を指定する
const makeDoc = (
  id: string,
  options: { origin: string; aliasIndex: number; itemIndex?: number; word?: string; description?: string },
): Entry => {
  return {
    ...makeEntry(id, { origin: options.origin, aliasId: 'docs', type: 'doc', description: options.description }),
    aliasIndex: options.aliasIndex,
    itemIndex: options.itemIndex ?? 0,
    word: options.word ?? 'doc-same',
  }
}

const DOC_A = makeDoc('DOC-A', { origin: '/a/project-index.yaml', aliasIndex: 0 })
const DOC_B = makeDoc('DOC-B', { origin: '/b/project-index.yaml', aliasIndex: 1, word: 'Doc-Same' })
const DOC_C = makeDoc('DOC-C', { origin: '/c/project-index.yaml', aliasIndex: 2 })
const OWN_B: ReadonlySet<string> = new Set(['/b/project-index.yaml'])

// 名前をそろえた値が同じ doc を 1 つの組にし、最初に出た位置に並べる（正常系）
test('test_group_same_name', () => {
  // 準備
  const docA = makeDoc('doc-a', { origin: '/a/project-index.yaml', aliasIndex: 0, word: 'Doc-Same' })
  const termX = makeEntry('term-x')
  const docB = makeDoc('doc-b', { origin: '/b/project-index.yaml', aliasIndex: 1, word: 'doc-same' })
  const hits = [makeHit(docA, 0), makeHit(termX, 10), makeHit(docB, 20)]

  // 実行
  const groups = groupSameName(hits)

  // 検証
  expect(groups.map((group) => group.members.map((hit) => hit.entry.id))).toEqual([['doc-a', 'doc-b'], ['term-x']])
})

// doc 以外の種類は同じ名前でもまとめない（正常系）
test('test_group_same_name_when_not_doc', () => {
  // 準備
  const first = makeEntry('term-a', { origin: '/a/project-index.yaml' })
  const second = makeEntry('term-a', { origin: '/b/project-index.yaml' })

  // 実行
  const groups = groupSameName([makeHit(first, 0), makeHit(second, 10)])

  // 検証
  expect(groups.map((group) => group.members.length)).toEqual([1, 1])
})

// 同じ名前の文書は作業場所の配信元の文書を残し、組の全てのキーを返却する（正常系）
test('test_select_entries_when_same_name_documents', () => {
  // 準備
  const hits = [makeHit(DOC_A, 0), makeHit(DOC_B, 10), makeHit(DOC_C, 20)]

  // 実行
  const selection = selectEntries(hits, new Set(), { limits: LIMITS, ownOrigins: OWN_B })

  // 検証
  expect(selection?.entries.map((entry) => entry.id)).toEqual(['DOC-B'])
  expect(selection?.keys).toEqual([entryKey(DOC_A), entryKey(DOC_B), entryKey(DOC_C)])
})

// 作業場所の配信元の文書が無ければ行の並び、同じ行なら文書の並びで先の文書を残す（正常系）
test('test_select_entries_when_same_name_without_own', () => {
  // 準備
  const reversed = [makeHit(DOC_C, 0), makeHit(DOC_B, 10), makeHit(DOC_A, 20)]
  const later = makeDoc('doc-1', { origin: '/a/project-index.yaml', aliasIndex: 0, itemIndex: 1 })
  const earlier = makeDoc('doc-0', { origin: '/a/project-index.yaml', aliasIndex: 0, itemIndex: 0 })
  const sameAlias = [makeHit(later, 0), makeHit(earlier, 10)]

  // 実行
  const byAlias = selectEntries(reversed, new Set(), { limits: LIMITS, ownOrigins: NO_OWN })
  const byItem = selectEntries(sameAlias, new Set(), { limits: LIMITS, ownOrigins: NO_OWN })

  // 検証
  expect(byAlias?.entries.map((entry) => entry.id)).toEqual(['DOC-A'])
  expect(byItem?.entries.map((entry) => entry.id)).toEqual(['doc-0'])
})

// 組の文書が 1 件でも記録済みなら組全体を飛ばす（正常系）
test('test_select_entries_when_same_name_recorded', () => {
  // 準備
  const hits = [makeHit(DOC_A, 0), makeHit(DOC_B, 10), makeHit(DOC_C, 20)]

  // 実行
  const selection = selectEntries(hits, new Set([entryKey(DOC_C)]), { limits: LIMITS, ownOrigins: OWN_B })

  // 検証
  expect(selection).toBeNull()
})

// 上限で除外した組はどの文書のキーも返却しない（正常系）
test('test_select_entries_when_same_name_over_char_limit', () => {
  // 準備
  const termA = makeEntry('term-a', { description: '短い説明' })
  const longA = makeDoc('doc-long-a', { origin: '/a/project-index.yaml', aliasIndex: 0, description: 'あ'.repeat(500) })
  const longB = makeDoc('doc-long-b', { origin: '/b/project-index.yaml', aliasIndex: 1, description: 'い'.repeat(500) })
  const hits = [makeHit(termA, 0), makeHit(longA, 10), makeHit(longB, 20)]

  // 実行
  const selection = selectEntries(hits, new Set(), { limits: { ...LIMITS, maxChars: 300 }, ownOrigins: NO_OWN })

  // 検証
  expect(selection?.keys).toEqual([entryKey(termA)])
})

// 追加した単語を選んだ順に 1 行に並べる（正常系）
test('test_render_added_line', () => {
  // 準備
  const termA = { ...makeEntry('term-a'), word: 'Term-A' }
  const docX = makeEntry('doc-x', { type: 'doc' })

  // 実行
  const line = renderAddedLine([termA, docX])

  // 検証
  expect(line).toBe('Term-A, doc-x')
})

// 用語のやめた言い方はやめた言い方の値で並べる（正常系）
test('test_render_added_line_when_avoid', () => {
  // 準備
  const oldA = { ...makeEntry('term-a', { type: 'avoid', avoid: '旧エー' }), word: '旧エー' }

  // 実行
  const line = renderAddedLine([oldA])

  // 検証
  expect(line).toBe('旧エー')
})

// 同じ値の単語は最初の 1 つだけを並べる（正常系）
test('test_render_added_line_when_same_word', () => {
  // 準備
  const docA = { ...makeEntry('doc-a', { type: 'doc' }), word: '配信元' }
  const docC = { ...makeEntry('doc-c', { type: 'doc' }), word: '文書' }
  const docB = { ...makeEntry('doc-b', { type: 'doc' }), word: '配信元' }

  // 実行
  const line = renderAddedLine([docA, docC, docB])

  // 検証
  expect(line).toBe('配信元, 文書')
})
