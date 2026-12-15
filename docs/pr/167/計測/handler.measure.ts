// handleToolCall・handleTurnStep を、メモリ上の $（createFakeEngine）で直接呼んで測る（エンジンが fs などの応答に使う時間を除いた、フックの処理そのものの時間）。
// あわせて、照合（findHits）だけを同じ単語と本文で呼んで測り、ハンドラの全体との差を出す
import { describe, expect, test } from 'claude-code/testing'
import { createFakeEngine } from '../unit/hooks/support/engine'
import { CONFIG_PATH, DEV_DOCS_PATH, SETTINGS, TERMS_DIR, makeConfig, makeDevDocs, termYaml } from '../integration/hooks/support/fixtures'
import { MemoryFs } from '../unit/hooks/support/memory-fs'
import { handleToolCall, handleTurnStep } from '../../hooks/handlers'
import type { Entry } from '../../hooks/lib/entry'
import { findHits, normalize } from '../../hooks/lib/match'

const WORD_COUNT = 2500
const HIT_KINDS = 20
const RUNS = 11

const makeLargeFs = (): MemoryFs => {
  const fs = new MemoryFs({ [CONFIG_PATH]: makeConfig(), [DEV_DOCS_PATH]: makeDevDocs() })
  for (let index = 0; index < WORD_COUNT; index += 1) {
    const n = String(index).padStart(4, '0')
    fs.write(`${TERMS_DIR}/word-${n}.yaml`, termYaml({ id: `word-${n}`, name: `Word${n}`, aliases: [`別名${index}`] }))
  }
  return fs
}

const makeText = (chars: number, seed: number): string => {
  const filler = 'これは計測のための本文で、照合にかからない文字を並べる。'
  let text = ''
  let next = 0
  while (text.length < chars) {
    text += `${filler}Word${String((seed * HIT_KINDS + (next % HIT_KINDS)) % WORD_COUNT).padStart(4, '0')} `
    next += 1
  }
  return text.slice(0, chars)
}

const line = (label: string, times: number[]): string => {
  const [cold = Number.NaN, ...warm] = times
  const sorted = [...warm].sort((a, b) => a - b)
  const p50 = sorted[Math.ceil(sorted.length / 2) - 1] ?? Number.NaN
  return `${label}: 1 回目 ${cold.toFixed(2)}ms / 2 回目以降 ${warm.length} 回 p50 ${p50.toFixed(2)}ms・最大 ${(sorted.at(-1) ?? Number.NaN).toFixed(2)}ms / 全て ${times.map((t) => t.toFixed(1)).join(' ')}`
}

describe('フックの処理そのものの時間', () => {
  test('handler_tool_call', async () => {
    const fs = makeLargeFs()
    const times: number[] = []
    for (let run = 0; run < RUNS; run += 1) {
      const { $ } = createFakeEngine({ fs, settings: SETTINGS, sessionId: `s${run}` })
      const text = makeText(100_000, run)
      let returnedAt = 0
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
      await handleToolCall($, { tool: 'Read', tool_use_id: 't', file_path: '/repo/sample/note.md' } as never, async () => {
        returnedAt = performance.now()
        return { result: 'r', text }
      })
      times.push(performance.now() - returnedAt)
    }
    console.log(line('handleToolCall（本文 100,000 文字）', times))
    expect(times.length).toBe(RUNS)
  })

  test('handler_turn_step', async () => {
    const fs = makeLargeFs()
    const times: number[] = []
    for (let run = 0; run < RUNS; run += 1) {
      const { $ } = createFakeEngine({ fs, settings: SETTINGS, sessionId: `s${run}` })
      // $.session.append はメモリ上の $ に無いため、追加は失敗として扱われ debug log に出る。照合と記録までの時間を測る
      const answer = makeText(20_000, run)
      let returnedAt = 0
      async function* next() {
        returnedAt = performance.now()
        return { turnId: 't', index: 0, answer, toolUses: [], stopReason: 'end_turn' as const, usage: null }
      }
      // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
      const stream = handleTurnStep($, { turnId: 't', index: 0, model: 'haiku', messageCount: 1 } as never, next as never)
      let current = await stream.next()
      while (current.done !== true) current = await stream.next()
      times.push(performance.now() - returnedAt)
    }
    console.log(line('handleTurnStep（応答の文 20,000 文字）', times))
    expect(times.length).toBe(RUNS)
  })

  // 照合だけ: 単語 2,500 個（name と aliases の 2 つの key）を本文から探す
  test('find_hits', () => {
    const entries: Entry[] = Array.from({ length: WORD_COUNT }, (_, index) => {
      const n = String(index).padStart(4, '0')
      return {
        aliasIndex: 0, itemIndex: index, origin: DEV_DOCS_PATH, aliasId: 'terms', type: 'term', id: `word-${n}`, word: `Word${n}`,
        keys: [normalize(`Word${n}`), normalize(`別名${index}`)], fields: [], path: `${TERMS_DIR}/word-${n}.yaml`,
        bodyFile: undefined, condition: undefined, avoid: undefined,
      }
    })
    for (const [label, chars] of [['findHits（本文 100,000 文字）', 100_000], ['findHits（応答の文 20,000 文字）', 20_000]] as const) {
      const times: number[] = []
      for (let run = 0; run < RUNS; run += 1) {
        const text = makeText(chars, run)
        const started = performance.now()
        const hits = findHits(text, entries, [])
        times.push(performance.now() - started)
        expect(hits.length).toBe(HIT_KINDS)
      }
      console.log(line(label, times))
    }
  })
})
