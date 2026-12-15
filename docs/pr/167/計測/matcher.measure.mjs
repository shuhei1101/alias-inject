// 照合の構造（Aho-Corasick）の試作で、構造を作る時間と照合の時間を、今の indexOf の方式と同じ条件で測る。
// 条件: 単語 2,500 個（keys は name と aliases の 2 つ）、本文 100,000 文字 / 20,000 文字 / 入力の送信の短い文で、単語を 20 種類含む
// 使い方: node matcher.measure.mjs {回数（既定 20）}
const WORD_COUNT = 2500
const HIT_KINDS = 20
const runs = Number(process.argv[2] ?? 20)

const normalize = (text) => text.normalize('NFKC').toLowerCase().trim()
const entries = Array.from({ length: WORD_COUNT }, (_, index) => {
  const n = String(index).padStart(4, '0')
  return { id: `word-${n}`, keys: [normalize(`Word${n}`), normalize(`別名${index}`)] }
})

let seed = 0
const makeText = (chars) => {
  const base = seed
  seed += 1
  const filler = 'これは計測のための本文で、照合にかからない文字を並べる。'
  let text = ''
  let next = 0
  while (text.length < chars) {
    text += `${filler}Word${String((base * HIT_KINDS + (next % HIT_KINDS)) % WORD_COUNT).padStart(4, '0')} `
    next += 1
  }
  return text.slice(0, chars)
}

// 今の方式（単語ごとの indexOf）
const findByIndexOf = (text) => {
  const normalized = normalize(text)
  const hits = []
  for (const entry of entries) {
    const positions = new Set()
    let first = -1
    for (const key of entry.keys) {
      for (let p = normalized.indexOf(key); p >= 0; p = normalized.indexOf(key, p + 1)) {
        positions.add(p)
        if (first < 0 || p < first) first = p
      }
    }
    if (first >= 0) hits.push({ id: entry.id, position: first, count: positions.size })
  }
  return hits
}

// 照合の構造の作成
const buildMatcher = (list) => {
  const nodes = [{ next: new Map(), fail: 0, outputLink: -1, keys: [] }]
  for (const [entryIndex, entry] of list.entries()) {
    for (const key of entry.keys) {
      if (key === '') continue
      let node = 0
      for (let i = 0; i < key.length; i += 1) {
        const code = key.charCodeAt(i)
        let child = nodes[node].next.get(code)
        if (child === undefined) {
          child = nodes.length
          nodes.push({ next: new Map(), fail: 0, outputLink: -1, keys: [] })
          nodes[node].next.set(code, child)
        }
        node = child
      }
      const output = nodes[node].keys.find((item) => item.key === key)
      if (output === undefined) nodes[node].keys.push({ key, entries: [entryIndex] })
      else output.entries.push(entryIndex)
    }
  }
  const queue = [...nodes[0].next.values()]
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head]
    for (const [code, child] of nodes[current].next) {
      let fail = nodes[current].fail
      while (fail !== 0 && !nodes[fail].next.has(code)) fail = nodes[fail].fail
      const target = current === 0 ? undefined : nodes[fail].next.get(code)
      nodes[child].fail = target ?? 0
      const failNode = nodes[nodes[child].fail]
      nodes[child].outputLink = failNode.keys.length > 0 ? nodes[child].fail : failNode.outputLink
      queue.push(child)
    }
  }
  return { nodes }
}

// 照合の構造で入力を 1 回走査する
const findByMatcher = (text, matcher) => {
  const normalized = normalize(text)
  const { nodes } = matcher
  const found = new Map()
  let node = 0
  for (let i = 0; i < normalized.length; i += 1) {
    const code = normalized.charCodeAt(i)
    while (node !== 0 && !nodes[node].next.has(code)) node = nodes[node].fail
    node = nodes[node].next.get(code) ?? 0
    for (let out = nodes[node].keys.length > 0 ? node : nodes[node].outputLink; out >= 0; out = nodes[out].outputLink) {
      for (const { key, entries: owners } of nodes[out].keys) {
        const start = i - key.length + 1
        for (const owner of owners) {
          let hit = found.get(owner)
          if (hit === undefined) {
            hit = { position: start, positions: new Set() }
            found.set(owner, hit)
          }
          hit.positions.add(start)
          if (start < hit.position) hit.position = start
        }
      }
    }
  }
  return [...found].map(([owner, hit]) => ({ id: entries[owner].id, position: hit.position, count: hit.positions.size }))
}

const summarize = (label, values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)]
  console.log(`${label} n=${sorted.length} p50=${at(0.5).toFixed(2)}ms max=${sorted.at(-1).toFixed(2)}ms`)
}

const time = (fn) => {
  const start = performance.now()
  const result = fn()
  return { ms: performance.now() - start, result }
}

const sortKey = (hits) => JSON.stringify([...hits].sort((a, b) => a.id.localeCompare(b.id)))
const builds = []
const scans = { 100000: [], 20000: [], short: [] }
const olds = { 100000: [], 20000: [], short: [] }
for (let run = 0; run < runs; run += 1) {
  // 入力の送信ごとに新規の配列になるため、毎回作り直す
  const built = time(() => buildMatcher([...entries]))
  builds.push(built.ms)
  const texts = [['100000', makeText(100_000)], ['20000', makeText(20_000)], ['short', `Word${String(run).padStart(4, '0')} の使い方を教えて`]]
  for (const [label, text] of texts) {
    const scanned = time(() => findByMatcher(text, built.result))
    const old = time(() => findByIndexOf(text))
    if (sortKey(scanned.result) !== sortKey(old.result)) throw new Error(`結果が一致しません（${label}）`)
    scans[label].push(scanned.ms)
    olds[label].push(old.ms)
  }
}
console.log(`node ${process.version}、単語 ${WORD_COUNT} 個（keys 2 つ）、${runs} 回。照合の結果は全ての回で今の方式と一致した`)
summarize('buildMatcher', builds)
for (const label of ['100000', '20000', 'short']) {
  summarize(`照合の構造の走査（${label}）`, scans[label])
  summarize(`今の indexOf（${label}）`, olds[label])
}
