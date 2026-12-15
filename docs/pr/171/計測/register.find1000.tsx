// find の 1000 回の計測（使い捨て）。expandPatterns の設計の argv で、単語 2,500 個のフォルダと、利用者の端末の設定の起点のフォルダを測る
import type { Register } from 'claude-code'
import { handlePromptSubmit, handleSessionCompact, handleSessionEnd, handleToolCall, handleTurnStep } from './handlers'

let done = false
const percentile = (sorted: number[], p: number): number => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? Number.NaN
const FORMAT = '%y\\t%T@\\t%s\\t%p\\0'

export const register: Register = (on) => {
  on('prompt.submit', handlePromptSubmit)
  on('session.compact', handleSessionCompact)
  on('session.end', handleSessionEnd)
  on('tool.call', async ($, e, next) => {
    const result = await handleToolCall($, e, next)
    if (done) return result
    done = true
    const root = await $.session.root()
    const lines = async (name: string) => (await $.fs.read(`${root}/${name}`)).split('\n').filter((line) => line !== '')
    const cases: [string, string[]][] = [
      ['fixture', ['find', '-H', '--', `${root}/repo/terms`, '-mindepth', '1', '-maxdepth', '1', '-printf', FORMAT]],
      ['real-shallow', ['find', '-H', '--', ...(await lines('real-shallow.txt')), '-mindepth', '1', '-maxdepth', '1', '-printf', FORMAT]],
      ['real-deep', ['find', '-H', '--', ...(await lines('real-deep.txt')), '-mindepth', '1', '-printf', FORMAT]],
    ]
    for (const [name, argv] of cases) {
      const times: number[] = []
      let failed = 0
      let chars = 0
      for (let run = 0; run < 1000; run += 1) {
        const startedAt = performance.now()
        const found = await $.process.run(argv, { timeoutMs: 5000 })
        times.push(performance.now() - startedAt)
        if (found.exitCode !== 0) failed += 1
        chars = found.stdout.length
      }
      const sorted = [...times].sort((a, b) => a - b)
      $.ui.log(
        `alias-inject-measure find1000 ${name} argv=${argv.length} chars=${chars} p50 ${percentile(sorted, 50).toFixed(2)}ms p99 ${percentile(sorted, 99).toFixed(2)}ms p99.9 ${percentile(sorted, 99.9).toFixed(2)}ms max ${(sorted.at(-1) ?? Number.NaN).toFixed(2)}ms failed=${failed}`,
        { to: 'debug' },
      )
    }
    return result
  })
  on('turn.step', handleTurnStep)
}
