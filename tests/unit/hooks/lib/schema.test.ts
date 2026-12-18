import { expect, test } from 'claude-code/testing'
import { ALIAS_TYPES } from '../../../../hooks/lib/alias-types'
import { ALIAS_SCHEMA } from '../../../../hooks/lib/aliases-schema'
import {
  SchemaError,
  checkKeywords,
  filterItems,
  loadAliasSchema,
  loadSettingsSchema,
  validateSchema,
} from '../../../../hooks/lib/schema'
import { SETTINGS_SCHEMA } from '../../../../hooks/lib/settings-schema'
import { thrown } from '../support/thrown'

type Json = Record<string, unknown>

// スキーマに合う行。上書きしたいキーだけ指定する
const makeItem = (overrides: Json = {}): Json => {
  return {
    id: 'terms',
    paths: ['terms/*.yaml'],
    alias_type: 'term',
    ...overrides,
  }
}

// 行の `alias_type` だけを指定した行
const makeTypedItem = (aliasType: string): Json => {
  return makeItem({ alias_type: aliasType })
}

// aliases の 1 行を、同梱のスキーマで検証する
const validateItem = (value: unknown): string[] => {
  return validateSchema({ root: ALIAS_SCHEMA, schema: ALIAS_SCHEMA.items, value, path: 'aliases[0]' })
}

// 同梱のスキーマの `$defs.alias.properties.id` を書き換えた複製を返却する
const withIdSchema = (idSchema: Json): Json => {
  const { alias } = ALIAS_SCHEMA.$defs
  return { ...ALIAS_SCHEMA, $defs: { ...ALIAS_SCHEMA.$defs, alias: { ...alias, properties: { ...alias.properties, id: idSchema } } } }
}

// 同梱のスキーマを返却する（正常系）
test('test_load_alias_schema', () => {
  // 実行
  const schema = loadAliasSchema()

  // 検証
  expect(schema['items']).toEqual({ $ref: '#/$defs/alias' })
})

// リポジトリのスキーマは例外にならない（正常系）
test('test_check_keywords', () => {
  // 実行・検証
  expect(thrown(() => checkKeywords(ALIAS_SCHEMA, 'schemas/aliases.schema.yaml'))).toBeNull()
  expect(thrown(() => checkKeywords(SETTINGS_SCHEMA, 'schemas/settings.schema.yaml'))).toBeNull()
})

// 解釈しないキーワードと解けない `$ref` は例外を投げる（異常系）
test('test_check_keywords_when_unsupported', () => {
  // 準備
  const unsupported = withIdSchema({ type: 'string', pattern: '^a' })
  const unsupportedInAnyOf = withIdSchema({ anyOf: [{ type: 'string', pattern: '^a' }, { type: 'number' }] })
  const unresolved = withIdSchema({ $ref: '#/$defs/none' })
  const source = 'schemas/x.schema.yaml'

  // 実行
  const unsupportedError = thrown(() => checkKeywords(unsupported, source))
  const unsupportedInAnyOfError = thrown(() => checkKeywords(unsupportedInAnyOf, source))
  const unresolvedError = thrown(() => checkKeywords(unresolved, source))

  // 検証
  for (const error of [unsupportedError, unsupportedInAnyOfError, unresolvedError]) {
    expect(error).toMatchObject({ message: expect.stringContaining(source) })
  }
  expect(unsupportedError).toBeInstanceOf(SchemaError)
  expect(unsupportedError).toMatchObject({ message: expect.stringContaining('pattern') })
  expect(unsupportedInAnyOfError).toBeInstanceOf(SchemaError)
  expect(unsupportedInAnyOfError).toMatchObject({ message: expect.stringContaining('pattern') })
  expect(unsupportedInAnyOfError).toMatchObject({ message: expect.stringContaining('anyOf') })
  expect(unresolvedError).toBeInstanceOf(SchemaError)
  expect(unresolvedError).toMatchObject({ message: expect.stringContaining('#/$defs/none') })
})

