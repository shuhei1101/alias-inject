// 実セッションの計測で、プラグインのコピーの hooks/register.tsx と差し替える入口。
// ツールの結果の本文と応答の文を measurement の条件の文に置き換えて処理に指定し、
// ツールの呼び出しだけの要求（応答の文が空）でも応答の文を置き換える。next(e) が返って（読み切って）からフックが返るまでの時間を debug log に出す。Claude Code へ返す結果は元の結果にする
import type { Register } from 'claude-code'
import { handlePromptSubmit, handleSessionCompact, handleSessionEnd, handleToolCall, handleTurnStep } from './handlers'

const WORD_COUNT = 2500
const HIT_KINDS = 20
let seed = 0

// 単語を HIT_KINDS 種類含み、chars 文字になる本文。呼ぶたびに単語の組を変え、記録済みで追加されない回を作らない
const makeText = (chars: number): string => {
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

export const register: Register = (on) => {
  on('prompt.submit', handlePromptSubmit)
  on('session.compact', handleSessionCompact)
  on('session.end', handleSessionEnd)
  on('tool.call', async ($, e, next) => {
    let returnedAt = 0
    let original: Awaited<ReturnType<typeof next>> | undefined
    const result = await handleToolCall($, e, async (input) => {
      original = await next(input)
      const replaced = original.deny !== undefined || original.isError ? original : { ...original, text: makeText(100_000) }
      returnedAt = performance.now()
      return replaced
    })
    const ms = performance.now() - returnedAt
    const added = (result.context?.length ?? 0) - (original?.context?.length ?? 0)
    $.ui.log(`alias-inject-measure tool.call ${ms.toFixed(2)}ms added=${added}`, { to: 'debug' })
    return original === undefined ? result : { ...original, ...(result.context === undefined ? {} : { context: result.context }) }
  })
  on('turn.step', async function* ($, e, next) {
    let returnedAt = 0
    let replacedAnswer = false
    const result = yield* handleTurnStep($, e, async function* (input) {
      const original = yield* next(input)
      returnedAt = performance.now()
      replacedAnswer = true
      return { ...original, answer: makeText(20_000) }
    })
    const ms = performance.now() - returnedAt
    $.ui.log(`alias-inject-measure turn.step ${ms.toFixed(2)}ms replaced=${replacedAnswer}`, { to: 'debug' })
    return result
  })
}
