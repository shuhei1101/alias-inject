import { realpathSync } from 'node:fs'
import { join } from 'node:path'
import { text } from 'node:stream/consumers'
import { fileURLToPath, pathToFileURL } from 'node:url'

// セクションの見出し
const SECTION_TITLES = {
  mechanism: '仕組み',
  prerequisites: '前提',
  steps: '手順',
  tips: 'Tips',
  troubleshooting: 'トラブルシューティング',
  related: '関連',
}

// 前提の表の列
const PREREQUISITE_COLUMNS = { item: '項目', description: '説明' }

// トラブルシューティングの表の列
const TROUBLESHOOTING_COLUMNS = { problem: '問題', solution: '対処' }

/** 手順書の YAML が、Markdown にできる構造でないことを表す例外 */
export class GuideDocumentError extends Error {
  name = 'GuideDocumentError'
}

/** 手順を、配列の順に番号を振った番号付きリストにする */
export function renderSteps(steps) {
  const items = steps.map((step, index) => {
    const number = index + 1
    if (!step?.body) throw new GuideDocumentError(`steps の ${number} 件目に body がありません`)
    const marker = `${number}. `
    const [first, ...rest] = step.body.trimEnd().split('\n')
    return [marker + first, ...rest.map((line) => (line === '' ? '' : ' '.repeat(marker.length) + line))].join('\n')
  })
  return ['<!-- steps -->', ...items, '<!-- /steps -->'].join('\n\n')
}

/** マッピングの並びを、指定した列の mdmark の表にする */
export function renderTable(rows, columns) {
  const line = (cells) => `| ${cells.join(' | ')} |`
  const cell = (value) => (value ?? '-').trimEnd().replaceAll('|', '\\|').replaceAll('\n', '<br>')
  const table = [
    line(Object.values(columns)),
    line(Object.keys(columns).map(() => '---')),
    ...rows.map((row) => line(Object.keys(columns).map((key) => cell(row[key])))),
  ].join('\n')
  return `<!-- table: {"kind": "data"} -->\n\n${table}\n\n<!-- /table -->`
}

/** 手順書の文書を、テンプレートのセクション順の Markdown にする */
export function renderGuide(document) {
  const required = {
    name: document.name,
    lead: document.lead,
    'mechanism.diagram': document.mechanism?.diagram,
    steps: document.steps?.length,
  }
  for (const [key, value] of Object.entries(required)) {
    if (!value) throw new GuideDocumentError(`${key} がありません`)
  }

  const { mechanism, prerequisites = [], steps, tips = [], troubleshooting = [], related = [] } = document
  const sections = {
    mechanism: [mechanism.diagram, mechanism.body],
    prerequisites: prerequisites.length > 0 ? [renderTable(prerequisites, PREREQUISITE_COLUMNS)] : [],
    steps: [renderSteps(steps)],
    tips: tips.flatMap((tip) => [`### ${tip.title}`, tip.body]),
    troubleshooting: troubleshooting.length > 0 ? [renderTable(troubleshooting, TROUBLESHOOTING_COLUMNS)] : [],
    related: related.length > 0 ? [related.map(({ to, when }) => `- [${to}](id:${to})${when ? `: ${when}` : ''}`).join('\n')] : [],
  }

  const blocks = [`# ${document.name}`, document.lead]
  for (const [key, title] of Object.entries(SECTION_TITLES)) {
    if (sections[key].length > 0) blocks.push(`## ${title}`, ...sections[key])
  }
  return `${blocks
    .filter(Boolean)
    .map((block) => block.trimEnd())
    .join('\n\n')}\n`
}

/** 標準入力の手順書の YAML を Markdown にして標準出力へ出し、終了コードを返却する */
export async function main() {
  // project-index は、リビジョンを指定した変換で `scripts/` のみを一時フォルダへ取り出し、配信元のフォルダで実行する。
  // スクリプトからの相対パスでは `hooks/vendor/` を参照できないため、作業ディレクトリから読み込む
  const { load, YAMLException } = await import(pathToFileURL(join(process.cwd(), 'hooks/vendor/js-yaml.mjs')).href)
  try {
    const document = load(await text(process.stdin))
    if (typeof document !== 'object' || document === null || Array.isArray(document)) {
      throw new GuideDocumentError('最上位がマッピングではありません')
    }
    process.stdout.write(renderGuide(document))
    return 0
  } catch (error) {
    if (!(error instanceof YAMLException) && !(error instanceof GuideDocumentError)) throw error
    console.error(error.message)
    return 2
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main()
