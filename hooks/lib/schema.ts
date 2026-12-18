import { ALIAS_SCHEMA } from './aliases-schema'
import { SETTINGS_SCHEMA } from './settings-schema'
import { isRecord } from './guard'

/** 値の検証で解釈するキーワード */
export const VALIDATION_KEYWORDS: readonly string[] = [
  'type',
  'enum',
  'const',
  'required',
  'properties',
  'additionalProperties',
  'items',
  'minItems',
  'minLength',
  'minimum',
  'allOf',
  'anyOf',
  'if',
  'then',
  '$ref',
  '$defs',
]

/** 検証に影響しない注釈のキーワード */
export const ANNOTATION_KEYWORDS: readonly string[] = ['$schema', 'title', 'description', 'default', 'examples']

const DEFS_REF_PREFIX = '#/$defs/'

/** 同梱のスキーマを読み込めない・書式が誤っている・解釈しないキーワードを含むことを、理由つきで伝える例外 */
export class SchemaError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SchemaError'
  }
}

type Json = Record<string, unknown>

const hasOwn = (value: object, key: string): boolean => {
  return Object.prototype.hasOwnProperty.call(value, key)
}

// `#/$defs/{名前}` が指すルートの `$defs` の要素。構造が違う・要素が無いときは undefined
const resolveRef = (root: Json, ref: string): unknown => {
  if (!ref.startsWith(DEFS_REF_PREFIX)) return undefined
  const name = ref.slice(DEFS_REF_PREFIX.length)
  const defs = root['$defs']
  return isRecord(defs) && hasOwn(defs, name) ? defs[name] : undefined
}

// `properties`・`$defs` の値の各要素をスキーマとしてたどる
const walkMappings = (root: Json, schema: Json, pointer: string): void => {
  for (const key of ['properties', '$defs']) {
    const children = schema[key]
    if (children === undefined) continue
    if (!isRecord(children)) throw new SchemaError(`${pointer}/${key}: マッピングではありません`)
    for (const [name, child] of Object.entries(children)) walkKeywords(root, child, `${pointer}/${key}/${name}`)
  }
}

// `allOf`・`anyOf` の並びの各要素をスキーマとしてたどる
const walkLists = (root: Json, schema: Json, pointer: string): void => {
  for (const key of ['allOf', 'anyOf']) {
    const children = schema[key]
    if (children === undefined) continue
    if (!Array.isArray(children)) throw new SchemaError(`${pointer}/${key}: 並びではありません`)
    for (const [index, child] of children.entries()) walkKeywords(root, child, `${pointer}/${key}/${index}`)
  }
}

// スキーマのマッピングをたどり、使用するキーワードと `$ref` を確認する。`pointer` は理由に使用するキーまでのパス
const walkKeywords = (root: Json, schema: unknown, pointer: string): void => {
  if (!isRecord(schema)) throw new SchemaError(`${pointer}: スキーマがマッピングではありません`)
  const unknownKey = Object.keys(schema).find(
    (key) => !VALIDATION_KEYWORDS.includes(key) && !ANNOTATION_KEYWORDS.includes(key),
  )
  if (unknownKey !== undefined) throw new SchemaError(`${pointer}/${unknownKey}: 解釈しないキーワード ${unknownKey} です`)

  const ref = schema['$ref']
  if (ref !== undefined && (typeof ref !== 'string' || resolveRef(root, ref) === undefined)) {
    throw new SchemaError(`${pointer}/$ref: ${String(ref)} が指す $defs の要素がありません`)
  }

  walkMappings(root, schema, pointer)
  for (const key of ['items', 'if', 'then']) {
    if (schema[key] !== undefined) walkKeywords(root, schema[key], `${pointer}/${key}`)
  }
  if (isRecord(schema['additionalProperties'])) {
    walkKeywords(root, schema['additionalProperties'], `${pointer}/additionalProperties`)
  }
  walkLists(root, schema, pointer)
}

/** スキーマが検証するキーワードとスキップするキーワードだけを使用し、`$ref` が `$defs` の要素を指すことを確認する。`source` はメッセージの先頭に付けるスキーマの元のファイルのパス */
export const checkKeywords = (root: Json, source: string): void => {
  walkKeywords(root, root, source)
}

