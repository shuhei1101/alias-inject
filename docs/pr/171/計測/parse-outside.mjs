// hooks モジュールの中の計測（patch-breakdown.py）が記載した YAML のパスの一覧を、hooks モジュールの外で同じ js-yaml で参照・解析し、
// 参照と解析の時間の合計を出す。node（V8）と bun（JavaScriptCore）と node --jitless で実行して、実行の環境による差を比べる
// 使い方: node parse-outside.mjs {リポジトリの直下} {パスの一覧（既定 /tmp/alias-inject-measure-files.txt）}
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

const root = process.argv[2] ?? '.'
const list = process.argv[3] ?? '/tmp/alias-inject-measure-files.txt'
const { load } = await import(`${root}/hooks/vendor/js-yaml.mjs`)
const files = readFileSync(list, 'utf8').trim().split('\n')
const readStart = performance.now()
const texts = await Promise.all(files.map((file) => readFile(file, 'utf8')))
const read = performance.now() - readStart
const parseStart = performance.now()
for (const text of texts) {
  try {
    load(text)
  } catch {
    // 書式の誤りは hooks モジュールと同じく飛ばす
  }
}
const parse = performance.now() - parseStart
const chars = texts.reduce((sum, text) => sum + text.length, 0)
console.log(`parse-outside files=${files.length} chars=${chars} read=${read.toFixed(2)}ms parse=${parse.toFixed(2)}ms`)
