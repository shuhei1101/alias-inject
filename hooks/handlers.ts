import type {
  EngineInterface,
  PromptSubmitInput,
  PromptSubmitResult,
  SessionCompactInput,
  SessionCompactResult,
  SessionEndInput,
  SessionEndResult,
  StreamNext,
  ToolCallInput,
  ToolCallResult,
  TurnStepChunk,
  TurnStepInput,
  TurnStepResult,
} from 'claude-code'
import { filterByScope } from './lib/alias'
import type { ResolvedAlias } from './lib/alias'
import { CONFIG_LOCATION, ConfigError, DEFAULT_TIMEOUTS, isOriginAllowed, parseConfig, readConfigPath, resolveSettings } from './lib/config'
import type { Config, Settings, Timeouts } from './lib/config'
import { filterByCondition } from './lib/condition'
import { groupSameName, renderAddedLine, selectEntries } from './lib/context'
import type { Selection } from './lib/context'
import { loadAliasEntries } from './lib/entry'
import type { Entry } from './lib/entry'
import { createFileCache, expandPatterns, parseYaml, readCached } from './lib/loader'
import { findHits, sortByCount } from './lib/match'
import type { Hit } from './lib/match'
import { addRecorded, clearRecorded, readRecorded, recordIdOf } from './lib/record'
import { RepositoryError, loadRepositoryAliases } from './lib/repository'
import { loadAliasSchema, loadSettingsSchema } from './lib/schema'
import { SOURCE_SETTINGS_LOCATION, SourceSettingsError, filterBySource, findOwnOrigins, loadSourceSettings } from './lib/source'
import { excludeReadingDocuments, joinArgumentText } from './lib/tool'
import { findReferenceNames, formatReferenceLines, parseEnvOutput } from './lib/variable'

type Next<Input, Result> = (e: Input) => Promise<Result>

// debug log に出し終えた理由。読み込みの結果（設定ファイルの検証した設定・project-index.yaml から取り出した行）ごとに持つ
const loggedWarnings = new WeakMap<object, Set<string>>()

// debug log に出す。入力の送信を止めないため、ログの失敗は呼び出し元に伝えない
function logDebug($: EngineInterface, text: string): void {
  $.ui.log(`alias-inject: ${text}`, { to: 'debug' })
}

const describe = (error: unknown): string => {
  return error instanceof Error ? error.message : String(error)
}

// 除外した行と無視した値の理由を、読み込みの結果が変わらないうち 1 回だけ debug log に出す
function logWarningsOnce($: EngineInterface, owner: object, path: string, warnings: string[]): void {
  const logged = loggedWarnings.get(owner) ?? new Set<string>()
  loggedWarnings.set(owner, logged)
  for (const warning of warnings) {
    if (logged.has(warning)) continue
    logged.add(warning)
    logDebug($, `設定の値を除外しました（${path}）: ${warning}`)
  }
}

// 設定ファイルの読み込み。更新時刻が変わったときだけ再読み込みする
const configCache = createFileCache<{ config: Config }>()

async function loadConfig($: EngineInterface, configPath: string, schema: Record<string, unknown>): Promise<Config> {
  const stat = await $.fs.stat(configPath)
  const loaded = await readCached($, {
    cache: configCache,
    file: { path: configPath, mtimeMs: stat.mtimeMs },
    convert: (text) => {
      const parsed = parseYaml(text)
      if (!parsed.ok) throw new ConfigError(parsed.reason)
      return { config: parseConfig(parsed.value, schema) }
    },
  })
  return loaded.config
}

// 参照するリポジトリの行を repositories の順に並べる。読み込めない project-index.yaml は、そのリポジトリだけを除外する
async function loadRepositories(
  $: EngineInterface,
  repositories: string[],
  schema: Record<string, unknown>,
  home: string,
): Promise<ResolvedAlias[]> {
  const aliases: ResolvedAlias[] = []
  for (const path of repositories) {
    try {
      const loaded = await loadRepositoryAliases($, { path, schema, home })
      logWarningsOnce($, loaded, path, loaded.warnings)
      aliases.push(...loaded.aliases)
    } catch (error) {
      if (!(error instanceof RepositoryError)) throw error
      logDebug($, `project-index.yaml を読み込めません（${error.path}）: ${error.reason}`)
    }
  }
  return aliases
}

