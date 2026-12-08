import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { load } from '../hooks/vendor/js-yaml.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const ALIASES_SCHEMA = 'schemas/aliases.schema.yaml'
const SETTINGS_SCHEMA = 'schemas/settings.schema.yaml'
const ALIAS_TYPES_PATH = 'hooks/lib/alias-types.ts'
const ALIASES_REF_PREFIX = 'aliases.schema.yaml#/$defs/'

function readYaml(path) {
  return load(readFileSync(join(ROOT, path), 'utf8'))
}

// `aliases.schema.yaml#/$defs/{名前}` の $ref を `#/$defs/{名前}` に書き換えた値
function rewriteRefs(value) {
  if (Array.isArray(value)) return value.map(rewriteRefs)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, child]) => [
      key,
      key === '$ref' && typeof child === 'string' && child.startsWith(ALIASES_REF_PREFIX)
        ? `#/$defs/${child.slice(ALIASES_REF_PREFIX.length)}`
        : rewriteRefs(child),
    ]),
  )
}

// 生成先の本文
function render(schemaPath, name, value) {
  return `// ${schemaPath} から scripts/gen-schemas.mjs が生成する。直接編集しない\nexport const ${name} = ${JSON.stringify(value, null, 2)} as const\n`
}

// Markdown の見出しの後の最初の表の行（見出し行と区切り行を除く）を、セルの並びにして返却する。見出しが無ければ null
function tableRows(markdown, heading) {
  const lines = markdown.split('\n')
  const start = lines.findIndex((line) => line.trim() === heading)
  if (start < 0) return null
  const rows = []
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('#')) break
    if (!line.trim().startsWith('|')) {
      if (rows.length > 0) break
      continue
    }
    rows.push(
      line
        .trim()
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((cell) => cell.trim()),
    )
  }
  return rows.slice(2)
}

// セルのバッククォートで囲んだキーを並びの順に取り出す
function codesOf(cell) {
  return [...(cell ?? '').matchAll(/`([^`]+)`/g)].map((match) => match[1])
}

// 種類のセルの値（バッククォートの有無を問わない）
function typeOf(cell) {
  return codesOf(cell)[0] ?? (cell ?? '').trim()
}

function same(a, b) {
  return a.length === b.length && a.every((item, index) => item === b[index])
}

/** 引用の種類ごとの定義を、スキーマの `alias_type` の列挙・設定の設計書の表・ガイドの表と比べ、食い違いの文言を返却する */
async function checkAliasTypes(aliasSchema) {
  const { ALIAS_TYPE_DEFINITIONS } = await import(join(ROOT, ALIAS_TYPES_PATH))
  const types = Object.keys(ALIAS_TYPE_DEFINITIONS)
  const problems = []
  const mismatch = (file, type, column) => problems.push(`${file}: ${type} の ${column} が ${ALIAS_TYPES_PATH} と一致しません`)
  const orderMismatch = (file) => problems.push(`${file}: 種類の並びが ${ALIAS_TYPES_PATH} と一致しません`)

  if (!same(aliasSchema.$defs.alias.properties.alias_type.enum, types)) orderMismatch(ALIASES_SCHEMA)

  // 必須のキーの列は `と、` の前を requiredKeys、後を oneOrMoreKeys と比べる
  const checkRequired = (file, type, cell) => {
    const [required, oneOrMore] = (cell ?? '').split('と、')
    const definition = ALIAS_TYPE_DEFINITIONS[type]
    if (!same(codesOf(required), definition.requiredKeys) || !same(codesOf(oneOrMore), definition.oneOrMoreKeys)) {
      mismatch(file, type, '必須のキー')
    }
  }
  // 表の行の並びを種類の並びと比べ、一致すれば行ごとに列を比べる
  const checkTable = (file, rows, compare) => {
    if (rows === null || !same(rows.map((row) => typeOf(row[0])), types)) {
      orderMismatch(file)
      return
    }
    for (const row of rows) compare(typeOf(row[0]), row, ALIAS_TYPE_DEFINITIONS[typeOf(row[0])])
  }

  const configFile = 'docs/config/CFG-1.yaml'
  const note = readYaml(configFile).notes?.['引用の種類ごとの定義'] ?? ''
  checkTable(configFile, tableRows(`# 補足\n${note}`, '# 補足'), (type, row, definition) => {
    if (row[1] !== definition.heading) mismatch(configFile, type, '見出し')
    checkRequired(configFile, type, row[2])
    if (!same(codesOf(row[3]), definition.contextKeys)) mismatch(configFile, type, '並べるキー')
    if (!same(codesOf(row[4]), definition.codeKeys)) mismatch(configFile, type, 'インラインコード')
  })

  const settingsGuide = 'docs/guide/設定ファイル.md'
  const settingsRows = tableRows(readFileSync(join(ROOT, settingsGuide), 'utf8'), '## alias_type ごとに追加する列')
  checkTable(settingsGuide, settingsRows, (type, row, definition) => {
    if (typeOf(row[1]) !== definition.heading) mismatch(settingsGuide, type, 'セクションの見出し')
    if (!same(codesOf(row[2]), definition.contextKeys)) mismatch(settingsGuide, type, '追加する列')
  })

  const schemaGuide = 'docs/guide/エイリアスのスキーマ.md'
  const schemaRows = tableRows(readFileSync(join(ROOT, schemaGuide), 'utf8'), '## alias_type ごとの metadata のキー')
  checkTable(schemaGuide, schemaRows, (type, row) => checkRequired(schemaGuide, type, row[1]))

  return problems
}

