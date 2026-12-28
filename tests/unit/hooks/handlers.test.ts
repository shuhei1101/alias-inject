import type { ToolCallInput, ToolCallResult } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import {
  COMPACTED_MESSAGE,
  STEP_CHUNK,
  callTool,
  installStepWorld,
  installToolWorld,
  installWorld,
  processAnswer,
  step,
  stepResult,
  submit,
  userSettingsWithConfig,
} from './support/engine'
import type { LogLine } from './support/engine'
import { MemoryFs } from './support/memory-fs'

const CONFIG_DIR = '/home/u/.config/alias-inject'
const CONFIG_PATH = `${CONFIG_DIR}/settings.yaml`
const DEV_DOCS_PATH = '/home/u/knowledge/project-index.yaml'
const SETTINGS = userSettingsWithConfig('~/.config/alias-inject/settings.yaml')
const TERM_A_PATH = `${CONFIG_DIR}/terms/term-a.yaml`
const TERM_C_PATH = `${CONFIG_DIR}/terms/term-c.yaml`
const TERM_C_YAML = 'id: term-c\nname: Term-C\ndescription: 説明 C\n'
const VALUE_A_RUN = processAnswer('VALUE_A=value-a\0')
const VALUE_A_LINE = '変数参照の値: !{VALUE_A} = value-a'
// サブエージェント agent-1 の中の Read の呼び出し
const AGENT_READ: ToolCallInput = { tool: 'Read', tool_use_id: 't1', file_path: '/repo/sample/note.md', agentId: 'agent-1' }

// 行の `alias_type` を指定する aliases の行の YAML の行。`- id:` を `indent` 個の空白で始める。`metadata` に追加したい行を指定できる
const aliasLines = (id: string, paths: string, aliasType: string, indent: number, extraMetadata: string[] = []): string[] => {
  const pad = ' '.repeat(indent)
  return [
    `${pad}- id: ${id}`,
    `${pad}  paths: ['${paths}']`,
    `${pad}  alias_type: ${aliasType}`,
    ...(extraMetadata.length === 0 ? [] : [`${pad}  metadata:`, ...extraMetadata.map((line) => `${pad}    ${line}`)]),
  ]
}

// term の行の YAML の行
const termAliasLines = (id: string, paths: string, indent: number): string[] => {
  return aliasLines(id, paths, 'term', indent)
}

type FsOptions = {
  /** 設定ファイルの `global` に追加する行（字下げなし） */
  globalExtra?: string[]
  /** 設定ファイルの `global.aliases` に追加する行（字下げ込み） */
  extraAliases?: string[]
  /** 配置すると設定ファイルの `global.repositories` が指す project-index.yaml の行（字下げ込み） */
  devDocs?: string[]
  /** 設定ファイルの `global.aliases` の term の要素の `paths` */
  termPaths?: string
}

// 設定ファイルと用語の YAML（term-a・term-b）を持つファイル表
const makeFs = (options: FsOptions = {}): MemoryFs => {
  const config = [
    'global:',
    ...(options.globalExtra ?? []).map((line) => `  ${line}`),
    ...(options.devDocs === undefined ? [] : ['  repositories:', '    - config: ~/knowledge/project-index.yaml']),
    '  aliases:',
    ...termAliasLines('terms', options.termPaths ?? 'terms/*.yaml', 4),
    ...(options.extraAliases ?? []),
  ].join('\n')
  const fs = new MemoryFs({
    [CONFIG_PATH]: config,
    [TERM_A_PATH]: 'id: term-a\nname: Term-A\naliases: [用語エー]\ndescription: 説明 A\n',
    [`${CONFIG_DIR}/terms/term-b.yaml`]: 'id: term-b\nname: Term-B\ndescription: 説明 B\n',
  })
  if (options.devDocs !== undefined) fs.write(DEV_DOCS_PATH, options.devDocs.join('\n'))
  return fs
}

// 指定したパスとキーを両方含む debug log の行
const debugLines = (logs: LogLine[], path: string, key: string): LogLine[] => {
  return logs.filter((line) => line.to === 'debug' && line.text.includes(path) && line.text.includes(key))
}

// enabled が false のときはそのまま返却する（正常系）
test('test_handle_prompt_submit_when_disabled', async ($, on) => {
  // 準備
  const fs = makeFs({
    globalExtra: ['enabled: false'],
    devDocs: ['documents:', ...termAliasLines('repo-terms', 'terms/*.yaml', 2)],
  })
  fs.write('/home/u/knowledge/terms/term-c.yaml', 'id: term-c\nname: Term-C\ndescription: 説明 C\n')
  installWorld(on, { fs, settings: SETTINGS })

  // 実行
  const result = await submit($, 'term-a とは')

  // 検証
  expect(result.text).toBe('term-a とは')
  expect(result.context ?? []).toEqual([])
  expect(fs.reads).toContain(CONFIG_PATH)
  expect(fs.reads.filter((path) => path !== CONFIG_PATH)).toEqual([])
})

// 他のフックが追加した文脈を残して末尾に追加する（正常系）
test('test_handle_prompt_submit_when_context_given', async ($, on) => {
  // 準備
  installWorld(on, { fs: makeFs(), settings: SETTINGS })

  // 実行
  const result = await submit($, 'term-a とは', { context: ['other'] })

  // 検証
  expect(result.context?.length).toBe(2)
  expect(result.context?.[0]).toBe('other')
  expect(result.context?.[1]).toContain('Term-A')
})

