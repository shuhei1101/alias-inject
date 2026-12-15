// NFR-9・NFR-10 の待ち時間を、テストの道具が hooks モジュールを読み込んだ環境で測る。run.sh がコピーの tests/measure/ へ配置して `claude plugin test` で実行する
import { describe, expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import { callTool, installWorld, processAnswer } from '../unit/hooks/support/engine'
import { CONFIG_PATH, DEV_DOCS_PATH, SETTINGS, TERMS_DIR, makeConfig, makeDevDocs, termYaml } from '../integration/hooks/support/fixtures'
import { MemoryFs } from '../unit/hooks/support/memory-fs'

// 用語の YAML の単語の数
const WORD_COUNT = 2500
// 本文・応答の文に含める単語の種類
const HIT_KINDS = 20
// ツールの結果の本文の文字数
const TOOL_TEXT_CHARS = 100_000
// 応答の文の文字数
const ANSWER_CHARS = 20_000
// 1 回目（読み込みを含む）の後に流す回数
const WARM_RUNS = 20

// 単語 2,500 個の用語の YAML（1 単語 1 ファイル）を持つファイル表
const makeLargeFs = (): MemoryFs => {
  const fs = new MemoryFs({ [CONFIG_PATH]: makeConfig(), [DEV_DOCS_PATH]: makeDevDocs() })
  for (let index = 0; index < WORD_COUNT; index += 1) {
    const id = `word-${String(index).padStart(4, '0')}`
    fs.write(`${TERMS_DIR}/${id}.yaml`, termYaml({ id, name: `Word${String(index).padStart(4, '0')}`, aliases: [`別名${index}`] }))
  }
  return fs
}

// 単語を `HIT_KINDS` 種類含み、`chars` 文字になる本文。`seed` で単語の組を変え、記録済みで追加されない回を作らない
const makeText = (chars: number, seed: number): string => {
  const words = Array.from({ length: HIT_KINDS }, (_, kind) => `Word${String((seed * HIT_KINDS + kind) % WORD_COUNT).padStart(4, '0')}`)
  const filler = 'これは計測のための本文で、照合にかからない文字を並べる。'
  let text = ''
  let next = 0
  while (text.length < chars) {
    text += `${filler}${words[next % words.length]} `
    next += 1
  }
  return text.slice(0, chars)
}

// 昇順に並べた値の p 分位
const percentile = (sorted: number[], p: number): number => {
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? Number.NaN
}

// 計測の結果の 1 行
const summary = (label: string, cold: number, warm: number[]): string => {
  const sorted = [...warm].sort((a, b) => a - b)
  return `${label}: 1 回目 ${cold.toFixed(2)}ms / 2 回目以降 ${warm.length} 回 p50 ${percentile(sorted, 50).toFixed(2)}ms・p99 ${percentile(sorted, 99).toFixed(2)}ms・最大 ${(sorted.at(-1) ?? Number.NaN).toFixed(2)}ms`
}

// 1 回ごとに別のセッションで実行し、記録済みの単語で追加が減らないようにする
const sessionOf = (run: number): string => `measure-${run}`

describe('NFR-9・NFR-10 の待ち時間', () => {
  // NFR-9: tool.call で next(e) が返ってからフックが返るまで
  test('measure_tool_call', async ($: Engine, on) => {
    const world = installWorld(on, { fs: makeLargeFs(), settings: SETTINGS })
    let text = ''
    let returnedAt = 0
    on('tool.call', () => {
      returnedAt = performance.now()
      return { result: 'r', text }
    })
    on('process.run', () => processAnswer(''))
    const times: number[] = []
    for (let run = 0; run <= WARM_RUNS; run += 1) {
      world.sessionId = sessionOf(run)
      text = makeText(TOOL_TEXT_CHARS, run)
      const result = await callTool($)
      times.push(performance.now() - returnedAt)
      expect(result.context?.length).toBe(1)
    }
    const [cold = Number.NaN, ...warm] = times
    console.log(summary('tool.call', cold, warm))
    // 1 回目は設定と YAML の読み込みを含む。実際のセッションでは最初の prompt.submit が読み込むため、2 回目以降の最大で比べる
    expect(Math.max(...warm)).toBeLessThanOrEqual(200)
  })

  // NFR-10: turn.step で next(e) を読み切ってからフックが返るまで
  test('measure_turn_step', async ($: Engine, on) => {
    const world = installWorld(on, { fs: makeLargeFs(), settings: SETTINGS })
    const session = mock.session(on)
    let answer = ''
    let returnedAt = 0
    on('turn.step', async function* (_, e) {
      yield { kind: 'text' as const, index: 0, text: '応答' }
      returnedAt = performance.now()
      return { turnId: e.turnId, index: e.index, answer, toolUses: [], stopReason: 'end_turn' as const, usage: null }
    })
    const times: number[] = []
    for (let run = 0; run <= WARM_RUNS; run += 1) {
      world.sessionId = sessionOf(run)
      answer = makeText(ANSWER_CHARS, run)
      const stream = $.turn.step({ turnId: `turn-${run}`, index: 0, model: 'haiku', messageCount: 1 })
      let current = await stream.next()
      while (current.done !== true) current = await stream.next()
      times.push(performance.now() - returnedAt)
    }
    expect(session.appended().length).toBe(WARM_RUNS + 1)
    const [cold = Number.NaN, ...warm] = times
    console.log(summary('turn.step', cold, warm))
    expect(Math.max(...warm)).toBeLessThanOrEqual(200)
  })
})