// 設定の読み込みが返却する実効の設定と、単語の読み込みと照合が使用する値
type LoadedSettings = {
  settings: Settings
  schema: Record<string, unknown>
  home: string
  projectRoot: string
}

// 設定ファイルを読み込み、実効の設定を組み立てる。設定ファイルのパスが無いとき、読み込めない設定のときは null
async function loadSettings($: EngineInterface): Promise<LoadedSettings | null> {
  const configPath = await readConfigPath($, { location: CONFIG_LOCATION })
  if (configPath === null) return null

  const settingsSchema = loadSettingsSchema()
  const schema = loadAliasSchema()
  let config: Config
  try {
    config = await loadConfig($, configPath, settingsSchema)
  } catch (error) {
    logDebug($, `設定ファイルを読み込めません（${configPath}）: ${describe(error)}`)
    return null
  }

  const home = await $.env.get('HOME')
  if (home === undefined) throw new Error('環境変数 HOME がありません')
  const projectRoot = await $.session.root()
  const settings = resolveSettings(config, {
    where: {
      configPath,
      projectRoot,
      repoRoot: (await $.session.repo())?.root ?? projectRoot,
      home,
    },
  })
  logWarningsOnce($, config, configPath, [...config.warnings, ...settings.warnings])
  return { settings, schema, home, projectRoot }
}

// debug log に出し終えた、読み込めない project-index の端末の設定のパス・更新時刻・理由の組
const loggedSourceErrors = new Set<string>()

// project-index の端末の設定の配信元の scope.read で行を絞る。端末の設定が無い・読み込めないときは絞らない
async function applySourceScope(
  $: EngineInterface,
  { aliases, home, cwd }: { aliases: ResolvedAlias[]; home: string; cwd: string },
): Promise<ResolvedAlias[]> {
  const path = await readConfigPath($, { location: SOURCE_SETTINGS_LOCATION })
  if (path === null) return aliases
  try {
    const loaded = await loadSourceSettings($, { path, home })
    logWarningsOnce($, loaded, path, loaded.warnings)
    return filterBySource({ aliases, sources: loaded.sources, cwd })
  } catch (error) {
    if (!(error instanceof SourceSettingsError)) throw error
    const key = `${error.path}\u0000${String(error.mtimeMs)}\u0000${error.reason}`
    if (!loggedSourceErrors.has(key)) {
      loggedSourceErrors.add(key)
      logDebug($, `project-index の端末の設定を読み込めないため、配信元の scope で絞りません（${error.path}）: ${error.reason}`)
    }
    return aliases
  }
}

// 参照するリポジトリの行の後ろに、設定ファイルの aliases の行を並べ、配信元の scope と作業場所に該当する行だけの単語を参照する。読み込めない YAML と必須の値が空の文書だけを除外する
async function loadEntries(
  $: EngineInterface,
  {
    settings,
    schema,
    home,
    projectRoot,
  }: {
    settings: Settings
    schema: Record<string, unknown>
    home: string
    projectRoot: string
  },
): Promise<Entry[]> {
  const sourced = await applySourceScope($, {
    aliases: [...(await loadRepositories($, settings.repositories, schema, home)), ...settings.aliases],
    home,
    cwd: projectRoot,
  })
  const aliases = filterByScope({ aliases: sourced, cwd: projectRoot })
  // 全ての行の patterns を、起点のフォルダをまとめた `find` で一度に展開する
  const listed = await expandPatterns($, {
    patterns: aliases.flatMap((alias) => alias.patterns),
    timeoutMs: settings.timeouts.folder_listing_ms,
  })
  const entries: Entry[] = []
  for (const [index, alias] of aliases.entries()) {
    const loaded = await loadAliasEntries($, alias, index, listed)
    for (const failure of loaded.failures) logDebug($, `照合から除外しました（${failure.path}）: ${failure.reason}`)
    entries.push(...loaded.entries)
  }
  return entries
}

// 入力の送信が読み込んだ設定と単語の一覧。次の入力の送信まで、同じセッションのツールの呼び出しと応答の照合が使用する
type SessionLoad = {
  settings: Promise<LoadedSettings | null>
  entries: Promise<Entry[]> | undefined
}