// 除外した設定の値と aliases の行は、読み込みの結果が変わらないうち 1 回だけ debug log に出す（正常系）
test('test_handle_prompt_submit_when_settings_warned', async ($, on) => {
  // 準備
  const memoAlias = aliasLines('memo', 'memo/*.yaml', 'memo', 4)
  const badAlias = aliasLines('bad', 'terms/*.yaml', 'term', 2, ["name: ''"])
  const fs = makeFs({ extraAliases: memoAlias, devDocs: ['documents:', ...badAlias] })
  const world = installWorld(on, { fs, settings: SETTINGS })

  // 実行
  await submit($, 'term-a とは')
  await submit($, 'term-b とは')

  // 検証
  expect(debugLines(world.logs, CONFIG_PATH, 'alias_type').length).toBe(1)
  expect(debugLines(world.logs, DEV_DOCS_PATH, 'metadata.name').length).toBe(1)
})

// 照合条件に該当しない単語の文脈を追加せず、記録にも入れない（正常系）
test('test_handle_prompt_submit_when_inject_condition', async ($, on) => {
  // 準備
  const fs = makeFs()
  fs.write(
    `${CONFIG_DIR}/terms/term-c.yaml`,
    'id: term-c\nname: Term-C\ndescription: 説明 C\ninject_when:\n  field: text\n  op: not_contains\n  values: [Python]\n',
  )
  installWorld(on, { fs, settings: SETTINGS })

  // 実行
  const first = await submit($, 'term-a と term-c を Python で')
  const second = await submit($, 'term-c を tsx で')

  // 検証
  expect(first.context?.length).toBe(1)
  expect(first.context?.[0]).toContain('Term-A')
  expect(first.context?.[0]).not.toContain('Term-C')
  // 記録に入っていないため、次の入力で追加される
  expect(second.context?.length).toBe(1)
  expect(second.context?.[0]).toContain('Term-C')
})

// 作業場所が scope.cwd に該当しない行の YAML を読み込まず、その単語の文脈を追加しない（正常系）
test('test_handle_prompt_submit_when_cwd_scoped', async ($, on) => {
  // 準備
  const termSPath = `${CONFIG_DIR}/scoped/term-s.yaml`
  const fs = makeFs({ extraAliases: [...termAliasLines('scoped', 'scoped/*.yaml', 4), '      scope:', '        cwd: [/repo/other/**]'] })
  fs.write(termSPath, 'id: term-s\nname: Term-S\ndescription: 説明 S\n')
  installWorld(on, { fs, settings: SETTINGS, projectRoot: '/repo/sample' })

  // 実行
  const result = await submit($, 'term-a と term-s')

  // 検証
  expect(result.context?.length).toBe(1)
  expect(result.context?.[0]).toContain('Term-A')
  expect(result.context?.[0]).not.toContain('Term-S')
  expect(fs.reads).not.toContain(termSPath)
})

const SOURCE_SETTINGS_PATH = '/home/u/pi/settings.yaml'

// 設定ファイルの repositories に指定したフォルダの project-index.yaml を並べ、各フォルダに 1 つの YAML を配置したファイル表
const makeRepositoriesFs = (repos: { dir: string; aliasType: string; file: string; text: string }[]): MemoryFs => {
  const config = ['global:', '  repositories:', ...repos.map(({ dir }) => `    - config: ${dir}/project-index.yaml`)].join('\n')
  const fs = new MemoryFs({ [CONFIG_PATH]: config })
  for (const { dir, aliasType, file, text } of repos) {
    fs.write(`${dir}/project-index.yaml`, ['documents:', ...aliasLines('rows', 'docs/*.yaml', aliasType, 2)].join('\n'))
    fs.write(`${dir}/docs/${file}`, text)
  }
  return fs
}

// /repo/other の term-o と /repo/sample の term-a を持つファイル表
const makeOtherAndSampleFs = (): MemoryFs => {
  return makeRepositoriesFs([
    { dir: '/repo/other', aliasType: 'term', file: 'term-o.yaml', text: 'id: term-o\nname: Term-O\ndescription: 説明 O\n' },
    { dir: '/repo/sample', aliasType: 'term', file: 'term-a.yaml', text: 'id: term-a\nname: Term-A\ndescription: 説明 A\n' },
  ])
}

// 作業場所が配信元の scope.read に該当しないリポジトリの行の YAML を読み込まず、その単語の文脈を追加しない（正常系）
test('test_handle_prompt_submit_when_source_scoped', async ($, on) => {
  // 準備
  const fs = makeOtherAndSampleFs()
  fs.write(SOURCE_SETTINGS_PATH, ['sources:', '  - config: /repo/other/project-index.yaml', '    scope:', '      read: [/repo/other/**]'].join('\n'))
  installWorld(on, { fs, settings: SETTINGS, projectRoot: '/repo/sample', env: { PROJECT_INDEX_CONFIG: SOURCE_SETTINGS_PATH } })

  // 実行
  const result = await submit($, 'term-a と term-o')

  // 検証
  expect(result.context?.length).toBe(1)
  expect(result.context?.[0]).toContain('Term-A')
  expect(result.context?.[0]).not.toContain('Term-O')
  expect(fs.reads).not.toContain('/repo/other/docs/term-o.yaml')
})

