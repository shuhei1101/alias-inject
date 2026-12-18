import type { EngineInterface } from 'claude-code'
import { dedupeAliases, parseAliases } from './alias'
import type { ResolvedAlias } from './alias'
import { createFileCache, readCached, parentDir, parseYaml, resolvePath } from './loader'
import { isRecord } from './guard'

/** 1 つの `project-index.yaml` の `documents` から取り出したエイリアスの元の行と、除外した行の理由 */
export type RepositoryAliases = {
  /** `alias_type` を持ち、有効で検証を通った行（並びの順）。`origin` は `project-index.yaml` の絶対パス */
  aliases: ResolvedAlias[]
  /** スキーマに合わない行・旧構造の行・`id` の重なった行の理由。呼び出し元が debug log に出す */
  warnings: string[]
}

/** `project-index.yaml` が無い・読み込めない・書式が誤っていることを、パスと理由つきで伝える例外 */
export class RepositoryError extends Error {
  readonly path: string
  readonly reason: string

  constructor(path: string, reason: string) {
    super(`${path}: ${reason}`)
    this.name = 'RepositoryError'
    this.path = path
    this.reason = reason
  }
}

/** `project-index.yaml` の文字列から `documents` のうち `alias_type` を持つ行だけを取り出し、`paths` をそのフォルダから解決する */
export const parseRepository = ({
  text,
  path,
  schema,
  home,
}: {
  text: string
  path: string
  schema: Record<string, unknown>
  home: string
}): RepositoryAliases => {
  const parsed = parseYaml(text)
  if (!parsed.ok) throw new RepositoryError(path, parsed.reason)

  // 空の入力と `documents` を持たないマッピングは、行 0 件として扱う。トップレベルの `aliases` と他のキーは参照しない
  const { value } = parsed
  if (value === null) return { aliases: [], warnings: [] }
  if (!isRecord(value)) throw new RepositoryError(path, '最上位がマッピングではありません')
  if (!Object.prototype.hasOwnProperty.call(value, 'documents')) return { aliases: [], warnings: [] }
  if (!Array.isArray(value['documents'])) throw new RepositoryError(path, 'documents が並びではありません')

  const parsedAliases = parseAliases({ items: value['documents'], root: schema, schema: schema['items'], path: 'documents', aliasTypeOnly: true })
  const deduped = dedupeAliases(parsedAliases.aliases)
  const baseDir = parentDir(path)
  return {
    aliases: deduped.aliases.map((alias) => ({
      ...alias,
      origin: path,
      patterns: alias.paths.map((pattern) => resolvePath({ path: pattern, home, baseDir })),
      cwdPatterns: alias.scope?.cwd.map((pattern) => resolvePath({ path: pattern, home, baseDir })),
    })),
    warnings: [...parsedAliases.warnings, ...deduped.warnings],
  }
}

// `project-index.yaml` の読み込み
const repositoryCache = createFileCache<RepositoryAliases>()

/** `project-index.yaml` を更新時刻が変わったときだけ再読み込みし、取り出した行を返却する */
export async function loadRepositoryAliases(
  $: EngineInterface,
  { path, schema, home }: { path: string; schema: Record<string, unknown>; home: string },
): Promise<RepositoryAliases> {
  try {
    const stat = await $.fs.stat(path)
    return await readCached($, {
      cache: repositoryCache,
      file: { path, mtimeMs: stat.mtimeMs },
      convert: (text) => parseRepository({ text, path, schema, home }),
    })
  } catch (error) {
    // 検証の失敗はそのまま伝え、`$.fs` の失敗はパスつきの例外にする
    if (error instanceof RepositoryError) throw error
    throw new RepositoryError(path, error instanceof Error ? error.message : String(error))
  }
}
