import { expect, test } from 'claude-code/testing'
import { clearCache } from '../../../../hooks/lib/loader'
import { SAVED_FORMAT_VERSION, pluginDataDir, readSavedRow, savedRowPath, writeSavedRow } from '../../../../hooks/lib/saved'
import type { SavedFile } from '../../../../hooks/lib/saved'
import { createFakeEngine } from '../support/engine'
import { MemoryFs } from '../support/memory-fs'

const DATA = '/data'
const KEY = '/p/project-index.yaml\u0000terms'
const SIGNATURE = '{"id":"terms"}'

// 1 件の YAML の保存
const savedFile = (): SavedFile => {
  return {
    mtimeMs: 1234,
    documents: [{ index: null, values: { id: 'term-a', name: 'Term-A', description: '説明 A' }, bodyFile: undefined }],
    failures: [{ path: '/d/term-a.yaml', reason: 'term-x: description が空です' }],
  }
}

// 行のキーのハッシュをファイル名にする（正常系）
test('test_saved_row_path', () => {
  // 実行
  const terms = savedRowPath(DATA, KEY)
  const docs = savedRowPath(DATA, '/p/project-index.yaml\u0000docs')

  // 検証
  expect(terms).toMatch(/^\/data\/entries\/[0-9a-f]{8}\.json$/)
  expect(docs).toMatch(/^\/data\/entries\/[0-9a-f]{8}\.json$/)
  expect(terms).not.toBe(docs)
  expect(savedRowPath(DATA, KEY)).toBe(terms)
})

// `CLAUDE_PLUGIN_DATA` を返却し、2 回目は hookEnv を呼ばない（正常系）
test('test_plugin_data_dir', async () => {
  // 準備
  clearCache()
  const { $, hookEnvCalls } = createFakeEngine({ pluginData: DATA })

  // 実行
  const first = await pluginDataDir($)
  const second = await pluginDataDir($)

  // 検証
  expect(first).toBe(DATA)
  expect(second).toBe(DATA)
  expect(hookEnvCalls()).toBe(1)
})

// 取れないときは undefined を返却する（異常系）
test('test_plugin_data_dir_when_unavailable', async () => {
  // 準備
  clearCache()
  const { $, logs } = createFakeEngine()

  // 実行
  const result = await pluginDataDir($)

  // 検証
  expect(result).toBe(undefined)
  expect(logs.some((line) => line.to === 'debug' && line.text.includes('単語の保存のフォルダを取得できません'))).toBe(true)
})

// 書き込んだ保存を YAML のパスごとに返却する（正常系）
test('test_read_saved_row', async () => {
  // 準備
  clearCache()
  const { $ } = createFakeEngine({ pluginData: DATA })
  await writeSavedRow($, { key: KEY, signature: SIGNATURE, files: new Map([['/d/term-a.yaml', savedFile()]]) })

  // 実行
  const result = await readSavedRow($, { key: KEY, signature: SIGNATURE })

  // 検証
  expect([...result.keys()]).toEqual(['/d/term-a.yaml'])
  expect(result.get('/d/term-a.yaml')).toEqual(JSON.parse(JSON.stringify(savedFile())))
})

// バージョン・行の値が違う保存と、無い保存は使用しない（正常系）
test('test_read_saved_row_when_mismatch', async () => {
  // 準備
  clearCache()
  const fs = new MemoryFs()
  const { $, logs } = createFakeEngine({ fs, pluginData: DATA })
  const missing = await readSavedRow($, { key: KEY, signature: SIGNATURE })
  await writeSavedRow($, { key: KEY, signature: SIGNATURE, files: new Map([['/d/term-a.yaml', savedFile()]]) })

  // 実行
  const otherSignature = await readSavedRow($, { key: KEY, signature: '{"id":"other"}' })
  fs.write(
    savedRowPath(DATA, KEY),
    JSON.stringify({ version: SAVED_FORMAT_VERSION - 1, key: KEY, signature: SIGNATURE, files: { '/d/term-a.yaml': savedFile() } }),
  )
  const oldVersion = await readSavedRow($, { key: KEY, signature: SIGNATURE })

  // 検証
  expect(missing.size).toBe(0)
  expect(otherSignature.size).toBe(0)
  expect(oldVersion.size).toBe(0)
  expect(logs.some((line) => line.text.includes('単語の保存を使用できません'))).toBe(false)
})

// JSON として読み込めない保存は使用しない（異常系）
test('test_read_saved_row_when_broken', async () => {
  // 準備
  clearCache()
  const fs = new MemoryFs()
  const { $, logs } = createFakeEngine({ fs, pluginData: DATA })
  fs.write(savedRowPath(DATA, KEY), `{"version":${String(SAVED_FORMAT_VERSION)},"key"`)

  // 実行
  const result = await readSavedRow($, { key: KEY, signature: SIGNATURE })

  // 検証
  expect(result.size).toBe(0)
  expect(logs.some((line) => line.to === 'debug' && line.text.includes('単語の保存を使用できません'))).toBe(true)
})

// 一時のファイルから置き換え、一時のファイルを残さない（正常系）
test('test_write_saved_row', async () => {
  // 準備
  clearCache()
  const fs = new MemoryFs()
  const { $, writes, renames } = createFakeEngine({ fs, pluginData: DATA })
  const path = savedRowPath(DATA, KEY)

  // 実行
  await writeSavedRow($, { key: KEY, signature: SIGNATURE, files: new Map([['/d/term-a.yaml', savedFile()]]) })

  // 検証
  expect(writes.length).toBe(1)
  expect(writes[0]?.endsWith('.tmp')).toBe(true)
  expect(renames).toEqual([[writes[0] ?? '', path]])
  expect(fs.has(writes[0] ?? '')).toBe(false)
  expect(fs.has(path)).toBe(true)
})

// 書き込めなくても例外を投げない（異常系）
test('test_write_saved_row_when_failed', async () => {
  // 準備
  clearCache()
  const { $, logs } = createFakeEngine({ pluginData: DATA, writeError: 'EACCES: permission denied' })

  // 実行
  await writeSavedRow($, { key: KEY, signature: SIGNATURE, files: new Map([['/d/term-a.yaml', savedFile()]]) })

  // 検証
  expect(logs.some((line) => line.to === 'debug' && line.text.includes('単語を保存できません'))).toBe(true)
})