// project-index の端末の設定を読み込めないときは配信元で絞らず、debug log に 1 回だけ出す（異常系）
test('test_handle_prompt_submit_when_source_settings_unreadable', async ($, on) => {
  // 準備
  const fs = makeOtherAndSampleFs()
  fs.write(SOURCE_SETTINGS_PATH, 'sources: [')
  const world = installWorld(on, { fs, settings: SETTINGS, projectRoot: '/repo/sample', env: { PROJECT_INDEX_CONFIG: SOURCE_SETTINGS_PATH } })

  // 実行
  const first = await submit($, 'term-a と term-o')
  world.sessionId = 's2'
  const second = await submit($, 'term-a と term-o')

  // 検証
  for (const result of [first, second]) {
    expect(result.context?.[0]).toContain('Term-A')
    expect(result.context?.[0]).toContain('Term-O')
  }
  expect(world.logs.filter((line) => line.to === 'debug' && line.text.includes(SOURCE_SETTINGS_PATH)).length).toBe(1)
})

// 同じ名前の文書は作業場所の配信元の文書だけを追加し、組の全ての文書を記録する（正常系）
test('test_handle_prompt_submit_when_same_name_documents', async ($, on) => {
  // 準備
  const fs = makeRepositoriesFs([
    { dir: '/repo/a', aliasType: 'doc', file: 'doc-a.yaml', text: 'id: doc-a\nname: doc-same\ndescription: a の文書\n' },
    { dir: '/repo/b', aliasType: 'doc', file: 'doc-b.yaml', text: 'id: doc-b\nname: doc-same\ndescription: b の文書\n' },
  ])
  fs.write('/repo/b/.git/HEAD', 'ref: refs/heads/develop\n')
  installWorld(on, { fs, settings: SETTINGS, projectRoot: '/repo/b' })

  // 実行
  const first = await submit($, 'doc-same とは')
  const second = await submit($, 'doc-same とは')

  // 検証
  expect(first.context?.length).toBe(1)
  expect(first.context?.[0]).toContain('b の文書')
  expect(first.context?.[0]).not.toContain('a の文書')
  expect(second.context ?? []).toEqual([])
})

// 圧縮されたら記録を消去する（正常系）
test('test_handle_session_compact', async ($, on) => {
  // 準備
  installWorld(on, { fs: makeFs(), settings: SETTINGS })
  await submit($, 'term-a とは')

  for (const trigger of ['manual', 'auto', 'plugin'] as const) {
    // 実行
    const compacted = await $.session.compact({ trigger, messages: [COMPACTED_MESSAGE] })
    const after = await submit($, 'term-a とは')

    // 検証
    expect(compacted.skip).toBeUndefined()
    expect(compacted.messages).toEqual([COMPACTED_MESSAGE])
    expect(after.context?.length).toBe(1)
  }
})

// 圧縮されなかったときは記録を残す（正常系）
test('test_handle_session_compact_when_not_compacted', async ($, on) => {
  // 準備
  const world = installWorld(on, { fs: makeFs(), settings: SETTINGS })
  const before = await submit($, 'term-a とは')

  // 実行
  // 圧縮の事前の計算、圧縮の見送りの 2 通りを順に発生させる
  await $.session.compact({ trigger: 'precompute', messages: [COMPACTED_MESSAGE] })
  world.compactResult = { skip: 'not compacted' }
  const skipped = await $.session.compact({ trigger: 'manual', messages: [COMPACTED_MESSAGE] })
  const after = await submit($, 'term-a とは')

  // 検証
  expect(before.context?.length).toBe(1)
  expect(skipped.skip).toBe('not compacted')
  expect(after.context ?? []).toEqual([])
})

// サブエージェントの圧縮はそのサブエージェントの記録だけを消去する（正常系）
test('test_handle_session_compact_when_subagent', async ($, on) => {
  // 準備
  // s1 の記録と、s1 と agent-1 の組の記録に term-a を入れる
  const world = installToolWorld(on, { fs: makeFs(), settings: SETTINGS })
  world.answer = { result: 'r', text: 'term-a' }
  await submit($, 'term-a とは')
  const beforeAgent = await callTool($, AGENT_READ)

  // 実行
  await $.session.compact({ trigger: 'auto', agentId: 'agent-1', messages: [COMPACTED_MESSAGE] })
  const afterAgent = await callTool($, AGENT_READ)
  const afterMain = await submit($, 'term-a とは')

  // 検証
  // s1 と agent-1 の組の記録は消え、term-a の文脈がもう一度追加される
  expect(beforeAgent.context?.length).toBe(1)
  expect(afterAgent.context?.length).toBe(1)
  expect(afterAgent.context?.[0]).toContain('Term-A')
  // s1 の記録は残り、文脈は追加されない
  expect(afterMain.context ?? []).toEqual([])
})

// aliases の行の glob が設定ファイルにヒットしても、その行の他の単語の文脈を追加する（正常系）
test('test_handle_prompt_submit_when_alias_paths_match_config', async ($, on) => {
  // 準備
  // 設定ファイルと同じフォルダに term-a.yaml を配置し、paths: '*.yaml' が設定ファイル自身にもヒットするようにする
  const fs = makeFs({ termPaths: '*.yaml' })
  fs.write(`${CONFIG_DIR}/term-a.yaml`, 'id: term-a\nname: Term-A\ndescription: 説明 A\n')
  const world = installWorld(on, { fs, settings: SETTINGS })

  // 実行
  const result = await submit($, 'term-a とは')

  // 検証
  expect(result.context?.length).toBe(1)
  expect(result.context?.[0]).toContain('Term-A')
  expect(world.logs.filter((line) => line.text.includes('照合から除外しました') && !line.text.includes('が空です'))).toEqual([])
})

