# 実セッションの計測で、プラグインのコピーの hooks/handlers.ts と hooks/lib/loader.ts に区間ごとの時刻を入れ、
# 入力の送信の単語の読み込み・照合の時間と、単語の読み込みのうち行の読み込み・glob の一括の展開・行ごとの単語の読み込みの時間と、
# `find` の回ごとの時間・終了コード・出力の文字数・標準エラーを debug log に出す
# 使い方: python3 patch-breakdown.py {コピーの hooks フォルダ}
import sys

hooks = sys.argv[1]


def replace_once(source: str, old: str, new: str) -> str:
    """old がちょうど 1 か所にあるときだけ new に置き換える。"""
    if source.count(old) != 1:
        raise SystemExit(f'書き換える箇所が 1 つではありません: {old}')
    return source.replace(old, new, 1)


def log(indent: str, text: str) -> str:
    """debug log に計測の行を出す 1 行の TypeScript を返却する。"""
    return f"{indent}$.ui.log(`alias-inject-measure-detail {text}`, {{ to: 'debug' }})\n"


# handlers.ts: loadEntries の区間と、handlePromptSubmit の区間
handlers_path = f'{hooks}/handlers.ts'
handlers = open(handlers_path, encoding='utf-8').read()
handlers = replace_once(
    handlers,
    '  const sourced = await applySourceScope($, {',
    '  const measureStart = performance.now()\n  const sourced = await applySourceScope($, {',
)
handlers = replace_once(
    handlers,
    '  const listed = await expandPatterns($, { patterns: aliases.flatMap((alias) => alias.patterns) })\n',
    '  const measureScoped = performance.now()\n'
    '  const listed = await expandPatterns($, { patterns: aliases.flatMap((alias) => alias.patterns) })\n'
    '  const measureListed = performance.now()\n',
)
handlers = replace_once(
    handlers,
    '    entries.push(...loaded.entries)\n  }\n  return entries\n',
    '    entries.push(...loaded.entries)\n  }\n'
    + log(
        '  ',
        'loadEntries aliases=${aliases.length} patterns=${listed.size} scope=${(measureScoped - measureStart).toFixed(2)}ms '
        'expandPatterns=${(measureListed - measureScoped).toFixed(2)}ms loadAliasEntries=${(performance.now() - measureListed).toFixed(2)}ms',
    )
    + '  return entries\n',
)
handlers = replace_once(
    handlers,
    '    const hits = filterByCondition(findHits(e.text, await loadSessionEntries($, load, loaded), settings.exclude), e.text)\n',
    '    const measureStart = performance.now()\n'
    '    const measureEntries = await loadSessionEntries($, load, loaded)\n'
    '    const measureLoaded = performance.now()\n'
    '    const hits = filterByCondition(findHits(e.text, measureEntries, settings.exclude), e.text)\n'
    + log(
        '    ',
        'prompt.submit entries=${(measureLoaded - measureStart).toFixed(2)}ms findHits=${(performance.now() - measureLoaded).toFixed(2)}ms',
    ),
)
open(handlers_path, 'w', encoding='utf-8').write(handlers)

# loader.ts: runFind の `find` の回ごとの結果
loader_path = f'{hooks}/lib/loader.ts'
loader = open(loader_path, encoding='utf-8').read()
loader = replace_once(
    loader,
    '    result = await $.process.run(argv, { timeoutMs: FIND_TIMEOUT_MS })\n',
    '    const measureStart = performance.now()\n'
    '    result = await $.process.run(argv, { timeoutMs: FIND_TIMEOUT_MS })\n'
    + log(
        '    ',
        'find bases=${group.bases.length} ${(performance.now() - measureStart).toFixed(2)}ms exit=${result.exitCode} '
        'chars=${result.stdout.length} stderr=${JSON.stringify(result.stderr.slice(0, 300))}',
    ),
)
open(loader_path, 'w', encoding='utf-8').write(loader)

# loader.ts: expandPatterns の単位ごとの項目の数・集める時間と、`$.fs.list` でたどる pattern の数・時間
loader = open(loader_path, encoding='utf-8').read()
loader = replace_once(
    loader,
    '    else fallback.push(...(await collectFound($, { group, found, files })))\n',
    '    else {\n'
    '      const measureStart = performance.now()\n'
    '      const measureFallback = await collectFound($, { group, found, files })\n'
    '      fallback.push(...measureFallback)\n'
    + log(
        '      ',
        'collectFound patterns=${group.patterns.length} found=${found.length} files=${found.filter((entry) => entry.type === \'f\').length} '
        'links=${found.filter((entry) => entry.type === \'l\').length} fallback=${measureFallback.length} ${(performance.now() - measureStart).toFixed(2)}ms',
    )
    + '    }\n',
)
loader = replace_once(
    loader,
    '  const expanded = await mapWithLimit({\n',
    '  const measureListStart = performance.now()\n  const expanded = await mapWithLimit({\n',
)
loader = replace_once(
    loader,
    '  for (const [index, pattern] of fallback.entries()) {\n',
    log('  ', 'fallback patterns=${fallback.length} ${(performance.now() - measureListStart).toFixed(2)}ms')
    + '  for (const [index, pattern] of fallback.entries()) {\n',
)
open(loader_path, 'w', encoding='utf-8').write(loader)

