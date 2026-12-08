import { expect, test } from 'claude-code/testing'
import type { ToolCallInput } from 'claude-code'
import type { Entry } from '../../../../hooks/lib/entry'
import type { Hit } from '../../../../hooks/lib/match'
import { collectArgumentStrings, documentPathOf, excludeReadingDocuments, joinArgumentText } from '../../../../hooks/lib/tool'

const HOME = '/home/u'
const SEARCH_DOCS = 'mcp__plugin_project-index_project-index__search_docs'

// テスト用の単語。上書きしたいキーだけ指定する
const makeEntry = (id: string, overrides: Partial<Entry> = {}): Entry => {
  return {
    aliasIndex: 0,
    itemIndex: 0,
    origin: '/repo/knowledge/project-index.yaml',
    aliasId: 'terms',
    type: 'term',
    id,
    word: id,
    keys: [id],
    fields: [],
    path: `/repo/knowledge/terms/${id}.yaml`,
    bodyFile: undefined,
    condition: undefined,
    avoid: undefined,
    ...overrides,
  }
}

// 照合の結果の構造にする
const makeHit = (entry: Entry): Hit => {
  return { entry, position: 0, length: entry.word.length, count: 1 }
}

// 入れ子のオブジェクトと並びの文字列を集め、予約したキーは集めない（正常系）
test('test_collect_argument_strings', () => {
  // 準備
  const e: ToolCallInput = {
    tool: SEARCH_DOCS,
    tool_use_id: 't1',
    agentId: 'agent-1',
    source: 'knowledge',
    filter: { and: [{ field: 'id', op: 'eq', values: ['term-a'] }] },
    limit: 5,
  }

  // 実行
  const strings = collectArgumentStrings(e)

  // 検証
  expect([...strings].sort()).toEqual(['eq', 'id', 'knowledge', 'term-a'])
})

// body_file の無い単語は YAML のパス、ある単語は単語を取り出した YAML のフォルダから解決したパスにする（正常系）
test('test_document_path_of', () => {
  // 準備
  const yamlEntry = makeEntry('term-a')
  const bodyFileEntry = makeEntry('hooks', { path: '/repo/knowledge/hooks/files.yaml', bodyFile: 'hooks.json' })

  // 実行
  const yamlPath = documentPathOf(yamlEntry, { home: HOME })
  const bodyFilePath = documentPathOf(bodyFileEntry, { home: HOME })

  // 検証
  expect(yamlPath).toBe('/repo/knowledge/terms/term-a.yaml')
  expect(bodyFilePath).toBe('/repo/knowledge/hooks/hooks.json')
})

// Read は文書のパスが file_path と一致する単語を除外する（正常系）
test('test_exclude_reading_documents_when_read', () => {
  // 準備
  const hits = [makeHit(makeEntry('term-a')), makeHit(makeEntry('term-b'))]
  const e: ToolCallInput = { tool: 'Read', tool_use_id: 't1', file_path: '/repo/knowledge/terms/term-a.yaml' }

  // 実行
  const remaining = excludeReadingDocuments(hits, { e, home: HOME })

  // 検証
  expect(remaining.map((hit) => hit.entry.id)).toEqual(['term-b'])
})

// MCP のツールは引数の文字列に ID がある単語を除外する（正常系）
test('test_exclude_reading_documents_when_mcp', () => {
  // 準備
  const hits = [makeHit(makeEntry('term-a')), makeHit(makeEntry('term-b'))]
  const e: ToolCallInput = { tool: SEARCH_DOCS, tool_use_id: 't1', filter: { field: 'id', op: 'eq', values: ['term-a'] } }

  // 実行
  const remaining = excludeReadingDocuments(hits, { e, home: HOME })

  // 検証
  expect(remaining.map((hit) => hit.entry.id)).toEqual(['term-b'])
})

// Read と MCP 以外のツールは除外しない（正常系）
test('test_exclude_reading_documents_when_other_tool', () => {
  // 準備
  const hits = [makeHit(makeEntry('term-a')), makeHit(makeEntry('term-b'))]
  const e: ToolCallInput = { tool: 'Bash', tool_use_id: 't1', command: 'cat /repo/knowledge/terms/term-a.yaml' }

  // 実行
  const remaining = excludeReadingDocuments(hits, { e, home: HOME })

  // 検証
  expect(remaining.map((hit) => hit.entry.id)).toEqual(['term-a', 'term-b'])
})

// Write・Edit も文書のパスが file_path と一致する単語を除外する（正常系）
test('test_exclude_reading_documents_when_write', () => {
  // 準備
  const hits = [makeHit(makeEntry('term-a')), makeHit(makeEntry('term-b'))]

  const filePath = '/repo/knowledge/terms/term-a.yaml'
  const inputs: ToolCallInput[] = [
    { tool: 'Write', tool_use_id: 't1', file_path: filePath, content: '' },
    { tool: 'Edit', tool_use_id: 't1', file_path: filePath, old_string: 'a', new_string: 'b' },
  ]

  for (const e of inputs) {

    // 実行
    const remaining = excludeReadingDocuments(hits, { e, home: HOME })

    // 検証
    expect(remaining.map((hit) => hit.entry.id)).toEqual(['term-b'])
  }
})

// 入れ子の文字列を引数の順に改行でつなぎ、予約したキーは含めない（正常系）
test('test_join_argument_text', () => {
  // 準備
  const e: ToolCallInput = {
    tool: 'mcp__x__write',
    tool_use_id: 't1',
    file_path: '/work/note.md',
    content: 'term-a の説明',
    meta: { tags: ['x', 'x'] },
    count: 2,
  }

  // 実行
  const text = joinArgumentText(e)

  // 検証
  expect(text).toBe('/work/note.md\nterm-a の説明\nx\nx')
})

// 文字列の引数が無ければ空の文字列（正常系）
test('test_join_argument_text_when_no_strings', () => {
  // 準備
  const e: ToolCallInput = { tool: 'mcp__x__count', tool_use_id: 't1', timeout: 1000 }

  // 実行
  const text = joinArgumentText(e)

  // 検証
  expect(text).toBe('')
})