// `clear` のときだけ、終わるセッション（e.sessionId）の記録を消去する（正常系）
test('test_handle_session_end_when_clear', async ($, on) => {
  // 準備
  // s1 と s2 の記録に term-a を入れ、$.session.id() は s1 に戻す
  const world = installWorld(on, { fs: makeFs(), settings: SETTINGS })
  await submit($, 'term-a とは')
  world.sessionId = 's2'
  await submit($, 'term-a とは')
  world.sessionId = 's1'

  // 実行
  await $.session.end({ reason: 'prompt_input_exit', sessionId: 's2', resume: { id: 's2' } })
  world.sessionId = 's2'
  const s2AfterExit = await submit($, 'term-a とは')
  world.sessionId = 's1'
  await $.session.end({ reason: 'clear', sessionId: 's2', resume: { id: 's2' } })
  const s1AfterClear = await submit($, 'term-a とは')
  world.sessionId = 's2'
  const s2AfterClear = await submit($, 'term-a とは')

  // 検証
  // prompt_input_exit では s2 の記録が残り、文脈は追加されない
  expect(s2AfterExit.context ?? []).toEqual([])
  // clear では s2 だけが消え、s1 の記録は残る
  expect(s1AfterClear.context ?? []).toEqual([])
  expect(s2AfterClear.context?.length).toBe(1)
})

// 終わったセッションの読み込みを削除し、次のツールの呼び出しで再読み込みする（正常系）
test('test_handle_session_end_clears_load', async ($, on) => {
  // 準備
  const fs = makeFs()
  const world = installToolWorld(on, { fs, settings: SETTINGS })
  await submit($, 'こんにちは')
  fs.write(TERM_C_PATH, TERM_C_YAML)
  await $.session.end({ reason: 'prompt_input_exit', sessionId: 's1', resume: { id: 's1' } })
  world.answer = { result: 'r', text: 'term-c' }

  // 実行
  const result = await callTool($)

  // 検証
  expect(result.context?.length).toBe(1)
  expect(result.context?.[0]).toContain('Term-C')
})

// 他のフックが追加した文脈を残し、本文と ref を変えずに末尾に追加する（正常系）
test('test_handle_tool_call_when_context_given', async ($, on) => {
  // 準備
  const world = installToolWorld(on)
  world.answer = { result: 'r', text: '本文 !{VALUE_A}', ref: 1, context: ['other'] }
  world.run = VALUE_A_RUN

  // 実行
  const result = await callTool($)

  // 検証
  expect(result.context).toEqual(['other', '変数参照の値: !{VALUE_A} = value-a'])
  expect(result.text).toBe('本文 !{VALUE_A}')
  expect(result.ref).toBe(1)
  expect(world.runs).toEqual([{ argv: ['env', '-0'], timeoutMs: 10000 }])
})

// deny・エラーの結果・本文が無い結果・単語も変数参照も無い結果はそのまま返却する（正常系）
test('test_handle_tool_call_when_skipped', async ($, on) => {
  // 準備
  const world = installToolWorld(on, { fs: makeFs(), settings: SETTINGS })
  world.run = VALUE_A_RUN
  const answers: ToolCallResult[] = [
    { deny: 'no' },
    { result: 'r', text: 'term-a と !{VALUE_A}', isError: true },
    { result: 'r' },
    { result: 'r', text: '単語も変数参照も無い本文' },
  ]

  for (const answer of answers) {
    // 実行
    world.answer = answer
    const result = await callTool($)

    // 検証
    expect(result).toEqual(answer)
  }
  expect(world.runs).toEqual([])
  // 記録に入っていないため、入力の送信で term-a の文脈が追加される
  expect((await submit($, 'term-a とは')).context?.length).toBe(1)
})

// 引用の文脈を先に、値の行を後に追加し、メインの会話の記録に入れる（正常系）
test('test_handle_tool_call_when_quote_added', async ($, on) => {
  // 準備
  const world = installToolWorld(on, { fs: makeFs(), settings: SETTINGS })
  world.answer = { result: 'r', text: 'term-a と !{VALUE_A}', context: ['other'] }
  world.run = VALUE_A_RUN

  // 実行
  const result = await callTool($, { tool: 'Read', tool_use_id: 't1', file_path: '/repo/sample/note.md' })

  // 検証
  expect(result.context?.length).toBe(3)
  expect(result.context?.[0]).toBe('other')
  expect(result.context?.[1]).toContain('Term-A')
  expect(result.context?.[2]).toBe(VALUE_A_LINE)
  // メインの会話の記録に入ったため、入力の送信では追加されない
  expect((await submit($, 'term-a とは')).context ?? []).toEqual([])
})

// exclude_tools のツールは単語を読み込まずにそのまま返却する（正常系）
test('test_handle_tool_call_when_tool_excluded', async ($, on) => {
  // 準備
  const fs = makeFs({ globalExtra: ['exclude_tools: [Bash]'] })
  const world = installToolWorld(on, { fs, settings: SETTINGS })
  const answer = { result: 'r', text: 'term-a を表示' }
  world.answer = answer

  // 実行
  const result = await callTool($, { tool: 'Bash', tool_use_id: 't1', command: 'cat note.md' })

  // 検証
  expect(result).toEqual(answer)
  expect(fs.reads).not.toContain(TERM_A_PATH)
})

// ツールの結果の本文で照合条件を評価する（正常系）
test('test_handle_tool_call_when_inject_condition', async ($, on) => {
  // 準備
  const fs = makeFs()
  fs.write(
    `${CONFIG_DIR}/terms/term-c.yaml`,
    'id: term-c\nname: Term-C\ndescription: 説明 C\ninject_when:\n  field: text\n  op: contains\n  values: [tsx]\n',
  )
  const world = installToolWorld(on, { fs, settings: SETTINGS })
  const firstAnswer = { result: 'r', text: 'term-c の説明' }

  // 実行
  world.answer = firstAnswer
  const first = await callTool($)
  world.answer = { result: 'r', text: 'term-c を tsx で使用する' }
  const second = await callTool($)

  // 検証
  expect(first).toEqual(firstAnswer)
  expect(second.context?.length).toBe(1)
  expect(second.context?.[0]).toContain('Term-C')
})