/** 同梱のスキーマのキーワードを確認して返却する */
export const loadAliasSchema = (): Json => {
  const root: Json = ALIAS_SCHEMA
  checkKeywords(root, 'schemas/aliases.schema.yaml')
  return root
}

/** 同梱の設定ファイルのスキーマのキーワードを確認して返却する */
export const loadSettingsSchema = (): Json => {
  const root: Json = SETTINGS_SCHEMA
  checkKeywords(root, 'schemas/settings.schema.yaml')
  return root
}

// 配列とマッピングを中まで比べる
const deepEqual = (a: unknown, b: unknown): boolean => {
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, index) => deepEqual(item, b[index]))
  }
  if (isRecord(a) && isRecord(b)) {
    const keys = Object.keys(a)
    return keys.length === Object.keys(b).length && keys.every((key) => hasOwn(b, key) && deepEqual(a[key], b[key]))
  }
  return a === b
}

// 値が `type` の名前に該当するか。整数は `number` にも該当する
const matchesType = (type: string, value: unknown): boolean => {
  switch (type) {
    case 'null':
      return value === null
    case 'boolean':
      return typeof value === 'boolean'
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value)
    case 'number':
      return typeof value === 'number'
    case 'string':
      return typeof value === 'string'
    case 'array':
      return Array.isArray(value)
    case 'object':
      return isRecord(value)
    default:
      return false
  }
}

// 1 つの値の検証に使用する値の組
type Target = { root: Json; schema: Json; value: unknown; path: string }

const validateChild = ({ root }: Target, child: unknown, value: unknown, path: string): string[] =>
  validateSchema({ root, schema: child, value, path })

// `enum`・`const` の検証
const validateValue = ({ schema, value, path }: Target): string[] => {
  const reasons: string[] = []
  if (Array.isArray(schema['enum']) && !schema['enum'].some((candidate) => deepEqual(candidate, value))) {
    reasons.push(`${path}: ${schema['enum'].map((candidate) => JSON.stringify(candidate)).join('・')} のどれかではありません`)
  }
  if (hasOwn(schema, 'const') && !deepEqual(schema['const'], value)) {
    reasons.push(`${path}: ${JSON.stringify(schema['const'])} ではありません`)
  }
  return reasons
}

// マッピングの `required`・`properties`・`additionalProperties` の検証
const validateObject = (target: Target, value: Json): string[] => {
  const { schema, path } = target
  const required = Array.isArray(schema['required']) ? schema['required'] : []
  const reasons = required
    .filter((key) => typeof key === 'string' && !hasOwn(value, key))
    .map((key) => `${path}.${String(key)}: 必須のキーがありません`)
  const properties = isRecord(schema['properties']) ? schema['properties'] : {}
  for (const [key, child] of Object.entries(properties)) {
    if (hasOwn(value, key)) reasons.push(...validateChild(target, child, value[key], `${path}.${key}`))
  }
  // `properties` に無いキーは、false なら記載できないキー、スキーマならそのスキーマで検証する
  const additional = schema['additionalProperties']
  for (const key of Object.keys(value).filter((key) => !hasOwn(properties, key))) {
    if (additional === false) reasons.push(`${path}.${key}: 記載できないキーです`)
    else if (isRecord(additional)) reasons.push(...validateChild(target, additional, value[key], `${path}.${key}`))
  }
  return reasons
}

// 並びの `minItems`・`items` の検証
const validateArray = (target: Target, value: unknown[]): string[] => {
  const { schema, path } = target
  const reasons: string[] = []
  if (typeof schema['minItems'] === 'number' && value.length < schema['minItems']) {
    reasons.push(`${path}: 要素が ${schema['minItems']} 件以上必要です`)
  }
  if (schema['items'] !== undefined) {
    for (const [index, item] of value.entries()) {
      reasons.push(...validateChild(target, schema['items'], item, `${path}[${index}]`))
    }
  }
  return reasons
}

// 文字列の `minLength` と数値の `minimum` の検証
const validateScalar = ({ schema, value, path }: Target): string[] => {
  if (typeof value === 'string' && typeof schema['minLength'] === 'number' && [...value].length < schema['minLength']) {
    return [`${path}: ${schema['minLength']} 文字以上必要です`]
  }
  if (typeof value === 'number' && typeof schema['minimum'] === 'number' && value < schema['minimum']) {
    return [`${path}: ${schema['minimum']} 以上が必要です`]
  }
  return []
}

