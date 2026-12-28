import type { EngineInterface, On, ProcessRunResult, PromptSubmitInput, PromptSubmitResult, Settings, ToolCallInput, ToolCallResult } from 'claude-code'
import { mock } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import { clearSessionLoads } from '../../../../hooks/handlers'
import { MemoryFs } from './memory-fs'

/** 既定のホーム */
export const HOME = '/home/u'

/** `installWorld` の `$.process.hookEnv` が返却するプラグインのデータのフォルダ */
export const PLUGIN_DATA = '/plugin-data'

/** 設定ファイルのパスを指定するユーザースコープの settings */
export const userSettingsWithConfig = (path: string): Settings => {
  return { env: { ALIAS_INJECT_CONFIG: path } }
}

/** `$.ui.log` に届いた行 */
export type LogLine = { text: string; to: string }

type StateRef = { plugin: string; key: string; id?: string }

/** `$.state.set` の結果 */
export type FakeStateSetResult = { isSet: boolean; version: number }

/** `$.state.set` の 1 回の呼び出し */
export type FakeStateWrite = { ref: StateRef; value: unknown; ifVersion: number | undefined }

/** `$.state.set` を横取りする処理。`store` を呼ぶとメモリの記録へ書き込む（`ifVersion` を指定すると、その version のときだけ書き込む） */
export type FakeStateSetHook = (
  write: FakeStateWrite,
  store: (value: unknown, ifVersion: number | undefined) => FakeStateSetResult,
) => FakeStateSetResult

// settings.read の結果から、ドットでつないだキーの値を取り出す
const pick = (settings: unknown, key: string | undefined): unknown => {
  if (key === undefined) return settings
  let current: unknown = settings
  for (const part of key.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined
    current = new Map(Object.entries(current)).get(part)
  }
  return current
}

// 例外の理由の文字列
const messageOf = (error: unknown): string => {
  return error instanceof Error ? error.message : String(error)
}

export type FakeEngineOptions = {
  fs?: MemoryFs
  settings?: unknown
  home?: string
  /** `$.env.get` が返却する `HOME` のほかの環境変数 */
  env?: Record<string, string> | undefined
  sessionId?: string
  projectRoot?: string
  /** 指定すると `$.state.set` の呼び出しごとに呼ぶ */
  onStateSet?: FakeStateSetHook
  /** 指定すると `$.process.run` の結果をこの処理で返却する（例外を投げると `$.process.run` も例外）。指定しないと `find` をファイル表から応答する */
  processRun?: (argv: readonly string[]) => ProcessRunResult
  /** `$.process.hookEnv` が返却する `CLAUDE_PLUGIN_DATA`。指定しないと `$.process.hookEnv` は例外 */
  pluginData?: string
  /** 指定すると `$.fs.write` をこの理由で失敗させる */
  writeError?: string
}

export type FakeEngine = {
  $: EngineInterface
  fs: MemoryFs
  logs: LogLine[]
  /** `$.process.run` に届いた argv と待ちの上限 */
  runs: ProcessRun[]
  /** `$.fs.write` に指定されたパス（呼ばれた順） */
  writes: string[]
  /** `$.fs.rename` に指定された移動元と移動先（呼ばれた順） */
  renames: [string, string][]
  /** `$.process.hookEnv` が呼ばれた回数 */
  hookEnvCalls: () => number
}

/** ファイル表の `find` の結果を、`$.process.run` の結果にする。`find` 以外のコマンドは例外 */
export const runOnFiles = (fs: MemoryFs, argv: readonly string[]): ProcessRunResult => {
  if (argv[0] !== 'find') throw new Error(`ENOENT: ${argv[0] ?? ''}`)
  // エンジンと同じく、NUL を含む引数は起動を断る
  if (argv.some((arg) => arg.includes('\0'))) throw new Error('ERR_INVALID_ARG_VALUE')
  return { ...fs.find(argv), isStdoutTruncated: false, isStderrTruncated: false }
}

