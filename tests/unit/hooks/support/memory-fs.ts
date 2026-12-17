/** 種類 */
export type FsKind = 'file' | 'dir' | 'other'

/** `$.fs.list` の 1 項目 */
export type ListedEntry = {
  name: string
  kind: FsKind
  size: number
  mtimeMs: number
  isLink: boolean
}

/** `$.fs.stat` の結果 */
export type StatResult = {
  kind: FsKind
  size: number
  mtimeMs: number
  isLink: boolean
  realPath?: string
}

/** `find` の子プロセスの結果 */
export type FindResult = { exitCode: number; stdout: string; stderr: string }

type StoredFile = { text: string; mtimeMs: number }
type StoredLink = { target: string; mtimeMs: number }

// 更新のたびに進める時刻。同じ（パス, 更新時刻）がテストをまたいで現れないようにする
let clock = 1_000

const MAX_LINK_DEPTH = 32

/** メモリ上のファイル表。ファイル・フォルダ・シンボリックリンクを持つ */
export class MemoryFs {
  /** `read` に指定されたパス（呼ばれた順） */
  readonly reads: string[] = []
  /** `list` に指定されたパス（呼ばれた順） */
  readonly lists: string[] = []
  /** `find` に指定された argv（呼ばれた順） */
  readonly finds: (readonly string[])[] = []

  /** フォルダの一覧を取った回数（`list` と `find`） */
  get listings(): number {
    return this.lists.length + this.finds.length
  }

  private readonly files = new Map<string, StoredFile>()
  private readonly links = new Map<string, StoredLink>()
  // フォルダと更新時刻。直下の項目を追加・削除すると進む
  private readonly dirs = new Map<string, number>([['/', 0]])

  constructor(files: Record<string, string> = {}) {
    for (const [path, text] of Object.entries(files)) this.write(path, text)
  }

  /** ファイルを配置する。再配置すると更新時刻が進む。新規のファイルは親のフォルダの更新時刻も進める */
  write(path: string, text: string): void {
    const created = !this.files.has(path)
    this.files.set(path, { text, mtimeMs: ++clock })
    this.addAncestors(path)
    if (created) this.touchParent(path)
  }

  /** ファイルを移動し、移動先のファイルを置き換える。移動元が無ければ例外 */
  rename(from: string, to: string): void {
    const file = this.files.get(from)
    if (file === undefined) throw new Error(`ENOENT: no such file or directory, rename '${from}'`)
    this.files.delete(from)
    this.touchParent(from)
    const created = !this.files.has(to)
    this.files.set(to, { text: file.text, mtimeMs: ++clock })
    this.addAncestors(to)
    if (created) this.touchParent(to)
  }

  /** ファイルがあるか */
  has(path: string): boolean {
    return this.files.has(path)
  }

  /** ファイルを削除し、親のフォルダの更新時刻を進める */
  remove(path: string): void {
    this.files.delete(path)
    this.touchParent(path)
  }

  /** フォルダを配下ごと削除し、親のフォルダの更新時刻を進める */
  removeDir(path: string): void {
    const prefix = `${path}/`
    for (const dir of [...this.dirs.keys()]) if (dir === path || dir.startsWith(prefix)) this.dirs.delete(dir)
    for (const file of [...this.files.keys()]) if (file.startsWith(prefix)) this.files.delete(file)
    for (const link of [...this.links.keys()]) if (link.startsWith(prefix)) this.links.delete(link)
    this.touchParent(path)
  }

  /** フォルダの今の更新時刻 */
  dirMtime(path: string): number {
    const mtimeMs = this.dirs.get(path)
    if (mtimeMs === undefined) throw new Error(`no such directory: ${path}`)
    return mtimeMs
  }

  /** フォルダを作り、更新時刻を指定した値にする */
  makeDir(path: string, mtimeMs: number): void {
    this.addAncestors(`${path}/_`)
    this.dirs.set(path, mtimeMs)
  }

  /** シンボリックリンクを配置する。新規のリンクは親のフォルダの更新時刻も進める */
  link(path: string, target: string): void {
    const created = !this.links.has(path)
    this.links.set(path, { target, mtimeMs: ++clock })
    this.addAncestors(path)
    if (created) this.touchParent(path)
  }

  /** ファイルの今の更新時刻 */
  mtime(path: string): number {
    const file = this.files.get(path)
    if (file === undefined) throw new Error(`no such file: ${path}`)
    return file.mtimeMs
  }

  /** ファイルをテキストで読み込む。無ければ例外 */
  read(path: string): string {
    this.reads.push(path)
    const file = this.files.get(this.resolve(path))
    if (file === undefined) throw new Error(`ENOENT: no such file or directory, open '${path}'`)
    return file.text
  }

  /** 種類と更新時刻を調べる。`resolve` が true ならリンクの指す先を調べる。無ければ例外 */
  stat(path: string, resolve = false): StatResult {
    const link = this.links.get(path)
    if (link !== undefined && !resolve) {
      return { kind: 'other', size: 0, mtimeMs: link.mtimeMs, isLink: true }
    }
    const real = this.resolve(path)
    const info = this.describe(real)
    if (info === undefined) throw new Error(`ENOENT: no such file or directory, stat '${path}'`)
    return {
      kind: info.kind,
      size: info.size,
      mtimeMs: info.mtimeMs,
      isLink: link !== undefined,
      ...(resolve ? { realPath: real } : {}),
    }
  }

