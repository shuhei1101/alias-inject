// 実セッションの計測の設定ファイル・project-index の端末の設定・project-index.yaml・単語 2,500 個の用語の YAML（1 単語 1 ファイル）を {出力先} に書き出す
// 使い方: node gen-data.mjs {出力先}
import { mkdirSync, writeFileSync } from 'node:fs'
const out = process.argv[2]
const repo = `${out}/repo`
mkdirSync(`${repo}/terms`, { recursive: true })
writeFileSync(`${out}/settings.yaml`, `global:\n  repositories:\n    - config: ${repo}/project-index.yaml\n`)
writeFileSync(`${out}/project-index-settings.yaml`, `sources:\n  - config: [${repo}/project-index.yaml]\n    scope:\n      read: ['/**']\n`)
writeFileSync(`${repo}/project-index.yaml`, 'documents:\n  - id: terms\n    paths: [terms/*.yaml]\n    alias_type: term\n')
for (let index = 0; index < 2500; index += 1) {
  const n = String(index).padStart(4, '0')
  writeFileSync(`${repo}/terms/word-${n}.yaml`, `id: word-${n}\nname: Word${n}\naliases: [別名${index}]\ndescription: 説明 Word${n}\n`)
}
writeFileSync(`${out}/sample.txt`, 'sample\n')