// セッションの読み込み。キーは `$.session.id()`
const sessionLoads = new Map<string, SessionLoad>()

/** 単体テスト・結合テストで、テストごとにセッションの読み込みを空に戻す */
export const clearSessionLoads = (): void => {
  sessionLoads.clear()
}

// 設定の読み込みを始めた要素をセッションの読み込みに登録する。例外で終わったら、置き換えられていなければ削除する
function registerSessionLoad($: EngineInterface, sessionId: string): SessionLoad {
  const load: SessionLoad = { settings: loadSettings($), entries: undefined }
  sessionLoads.set(sessionId, load)
  load.settings.catch(() => {
    if (sessionLoads.get(sessionId) === load) sessionLoads.delete(sessionId)
  })
  return load
}

// 同じセッションで直前の入力の送信が登録した読み込みを返却し、無ければ設定を読み込んで登録する
async function getSessionLoad($: EngineInterface): Promise<SessionLoad> {
  const sessionId = await $.session.id()
  return sessionLoads.get(sessionId) ?? registerSessionLoad($, sessionId)
}

// セッションの読み込みの単語の一覧を返却し、無ければ読み込んでその要素に登録する。例外で終わったら削除する
function loadSessionEntries($: EngineInterface, load: SessionLoad, loaded: LoadedSettings): Promise<Entry[]> {
  if (load.entries !== undefined) return load.entries
  const entries = loadEntries($, loaded)
  load.entries = entries
  entries.catch(() => {
    if (load.entries === entries) load.entries = undefined
  })
  return entries
}

// 同じ名前の文書が 2 件以上ある組の出所のうち、作業場所の配信元のもの
async function findOwnOriginsOfGroups($: EngineInterface, hits: Hit[], { home, cwd }: { home: string; cwd: string }): Promise<Set<string>> {
  const origins = groupSameName(hits)
    .filter((group) => group.members.length >= 2)
    .flatMap((group) => group.members.map((hit) => hit.entry.origin))
  return findOwnOrigins($, { origins, cwd, home })
}

type SelectInput = { settings: Settings; home: string; projectRoot: string }

// 記録済みのキーを受けて、該当した単語からその会話で初めて出た単語を選ぶ処理
async function selectorOf(
  $: EngineInterface,
  hits: Hit[],
  { settings, home, projectRoot }: SelectInput,
): Promise<(recorded: ReadonlySet<string>) => Selection | null> {
  const limits = {
    heading: settings.heading,
    maxItems: settings.max_items,
    maxChars: settings.max_chars,
  }
  const ownOrigins = await findOwnOriginsOfGroups($, hits, { home, cwd: projectRoot })
  return (recorded) => selectEntries(hits, recorded, { limits, ownOrigins })
}

// 該当した単語から、その会話で初めて出た単語を選んで記録に追加する。追加する単語が無ければ null
async function addSelected($: EngineInterface, hits: Hit[], loaded: SelectInput, recordId: string): Promise<Selection | null> {
  return addRecorded($, { recordId, select: await selectorOf($, hits, loaded) })
}

// 該当した単語から、その会話で初めて出た単語を選ぶ。記録には書き込まない。選ぶ単語が無ければ null
async function selectUnrecorded($: EngineInterface, hits: Hit[], loaded: SelectInput, recordId: string): Promise<Selection | null> {
  const { keys } = await readRecorded($, recordId)
  return (await selectorOf($, hits, loaded))(keys)
}

// 入った入力の context に追加した文脈があったときだけ、選んだ単語を記録に入れて表示する。記録や表示に失敗しても入った入力は止めない
async function recordEntered(
  $: EngineInterface,
  { result, selection, settings, recordId }: { result: PromptSubmitResult; selection: Selection; settings: Settings; recordId: string },
): Promise<void> {
  if (result.drop !== undefined || !(result.context ?? []).includes(selection.text)) return
  try {
    // 文脈は入っているため、記録済みのキーによらず選んだ単語を加える
    await addRecorded($, { recordId, select: () => selection })
  } catch (error) {
    logDebug($, `追加した単語を記録できません: ${describe(error)}`)
    return
  }
  showAdded($, selection, settings)
}