// スキーマに合う行は空を返却する（正常系）
test('test_validate_schema', () => {
  // 準備
  const items = [
    ...ALIAS_TYPES.map((aliasType) => makeTypedItem(aliasType)),
    makeItem({ metadata: { name: 'title', description: 'meta.summary' } }),
    makeItem({
      enabled: true,
      schema: 'terms.schema.yaml',
      records: 'terms',
      body_file: 'path',
      metadata: { name: 'title', tags: 'tags' },
    }),
  ]

  // 実行
  const results = items.map((item) => validateItem(item))

  // 検証
  expect(results).toEqual(items.map(() => []))
})

// 無い必須のキーをパスつきで返却する（正常系）
test('test_validate_schema_when_required_missing', () => {
  // 準備
  const withoutAliasType = { id: 'terms', paths: ['terms/*.yaml'] }
  const withoutPaths = { id: 'terms', alias_type: 'term' }

  // 実行
  const aliasTypeReasons = validateItem(withoutAliasType)
  const pathsReasons = validateItem(withoutPaths)

  // 検証
  expect(aliasTypeReasons.some((reason) => reason.includes('aliases[0].alias_type'))).toBe(true)
  expect(pathsReasons.some((reason) => reason.includes('aliases[0].paths'))).toBe(true)
})

// 型・列挙・最小の数と長さに合わない値を返却する（正常系）
test('test_validate_schema_when_type_mismatch', () => {
  // 準備
  const cases: [string, Json][] = [
    ['aliases[0].id', makeItem({ id: 5 })],
    ['aliases[0].alias_type', makeTypedItem('memo')],
    ['aliases[0].paths', makeItem({ paths: [] })],
    ['aliases[0].metadata.name', makeItem({ metadata: { name: '' } })],
  ]

  // 実行・検証
  for (const [path, item] of cases) {
    const reasons = validateItem(item)
    expect(reasons.some((reason) => reason.includes(path))).toBe(true)
  }
})

// `additionalProperties: false` のスキーマは記載できないキーを返却し、行と metadata の他のキーは許す（正常系）
test('test_validate_schema_when_additional_property', () => {
  // 準備
  const closed: Json = { type: 'object', additionalProperties: false, properties: { a: { type: 'integer' } } }
  const withOtherKeys = makeItem({ label: '用語', metadata: { tags: 'tags' } })

  // 実行
  const closedReasons = validateSchema({ root: closed, schema: closed, value: { a: 1, b: 2 }, path: 'aliases[0]' })
  const otherReasons = validateItem(withOtherKeys)

  // 検証
  expect(closedReasons.some((reason) => reason.includes('aliases[0].b'))).toBe(true)
  expect(otherReasons).toEqual([])
})

// `scope.cwd` が 1 つ以上の空でない文字列の並びでない行と、`scope` の未知のキーを返却する（正常系）
test('test_validate_schema_when_scope', () => {
  // 準備
  const scopes: unknown[] = [{ cwd: ['/repo/a/**'] }, { cwd: [] }, { cwd: '/repo/a/**' }, { cwd: [1] }, { path: ['/repo/a'] }]

  // 実行
  const results = scopes.map((scope) => validateItem(makeItem({ scope })))

  // 検証
  expect(results[0]).toEqual([])
  for (const reasons of results.slice(1, 4)) expect(reasons.some((reason) => reason.includes('aliases[0].scope.cwd'))).toBe(true)
  expect((results[4] ?? []).some((reason) => reason.includes('aliases[0].scope'))).toBe(true)
})

// `if` に合わないときは `then` を使用しない（正常系）
test('test_validate_schema_when_if_not_matched', () => {
  // 準備
  const schema: Json = {
    allOf: [{ if: { properties: { type: { const: 'url' } } }, then: { required: ['url'] } }],
  }

  // 実行
  const reasons = validateSchema({ root: schema, schema, value: { type: 'term' }, path: 'aliases[0]' })

  // 検証
  expect(reasons).toEqual([])
})