# loader.ts: readCached の `$.fs.read` と変換（YAML の解析）の時間の合計を、プロセスの全体の変数へ足す。参照したパスは /tmp/alias-inject-measure-files.txt に記載する（parse-outside.mjs の入力）
loader = open(loader_path, encoding='utf-8').read()
loader = replace_once(
    loader,
    '  const value = convert(await $.fs.read(file.path))\n',
    '  const measure = ((globalThis as any).aliasInjectMeasure ??= { read: 0, convert: 0, files: 0, chars: 0 })\n'
    '  const measureStart = performance.now()\n'
    '  const measureText = await $.fs.read(file.path)\n'
    '  const measureRead = performance.now()\n'
    '  const value = convert(measureText)\n'
    '  measure.read += measureRead - measureStart\n'
    '  measure.convert += performance.now() - measureRead\n'
    '  measure.files += 1\n'
    '  measure.chars += measureText.length\n',
)
open(loader_path, 'w', encoding='utf-8').write(loader)

# entry.ts: YAML の参照（`$.fs.read`）と解決（パース・文書の解決）の時間の合計と、行のファイルの解決（キャッシュ・行の保存・YAML の参照・保存の書き込み）の待ちと、単語の組み立ての時間の合計
entry_path = f'{hooks}/lib/entry.ts'
entry = open(entry_path, encoding='utf-8').read()
entry = replace_once(
    entry,
    '    return { ok: true, saved: resolveFile(await $.fs.read(file.path), file, alias) }\n',
    '    const measure = ((globalThis as any).aliasInjectMeasure ??= { read: 0, convert: 0, files: 0, chars: 0 })\n'
    '    const measureStart = performance.now()\n'
    '    const measureText = await $.fs.read(file.path)\n'
    '    const measureRead = performance.now()\n'
    '    const measureSaved = resolveFile(measureText, file, alias)\n'
    '    measure.read += measureRead - measureStart\n'
    '    measure.convert += performance.now() - measureRead\n'
    '    measure.files += 1\n'
    '    measure.chars += measureText.length\n'
    '    ;(measure.paths ??= []).push(file.path)\n'
    '    return { ok: true, saved: measureSaved }\n',
)
entry = replace_once(
    entry,
    '  const { resolved, readFailures } = await resolveRowFiles($, { alias, key, row, files })\n',
    '  const measure = ((globalThis as any).aliasInjectMeasure ??= { read: 0, convert: 0, files: 0, chars: 0 })\n'
    '  const measureStart = performance.now()\n'
    '  const { resolved, readFailures } = await resolveRowFiles($, { alias, key, row, files })\n'
    '  measure.wait = (measure.wait ?? 0) + performance.now() - measureStart\n'
    '  const measureBuild = performance.now()\n',
)
entry = replace_once(
    entry,
    '  const loaded = { entries, failures }\n',
    '  measure.build = (measure.build ?? 0) + performance.now() - measureBuild\n'
    '  const loaded = { entries, failures }\n',
)
open(entry_path, 'w', encoding='utf-8').write(entry)

# handlers.ts: loadEntries の後に合計を出して 0 に戻す
handlers = open(handlers_path, encoding='utf-8').read()
handlers = replace_once(
    handlers,
    "loadAliasEntries=${(performance.now() - measureListed).toFixed(2)}ms`, { to: 'debug' })\n  return entries\n",
    "loadAliasEntries=${(performance.now() - measureListed).toFixed(2)}ms`, { to: 'debug' })\n"
    '  {\n'
    '    const measure = ((globalThis as any).aliasInjectMeasure ??= { read: 0, convert: 0, files: 0, chars: 0 })\n'
    + log(
        '    ',
        'loadAliasEntries files=${measure.files} chars=${measure.chars} wait=${(measure.wait ?? 0).toFixed(2)}ms '
        'read=${measure.read.toFixed(2)}ms convert=${measure.convert.toFixed(2)}ms build=${(measure.build ?? 0).toFixed(2)}ms',
    )
    + '    if (measure.paths !== undefined) await $.fs.write(`/tmp/alias-inject-measure-files.txt`, measure.paths.join(`\\n`))\n'
    '    ;(globalThis as any).aliasInjectMeasure = { read: 0, convert: 0, files: 0, chars: 0 }\n'
    '  }\n'
    '  return entries\n',
)
open(handlers_path, 'w', encoding='utf-8').write(handlers)