// 記録に追加できた単語を、利用者の画面に 1 行表示する。表示に失敗しても入力・ツールの結果・応答は止めない
function showAdded($: EngineInterface, selection: Selection, settings: Settings): void {
  if (!settings.show_added) return
  try {
    $.ui.log(renderAddedLine(selection.entries), { to: 'transcript' })
  } catch (error) {
    // テストの道具では Claude Code が失敗を受け止めるが、対話モードのセッションで例外が返っても止めない
    logDebug($, `追加した単語を表示できません: ${describe(error)}`)
  }
}

/** 入力を参照するリポジトリの `documents` と設定ファイルの `aliases` の行が指す YAML の単語と照合し、そのセッションで初めて出た単語の文脈を `context` の末尾に追加して返却する */
export async function handlePromptSubmit(
  $: EngineInterface,
  e: PromptSubmitInput,
  next: Next<PromptSubmitInput, PromptSubmitResult>,
): Promise<PromptSubmitResult> {
  if (e.command !== undefined) return next(e)

  let selection: Selection | null
  let settings: Settings
  let recordId: string
  try {
    // 読み込みはセッションの要素を置き換えて登録し、次の入力の送信までツールの呼び出しと応答の照合が使用する
    const sessionId = await $.session.id()
    const load = registerSessionLoad($, sessionId)
    const loaded = await load.settings
    if (loaded === null) return next(e)
    settings = loaded.settings
    if (!settings.enabled || !isOriginAllowed(settings.origins, e.origin.kind)) return next(e)

    const hits = filterByCondition(findHits(e.text, await loadSessionEntries($, load, loaded), settings.exclude), e.text)
    recordId = recordIdOf({
      sessionId,
      agentId: undefined,
    })
    selection = await selectUnrecorded($, hits, loaded, recordId)
  } catch (error) {
    // 想定しない例外でも入力の送信は止めない
    logDebug($, `文脈を追加できません: ${describe(error)}`)
    return next(e)
  }
  if (selection === null) return next(e)
  const result = await next({ ...e, context: [...(e.context ?? []), selection.text] })
  await recordEntered($, { result, selection, settings, recordId })
  return result
}

/** メインの会話が圧縮された後に、そのセッションの記録を消去する */
export async function handleSessionCompact(
  $: EngineInterface,
  e: SessionCompactInput,
  next: Next<SessionCompactInput, SessionCompactResult>,
): Promise<SessionCompactResult> {
  const result = await next(e)
  if (e.trigger !== 'precompute' && result.skip === undefined) {
    await clearRecorded($, recordIdOf({ sessionId: await $.session.id(), agentId: e.agentId }))
  }
  return result
}

/** `/clear` でセッションが終わったとき、そのセッションの記録を消去する */
export async function handleSessionEnd(
  $: EngineInterface,
  e: SessionEndInput,
  next: Next<SessionEndInput, SessionEndResult>,
): Promise<SessionEndResult> {
  if (e.reason === 'clear') await clearRecorded($, e.sessionId)
  sessionLoads.delete(e.sessionId)
  return next(e)
}

// 書き込ませる内容を持ち、照合しないツール
const WRITING_TOOLS = new Set(['Write', 'Edit'])

// ツールの結果の本文と引数を照合し、その会話で初めて出た単語の引用の文脈を返却する。追加しないときは null
async function quoteToolResult($: EngineInterface, e: ToolCallInput, text: string): Promise<string | null> {
  try {
    const load = await getSessionLoad($)
    const loaded = await load.settings
    if (loaded === null) return null
    const { settings, home } = loaded
    if (!settings.enabled || WRITING_TOOLS.has(e.tool) || settings.exclude_tools.includes(e.tool)) return null

    const hits = filterByCondition(findHits(text, await loadSessionEntries($, load, loaded), settings.exclude), text)
    const remaining = excludeReadingDocuments(sortByCount(hits), { e, home })
    const recordId = recordIdOf({
      sessionId: await $.session.id(),
      agentId: e.agentId,
    })
    const selection = await addSelected($, remaining, loaded, recordId)
    if (selection === null) return null
    showAdded($, selection, settings)
    return selection.text
  } catch (error) {
    // 想定しない例外でもツールの結果は止めない
    logDebug($, `引用の文脈を追加できません: ${describe(error)}`)
    return null
  }
}