/** プラグインの `$` の代わりになる、メモリ上の `$`。ライブラリの関数を直接呼ぶ単体テストで使用する */
export const createFakeEngine = (options: FakeEngineOptions = {}): FakeEngine => {
  const fs = options.fs ?? new MemoryFs()
  const home = options.home ?? HOME
  const logs: LogLine[] = []
  const runs: ProcessRun[] = []
  const writes: string[] = []
  const renames: [string, string][] = []
  let hookEnvCalls = 0
  const versions = new Map<string, { value: unknown; version: number }>()
  const stateKey = (ref: StateRef): string => `${ref.plugin}\u0000${ref.key}\u0000${ref.id ?? ''}`

  const fake = {
    env: { get: async (name: string) => (name === 'HOME' ? home : options.env?.[name]) },
    settings: {
      read: async (args?: { source?: string; key?: string }) => pick(options.settings ?? {}, args?.key),
    },
    fs: {
      read: async (path: string) => fs.read(path),
      stat: async (path: string, opts?: { resolve: boolean }) => fs.stat(path, opts?.resolve ?? false),
      list: async (path: string) => fs.list(path),
      write: async (path: string, text: string) => {
        writes.push(path)
        if (options.writeError !== undefined) throw new Error(options.writeError)
        fs.write(path, text)
      },
      rename: async (from: string, to: string) => {
        renames.push([from, to])
        fs.rename(from, to)
      },
      remove: async (path: string) => {
        if (!fs.has(path)) throw new Error(`ENOENT: no such file or directory, unlink '${path}'`)
        fs.remove(path)
      },
    },
    process: {
      run: async (argv: readonly string[], init?: { timeoutMs?: number }) => {
        runs.push({ argv, timeoutMs: init?.timeoutMs })
        return options.processRun === undefined ? runOnFiles(fs, argv) : options.processRun(argv)
      },
      hookEnv: async () => {
        hookEnvCalls += 1
        if (options.pluginData === undefined) throw new Error('CLAUDE_PLUGIN_DATA is unavailable')
        return { CLAUDE_PLUGIN_DATA: options.pluginData }
      },
    },
    state: {
      get: async (ref: StateRef) => versions.get(stateKey(ref)) ?? { value: undefined, version: 0 },
      set: async (ref: StateRef, value: unknown, opts?: { ifVersion?: number }) => {
        const store = (stored: unknown, ifVersion: number | undefined): FakeStateSetResult => {
          const current = versions.get(stateKey(ref))?.version ?? 0
          // ifVersion が今の version と違えば書き込まない
          if (ifVersion !== undefined && ifVersion !== current) return { isSet: false, version: current }
          versions.set(stateKey(ref), { value: stored, version: current + 1 })
          return { isSet: true, version: current + 1 }
        }
        const write = { ref, value, ifVersion: opts?.ifVersion }
        return options.onStateSet === undefined ? store(value, write.ifVersion) : options.onStateSet(write, store)
      },
    },
    session: {
      id: async () => options.sessionId ?? 's1',
      root: async () => options.projectRoot ?? '/repo/sample',
      repo: async () => null,
    },
    ui: { log: (text: string, opts?: { to?: string }) => void logs.push({ text, to: opts?.to ?? 'transcript' }) },
  }
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- テストで呼ぶ $ の一部だけを実装したテストダブルのため、EngineInterface として扱う
  return { $: fake as unknown as EngineInterface, fs, logs, runs, writes, renames, hookEnvCalls: () => hookEnvCalls }
}

export type WorldOptions = {
  fs: MemoryFs
  /** `$.settings.read` が返却するユーザースコープの settings */
  settings: Settings
  home?: string
  /** `mock.env` で指定する `HOME` のほかの環境変数 */
  env?: Record<string, string>
  sessionId?: string
  projectRoot?: string
  /** 指定すると、`$.ui.log` の `to: transcript` の呼び出しをこの理由で失敗させる */
  transcriptError?: string
  /** 指定すると、`find` の `$.process.run` をこの理由で失敗させる（起動できない） */
  findError?: string
  /** 指定すると、`$.fs.write` をこの理由で失敗させる */
  writeError?: string
}

/** 圧縮の後に残る 1 件のメッセージ（圧縮の結果は 1 件以上のメッセージを持つ決まり） */
export const COMPACTED_MESSAGE = { role: 'user' as const, text: '要約', toolUses: [] }

export type World = {
  /** `$.ui.log` に届いた行 */
  logs: LogLine[]
  /** `find` の `process.run` に届いた argv と待ちの上限 */
  findRuns: ProcessRun[]
  /** `$.session.id()` が返却するセッション ID。テストの途中で書き換えられる */
  sessionId: string
  /** 圧縮の結果（`session.compact` の一番下の処理が返却する値） */
  compactResult: { messages: (typeof COMPACTED_MESSAGE)[] } | { skip: string }
  /** 指定すると、`find` 以外の `process.run` をこの処理で応答する（指定しなければ後ろの処理へ渡す） */
  otherRun: ((e: ProcessRun) => ProcessRunAnswer) | undefined
  /** 指定すると、`prompt.submit` の一番下の処理がこの処理で応答する（指定しなければ届いた `text` と `context` を返却する） */
  submitAnswer: ((e: PromptSubmitInput) => PromptSubmitResult) | undefined
}

