import { expect, test } from 'claude-code/testing'
import { isAliasType } from '../../../../hooks/lib/alias-types'

// 引用の種類の名前だけを真にし、Object.prototype のキーは真にしない（正常系）
test('test_is_alias_type', () => {
  // 準備
  const values = ['term', 'avoid', 'foo', 'toString', 1]

  // 実行
  const results = values.map((value) => isAliasType(value))

  // 検証
  expect(results).toEqual([true, true, false, false, false])
})
