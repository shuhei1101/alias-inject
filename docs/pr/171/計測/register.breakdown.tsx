// 実セッションの計測で、プラグインのコピーの hooks/register.tsx と差し替える入口。
// 最初の prompt.submit は処理が始まってから next(e) を呼ぶまでの時間を測る（NFR-11）。
// tool.call が返るたびに、最初の prompt.submit の入力の本文を単語 20 種類を含む文に置き換えて handlePromptSubmit を呼び、処理が始まってから返るまでの時間を測る（NFR-3）。
// 計測で呼ぶ handlePromptSubmit の next は Claude Code へ渡さずに入力をそのまま返却する。Claude Code へ返す結果は元の処理の結果にする
import type { Register } from 'claude-code'
import { expandFiles } from './lib/loader'
import { handlePromptSubmit, handleSessionCompact, handleSessionEnd, handleToolCall, handleTurnStep } from './handlers'

const WORD_COUNT = 2500
const HIT_KINDS = 20
const PROMPT_CHARS = 500
let seed = 0
let firstSubmit: Parameters<typeof handlePromptSubmit>[1] | undefined

// 単語を HIT_KINDS 種類含み、chars 文字になる本文。呼ぶたびに単語の組を変え、記録済みで追加されない回を作らない
const makeText = (chars: number): string => {
  seed += 1
  const base = seed
  const filler = 'これは計測のための入力で、照合にかからない文字を並べる。'
  let text = ''
  let next = 0
  while (text.length < chars) {
    text += `${filler}Word${String((base * HIT_KINDS + (next % HIT_KINDS)) % WORD_COUNT).padStart(4, '0')} `
    next += 1
  }
  return text.slice(0, chars)
}

export const register: Register = (on) => {
  on('prompt.submit', async ($, e, next) => {
    const startedAt = performance.now()
    let calledAt = 0
    const result = await handlePromptSubmit($, e, async (input) => {
      calledAt = performance.now()
      return next(input)
    })
    if (firstSubmit === undefined) {
      firstSubmit = e
      $.ui.log(`alias-inject-measure prompt.submit first ${(calledAt - startedAt).toFixed(2)}ms`, { to: 'debug' })
    }
    return result
  })
  on('session.compact', handleSessionCompact)
  on('session.end', handleSessionEnd)
  on('tool.call', async ($, e, next) => {
    const result = await handleToolCall($, e, next)
    if (firstSubmit !== undefined) {
      const root = await $.session.root()
      const t0 = performance.now()
      const listed = await expandFiles($, { pattern: `${root}/repo/terms/*.yaml` })
      const t1 = performance.now()
      const s0 = performance.now()
      const raw = await $.fs.list(`${root}/repo/terms`)
      const s1 = performance.now()
      const f0 = performance.now()
      const found = await $.process.run(['find', '-L', `${root}/repo/terms`, '-mindepth', '1', '-maxdepth', '1', '-printf', '%y %T@ %p\\n'], { timeoutMs: 2000 })
      const f1 = performance.now()
      $.ui.log(`alias-inject-measure-detail find ${(f1 - f0).toFixed(2)}ms exit=${found.exitCode} chars=${found.stdout.length} head=${found.stdout.slice(0, 80)}`, { to: 'debug' })
      const d0 = performance.now()
      await $.fs.stat(`${root}/repo/terms`, { resolve: true })
      const d1 = performance.now()
      $.ui.log(`alias-inject-measure-detail expandFiles ${(t1 - t0).toFixed(2)}ms files=${listed.length} list ${(s1 - s0).toFixed(2)}ms entries=${raw.length} dirStat ${(d1 - d0).toFixed(2)}ms`, { to: 'debug' })
      const input = { ...firstSubmit, text: makeText(PROMPT_CHARS), context: [] }
      const startedAt = performance.now()
      const measured = await handlePromptSubmit($, input, async (passed) => ({ text: passed.text, context: passed.context ?? [] }))
      const ms = performance.now() - startedAt
      $.ui.log(`alias-inject-measure prompt.submit warm ${ms.toFixed(2)}ms added=${measured.context?.length ?? 0}`, { to: 'debug' })
    }
    return result
  })
  on('turn.step', handleTurnStep)
}