// agentId のある呼び出しはセッションと agentId の組の記録で照合する（正常系）
test('test_handle_tool_call_when_in_subagent', async ($, on) => {
  // 準備
  // メインの会話（s1）の記録には term-a が入っている
  const world = installToolWorld(on, { fs: makeFs(), settings: SETTINGS })
  await submit($, 'term-a とは')
  world.answer = { result: 'r', text: 'term-a' }

  // 実行
  const result = await callTool($, AGENT_READ)
  const again = await callTool($, AGENT_READ)

  // 検証
  expect(result.context?.length).toBe(1)
  expect(result.context?.[0]).toContain('Term-A')
  // s1 と agent-1 の組の記録に入ったため、同じサブエージェントでは再び追加されない
  expect(again).toEqual(world.answer)
})

// 終了コードが 0 以外・例外のときは debug log に出してそのまま返却する（異常系）
test('test_handle_tool_call_when_process_failed', async ($, on) => {
  // 準備
  const world = installToolWorld(on)
  const answer = { result: 'r', text: '本文 !{VALUE_A}' }
  world.answer = answer
  const debugLines = () => world.logs.filter((line) => line.to === 'debug')

  // 実行
  // 終了コード 3 で終わる
  world.run = processAnswer('', 3)
  const exited = await callTool($)
  const exitLogs = debugLines().filter((line) => line.text.includes('3'))
  world.logs.length = 0
  // 子プロセスの例外（起動できない）
  world.run = { deny: 'spawn env ENOENT' }
  const failed = await callTool($)
  const failedLogs = debugLines().filter((line) => line.text.includes('spawn env ENOENT'))

  // 検証
  expect(exited).toEqual(answer)
  expect(exitLogs.length).toBe(1)
  expect(failed).toEqual(answer)
  expect(failedLogs.length).toBe(1)
  expect(failedLogs[0]?.text).toContain('10000ms')
  expect(failedLogs[0]?.text).toContain('timeouts.variable_reference_ms')
})

// 設定ファイルに記載した待ちの上限で `env` を待つ（正常系）
test('test_handle_tool_call_when_timeout_configured', async ($, on) => {
  // 準備
  const fs = makeFs({ globalExtra: ['timeouts:', '  variable_reference_ms: 3000'] })
  const world = installToolWorld(on, { fs, settings: SETTINGS })
  world.answer = { result: 'r', text: '本文 !{VALUE_A}' }
  world.run = VALUE_A_RUN

  // 実行
  const result = await callTool($)

  // 検証
  expect(result.context).toEqual([VALUE_A_LINE])
  expect(world.runs).toEqual([{ argv: ['env', '-0'], timeoutMs: 3000 }])
})

// 設定の読み込みが例外になっても、既定の待ちの上限で値の行を追加する（異常系）
test('test_handle_tool_call_when_settings_failed', async ($, on) => {
  // 準備
  const world = installToolWorld(on)
  // HOME の無い環境
  mock.env(on, {})
  on('session.id', () => ({ value: 's1' }))
  world.answer = { result: 'r', text: '本文 !{VALUE_A}' }
  world.run = VALUE_A_RUN

  // 実行
  const result = await callTool($)

  // 検証
  expect(world.logs.some((line) => line.to === 'debug' && line.text.includes('環境変数 HOME がありません'))).toBe(true)
  expect(result.context).toEqual([VALUE_A_LINE])
  expect(world.runs).toEqual([{ argv: ['env', '-0'], timeoutMs: 10000 }])
})

// 記録の書き込みが上限まで失敗したら、引用の文脈を追加せずに値の行だけを追加する（異常系）
test('test_handle_tool_call_when_record_conflicts_exhausted', async ($, on) => {
  // 準備
  const world = installToolWorld(on, { fs: makeFs(), settings: SETTINGS })
  world.answer = { result: 'r', text: 'term-a と !{VALUE_A}', context: ['other'] }
  world.run = VALUE_A_RUN
  // ifVersion を付けた書き込みには常に一致しなかったと返却する
  on('state.set', (_, e, next) => {
    if (e.ifVersion !== undefined) return { value: { isSet: false, version: e.ifVersion + 1 } }
    return next(e)
  })

  // 実行
  const result = await callTool($, { tool: 'Read', tool_use_id: 't1', file_path: '/repo/sample/note.md' })

  // 検証
  expect(result.context).toEqual(['other', VALUE_A_LINE])
  expect(world.logs.filter((line) => line.to === 'debug').length).toBeGreaterThan(0)
})

