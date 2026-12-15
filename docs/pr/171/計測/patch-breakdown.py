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