  /** フォルダの直下の項目を名前の順に返却する。フォルダが無ければ例外 */
  list(path: string): ListedEntry[] {
    this.lists.push(path)
    const real = this.resolve(path)
    if (!this.dirs.has(real)) throw new Error(`ENOENT: no such file or directory, scandir '${path}'`)
    return this.children(real)
  }

  /**
   * `find -H -- {起点…} -mindepth 1 [-maxdepth N] -printf '%y\t%T@\t%s\t%p\0'` の結果を返却する。
   * 起点のリンクはたどり、配下のリンクは種類 `l` で出力してたどらない。無い起点は 1 行のエラーと終了コード 1 にし、ほかの起点の項目は出力する
   */
  find(argv: readonly string[]): FindResult {
    this.finds.push(argv)
    const separator = argv.indexOf('--')
    const expressionAt = argv.indexOf('-mindepth')
    const bases = argv.slice(separator + 1, expressionAt)
    const maxDepthAt = argv.indexOf('-maxdepth')
    const maxDepth = maxDepthAt < 0 ? Number.POSITIVE_INFINITY : Number(argv[maxDepthAt + 1])
    const records: string[] = []
    const errors: string[] = []
    for (const base of bases) {
      const real = this.tryResolve(base)
      if (real === undefined || this.describe(real) === undefined) {
        errors.push(`find: '${base}': No such file or directory`)
        continue
      }
      if (this.dirs.has(real)) this.walk({ real, shown: base, depth: 1, maxDepth, records })
    }
    return { exitCode: errors.length === 0 ? 0 : 1, stdout: records.join(''), stderr: errors.map((line) => `${line}\n`).join('') }
  }

  // フォルダの配下を深さ maxDepth まで `find` の書式で records へ入れる
  private walk({ real, shown, depth, maxDepth, records }: { real: string; shown: string; depth: number; maxDepth: number; records: string[] }): void {
    if (depth > maxDepth) return
    for (const entry of this.children(real)) {
      const childShown = `${shown === '/' ? '' : shown}/${entry.name}`
      let type = 'f'
      if (entry.isLink) type = 'l'
      else if (entry.kind === 'dir') type = 'd'
      records.push(`${type}\t${String(entry.mtimeMs / 1000)}\t${String(entry.size)}\t${childShown}\0`)
      if (type === 'd') this.walk({ real: `${real === '/' ? '' : real}/${entry.name}`, shown: childShown, depth: depth + 1, maxDepth, records })
    }
  }

  // フォルダ（リンクをたどった実体のパス）の直下の項目を名前の順に返却する
  private children(real: string): ListedEntry[] {
    const prefix = real === '/' ? '/' : `${real}/`
    const entries = new Map<string, ListedEntry>()
    const collect = (childPath: string, make: (name: string) => ListedEntry): void => {
      if (!childPath.startsWith(prefix)) return
      const name = childPath.slice(prefix.length)
      if (name === '' || name.includes('/')) return
      entries.set(name, make(name))
    }
    for (const [dir, mtimeMs] of this.dirs) {
      collect(dir, (name) => ({ name, kind: 'dir', size: 0, mtimeMs, isLink: false }))
    }
    for (const [file, stored] of this.files) {
      collect(file, (name) => ({
        name,
        kind: 'file',
        size: stored.text.length,
        mtimeMs: stored.mtimeMs,
        isLink: false,
      }))
    }
    for (const [link, stored] of this.links) {
      collect(link, (name) => ({ name, kind: 'other', size: 0, mtimeMs: stored.mtimeMs, isLink: true }))
    }
    return [...entries.values()].sort((a, b) => (a.name < b.name ? -1 : 1))
  }

  // リンクの循環で解決できないパスは undefined
  private tryResolve(path: string): string | undefined {
    try {
      return this.resolve(path)
    } catch {
      return undefined
    }
  }

  // リンクをたどった先のパスを返却する。パスの途中のフォルダがリンクのときも置き換える
  private resolve(path: string): string {
    let current = path
    for (let depth = 0; depth < MAX_LINK_DEPTH; depth += 1) {
      const hit = this.findLinkPrefix(current)
      if (hit === undefined) return current
      current = hit.target + current.slice(hit.prefix.length)
    }
    throw new Error(`ELOOP: too many symbolic links encountered, '${path}'`)
  }

  private findLinkPrefix(path: string): { prefix: string; target: string } | undefined {
    let best: { prefix: string; target: string } | undefined
    for (const [link, stored] of this.links) {
      if (path === link || path.startsWith(`${link}/`)) {
        if (best === undefined || link.length > best.prefix.length) {
          best = { prefix: link, target: stored.target }
        }
      }
    }
    return best
  }

  private describe(path: string): { kind: FsKind; size: number; mtimeMs: number } | undefined {
    const file = this.files.get(path)
    if (file !== undefined) return { kind: 'file', size: file.text.length, mtimeMs: file.mtimeMs }
    const dirMtime = this.dirs.get(path)
    if (dirMtime !== undefined) return { kind: 'dir', size: 0, mtimeMs: dirMtime }
    return undefined
  }

  private addAncestors(path: string): void {
    const parts = path.split('/').slice(1, -1)
    let current = ''
    for (const part of parts) {
      current = `${current}/${part}`
      if (!this.dirs.has(current)) {
        this.dirs.set(current, ++clock)
        this.touchParent(current)
      }
    }
  }

  // 親のフォルダの更新時刻を進める
  private touchParent(path: string): void {
    const parent = path.slice(0, path.lastIndexOf('/')) || '/'
    if (this.dirs.has(parent)) this.dirs.set(parent, ++clock)
  }
}