/** エンジンの代わりに、プラグインが呼ぶ `$` の呼び出しを応答する処理をテストの `on` へ登録する */
export const installWorld = (on: On, options: WorldOptions): World => {
  const { fs } = options
  // 前のテストのセッションの読み込みを残さない
  clearSessionLoads()
  const world: World = { logs: [], findRuns: [], sessionId: options.sessionId ?? 's1', compactResult: { messages: [COMPACTED_MESSAGE] }, otherRun: undefined, submitAnswer: undefined }

  mock.env(on, { HOME: options.home ?? HOME, ...options.env })
  on('settings.read', () => ({ value: options.settings }))
  on('fs.read', (_, e) => {
    try {
      return { value: fs.read(e.path) }
    } catch (error) {
      return { deny: messageOf(error) }
    }
  })
  on('fs.stat', (_, e) => {
    try {
      return { value: fs.stat(e.path, e.resolve) }
    } catch (error) {
      return { deny: messageOf(error) }
    }
  })
  on('fs.list', (_, e) => {
    try {
      return { value: fs.list(e.path) }
    } catch (error) {
      return { deny: messageOf(error) }
    }
  })
  // `find` はファイル表から応答し、ほかのコマンドは otherRun か後ろの処理へ渡す
  on('process.run', (_, e, next) => {
    if (e.argv[0] === 'find') {
      world.findRuns.push({ argv: e.argv, timeoutMs: e.init?.timeoutMs })
      return options.findError === undefined ? { value: runOnFiles(fs, e.argv) } : { deny: options.findError }
    }
    return world.otherRun === undefined ? next(e) : world.otherRun({ argv: e.argv, timeoutMs: e.init?.timeoutMs })
  })
  // 単語の保存は、ファイル表のプラグインのデータのフォルダへ書き込む
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: PLUGIN_DATA } }))
  on('fs.write', (_, e) => {
    if (options.writeError !== undefined) return { deny: options.writeError }
    fs.write(e.path, e.text)
    return { value: undefined }
  })
  on('fs.rename', (_, e) => {
    try {
      fs.rename(e.from, e.to)
      return { value: undefined }
    } catch (error) {
      return { deny: messageOf(error) }
    }
  })
  on('fs.remove', (_, e) => {
    if (!fs.has(e.path)) return { deny: `ENOENT: no such file or directory, unlink '${e.path}'` }
    fs.remove(e.path)
    return { value: undefined }
  })
  on('session.id', () => ({ value: world.sessionId }))
  on('session.root', () => ({ value: options.projectRoot ?? '/repo/sample' }))
  on('session.repo', () => ({ value: null }))
  on('ui.log', (_, e) => {
    if (e.to === 'transcript' && options.transcriptError !== undefined) return { deny: options.transcriptError }
    world.logs.push({ text: e.text, to: e.to })
    return { value: undefined }
  })

  // 一番下の処理は、届いた入力をそのまま返却する
  on('prompt.submit', (_, e) => world.submitAnswer?.(e) ?? { text: e.text, ...(e.context === undefined ? {} : { context: e.context }) })
  on('session.compact', () => world.compactResult)
  on('session.end', (_, e) => ({ sessionId: e.sessionId }))
  return world
}

/** 入力を送信して、返却された `text` と `context` を返却する */
export const submit = async (
  $: Engine,
  text: string,
  extra: {
    context?: readonly string[]
    kind?: 'composer' | 'plugin' | 'task-notification'
    command?: { name: string; args: string }
  } = {},
) => {
  const origin =
    extra.kind === 'plugin'
      ? { kind: 'plugin' as const, name: 'test' }
      : { kind: extra.kind ?? ('composer' as const) }
  return $.prompt.submit({
    text,
    wait: false,
    origin,
    ...(extra.context === undefined ? {} : { context: extra.context }),
    ...(extra.command === undefined ? {} : { command: extra.command }),
  })
}

/** `process.run` に届いた argv と待ちの上限 */
export type ProcessRun = { argv: readonly string[]; timeoutMs: number | undefined }

/** `process.run` の一番下の処理の応答 */
export type ProcessRunAnswer = { value: ProcessRunResult } | { deny: string }