// セッションの読み込みの設定の待ちの上限を返却する。設定が無い・読み込めないときは既定値
async function readTimeouts($: EngineInterface): Promise<Timeouts> {
  try {
    const loaded = await (await getSessionLoad($)).settings
    return loaded?.settings.timeouts ?? DEFAULT_TIMEOUTS
  } catch {
    // 例外の理由は、先に実行する引用の文脈の追加が debug log に出している
    return DEFAULT_TIMEOUTS
  }
}

// ツールの結果の本文の `!{名前}` の値の行を返却する。変数参照が無いとき、値を取得できないときは null
async function formatToolResultReferences($: EngineInterface, text: string): Promise<string | null> {
  const names = findReferenceNames(text)
  if (names.length === 0) return null

  const { variable_reference_ms: timeoutMs } = await readTimeouts($)
  try {
    const run = await $.process.run(['env', '-0'], { timeoutMs })
    if (run.exitCode !== 0) {
      logDebug($, `変数参照の値を取得できません: env の終了コード ${run.exitCode}`)
      return null
    }
    return formatReferenceLines(names, parseEnvOutput(run.stdout))
  } catch (error) {
    // 起動できない・待ちの上限の超過を含め、値を取得できなくてもツールの結果は止めない
    logDebug(
      $,
      `変数参照の値を取得できません: ${describe(error)}（待ちの上限 ${String(timeoutMs)}ms、設定のキー timeouts.variable_reference_ms）`,
    )
    return null
  }
}

/** ツールの結果の本文と引数を照合してその会話で初めて出た単語の文脈を、本文の `!{名前}` には同じ名前の環境変数の値を、`context` の末尾に追加して返却する */
export async function handleToolCall(
  $: EngineInterface,
  e: ToolCallInput,
  next: Next<ToolCallInput, ToolCallResult>,
): Promise<ToolCallResult> {
  const result = await next(e)
  if (result.deny !== undefined || result.isError) return result

  const resultText = typeof result.text === 'string' ? result.text : ''
  const text = [resultText, joinArgumentText(e)].filter((part) => part !== '').join('\n')
  const quote = text === '' ? null : await quoteToolResult($, e, text)
  const lines = resultText === '' ? null : await formatToolResultReferences($, resultText)
  const added = [quote, lines].filter((part): part is string => part !== null)
  if (added.length === 0) return result
  return { ...result, context: [...(result.context ?? []), ...added] }
}

// 応答の文を照合し、その会話で初めて出た単語の引用の文脈を会話に追加して、追加した単語を利用者の画面に表示する
async function quoteAnswer($: EngineInterface, e: TurnStepInput, answer: string): Promise<void> {
  try {
    const load = await getSessionLoad($)
    const loaded = await load.settings
    if (loaded === null || !loaded.settings.enabled) return

    const hits = filterByCondition(findHits(answer, await loadSessionEntries($, load, loaded), loaded.settings.exclude), answer)
    const recordId = recordIdOf({
      sessionId: await $.session.id(),
      agentId: e.agentId,
    })
    const selection = await addSelected($, sortByCount(hits), loaded, recordId)
    if (selection === null) return

    const appended = await $.session.append({
      message: {
        type: 'user',
        content: [{ type: 'text', text: selection.text }],
      },
      ...(e.agentId === undefined ? {} : { agentId: e.agentId }),
    })
    if (appended.deny !== undefined) {
      logDebug($, `引用の文脈を追加できません: ${appended.deny}`)
      return
    }
    showAdded($, selection, loaded.settings)
  } catch (error) {
    // 想定しない例外でも応答は止めない
    logDebug($, `引用の文脈を追加できません: ${describe(error)}`)
  }
}

/** モデルへの要求ごとの応答の文を照合し、その会話で初めて出た単語の文脈を `$.session.append` で会話に追加して、追加した単語を利用者の画面に表示する */
export async function* handleTurnStep(
  $: EngineInterface,
  e: TurnStepInput,
  next: StreamNext<'turn.step'>,
): AsyncGenerator<TurnStepChunk, TurnStepResult> {
  const result = yield* next(e)
  if (typeof result.answer !== 'string' || result.answer === '') return result
  await quoteAnswer($, e, result.answer)
  return result
}
