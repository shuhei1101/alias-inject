import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { dump } from '../../../hooks/vendor/js-yaml.mjs'
import { GuideDocumentError, renderGuide, renderSteps, renderTable } from '../../../scripts/guide-markdown.mjs'

const ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const SCRIPT = join(ROOT, 'scripts/guide-markdown.mjs')

// 必須のキーのみを持つ手順書
function requiredGuide() {
  return {
    name: '用語を登録する',
    lead: '用語の説明を追加します。',
    mechanism: { diagram: '```mermaid\nflowchart LR\n  a --> b\n```' },
    steps: [{ body: '用語を記載する。' }],
  }
}

// 全てのキーを、描画の並びと異なる順に持つ手順書
function fullGuide() {
  const { name, lead, mechanism, steps } = requiredGuide()
  return {
    related: [{ to: 'guide-other', when: '別の手順を確認する場合' }, { to: 'CFG-1' }],
    troubleshooting: [{ problem: '説明が出ない', solution: '設定を確認する' }],
    tips: [{ title: '補足の題', body: '補足の本文' }],
    steps,
    prerequisites: [{ item: 'Claude Code', description: '導入済み' }],
    mechanism: { ...mechanism, body: '仕組みの補足' },
    lead,
    name,
  }
}

function headings(markdown) {
  return [...markdown.matchAll(/^## (.+)$/gm)].map((match) => match[1])
}

// スクリプトの終了を待つ上限（ミリ秒）
const SCRIPT_TIMEOUT_MS = 10_000

function runScript(script, input) {
  const result = spawnSync(process.execPath, [script], { cwd: ROOT, input, encoding: 'utf8', timeout: SCRIPT_TIMEOUT_MS })
  if (result.error !== undefined) {
    throw new Error(`${script} を実行できません（待ちの上限は SCRIPT_TIMEOUT_MS の ${SCRIPT_TIMEOUT_MS}ms）`, { cause: result.error })
  }
  return result
}

function assertInputError(result) {
  assert.equal(result.status, 2)
  assert.equal(result.stdout, '')
  assert.notEqual(result.stderr.trim(), '')
}

test('test_main', () => {
  const result = runScript(SCRIPT, dump(fullGuide()))

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, renderGuide(fullGuide()))
})

test('test_main_when_script_outside_repository', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'guide-markdown-'))
  t.after(() => rmSync(directory, { recursive: true }))
  const script = join(directory, 'guide-markdown.mjs')
  copyFileSync(SCRIPT, script)

  const result = runScript(script, dump(fullGuide()))

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, renderGuide(fullGuide()))
})

test('test_main_when_invalid_yaml', () => {
  assertInputError(runScript(SCRIPT, 'name: [閉じていない'))
})

test('test_main_when_not_mapping', () => {
  assertInputError(runScript(SCRIPT, '- 用語を登録する\n'))
})

test('test_render_guide_when_all_keys', () => {
  const markdown = renderGuide(fullGuide())

  assert.deepEqual(headings(markdown), ['仕組み', '前提', '手順', 'Tips', 'トラブルシューティング', '関連'])
  assert.ok(markdown.startsWith('# 用語を登録する\n\n用語の説明を追加します。\n\n## 仕組み\n'))
  assert.match(markdown, /\n### 補足の題\n\n補足の本文\n/)
  assert.ok(markdown.endsWith('\n- [guide-other](id:guide-other): 別の手順を確認する場合\n- [CFG-1](id:CFG-1)\n'))
})

test('test_render_guide_when_required_only', () => {
  assert.deepEqual(headings(renderGuide({ ...requiredGuide(), tips: [] })), ['仕組み', '手順'])
})

test('test_render_guide_when_metadata', () => {
  const markdown = renderGuide({
    ...requiredGuide(),
    id: 'guide-sample-id',
    tags: [{ name: 'topic:見本のタグ' }],
    visibility: 'public',
    last_reviewed: '2026-01-02',
  })

  for (const value of ['guide-sample-id', '見本のタグ', 'public', '2026-01-02']) assert.ok(!markdown.includes(value), value)
})

test('test_render_guide_when_missing_key', () => {
  for (const key of ['name', 'lead', 'mechanism', 'steps']) {
    const guide = requiredGuide()
    delete guide[key]
    assert.throws(
      () => renderGuide(guide),
      (error) => error instanceof GuideDocumentError && error.message.includes(key),
      key,
    )
  }
  assert.throws(
    () => renderGuide({ ...requiredGuide(), steps: [] }),
    (error) => error instanceof GuideDocumentError && error.message.includes('steps'),
  )
})

test('test_render_steps_when_code_block', () => {
  const markdown = renderSteps([{ body: 'コマンドを実行する。\n\n```bash\nls\n```' }, { body: '結果を確認する。' }])

  assert.equal(
    markdown,
    '<!-- steps -->\n\n1. コマンドを実行する。\n\n   ```bash\n   ls\n   ```\n\n2. 結果を確認する。\n\n<!-- /steps -->',
  )
})

test('test_render_steps_when_ten_steps', () => {
  const steps = Array.from({ length: 10 }, (_, index) => ({ body: `手順${index + 1}\n続き${index + 1}` }))

  const markdown = renderSteps(steps)

  assert.match(markdown, /\n9\. 手順9\n {3}続き9\n/)
  assert.match(markdown, /\n10\. 手順10\n {4}続き10\n/)
})

test('test_render_steps_when_missing_body', () => {
  assert.throws(
    () => renderSteps([{ body: '用語を記載する。' }, {}]),
    (error) => error instanceof GuideDocumentError && error.message.includes('2'),
  )
})

test('test_render_table_when_missing_value', () => {
  const markdown = renderTable([{ description: '導入済み', item: 'Claude Code' }, { item: 'Node.js' }], {
    item: '項目',
    description: '説明',
  })

  assert.equal(
    markdown,
    '<!-- table: {"kind": "data"} -->\n\n| 項目 | 説明 |\n| --- | --- |\n| Claude Code | 導入済み |\n| Node.js | - |\n\n<!-- /table -->',
  )
})

test('test_render_table_when_special_characters', () => {
  const markdown = renderTable([{ item: 'a|b\nc\n' }], { item: '項目' })

  assert.ok(markdown.includes('\n| a\\|b<br>c |\n'))
})