// Write・Edit は引数も結果の本文も照合せず、他のツールは本文の無い結果でも引数だけを照合する（正常系）
test('test_handle_tool_call_when_written_content', async ($, on) => {
  // 準備
  const world = installToolWorld(on, { fs: makeFs(), settings: SETTINGS })
  const writeAnswer = { result: 'r', text: 'File created' }
  const editAnswer = { result: 'r', text: 'term-a を更新した' }

  // 実行
  world.answer = writeAnswer
  const written = await callTool($, { tool: 'Write', tool_use_id: 't1', file_path: '/repo/sample/note.md', content: 'term-a の説明' })
  world.answer = editAnswer
  const edited = await callTool($, {
    tool: 'Edit',
    tool_use_id: 't2',
    file_path: '/repo/sample/note.md',
    old_string: 'x',
    new_string: 'term-a の説明',
  })
  // 別のセッションで、本文の無い MCP の書き込みのツールを呼ぶ
  if (world.files !== undefined) world.files.sessionId = 's2'
  world.answer = { result: 'r' }
  const mcpWritten = await callTool($, { tool: 'mcp__x__write', tool_use_id: 't1', items: [{ body: 'term-b の説明' }] })
  if (world.files !== undefined) world.files.sessionId = 's1'

  // 検証
  expect(written).toEqual(writeAnswer)
  expect(edited).toEqual(editAnswer)
  expect(mcpWritten.text).toBeUndefined()
  expect(mcpWritten.context?.length).toBe(1)
  expect(mcpWritten.context?.[0]).toContain('Term-B')
  expect(mcpWritten.context?.[0]).not.toContain('Term-A')
  // 最初のセッションの記録は空のため、入力の送信で term-a の文脈が追加される
  expect((await submit($, 'term-a とは')).context?.length).toBe(1)
})

// Write・Edit でも、結果の本文の変数参照の値の行は追加する（正常系）
test('test_handle_tool_call_when_writing_tool_has_reference', async ($, on) => {
  // 準備
  const world = installToolWorld(on, { fs: makeFs(), settings: SETTINGS })
  world.answer = { result: 'r', text: 'term-a と !{VALUE_A}' }
  world.run = VALUE_A_RUN

  // 実行
  const result = await callTool($, { tool: 'Write', tool_use_id: 't1', file_path: '/repo/sample/note.md', content: '' })

  // 検証
  expect(result.context).toEqual([VALUE_A_LINE])
  expect(transcriptLines(world.logs)).toEqual([])
  // 記録に入っていないため、入力の送信で term-a の文脈が追加される
  expect((await submit($, 'term-a とは')).context?.length).toBe(1)
})

// 直前の入力の送信が読み込んだ単語の一覧で照合し、ファイルの一覧を確認しない（正常系）
test('test_handle_tool_call_uses_submit_load', async ($, on) => {
  // 準備
  const fs = makeFs()
  const world = installToolWorld(on, { fs, settings: SETTINGS })
  await submit($, 'こんにちは')
  fs.write(TERM_C_PATH, TERM_C_YAML)
  world.answer = { result: 'r', text: 'term-a と term-c' }
  const listsBefore = fs.listings

  // 実行
  const first = await callTool($)
  const listsDuringFirst = fs.listings - listsBefore
  await submit($, '次へ')
  const second = await callTool($)

  // 検証
  expect(first.context?.length).toBe(1)
  expect(first.context?.[0]).toContain('Term-A')
  expect(first.context?.[0]).not.toContain('Term-C')
  expect(listsDuringFirst).toBe(0)
  expect(second.context?.length).toBe(1)
  expect(second.context?.[0]).toContain('Term-C')
})

// そのセッションで入力の送信が無ければ読み込み、結果を次の呼び出しで使用する（正常系）
test('test_handle_tool_call_when_not_submitted', async ($, on) => {
  // 準備
  const fs = makeFs()
  const world = installToolWorld(on, { fs, settings: SETTINGS })
  world.answer = { result: 'r', text: 'term-a' }

  // 実行
  const first = await callTool($)
  const listsAfterFirst = fs.listings
  world.answer = { result: 'r', text: '説明' }
  await callTool($)

  // 検証
  expect(first.context?.length).toBe(1)
  expect(first.context?.[0]).toContain('Term-A')
  expect(listsAfterFirst).toBeGreaterThan(0)
  expect(fs.listings).toBe(listsAfterFirst)
})

// 直前の入力の送信が設定を読み込めなかったときは、次の入力の送信まで引用の文脈を追加しない（異常系）
test('test_handle_tool_call_when_submit_config_unreadable', async ($, on) => {
  // 準備
  const fs = makeFs()
  const config = fs.read(CONFIG_PATH)
  fs.write(CONFIG_PATH, 'global: [')
  const world = installToolWorld(on, { fs, settings: SETTINGS })
  await submit($, 'こんにちは')
  fs.write(CONFIG_PATH, config)
  world.answer = { result: 'r', text: 'term-a' }

  // 実行
  const first = await callTool($)
  await submit($, '次へ')
  const second = await callTool($)

  // 検証
  expect(first).toEqual({ result: 'r', text: 'term-a' })
  expect(second.context?.length).toBe(1)
  expect(second.context?.[0]).toContain('Term-A')
})

// 初めて出た単語の文脈を user の行で追加し、チャンクと結果を変えない（正常系）
test('test_handle_turn_step', async ($, on) => {
  // 準備
  const world = installStepWorld(on, { fs: makeFs(), settings: SETTINGS })
  world.answer = 'term-a の説明'

  // 実行
  const { chunks, result } = await step($)

  // 検証
  expect(chunks).toEqual([STEP_CHUNK])
  expect(result).toEqual(stepResult('term-a の説明', { turnId: 't-1', index: 0 }))
  const rows = world.appended()
  expect(rows.length).toBe(1)
  expect(rows[0]?.message).toMatchObject({ type: 'user' })
  expect(JSON.stringify(rows[0]?.message)).toContain('Term-A')
  expect(rows[0]?.agentId).toBeUndefined()
  // $.session.id() の記録に入ったため、入力の送信では追加されない
  expect((await submit($, 'term-a とは')).context ?? []).toEqual([])
})