/** 設定ファイルのスキーマの共通のキーと既定値を、設定の設計書のキーの一覧・サンプルの設定ファイルと比べ、食い違いの文言を返却する */
function checkSettingsKeys(settingsSchema) {
  const properties = settingsSchema.$defs.scope.properties
  const keys = Object.keys(properties)
  const problems = []
  const compareKeys = (file, fileKeys) => {
    for (const key of keys) if (!fileKeys.includes(key)) problems.push(`${file}: global.${key} がありません`)
    for (const key of fileKeys) if (!keys.includes(key)) problems.push(`${file}: global.${key} が ${SETTINGS_SCHEMA} にありません`)
  }

  const configFile = 'docs/config/CFG-1.yaml'
  const rows = (readYaml(configFile).settings ?? []).filter((row) => /^global\.[^.[\]]+$/.test(row.key ?? ''))
  compareKeys(configFile, rows.map((row) => row.key.slice('global.'.length)))
  for (const row of rows) {
    const key = row.key.slice('global.'.length)
    if (!(key in properties)) continue
    const expected = properties[key].default
    const matches =
      expected === undefined
        ? row.default === undefined || String(row.default).startsWith('なし')
        : String(row.default) === (typeof expected === 'string' ? expected : JSON.stringify(expected))
    if (!matches) problems.push(`${configFile}: global.${key} の既定値が ${SETTINGS_SCHEMA} と一致しません`)
  }

  const sampleFile = 'settings.sample.yaml'
  compareKeys(sampleFile, Object.keys(readYaml(sampleFile).global ?? {}))
  return problems
}

/** `schemas/` のスキーマから同梱のスキーマを書き出す。check が true のときは書き出さずに一致と、引用の種類・設定ファイルのキーの一致を確認する */
async function generateSchemas(check) {
  const aliases = readYaml(ALIASES_SCHEMA)
  const settings = rewriteRefs(readYaml(SETTINGS_SCHEMA))
  for (const name of Object.keys(aliases.$defs)) {
    if (name in settings.$defs) {
      console.error(`$defs.${name} が aliases.schema.yaml と settings.schema.yaml で重なっています`)
      return 1
    }
  }
  settings.$defs = { ...settings.$defs, ...aliases.$defs }

  const outputs = [
    { path: 'hooks/lib/aliases-schema.ts', schema: ALIASES_SCHEMA, body: render(ALIASES_SCHEMA, 'ALIAS_SCHEMA', aliases) },
    { path: 'hooks/lib/settings-schema.ts', schema: SETTINGS_SCHEMA, body: render(SETTINGS_SCHEMA, 'SETTINGS_SCHEMA', settings) },
  ]
  if (!check) {
    for (const output of outputs) writeFileSync(join(ROOT, output.path), output.body)
    return 0
  }

  let exitCode = 0
  for (const output of outputs) {
    const target = join(ROOT, output.path)
    if (!existsSync(target) || readFileSync(target, 'utf8') !== output.body) {
      console.error(`${output.path} が ${output.schema} と一致しません。node scripts/gen-schemas.mjs を実行してください`)
      exitCode = 1
    }
  }
  for (const problem of [...(await checkAliasTypes(aliases)), ...checkSettingsKeys(settings)]) {
    console.error(problem)
    exitCode = 1
  }
  return exitCode
}

process.exitCode = await generateSchemas(process.argv.includes('--check'))