// `allOf`・`anyOf`・`if`・`then` の検証
const validateCombinators = (target: Target): string[] => {
  const { schema, value, path } = target
  const reasons: string[] = []
  if (Array.isArray(schema['allOf'])) {
    for (const child of schema['allOf']) reasons.push(...validateChild(target, child, value, path))
  }
  // どれか 1 つの要素に合えば理由を加えず、どれにも合わないときは全ての要素の理由を加える
  if (Array.isArray(schema['anyOf'])) {
    const results = schema['anyOf'].map((child) => validateChild(target, child, value, path))
    if (!results.some((result) => result.length === 0)) reasons.push(...results.flat())
  }
  // `if` に合うときだけ `then` を適用する
  if (schema['if'] !== undefined && schema['then'] !== undefined && validateChild(target, schema['if'], value, path).length === 0) {
    reasons.push(...validateChild(target, schema['then'], value, path))
  }
  return reasons
}

// `type` に合わないときの理由。合うときは undefined
const typeMismatch = ({ schema, value, path }: Target): string | undefined => {
  if (schema['type'] === undefined) return undefined
  const types = Array.isArray(schema['type']) ? schema['type'] : [schema['type']]
  if (types.some((type) => typeof type === 'string' && matchesType(type, value))) return undefined
  return `${path}: 型が ${types.join(' か ')} ではありません`
}

/** 値をスキーマで検証し、合わない箇所をパスと理由の並びで返却する */
export const validateSchema = ({
  root,
  schema,
  value,
  path,
}: {
  root: Json
  schema: unknown
  value: unknown
  path: string
}): string[] => {
  if (!isRecord(schema)) return []
  const target: Target = { root, schema, value, path }
  const reasons: string[] = []

  if (typeof schema['$ref'] === 'string') {
    const resolved = resolveRef(root, schema['$ref'])
    if (resolved === undefined) throw new SchemaError(`${path}: ${schema['$ref']} が指す $defs の要素がありません`)
    reasons.push(...validateChild(target, resolved, value, path))
  }

  // 型が違えば、他のキーワードは見ない
  const mismatch = typeMismatch(target)
  if (mismatch !== undefined) return [...reasons, mismatch]

  reasons.push(...validateValue(target))
  if (isRecord(value)) reasons.push(...validateObject(target, value))
  if (Array.isArray(value)) reasons.push(...validateArray(target, value))
  reasons.push(...validateScalar(target), ...validateCombinators(target))
  return reasons
}

/** 並びの各要素をスキーマで検証し、合う要素を元の位置つきで残す。合わない要素は除外して理由を残す */
export const filterItems = ({
  root,
  schema,
  items,
  path,
  precheck,
  skipDisabled = true,
}: {
  root: Json
  schema: unknown
  items: readonly unknown[]
  /** 並びのパス。理由に使用する */
  path: string
  /** 検証の前の判定。`skip` は検証せずに飛ばし、文字列はその理由で除外し、null は検証する */
  precheck?: ((item: unknown) => 'skip' | string | null) | undefined
  /** マッピングで `enabled` が false の要素を検証せずに飛ばすか */
  skipDisabled?: boolean
}): { items: { value: unknown; index: number }[]; warnings: string[] } => {
  const kept: { value: unknown; index: number }[] = []
  const warnings: string[] = []

  for (const [index, item] of items.entries()) {
    const checked = precheck?.(item) ?? null
    if (checked === 'skip') continue
    let reasons: string[]
    if (checked !== null) reasons = [checked]
    else if (skipDisabled && isRecord(item) && item['enabled'] === false) continue
    else
      reasons = validateSchema({
        root,
        schema,
        value: item,
        path: `${path}[${index}]`,
      })

    if (reasons.length === 0) {
      kept.push({ value: item, index })
      continue
    }
    const id = isRecord(item) && typeof item['id'] === 'string' && item['id'] !== '' ? `（id: ${item['id']}）` : ''
    warnings.push(`${path}[${index}]${id}: ${reasons.join('、')}`)
  }
  return { items: kept, warnings }
}
