import type { ToolCallInput, ToolCallResult } from 'claude-code'
import { describe, expect, test } from 'claude-code/testing'
import {
  callTool,
  installToolWorld,
  numberedNames,
  processAnswer,
  submit,
  userSettingsWithConfig,
} from '../../unit/hooks/support/engine'
import type { ProcessRunAnswer } from '../../unit/hooks/support/engine'
import {
  SCOPED_PROJECT_ROOT,
  SETTINGS,
  SOURCE_SCOPED_ROOT,
  SOURCE_SETTINGS_PATH,
  TERMS_DIR,
  TERM_C_WITH_CONDITION,
  termYaml,
  makeConfig,
  makeCwdScopedFs,
  makeFs,
  makeSourceScopedFs,
  sourceSettingsYaml,
} from './support/fixtures'

// `env -0` の出力。名前と値の組を NUL で区切る
const envOutput = (entries: Record<string, string>): string => {
  return Object.entries(entries)
    .map(([name, value]) => `${name}=${value}\0`)
    .join('')
}

// `env -0` が終了コード 0 で返却する応答
const envRun = (entries: Record<string, string>): ProcessRunAnswer => {
  return processAnswer(envOutput(entries))
}

// 利用者の画面に出した行（`to: transcript`）
const transcriptLines = (logs: { text: string; to: string }[]): string[] => {
  return logs.filter((line) => line.to === 'transcript').map((line) => line.text)
}