// agentId のある要求はその組の記録で照合し、同じ agentId で行を追加する（正常系）
test('test_handle_turn_step_when_in_subagent', async ($, on) => {
  // 準備
  const world = installStepWorld(on, { fs: makeFs(), settings: SETTINGS })
  world.answer = 'term-a の説明'

  // 実行
  await step($, 'agent-1')
  const again = await step($, 'agent-1')

  // 検証
  const rows = world.appended()
  expect(rows.length).toBe(1)
  expect(rows[0]?.agentId).toBe('agent-1')
  expect(JSON.stringify(rows[0]?.message)).toContain('Term-A')
  expect(again.result.answer).toBe('term-a の説明')
  // s1 の記録は空のため、入力の送信で追加される
  expect((await submit($, 'term-a とは')).context?.length).toBe(1)
})

// 直前の入力の送信が読み込んだ単語の一覧で照合し、ファイルの一覧を確認しない（正常系）
test('test_handle_turn_step_uses_submit_load', async ($, on) => {
  // 準備
  const fs = makeFs()
  const world = installStepWorld(on, { fs, settings: SETTINGS })
  await submit($, 'こんにちは')
  fs.write(TERM_C_PATH, TERM_C_YAML)
  world.answer = 'term-a と term-c'
  const listsBefore = fs.listings

  // 実行
  await step($)
  const listsDuringFirst = fs.listings - listsBefore
  const firstRows = world.appended().map((row) => JSON.stringify(row.message))
  await submit($, '次へ')
  await step($)

  // 検証
  expect(firstRows.length).toBe(1)
  expect(firstRows[0]).toContain('Term-A')
  expect(firstRows[0]).not.toContain('Term-C')
  expect(listsDuringFirst).toBe(0)
  const rows = world.appended()
  expect(rows.length).toBe(2)
  expect(JSON.stringify(rows[1]?.message)).toContain('Term-C')
})

// 見える文の無い応答・enabled が false・記録済みの単語だけの応答では行を追加しない（正常系）
test('test_handle_turn_step_when_skipped', async ($, on) => {
  // 準備
  const disabledFs = makeFs({ globalExtra: ['enabled: false'] })
  const fs = makeFs()
  const world = installStepWorld(on, { fs, settings: SETTINGS })
  const cases: { answer: string; prepare: () => Promise<void> }[] = [
    { answer: '', prepare: async () => {} },
    {
      answer: 'term-a',
      prepare: async () => {
        fs.write(CONFIG_PATH, disabledFs.read(CONFIG_PATH))
      },
    },
    {
      answer: 'term-a',
      prepare: async () => {
        fs.write(CONFIG_PATH, makeFs().read(CONFIG_PATH))
        world.files.sessionId = 's2'
        await submit($, 'term-a とは')
      },
    },
  ]

  for (const item of cases) {
    // 実行
    await item.prepare()
    world.answer = item.answer
    const { result } = await step($)

    // 検証
    expect(result).toEqual(stepResult(item.answer, { turnId: 't-1', index: 0 }))
  }
  expect(world.appended().length).toBe(0)
})

// 行の追加を拒まれたら debug log に出して結果を返却する（異常系）
test('test_handle_turn_step_when_append_denied', async ($, on) => {
  // 準備
  const world = installStepWorld(on, { fs: makeFs(), settings: SETTINGS })
  world.answer = 'term-a の説明'
  world.denyAppend = 'refused'

  // 実行
  const { result } = await step($)

  // 検証
  expect(result).toEqual(stepResult('term-a の説明', { turnId: 't-1', index: 0 }))
  expect(world.files.logs.filter((line) => line.to === 'debug' && line.text.includes('refused')).length).toBe(1)
  expect(transcriptLines(world.files.logs)).toEqual([])
})

// 利用者の画面に出した行（`to: transcript`）
const transcriptLines = (logs: LogLine[]): string[] => {
  return logs.filter((line) => line.to === 'transcript').map((line) => line.text)
}

// 文脈を追加したときは、追加した単語を transcript に 1 行表示する（正常系）
test('test_handle_prompt_submit_shows_added', async ($, on) => {
  // 準備
  const world = installWorld(on, { fs: makeFs(), settings: SETTINGS })

  // 実行
  await submit($, 'term-a とは')
  const first = transcriptLines(world.logs)
  await submit($, 'term-a とは')

  // 検証
  expect(first).toEqual(['Term-A'])
  expect(transcriptLines(world.logs)).toEqual(first)
})

// next が drop を返却した回は記録にも表示にも入れず、次の入力で文脈を追加する（異常系）
test('test_handle_prompt_submit_when_dropped', async ($, on) => {
  // 準備
  const world = installWorld(on, { fs: makeFs(), settings: SETTINGS })
  // 1 回目の入力だけ、Claude Code が入力を入れずに返却する
  world.submitAnswer = () => {
    world.submitAnswer = undefined
    return { drop: 'stopped' }
  }

  // 実行
  const first = await submit($, 'term-a とは')
  const firstLines = transcriptLines(world.logs)
  const second = await submit($, 'term-a とは')
  const third = await submit($, 'term-a とは')

  // 検証
  expect(first.drop).toBe('stopped')
  expect(firstLines).toEqual([])
  expect(second.context?.[0]).toContain('Term-A')
  expect(transcriptLines(world.logs)).toEqual(['Term-A'])
  // 2 回目で記録に入ったため、3 回目は追加しない
  expect(third.context).toBeUndefined()
})