/** 子プロセスが stdout を出力して終わった応答 */
export const processAnswer = (stdout: string, exitCode = 0): ProcessRunAnswer => {
  return { value: { exitCode, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
}

export type ToolWorld = {
  /** `tool.call` の一番下の処理が返却するツールの結果 */
  answer: ToolCallResult
  /** `process.run` の応答。`{ value }` は子プロセスの結果、`{ deny }` は例外 */
  run: ProcessRunAnswer
  /** `process.run` に届いた argv と待ちの上限 */
  runs: ProcessRun[]
  /** `$.ui.log` に届いた行 */
  logs: LogLine[]
  /** `options` を指定したときに登録したファイル表の応答（セッション ID・圧縮の結果を書き換えられる） */
  files: World | undefined
}

/** ツールの結果と子プロセスの応答をテストの `on` へ登録する。応答はテストの途中で書き換えられる。`options` を指定すると設定ファイルと YAML のファイル表も登録し、指定しないと設定ファイルのパスの無い settings を返却する */
export const installToolWorld = (on: On, options?: WorldOptions): ToolWorld => {
  clearSessionLoads()
  const fileWorld = options === undefined ? undefined : installWorld(on, options)
  const world: ToolWorld = {
    answer: { result: 'r' },
    run: processAnswer(''),
    runs: [],
    logs: fileWorld?.logs ?? [],
    files: fileWorld,
  }
  on('tool.call', () => world.answer)
  const answer = (run: ProcessRun): ProcessRunAnswer => {
    world.runs.push(run)
    return world.run
  }
  // ファイル表を登録したときは、`find` 以外のコマンドをファイル表の応答から受け取る
  if (fileWorld === undefined) on('process.run', (_, e) => answer({ argv: e.argv, timeoutMs: e.init?.timeoutMs }))
  else fileWorld.otherRun = answer
  if (fileWorld === undefined) {
    on('settings.read', () => ({ value: {} }))
    on('ui.log', (_, e) => {
      world.logs.push({ text: e.text, to: e.to })
      return { value: undefined }
    })
  }
  return world
}

/** ツールを呼び、返却されたツールの結果を返却する。`input` を指定しないと Read の呼び出しにする */
export const callTool = async ($: Engine, input: ToolCallInput = { tool: 'Read', tool_use_id: 't1', file_path: '/repo/sample/note.md' }) => {
  return $.tool.call(input)
}

/** `turn.step` の一番下の処理が送信するチャンク */
export const STEP_CHUNK = { kind: 'text' as const, index: 0, text: '応答' }

/** `turn.step` の一番下の処理が返却する、`answer` を持つ結果 */
export const stepResult = (answer: string, input: { turnId: string; index: number }, toolUses: readonly StepToolUse[] = []) => {
  return { turnId: input.turnId, index: input.index, answer, toolUses, stopReason: 'end_turn' as const, usage: null }
}

/** `turn.step` の結果の `toolUses` の 1 件 */
export type StepToolUse = { id: string; name: string; input: unknown }

export type StepWorld = {
  /** `turn.step` の一番下の処理が返却する結果の `answer`。テストの途中で書き換えられる */
  answer: string
  /** `turn.step` の一番下の処理が返却する結果の `toolUses` */
  toolUses: readonly StepToolUse[]
  /** 指定すると `$.session.append` をこの理由で拒む */
  denyAppend: string | undefined
  /** 追加された行 */
  appended: () => readonly { message: unknown; agentId?: string }[]
  /** 設定ファイルと YAML のファイル表の応答（セッション ID を書き換えられる） */
  files: World
}

/** 設定ファイルと YAML のファイル表と、`turn.step` の一番下の処理・追加された行の記録をテストの `on` へ登録する */
export const installStepWorld = (on: On, options: WorldOptions): StepWorld => {
  const files = installWorld(on, options)
  const world: StepWorld = { answer: '', toolUses: [], denyAppend: undefined, appended: () => [], files }
  on('turn.step', async function* (_, e) {
    yield STEP_CHUNK
    return stepResult(world.answer, e, world.toolUses)
  })
  const session = mock.session(on)
  // プラグインが追加する行（door が note）を拒む
  on('session.append', { door: 'note' }, (_, e, next) => (world.denyAppend === undefined ? next(e) : { deny: world.denyAppend }))
  world.appended = () => session.appended()
  return world
}

/** モデルへの要求を 1 回発火し、受け取ったチャンクと結果を返却する */
export const step = async ($: Engine, agentId?: string, turnId = 't-1') => {
  const stream = $.turn.step({ turnId, index: 0, model: 'haiku', messageCount: 1, ...(agentId === undefined ? {} : { agentId }) })
  const chunks: unknown[] = []
  let current = await stream.next()
  while (current.done !== true) {
    chunks.push(current.value)
    current = await stream.next()
  }
  return { chunks, result: current.value }
}

/** `NAME_01` の書式の名前を `count` 個並べる */
export const numberedNames = (count: number): string[] => {
  return Array.from({ length: count }, (_, index) => `NAME_${String(index + 1).padStart(2, '0')}`)
}