describe('参照した本文への変数参照の値の追加', () => {
  // 本文に出た名前ごとに 1 行の値を context に追加する（正常系）
  test('test_normal', async ($, on) => {
    // 準備
    const world = installToolWorld(on)
    world.answer = { result: 'r', text: '本文 !{VALUE_A} と !{VALUE_A}', ref: 1, context: ['other'] }
    world.run = envRun({ VALUE_A: 'value-a' })

    // 実行
    const result = await callTool($)

    // 検証
    expect(result.context?.length).toBe(2)
    expect(result.context?.[0]).toBe('other')
    expect(result.context?.[1]).toBe('変数参照の値: !{VALUE_A} = value-a')
    expect(result.text).toBe('本文 !{VALUE_A} と !{VALUE_A}')
    expect(world.runs).toEqual([{ argv: ['env', '-0'], timeoutMs: 10000 }])
  })

  // env -0 の出力に無い名前は、設定されていない旨の行にする（正常系）
  test('test_normal_when_unset', async ($, on) => {
    // 準備
    const world = installToolWorld(on)
    world.answer = { result: 'r', text: '!{VALUE_A} と !{UNSET_B}' }
    world.run = envRun({ VALUE_A: 'value-a' })

    // 実行
    const result = await callTool($)

    // 検証
    expect(result.context?.length).toBe(1)
    expect(result.context?.[0]?.split('\n')).toEqual([
      '変数参照の値: !{VALUE_A} = value-a',
      '変数参照の値: !{UNSET_B} は環境変数が設定されていない',
    ])
  })

  // 変数参照が無い結果は子プロセスを起動せずそのまま返却する（正常系）
  test('test_normal_when_no_reference', async ($, on) => {
    // 準備
    const world = installToolWorld(on)
    const answer = { result: 'r', text: '名前の書式に合わない !{} と !{1ABC} だけ' }
    world.answer = answer

    // 実行
    const result = await callTool($)

    // 検証
    expect(result).toEqual(answer)
    expect(world.runs).toEqual([])
  })

  // エラーの結果と deny は本文に変数参照があってもそのまま返却する（正常系）
  test('test_normal_when_error_result', async ($, on) => {
    // 準備
    const world = installToolWorld(on)
    const answers: ToolCallResult[] = [{ result: 'r', text: '!{VALUE_A}', isError: true }, { deny: 'no' }]

    for (const answer of answers) {
      // 実行
      world.answer = answer
      const result = await callTool($)

      // 検証
      expect(result).toEqual(answer)
    }
    expect(world.runs).toEqual([])
  })

  // 本文に出た順で 50 名前までの行を作り、残りの件数の行を配置する（正常系）
  test('test_normal_when_over_reference_limit', async ($, on) => {
    // 準備
    const world = installToolWorld(on)
    const names = numberedNames(52)
    world.answer = { result: 'r', text: names.map((name) => `!{${name}}`).join(' ') }
    world.run = envRun(Object.fromEntries(names.map((name) => [name, 'v'])))

    // 実行
    const result = await callTool($)

    // 検証
    const lines = result.context?.at(-1)?.split('\n') ?? []
    expect(lines.length).toBe(51)
    expect(lines[0]).toBe('変数参照の値: !{NAME_01} = v')
    expect(lines[49]).toBe('変数参照の値: !{NAME_50} = v')
    expect(lines.some((line) => line.includes('NAME_51') || line.includes('NAME_52'))).toBe(false)
    expect(lines[50]).toBe('変数参照の値: ほか 2 件の変数参照は値を追加していない')
  })

  // 1000 文字を超える値は先頭だけを記載し、改行を含む値は JSON の文字列で 1 行に収める（正常系）
  test('test_normal_when_over_value_limit', async ($, on) => {
    // 準備
    const world = installToolWorld(on)
    world.answer = { result: 'r', text: '!{LONG_C} と !{MULTI_D}' }
    world.run = envRun({ LONG_C: 'x'.repeat(1200), MULTI_D: 'line1\nline2' })

    // 実行
    const result = await callTool($)

    // 検証
    const lines = result.context?.at(-1)?.split('\n') ?? []
    expect(lines.length).toBe(2)
    expect(lines[0]).toBe(`変数参照の値: !{LONG_C} = ${'x'.repeat(1000)}（1200 文字のうち先頭 1000 文字）`)
    expect(lines[1]).toBe('変数参照の値: !{MULTI_D} = "line1\\nline2"')
  })

  // env -0 が 0 以外で終わったときは文脈を追加せずそのまま返却する（異常系）
  test('test_error_when_nonzero_exit', async ($, on) => {
    // 準備
    const world = installToolWorld(on)
    const answer = { result: 'r', text: '本文 !{VALUE_A}' }
    world.answer = answer
    world.run = processAnswer('', 3)

    // 実行
    const result = await callTool($)

    // 検証
    expect(result).toEqual(answer)
    expect(world.logs.filter((line) => line.to === 'debug' && line.text.includes('3')).length).toBe(1)
  })

  // 起動できない・待ちの上限を超えたときは文脈を追加せずそのまま返却する（異常系）
  test('test_error_when_process_failed', async ($, on) => {
    // 準備
    const world = installToolWorld(on)
    const answer = { result: 'r', text: '本文 !{VALUE_A}' }
    world.answer = answer
    const reasons = ['spawn env ENOENT', 'env still running after 10000ms']

    for (const reason of reasons) {
      // 実行
      world.logs.length = 0
      world.run = { deny: reason }
      const result = await callTool($)

      // 検証
      expect(result).toEqual(answer)
      const reasonLogs = world.logs.filter((line) => line.to === 'debug' && line.text.includes(reason))
      expect(reasonLogs.length).toBe(1)
      expect(reasonLogs[0]?.text).toContain('待ちの上限 10000ms')
      expect(reasonLogs[0]?.text).toContain('timeouts.variable_reference_ms')
    }
  })

  // 設定ファイルに記載した待ちの上限で子プロセスを待つ（正常系）
  test('test_normal_when_timeout_configured', async ($, on) => {
    // 準備
    const fs = makeFs(makeConfig({ globalExtra: ['timeouts:', '  variable_reference_ms: 3000'] }))
    const world = installToolWorld(on, { fs, settings: SETTINGS })
    await submit($, '入力')
    world.answer = { result: 'r', text: '本文 !{VALUE_A} と !{VALUE_A}', ref: 1, context: ['other'] }
    world.run = envRun({ VALUE_A: 'value-a' })

    // 実行
    const result = await callTool($)

    // 検証
    expect(result.context?.at(-1)).toBe('変数参照の値: !{VALUE_A} = value-a')
    expect(world.runs).toEqual([{ argv: ['env', '-0'], timeoutMs: 3000 }])
  })
})

// 変数参照の値の行
const VALUE_A_LINE = '変数参照の値: !{VALUE_A} = value-a'

// Read の呼び出し。agentId を指定するとサブエージェントの中の呼び出しにする
const readInput = (agentId?: string): ToolCallInput => {
  return { tool: 'Read', tool_use_id: 't1', file_path: '/work/note.md', ...(agentId === undefined ? {} : { agentId }) }
}

