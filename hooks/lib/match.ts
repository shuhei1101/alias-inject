// entry.ts が normalize を使用するため、entry.ts からは型のみを import する
import type { Entry } from './entry'

/** 入力に該当した単語と、最初に出た位置 */
export type Hit = {
  entry: Entry
  /** 正規化した入力で、その単語の keys のどれかが最初に出た位置 */
  position: number
  /** その位置で該当した key のうち最も長いものの長さ */
  length: number
  /** 正規化した入力で、その単語の keys のどれかが始まる位置の数（同じ位置は 1 回） */
  count: number
}

/** NFKC・英字の小文字・前後の空白の除去でそろえる */
export const normalize = (text: string): string => {
  return text.normalize('NFKC').toLowerCase().trim()
}

// 照合の構造のノード。そのノードを最後の文字に持つ key と、key を持つ単語の位置を持つ
type MatcherNode = {
  /** 次の文字（UTF-16 のコード単位）ごとの子のノードの番号 */
  next: Map<number, number>
  /** このノードの文字列の最も長い真の接尾辞にあたるノードの番号。根は 0 */
  fail: number
  /** `fail` をたどって最初に `keys` を持つノードの番号。無ければ -1 */
  outputLink: number
  /** このノードを最後の文字に持つ key と、その key を持つ単語の `entries` の中の位置 */
  keys: { key: string; entries: number[] }[]
}

// 単語の一覧の keys から作った文字の木と失敗の遷移（Aho-Corasick）
type Matcher = { nodes: MatcherNode[] }

const ROOT = 0
const NO_OUTPUT = -1

const newNode = (): MatcherNode => ({
  next: new Map(),
  fail: ROOT,
  outputLink: NO_OUTPUT,
  keys: [],
})

// ノードの番号は作った順に振るため、範囲外を指さない
const nodeAt = (nodes: MatcherNode[], index: number): MatcherNode => {
  const node = nodes[index]
  if (node === undefined) throw new Error(`照合の構造にノード ${index} がありません`)
  return node
}

// key を文字の木に追加し、最後の文字のノードに単語の位置を登録する
const addKey = (nodes: MatcherNode[], key: string, entryIndex: number): void => {
  let current = ROOT
  for (let index = 0; index < key.length; index += 1) {
    const code = key.charCodeAt(index)
    const node = nodeAt(nodes, current)
    let child = node.next.get(code)
    if (child === undefined) {
      child = nodes.length
      nodes.push(newNode())
      node.next.set(code, child)
    }
    current = child
  }
  const keys = nodeAt(nodes, current).keys
  const output = keys.find((item) => item.key === key)
  if (output === undefined) keys.push({ key, entries: [entryIndex] })
  else output.entries.push(entryIndex)
}

// 遷移の先のノードを求める。子が無ければ fail をたどり、根まで無ければ根
const transition = (nodes: MatcherNode[], from: number, code: number): number => {
  let current = from
  while (current !== ROOT && !nodeAt(nodes, current).next.has(code)) current = nodeAt(nodes, current).fail
  return nodeAt(nodes, current).next.get(code) ?? ROOT
}

// 親のノードから code で進んだ子の fail と outputLink を求める
const linkChild = (nodes: MatcherNode[], parent: number, code: number, child: number): void => {
  const childNode = nodeAt(nodes, child)
  if (parent !== ROOT) childNode.fail = transition(nodes, nodeAt(nodes, parent).fail, code)
  const failNode = nodeAt(nodes, childNode.fail)
  childNode.outputLink = failNode.keys.length > 0 ? childNode.fail : failNode.outputLink
}

// 単語の一覧の keys から、入力を 1 回の走査で照合する構造を作る
const buildMatcher = (entries: Entry[]): Matcher => {
  const nodes = [newNode()]
  for (const [entryIndex, entry] of entries.entries()) {
    for (const key of entry.keys) {
      if (key !== '') addKey(nodes, key, entryIndex)
    }
  }

  // 根から幅優先で fail と outputLink を求める。根の子の fail は根
  const queue = [...nodeAt(nodes, ROOT).next.values()]
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head] ?? ROOT
    for (const [code, child] of nodeAt(nodes, current).next) {
      linkChild(nodes, current, code, child)
      queue.push(child)
    }
  }
  return { nodes }
}

// 単語の一覧の配列ごとの照合の構造。配列は読み込んだ後に変えないため、同じ配列なら同じ構造を返却する
const matchers = new WeakMap<Entry[], Matcher>()

const matcherOf = (entries: Entry[]): Matcher => {
  const cached = matchers.get(entries)
  if (cached !== undefined) return cached
  const built = buildMatcher(entries)
  matchers.set(entries, built)
  return built
}

// 単語ごとの、最初の位置・その位置で最も長い key の長さ・始まる位置
type Found = { position: number; length: number; positions: Set<number> }

// 始まる位置を単語の記録に追加する
const record = (found: Map<number, Found>, entryIndex: number, start: number, length: number): void => {
  const hit = found.get(entryIndex)
  if (hit === undefined) {
    found.set(entryIndex, {
      position: start,
      length,
      positions: new Set([start]),
    })
    return
  }
  hit.positions.add(start)
  if (start < hit.position || (start === hit.position && length > hit.length)) {
    hit.position = start
    hit.length = length
  }
}

// ノードとその outputLink をたどった先の key を、index で終わる出現として記録する
const recordOutputs = (
  nodes: MatcherNode[],
  current: number,
  index: number,
  excluded: Set<string>,
  found: Map<number, Found>,
): void => {
  const node = nodeAt(nodes, current)
  for (
    let output = node.keys.length > 0 ? current : node.outputLink;
    output !== NO_OUTPUT;
    output = nodeAt(nodes, output).outputLink
  ) {
    for (const { key, entries: owners } of nodeAt(nodes, output).keys) {
      if (excluded.has(key)) continue
      for (const owner of owners) record(found, owner, index - key.length + 1, key.length)
    }
  }
}

/** 入力に含まれる単語を、最初に出た位置の順に返却する */
export const findHits = (text: string, entries: Entry[], exclude: string[]): Hit[] => {
  const normalizedText = normalize(text)
  const excluded = new Set(exclude.map(normalize))
  const { nodes } = matcherOf(entries)

  const found = new Map<number, Found>()
  let current = ROOT
  for (let index = 0; index < normalizedText.length; index += 1) {
    current = transition(nodes, current, normalizedText.charCodeAt(index))
    recordOutputs(nodes, current, index, excluded, found)
  }

  const hits: Hit[] = []
  for (const [entryIndex, hit] of found) {
    const entry = entries[entryIndex]
    if (entry !== undefined)
      hits.push({
        entry,
        position: hit.position,
        length: hit.length,
        count: hit.positions.size,
      })
  }

  // 位置の昇順、同じ位置なら長い単語が先、それも同じなら aliasIndex・itemIndex の順
  return hits.sort(
    (a, b) =>
      a.position - b.position ||
      b.length - a.length ||
      a.entry.aliasIndex - b.entry.aliasIndex ||
      a.entry.itemIndex - b.entry.itemIndex,
  )
}

/** 該当した単語を、出た位置の数の降順に並べた複製を返却する */
export const sortByCount = (hits: Hit[]): Hit[] => {
  // 数が同じなら、位置の昇順・長い単語が先・aliasIndex・itemIndex の順
  return [...hits].sort(
    (a, b) =>
      b.count - a.count ||
      a.position - b.position ||
      b.length - a.length ||
      a.entry.aliasIndex - b.entry.aliasIndex ||
      a.entry.itemIndex - b.entry.itemIndex,
  )
}