// next の結果の context に追加した文脈が無い回は記録にも表示にも入れない（異常系）
test('test_handle_prompt_submit_when_context_not_entered', async ($, on) => {
  // 準備
  const world = installWorld(on, { fs: makeFs(), settings: SETTINGS })
  // 1 回目の入力だけ、文脈を入れずに入力を入れる
  world.submitAnswer = (e) => {
    world.submitAnswer = undefined
    return { text: e.text }
  }

  // 実行
  await submit($, 'term-a とは')
  const firstLines = transcriptLines(world.logs)
  const second = await submit($, 'term-a とは')
  const third = await submit($, 'term-a とは')

  // 検証
  expect(firstLines).toEqual([])
  expect(second.context?.[0]).toContain('Term-A')
  expect(third.context).toBeUndefined()
})

// next の後の記録の書き込みで ifVersion が一致しなかったら、再読み込みして今回のキーを加えて書き込み直す（正常系）
test('test_handle_prompt_submit_when_record_conflicted', async ($, on) => {
  // 準備
  const world = installWorld(on, { fs: makeFs(), settings: SETTINGS })
  const written: unknown[] = []
  let interrupted = false
  // 1 回目の ifVersion 付きの書き込みは、同じ記録へ別のキーを書き込んで version を進め、一致しなかったと返却する
  on('state.set', async (_, e, next) => {
    if (e.ifVersion !== undefined && !interrupted) {
      interrupted = true
      const other = await next({ ...e, value: ['other-key'] })
      const version = 'value' in other ? (other.value?.version ?? e.ifVersion + 1) : e.ifVersion + 1
      return { value: { isSet: false, version } }
    }
    written.push(e.value)
    return next(e)
  })

  // 実行
  const first = await submit($, 'term-a とは')
  const second = await submit($, 'term-a とは')

  // 検証
  expect(first.context?.[0]).toContain('Term-A')
  expect(transcriptLines(world.logs)).toEqual(['Term-A'])
  const last = written.at(-1)
  expect(Array.isArray(last) && last.includes('other-key')).toBe(true)
  expect(second.context).toBeUndefined()
})

// next の後の記録の書き込みが上限まで一致しなかったら、表示せずに next の結果を返却する（異常系）
test('test_handle_prompt_submit_when_record_conflicts_exhausted', async ($, on) => {
  // 準備
  const world = installWorld(on, { fs: makeFs(), settings: SETTINGS })
  // ifVersion を付けた書き込みには常に一致しなかったと返却する
  on('state.set', (_, e, next) => {
    if (e.ifVersion !== undefined) return { value: { isSet: false, version: e.ifVersion + 1 } }
    return next(e)
  })

  // 実行
  const result = await submit($, 'term-a とは')

  // 検証
  expect(result.context?.[0]).toContain('Term-A')
  expect(transcriptLines(world.logs)).toEqual([])
  expect(world.logs.filter((line) => line.to === 'debug').length).toBeGreaterThan(0)
})

// show_added が false のときは表示せずに文脈を追加する（正常系）
test('test_handle_prompt_submit_when_show_added_off', async ($, on) => {
  // 準備
  const world = installWorld(on, { fs: makeFs({ globalExtra: ['show_added: false'] }), settings: SETTINGS })

  // 実行
  const result = await submit($, 'term-a とは')

  // 検証
  expect(result.context?.[0]).toContain('Term-A')
  expect(transcriptLines(world.logs)).toEqual([])
})

// 引用の文脈を追加したときだけ、追加した単語を transcript に表示する（正常系）
test('test_handle_tool_call_shows_added', async ($, on) => {
  // 準備
  const world = installToolWorld(on, { fs: makeFs(), settings: SETTINGS })
  world.run = VALUE_A_RUN

  // 実行
  world.answer = { result: 'r', text: 'term-a と !{VALUE_A}' }
  await callTool($, { tool: 'Read', tool_use_id: 't1', file_path: '/repo/sample/note.md' })
  const quoted = transcriptLines(world.logs)
  world.answer = { result: 'r', text: '!{VALUE_A}' }
  const referenceOnly = await callTool($, { tool: 'Read', tool_use_id: 't1', file_path: '/repo/sample/other.md' })

  // 検証
  expect(quoted).toEqual(['Term-A'])
  expect(referenceOnly.context).toEqual([VALUE_A_LINE])
  expect(transcriptLines(world.logs)).toEqual(quoted)
})

// 行を追加したときは、追加した単語を transcript に 1 行表示する（正常系）
test('test_handle_turn_step_shows_added', async ($, on) => {
  // 準備
  const world = installStepWorld(on, { fs: makeFs(), settings: SETTINGS })
  world.answer = 'term-a の説明'

  // 実行
  await step($)
  const first = transcriptLines(world.files.logs)
  await step($)

  // 検証
  expect(first).toEqual(['Term-A'])
  expect(transcriptLines(world.files.logs)).toEqual(first)
})

// show_added が false のときは表示せずに行を追加する（正常系）
test('test_handle_turn_step_when_show_added_off', async ($, on) => {
  // 準備
  const world = installStepWorld(on, { fs: makeFs({ globalExtra: ['show_added: false'] }), settings: SETTINGS })
  world.answer = 'term-a の説明'

  // 実行
  await step($)

  // 検証
  expect(world.appended().length).toBe(1)
  expect(transcriptLines(world.files.logs)).toEqual([])
})

// 表示に失敗しても入力は止めず、文脈の追加と記録はそのまま（異常系）
test('test_show_added_when_log_fails', async ($, on) => {
  // 準備
  const world = installWorld(on, { fs: makeFs(), settings: SETTINGS, transcriptError: 'transcript に出せません' })

  // 実行
  const result = await submit($, 'term-a とは')
  const again = await submit($, 'term-a とは')

  // 検証
  expect(result.context?.[0]).toContain('Term-A')
  expect(transcriptLines(world.logs)).toEqual([])
  expect(again.context ?? []).toEqual([])
})