describe('ツールの結果への引用の文脈の追加', () => {
  // 初めて出た単語の文脈を追加し、メインの会話の記録に入れる（正常系）
  test('test_normal', async ($, on) => {
    // 準備
    const world = installToolWorld(on, { fs: makeFs(), settings: SETTINGS })
    world.answer = { result: 'r', text: '用語エーの説明', context: ['other'] }

    // 実行
    const result = await callTool($, readInput())
    const after = await submit($, 'term-a とは')

    // 検証
    expect(result.context?.length).toBe(2)
    expect(result.context?.[0]).toBe('other')
    const context = result.context?.[1] ?? ''
    expect(context).toContain('# この発言に出る用語')
    expect(context).toContain('## 用語')
    expect(context).toContain('Term-A')
    expect(result.text).toBe('用語エーの説明')
    expect(after.context ?? []).toEqual([])
    expect(world.runs).toEqual([])
    expect(transcriptLines(world.logs)).toEqual(['Term-A'])
  })

  // exclude_tools のツールの結果は照合しない（正常系）
  test('test_normal_when_tool_excluded', async ($, on) => {
    // 準備
    const world = installToolWorld(on, { fs: makeFs(makeConfig({ globalExtra: ['exclude_tools: [Bash]'] })), settings: SETTINGS })
    const answer = { result: 'r', text: 'term-a を表示' }
    world.answer = answer

    // 実行
    const bash = await callTool($, { tool: 'Bash', tool_use_id: 't1', command: 'cat term-a.yaml' })
    const read = await callTool($, readInput())

    // 検証
    expect(bash).toEqual(answer)
    expect(read.context?.[0]).toContain('Term-A')
    // 除外したツールの結果では表示せず、続く Read の 1 行だけが出る
    expect(transcriptLines(world.logs)).toEqual(['Term-A'])
  })

  // Read の file_path と MCP の引数の ID に該当する単語を除外する（正常系）
  test('test_normal_when_reading_own_document', async ($, on) => {
    // 準備
    const world = installToolWorld(on, { fs: makeFs(), settings: SETTINGS })
    world.answer = { result: 'r', text: 'Term-A と term-b' }

    // 実行
    const read = await callTool($, { tool: 'Read', tool_use_id: 't1', file_path: `${TERMS_DIR}/term-a.yaml` })
    // 記録を分けるため、別のセッションで呼ぶ
    if (world.files !== undefined) world.files.sessionId = 's2'
    const mcp = await callTool($, {
      tool: 'mcp__plugin_project-index_project-index__search_docs',
      tool_use_id: 't1',
      filter: { field: 'id', op: 'eq', values: ['term-a'] },
    })

    // 検証
    for (const result of [read, mcp]) {
      expect(result.context?.[0]).toContain('id: term-b')
      expect(result.context?.[0]).not.toContain('id: term-a')
    }
  })

  // 出た回数の多い単語から max_items 個の単語だけを追加する（正常系）
  test('test_normal_when_over_limit', async ($, on) => {
    // 準備
    const world = installToolWorld(on, { fs: makeFs(makeConfig({ globalExtra: ['max_items: 1'] })), settings: SETTINGS })
    // 最初に出た位置は term-a が早く、出た回数は term-b が多い
    world.answer = { result: 'r', text: 'term-a、term-b、term-b、term-b' }

    // 実行
    const result = await callTool($, readInput())
    const shown = transcriptLines(world.logs)
    const after = await submit($, 'term-a とは')

    // 検証
    expect(result.context?.[0]).toContain('id: term-b')
    expect(result.context?.[0]).not.toContain('id: term-a')
    expect(after.context?.[0]).toContain('Term-A')
    expect(shown.length).toBe(1)
    expect(shown[0]?.split(', ')).toContain('term-b')
    expect(shown[0]?.split(', ')).not.toContain('Term-A')
  })

  // agentId のある呼び出しはメインの会話と別の記録で照合する（正常系）
  test('test_normal_when_in_subagent', async ($, on) => {
    // 準備
    const world = installToolWorld(on, { fs: makeFs(), settings: SETTINGS })
    await submit($, 'term-a とは')
    const answer = { result: 'r', text: 'term-a と term-b' }
    world.answer = answer

    // 実行
    world.logs.length = 0
    const first = await callTool($, readInput('agent-1'))
    const shownByFirst = transcriptLines(world.logs)
    const second = await callTool($, readInput('agent-1'))
    const after = await submit($, 'term-b とは')

    // 検証
    expect(first.context?.[0]).toContain('Term-A')
    expect(first.context?.[0]).toContain('id: term-b')
    expect(second).toEqual(answer)
    expect(after.context?.[0]).toContain('id: term-b')
    // サブエージェントで追加した単語も 1 行で表示し、2 回目（記録済み）は表示しない
    expect(shownByFirst.length).toBe(1)
    expect(shownByFirst[0]?.split(', ')).toContain('Term-A')
    expect(shownByFirst[0]?.split(', ')).toContain('term-b')
    expect(transcriptLines(world.logs).filter((line) => line.startsWith('Term-A, ')).length).toBe(1)
  })

  // エラーの結果・deny は引数も結果も照合しない（正常系）
  test('test_normal_when_not_matched_result', async ($, on) => {
    // 準備
    const world = installToolWorld(on, { fs: makeFs(), settings: SETTINGS })
    const answers: ToolCallResult[] = [{ result: 'r', text: 'term-a', isError: true }, { deny: 'no' }]

    for (const answer of answers) {
      // 実行
      // 書き込む内容に term-a があっても照合しない
      world.answer = answer
      const result = await callTool($, { tool: 'Write', tool_use_id: 't1', file_path: '/work/note.md', content: 'term-a の説明' })

      // 検証
      expect(result).toEqual(answer)
      expect(transcriptLines(world.logs)).toEqual([])
    }
    const after = await submit($, 'term-a とは')
    expect(after.context?.[0]).toContain('Term-A')
  })

  // Write・Edit は結果の本文も引数も照合せず、他のツールの引数の文字列の値は結果の本文と合わせて照合する（正常系）
  test('test_normal_when_written_content', async ($, on) => {
    // 準備
    const world = installToolWorld(on, { fs: makeFs(), settings: SETTINGS })
    const writeAnswer = { result: 'r', text: 'File created successfully at: /work/note.md' }
    const editAnswer = { result: 'r', text: 'term-b の説明に更新した' }

    // 実行
    world.answer = writeAnswer
    const written = await callTool($, { tool: 'Write', tool_use_id: 't1', file_path: '/work/note.md', content: '用語エーの説明' })
    world.answer = editAnswer
    const edited = await callTool($, {
      tool: 'Edit',
      tool_use_id: 't2',
      file_path: '/work/note.md',
      old_string: '用語エーの説明',
      new_string: 'term-b の説明',
    })
    const shownByWriting = transcriptLines(world.logs)
    // 別のセッションで、入れ子の並びとオブジェクトの中に単語を持つ MCP の書き込みのツールを呼ぶ
    if (world.files !== undefined) world.files.sessionId = 's2'
    world.answer = { result: 'r' }
    const mcpWritten = await callTool($, {
      tool: 'mcp__plugin_project-index_project-index__write_docs',
      tool_use_id: 't1',
      operations: [{ op: 'update', set: { description: 'term-b の説明' } }],
    })
    const shownByMcp = transcriptLines(world.logs)
    // Write・Edit と同じセッションで入力を送信する
    if (world.files !== undefined) world.files.sessionId = 's1'
    const after = await submit($, 'term-a と term-b とは')

    // 検証
    expect(written).toEqual(writeAnswer)
    expect(edited).toEqual(editAnswer)
    expect(shownByWriting).toEqual([])
    expect(mcpWritten.context?.length).toBe(1)
    expect(mcpWritten.context?.[0]).toContain('term-b')
    expect(mcpWritten.text).toBeUndefined()
    expect(shownByMcp.length).toBe(1)
    expect(shownByMcp[0]?.split(', ')).toContain('term-b')
    // Write・Edit の内容は記録に入っていないため、入力の送信で term-a と term-b が追加される
    expect(after.context?.length).toBe(1)
    expect(after.context?.[0]).toContain('Term-A')
    expect(after.context?.[0]).toContain('term-b')
  })

  // 引用の文脈を先に、変数参照の値の行を後に追加する（正常系）
  test('test_normal_when_variable_reference_added', async ($, on) => {
    // 準備
    const world = installToolWorld(on, { fs: makeFs(), settings: SETTINGS })
    world.answer = { result: 'r', text: 'term-a と !{VALUE_A}' }
    world.run = envRun({ VALUE_A: 'value-a' })

    // 実行
    const result = await callTool($, readInput())

    // 検証
    expect(result.context?.length).toBe(2)
    expect(result.context?.[0]).toContain('Term-A')
    expect(result.context?.[1]).toBe(VALUE_A_LINE)
    // 変数参照の名前と値は表示しない
    expect(transcriptLines(world.logs)).toEqual(['Term-A'])
  })

  // ifVersion が一致しなければ再読み込みし、他の呼び出しで記録された単語を除いて追加する（正常系）
  test('test_normal_when_record_conflicted', async ($, on) => {
    // 準備
    const world = installToolWorld(on, { fs: makeFs(), settings: SETTINGS })
    world.answer = { result: 'r', text: 'term-a と term-b' }
    // 1 回目の書き込みの前に、同じ記録へ入力の送信で term-a を書き込んで version を進める
    let injected = false
    on('state.set', async (_, e, next) => {
      if (!injected) {
        injected = true
        await submit($, 'term-a とは')
      }
      return next(e)
    })

    // 実行
    const result = await callTool($, readInput())
    const after = await submit($, 'term-a と term-b')

    // 検証
    expect(result.context?.[0]).toContain('id: term-b')
    expect(result.context?.[0]).not.toContain('id: term-a')
    expect(after.context ?? []).toEqual([])
    // 入力の送信で追加した term-a の行と、再除外した後の term-b だけの行
    const shownByTool = transcriptLines(world.logs).filter((line) => line.split(', ').includes('term-b'))
    expect(shownByTool.length).toBe(1)
    expect(shownByTool[0]?.split(', ')).not.toContain('Term-A')
  })

  // 設定ファイルを読み込めないときは引用の文脈を追加せずに返却する（異常系）
  test('test_error_when_config_unreadable', async ($, on) => {
    // 準備
    // ALIAS_INJECT_CONFIG が指す設定ファイルは書式が崩れている。既定のパスには term-a を照合できる設定ファイルがある
    const brokenPath = '/broken/settings.yaml'
    const fs = makeFs()
    fs.write(brokenPath, 'global: [')
    const world = installToolWorld(on, { fs, settings: userSettingsWithConfig(brokenPath) })
    const answer = { result: 'r', text: '用語エーの説明', context: ['other'] }
    world.answer = answer

    // 実行
    const result = await callTool($, readInput())

    // 検証
    expect(result).toEqual(answer)
    expect(world.logs.filter((line) => line.to === 'debug' && line.text.includes(brokenPath)).length).toBeGreaterThan(0)
    expect(transcriptLines(world.logs)).toEqual([])
  })

  // ifVersion が 3 回続けて一致しなければ引用の文脈を追加せずに返却する（異常系）
  test('test_error_when_record_conflicts_exhausted', async ($, on) => {
    // 準備
    const world = installToolWorld(on, { fs: makeFs(), settings: SETTINGS })
    const answer = { result: 'r', text: '用語エーの説明', context: ['other'] }
    world.answer = answer
    // ifVersion を付けた書き込みには常に一致しなかったと返却する
    let setCalls = 0
    on('state.set', (_, e, next) => {
      setCalls += 1
      if (e.ifVersion !== undefined) return { value: { isSet: false, version: e.ifVersion + 1 } }
      return next(e)
    })

    // 実行
    const result = await callTool($, readInput())

    // 検証
    expect(result).toEqual(answer)
    expect(setCalls).toBe(3)
    expect(world.logs.filter((line) => line.to === 'debug').length).toBeGreaterThan(0)
    expect(transcriptLines(world.logs)).toEqual([])
  })

  // 照合の途中の例外では引用の文脈を追加せず、変数参照の値の行だけを追加する（異常系）
  test('test_error_when_unexpected_exception', async ($, on) => {
    // 準備
    const world = installToolWorld(on, { fs: makeFs(), settings: SETTINGS })
    world.answer = { result: 'r', text: 'term-a と !{VALUE_A}' }
    world.run = envRun({ VALUE_A: 'value-a' })
    on('state.get', () => ({ deny: 'state broken' }))

    // 実行
    const result = await callTool($, readInput())

    // 検証
    expect(result.context).toEqual([VALUE_A_LINE])
    expect(world.logs.filter((line) => line.to === 'debug' && line.text.includes('state broken')).length).toBe(1)
    expect(transcriptLines(world.logs)).toEqual([])
  })

  // 照合条件をツールの結果の本文で評価し、該当しない文書を除外する（正常系）
  test('test_normal_when_inject_condition', async ($, on) => {
    // 準備
    const fs = makeFs()
    fs.write(`${TERMS_DIR}/term-c.yaml`, TERM_C_WITH_CONDITION)
    const world = installToolWorld(on, { fs, settings: SETTINGS })
    // 入力の文は照合条件に該当するが、ツールの結果の本文で評価する
    await submit($, 'React の話')
    const firstAnswer = { result: 'r', text: 'term-c の説明', context: ['other'] }

    // 実行
    world.answer = firstAnswer
    const first = await callTool($, readInput())
    world.answer = { result: 'r', text: 'term-c を tsx で使用する', context: ['other'] }
    const second = await callTool($, readInput())

    // 検証
    expect(first).toEqual(firstAnswer)
    expect(second.context?.length).toBe(2)
    expect(second.context?.[1]).toContain('id: term-c')
  })

  // 作業場所が scope.cwd の glob に該当しない行の単語を、ツールの結果の本文に出ても追加しない（正常系）
  test('test_normal_when_cwd_scoped', async ($, on) => {
    // 準備
    const world = installToolWorld(on, { fs: makeCwdScopedFs(), settings: SETTINGS, projectRoot: SCOPED_PROJECT_ROOT })
    world.answer = { result: 'r', text: 'term-a と link-a と link-b', context: ['other'] }

    // 実行
    const result = await callTool($, readInput())

    // 検証
    expect(result.context?.length).toBe(2)
    const context = result.context?.[1] ?? ''
    expect(context).toContain('Term-A')
    expect(context).toContain('link-a')
    expect(context).not.toContain('link-b')
  })

  // show_added が false のときは、文脈を追加して記録に入れ、利用者の画面には表示しない（正常系）
  test('test_normal_when_display_off', async ($, on) => {
    // 準備
    const world = installToolWorld(on, { fs: makeFs(makeConfig({ globalExtra: ['show_added: false'] })), settings: SETTINGS })
    world.answer = { result: 'r', text: '用語エーの説明' }

    // 実行
    const result = await callTool($, readInput())

    // 検証
    expect(result.context?.[0]).toContain('Term-A')
    expect(transcriptLines(world.logs)).toEqual([])
  })

  // 表示の $.ui.log が失敗しても、文脈の追加と記録はそのまま（異常系）
  test('test_error_when_display_fails', async ($, on) => {
    // 準備
    const world = installToolWorld(on, { fs: makeFs(), settings: SETTINGS, transcriptError: '表示できません' })
    world.answer = { result: 'r', text: '用語エーの説明' }

    // 実行
    const result = await callTool($, readInput())
    const after = await submit($, 'term-a とは')

    // 検証
    expect(result.context?.[0]).toContain('Term-A')
    expect(result.text).toBe('用語エーの説明')
    expect(after.context ?? []).toEqual([])
    expect(transcriptLines(world.logs)).toEqual([])
  })

  // 作業場所が scope.read に該当しない配信元のリポジトリの単語を、ツールの結果の本文に出ても追加しない（正常系）
  test('test_normal_when_source_scoped', async ($, on) => {
    // 準備
    const fs = makeSourceScopedFs()
    fs.write(SOURCE_SETTINGS_PATH, sourceSettingsYaml())
    const world = installToolWorld(on, {
      fs,
      settings: SETTINGS,
      projectRoot: SOURCE_SCOPED_ROOT,
      env: { PROJECT_INDEX_CONFIG: SOURCE_SETTINGS_PATH },
    })
    world.answer = { result: 'r', text: 'term-a と term-r と term-n' }

    // 実行
    const result = await callTool($, readInput())

    // 検証
    const context = result.context?.at(-1) ?? ''
    expect(context).toContain('id: term-a')
    expect(context).toContain('id: term-n')
    expect(context).not.toContain('term-r')
  })

  // 入力の送信の後に増えた YAML の単語は、次の入力の送信までツールの結果で照合しない（正常系）
  test('test_normal_when_yaml_changed_after_submit', async ($, on) => {
    // 準備
    const fs = makeFs()
    const world = installToolWorld(on, { fs, settings: SETTINGS })
    await submit($, 'こんにちは')
    fs.write(`${TERMS_DIR}/term-c.yaml`, termYaml({ id: 'term-c', name: 'Term-C' }))
    world.answer = { result: 'r', text: 'term-a と term-c', context: ['other'] }
    const listsBeforeFirst = fs.listings

    // 実行
    const first = await callTool($, readInput())
    const listsInFirst = fs.listings - listsBeforeFirst
    await submit($, '次へ')
    const second = await callTool($, readInput())

    // 検証
    const firstContext = first.context?.[1] ?? ''
    expect(firstContext).toContain('Term-A')
    expect(firstContext).not.toContain('Term-C')
    expect(listsInFirst).toBe(0)
    expect(second.context?.[1] ?? '').toContain('Term-C')
  })
})