// `anyOf` のどの要素にも合わないときだけ理由を返却する（正常系）
test('test_validate_schema_when_any_of_not_matched', () => {
  // 準備
  const schema: Json = { anyOf: [{ type: 'string' }, { type: 'integer' }] }

  // 実行
  const notMatchedReasons = validateSchema({ root: schema, schema, value: true, path: 'aliases[0]' })
  const matchedReasons = validateSchema({ root: schema, schema, value: 'a', path: 'aliases[0]' })

  // 検証
  expect(notMatchedReasons.length).toBe(2)
  expect(notMatchedReasons.some((reason) => reason.includes('string'))).toBe(true)
  expect(notMatchedReasons.some((reason) => reason.includes('integer'))).toBe(true)
  expect(matchedReasons).toEqual([])
})

// `minimum` より小さい数値を返却する（正常系）
test('test_validate_schema_when_minimum', () => {
  // 準備
  const schema: Json = { type: 'integer', minimum: 1 }

  // 実行
  const belowReasons = validateSchema({ root: schema, schema, value: 0, path: 'global.max_items' })
  const equalReasons = validateSchema({ root: schema, schema, value: 1, path: 'global.max_items' })

  // 検証
  expect(belowReasons.some((reason) => reason.includes('1 以上が必要です'))).toBe(true)
  expect(equalReasons).toEqual([])
})

// 同梱の設定ファイルのスキーマを返却する（正常系）
test('test_load_settings_schema', () => {
  // 実行
  const schema = loadSettingsSchema()

  // 検証
  expect(schema['properties']).toHaveProperty('global')
  expect(schema['properties']).toHaveProperty('projects')
  for (const name of ['scope', 'project_key', 'repository', 'alias']) expect(schema['$defs']).toHaveProperty(name)
})

// スキーマに合う要素を位置つきで残し、`enabled: false` の要素は飛ばす（正常系）
test('test_filter_items', () => {
  // 準備
  const schema: Json = { type: 'object', required: ['config'], properties: { config: { type: 'string', minLength: 1 } } }
  const items = [{ config: 'a' }, { config: 'b', enabled: false }, { config: '' }, 'x', { config: 'c' }]

  // 実行
  const result = filterItems({ root: schema, schema, items, path: 'global.repositories' })

  // 検証
  expect(result.items).toEqual([
    { value: { config: 'a' }, index: 0 },
    { value: { config: 'c' }, index: 4 },
  ])
  expect(result.warnings.length).toBe(2)
  expect(result.warnings[0]?.startsWith('global.repositories[2]')).toBe(true)
  expect(result.warnings[1]?.startsWith('global.repositories[3]')).toBe(true)
})

// precheck の `skip` は理由なしで飛ばし、文字列はその理由で除外する（正常系）
test('test_filter_items_when_precheck', () => {
  // 準備
  const schema: Json = { type: 'object' }
  const items = [{ id: 'skipped' }, { id: 'old' }, { id: 'kept' }]
  const answers: ('skip' | string | null)[] = ['skip', '旧構造です', null]

  // 実行
  const result = filterItems({
    root: schema,
    schema,
    items,
    path: 'documents',
    precheck: (item) => answers[items.findIndex((candidate) => candidate === item)] ?? null,
  })

  // 検証
  expect(result.items).toEqual([{ value: { id: 'kept' }, index: 2 }])
  expect(result.warnings).toEqual(['documents[1]（id: old）: 旧構造です'])
})

// マッピングでない要素の並びも同じ規則で絞る（正常系）
test('test_filter_items_when_scalar', () => {
  // 準備
  const schema: Json = { enum: ['user', 'plugin'] }

  // 実行
  const result = filterItems({ root: schema, schema, items: ['user', 'foo'], path: 'global.origins' })

  // 検証
  expect(result.items).toEqual([{ value: 'user', index: 0 }])
  expect(result.warnings.length).toBe(1)
  expect(result.warnings[0]?.startsWith('global.origins[1]')).toBe(true)
})

// skipDisabled が false のときは enabled: false の要素も検証して残す（正常系）
test('test_filter_items_without_skip_disabled', () => {
  // 準備
  const schema: Json = { type: 'object' }

  // 実行
  const result = filterItems({ root: schema, schema, items: [{ match: 'a', enabled: false }], path: 'projects', skipDisabled: false })

  // 検証
  expect(result.items).toEqual([{ value: { match: 'a', enabled: false }, index: 0 }])
  expect(result.warnings).toEqual([])
})
