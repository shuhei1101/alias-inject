import { ALIAS_TYPE_DEFINITIONS } from './alias-types'
import type { Entry } from './entry'
import { normalize } from './match'
import type { Hit } from './match'

/** 追加する文脈と、記録に入れる単語のキーと、選んだ単語（選んだ順） */
export type Selection = {
  text: string
  keys: string[]
  entries: Entry[]
}

/** 名前をそろえた値が同じ doc の単語の組。doc 以外の単語は 1 件だけの組 */
export type HitGroup = {
  /** 組の単語（照合の結果の並びの順。1 件以上） */
  members: Hit[]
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

/** 照合の結果の doc の単語を、名前を照合と同じ正規化でそろえた値ごとの組にまとめる */
export const groupSameName = (hits: Hit[]): HitGroup[] => {
  const groups: HitGroup[] = []
  const docGroups = new Map<string, HitGroup>()
  for (const hit of hits) {
    if (hit.entry.type !== 'doc') {
      groups.push({ members: [hit] })
      continue
    }
    const name = normalize(hit.entry.word)
    const group = docGroups.get(name)
    if (group !== undefined) {
      group.members.push(hit)
      continue
    }
    const created = { members: [hit] }
    docGroups.set(name, created)
    groups.push(created)
  }
  return groups
}

// 組から残す単語。作業場所の配信元の単語があればその中で、無ければ組の全ての単語の中で aliasIndex・itemIndex の小さい単語
const pickMember = (members: Hit[], ownOrigins: ReadonlySet<string>): Entry => {
  const own = members.filter((hit) => ownOrigins.has(hit.entry.origin))
  const candidates = (own.length > 0 ? own : members).map((hit) => hit.entry)
  return candidates.reduce((best, entry) =>
    entry.aliasIndex < best.aliasIndex || (entry.aliasIndex === best.aliasIndex && entry.itemIndex < best.itemIndex) ? entry : best,
  )
}

/** 該当した単語の同じ名前の文書を 1 件にまとめ、記録済みの単語を除き、単語の数と文字数の上限に収まる単語を選んで文脈にする */
export const selectEntries = (
  hits: Hit[],
  recorded: ReadonlySet<string>,
  { limits, ownOrigins }: { limits: { heading: string; maxItems: number; maxChars: number }; ownOrigins: ReadonlySet<string> },
): Selection | null => {
  const selected: Entry[] = []
  const keys = new Set<string>()
  let text = ''

  for (const { members } of groupSameName(hits)) {
    const groupKeys = members.map((hit) => entryKey(hit.entry))
    if (groupKeys.some((key) => recorded.has(key) || keys.has(key))) continue

    // 加えると文字数（コードポイントの数）が上限を超える組は、加えずに次の組へ進む
    const entry = pickMember(members, ownOrigins)
    const candidate = renderContext(limits.heading, [...selected, entry])
    if ([...candidate].length > limits.maxChars) continue

    selected.push(entry)
    for (const key of groupKeys) keys.add(key)
    text = candidate
    if (selected.length >= limits.maxItems) break
  }

  return selected.length === 0 ? null : { text, keys: [...keys], entries: selected }
}

/** 追加した単語を、利用者の画面に表示する 1 行にする */
export const renderAddedLine = (entries: Entry[]): string => {
  return entries.map((entry) => `${entry.word}（${entry.id}）`).join('、')
}
