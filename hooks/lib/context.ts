import { ALIAS_TYPE_DEFINITIONS } from './alias-types'
import type { Entry } from './entry'
import type { Hit } from './match'

/** 追加する文脈と、記録に入れる単語のキーと、選んだ単語（選んだ順） */
export type Selection = {
  text: string
  keys: string[]
  entries: Entry[]
}

/** 出所・`aliases` の要素の `id`・項目の ID（用語のやめた言い方の単語は、やめた言い方も）の組を 1 つの文字列にする */
export const entryKey = (entry: Entry): string => {
  const key = `${entry.origin}\u0000${entry.aliasId}\u0000${entry.id}`
  return entry.avoid === undefined ? key : `${key}\u0000${entry.avoid}`
}

/** 選んだ単語を、見出し・引用の種類ごとのセクション・単語ごとの箇条書きの Markdown にする */
export const renderContext = (heading: string, entries: Entry[]): string => {
  const lines = [`# ${heading}`]
  // セクションの順に種類で分ける。セクションの中は選んだ順で、出所や aliases の要素が違っても同じセクションに並べる
  for (const [type, { heading: sectionHeading }] of Object.entries(ALIAS_TYPE_DEFINITIONS)) {
    const section = entries.filter((entry) => entry.type === type)
    if (section.length === 0) continue
    lines.push('', `## ${sectionHeading}`, '')
    for (const entry of section) {
      lines.push(`- ${entry.word}（id: ${entry.id}）`)
      for (const field of entry.fields) lines.push(`  - ${field.name}: ${field.value}`)
    }
  }
  return lines.join('\n')
}

/** 該当した単語から記録済みの単語を除き、単語の数と文字数の上限に収まる単語を選んで文脈にする */
export const selectEntries = (
  hits: Hit[],
  recorded: ReadonlySet<string>,
  { limits }: { limits: { heading: string; maxItems: number; maxChars: number } },
): Selection | null => {
  const selected: Entry[] = []
  const keys = new Set<string>()
  let text = ''

  for (const hit of hits) {
    const key = entryKey(hit.entry)
    if (recorded.has(key) || keys.has(key)) continue

    // 加えると文字数（コードポイントの数）が上限を超える単語は、加えずに次の単語へ進む
    const candidate = renderContext(limits.heading, [...selected, hit.entry])
    if ([...candidate].length > limits.maxChars) continue

    selected.push(hit.entry)
    keys.add(key)
    text = candidate
    if (selected.length >= limits.maxItems) break
  }

  return selected.length === 0 ? null : { text, keys: [...keys], entries: selected }
}

/** 追加した単語を、利用者の画面に表示する 1 行にする */
export const renderAddedLine = (entries: Entry[]): string => {
  return entries.map((entry) => `${entry.word}（${entry.id}）`).join('、')
}
