import { expect, test } from 'claude-code/testing'
import { isRecord, isStringArray } from '../../../../hooks/lib/guard'

// null でも配列でもないオブジェクトだけを真にする（正常系）
test('test_is_record', () => {
  // 準備
  const values = [{}, { a: 1 }, [], null, 'a', 1, undefined]

  // 実行
  const results = values.map((value) => isRecord(value))

  // 検証
  expect(results).toEqual([true, true, false, false, false, false, false])
})

// 要素が全て文字列の配列だけを真にする（正常系）
test('test_is_string_array', () => {
  // 準備
  const values = [[], ['a', 'b'], ['a', 1], 'a', {}]

  // 実行
  const results = values.map((value) => isStringArray(value))

  // 検証
  expect(results).toEqual([true, true, false, false, false])
})
