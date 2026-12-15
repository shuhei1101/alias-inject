import { expect, test } from 'claude-code/testing'
import { findHits, normalize, sortByCount } from '../../../../hooks/lib/match'
import type { Entry } from '../../../../hooks/lib/entry'

// テスト用の単語。照合に使用する `keys` は正規化済みで指定する
const makeEntry = (id: string, word: string, keys: string[], itemIndex = 0): Entry => {
  return {
    aliasIndex: 0,
    itemIndex,
    origin: '/a/project-index.yaml',
    aliasId: 'terms',
    type: 'term',
    id,
    word,
    keys,
    fields: [],
    path: `/a/terms/${id}.yaml`,
    bodyFile: undefined,
    condition: undefined,
    avoid: undefined,
  }
}

// 全角・大文字・前後の空白をそろえる（正常系）
test('test_normalize', () => {
  // 実行
  const fullWidth = normalize('　Ｔｅｒｍ－Ａ ')
  const halfWidthKana = normalize('ﾊﾟﾝ')

  // 検証
  expect(fullWidth).toBe('term-a')
  expect(halfWidthKana).toBe('パン')
})

// 入力に先に出た単語から並べる（正常系）
test('test_find_hits', () => {
  // 準備
  const termA = makeEntry('term-a', 'Term-A', ['term-a', '用語エー'])
  const termB = makeEntry('term-b', 'Term-B', ['term-b'], 1)

  // 実行
  const hits = findHits('term-b と 用語エー の違い', [termA, termB], [])

  // 検証
  expect(hits.map((hit) => hit.entry.id)).toEqual(['term-b', 'term-a'])
})

// 同じ位置なら長い単語が先になる（正常系）
test('test_find_hits_when_same_position', () => {
  // 準備
  const short = makeEntry('review', 'レビュー', ['レビュー'])
  const long = makeEntry('review-thread', 'レビュースレッド', ['レビュースレッド'], 1)

  // 実行
  const hits = findHits('レビュースレッドの扱い', [short, long], [])

  // 検証
  expect(hits.map((hit) => hit.entry.id)).toEqual(['review-thread', 'review'])
})

// exclude の単語は照合しない（正常系）
test('test_find_hits_when_excluded', () => {
  // 準備
  const termA = makeEntry('term-a', 'Term-A', ['term-a', '用語エー'])
  const text = 'term-a と用語エー'

  // 実行
  const hits = findHits(text, [termA], ['ＴＥＲＭ－Ａ'])

  // 検証
  expect(hits.length).toBe(1)
  expect(hits[0]?.position).toBe(text.indexOf('用語エー'))
  expect(hits[0]?.count).toBe(1)
})

// keys のどれかが始まる位置の数を数える（正常系）
test('test_find_hits_when_counted', () => {
  // 準備
  const termA = makeEntry('term-a', 'Term-A', ['term-a', '用語エー'])
  const review = makeEntry('review', 'レビュー', ['レビュー', 'レビュースレッド'])

  // 実行
  const termHits = findHits('term-a と用語エーと term-a', [termA], [])
  // レビューとレビュースレッドは同じ位置から始まるため 1 回と数える
  const reviewHits = findHits('レビュースレッド', [review], [])

  // 検証
  expect(termHits[0]?.count).toBe(3)
  expect(reviewHits[0]?.count).toBe(1)
})

// ヒットする単語が無ければ空を返却する（正常系）
test('test_find_hits_when_no_match', () => {
  // 準備
  const termA = makeEntry('term-a', 'Term-A', ['term-a', '用語エー'])

  // 実行
  const hits = findHits('こんにちは', [termA], [])

  // 検証
  expect(hits).toEqual([])
})

// 重なって出る key と、別の key の中に出る key も数える（正常系）
test('test_find_hits_when_overlapping', () => {
  // 準備
  const aa = makeEntry('aa', 'ああ', ['ああ'])
  const reviewThread = makeEntry('review-thread', 'レビュースレッド', ['レビュースレッド'])
  const thread = makeEntry('thread', 'スレッド', ['スレッド'], 1)

  // 実行
  const aaHits = findHits('あああ', [aa], [])
  const threadHits = findHits('レビュースレッド', [reviewThread, thread], [])

  // 検証
  expect(aaHits.map((hit) => [hit.position, hit.count])).toEqual([[0, 2]])
  expect(threadHits.map((hit) => [hit.entry.id, hit.position])).toEqual([
    ['review-thread', 0],
    ['thread', 4],
  ])
})

// 同じ単語の一覧の配列では同じ結果を返却し、別の配列では新規の単語も照合する（正常系）
test('test_find_hits_when_entries_replaced', () => {
  // 準備
  const termA = makeEntry('term-a', 'Term-A', ['term-a'])
  const termB = makeEntry('term-b', 'Term-B', ['term-b'], 1)
  const termC = makeEntry('term-c', 'Term-C', ['term-c'], 2)
  const entries = [termA, termB]
  const text = 'term-a と term-c'

  // 実行
  const first = findHits(text, entries, [])
  const second = findHits(text, entries, [])
  const replaced = findHits(text, [termA, termB, termC], [])

  // 検証
  expect(first.map((hit) => hit.entry.id)).toEqual(['term-a'])
  expect(second.map((hit) => hit.entry.id)).toEqual(['term-a'])
  expect(replaced.map((hit) => hit.entry.id)).toEqual(['term-a', 'term-c'])
})

// 出た回数の多い単語が先、同じ回数なら先に出た単語が先になる（正常系）
test('test_sort_by_count', () => {
  // 準備
  const termA = makeEntry('term-a', 'Term-A', ['term-a'])
  const termB = makeEntry('term-b', 'Term-B', ['term-b'], 1)
  const termC = makeEntry('term-c', 'Term-C', ['term-c'], 2)
  const hits = findHits('term-a、term-b、term-b、term-c', [termA, termB, termC], [])

  // 実行
  const sorted = sortByCount(hits)

  // 検証
  expect(sorted.map((hit) => hit.entry.id)).toEqual(['term-b', 'term-a', 'term-c'])
})
