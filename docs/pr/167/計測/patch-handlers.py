# 実セッションの計測で、プラグインのコピーの hooks/handlers.ts の quoteToolResult・quoteAnswer に区間ごとの時刻を入れ、
# 設定の読み込み・単語の読み込み・照合・照合の後（選択・記録・会話への追加）の時間を debug log に出す
# 使い方: python3 patch-handlers.py {コピーの hooks/handlers.ts}
import sys

path = sys.argv[1]
text = open(path, encoding='utf-8').read()


def replace_once(source: str, old: str, new: str) -> str:
    if source.count(old) < 1:
        raise SystemExit(f'書き換える箇所がありません: {old}')
    return source.replace(old, new, 1)


def patch(source: str, function: str, exclude: str, done: str, label: str) -> str:
    start = source.index(f'async function {function}(')
    head, body = source[:start], source[start:]
    body = replace_once(body, '    const load = await getSessionLoad($)', '    const measureStart = performance.now()\n    const load = await getSessionLoad($)')
    body = replace_once(body, '    const loaded = await load.settings', '    const loaded = await load.settings\n    const measureSettings = performance.now()')
    old = f'    const hits = filterByCondition(findHits({function_text(function)}, await loadSessionEntries($, load, loaded), {exclude}), {function_text(function)})'
    new = (
        f'    const measureEntries = await loadSessionEntries($, load, loaded)\n'
        f'    const measureLoaded = performance.now()\n'
        f'    const measureFound = findHits({function_text(function)}, measureEntries, {exclude})\n'
        f'    const measureMatched = performance.now()\n'
        f'    const hits = filterByCondition(measureFound, {function_text(function)})'
    )
    body = replace_once(body, old, new)
    log = (
        f"    $.ui.log(`alias-inject-measure-detail {label} settings=${{(measureSettings - measureStart).toFixed(2)}}ms "
        f"entries=${{(measureLoaded - measureSettings).toFixed(2)}}ms findHits=${{(measureMatched - measureLoaded).toFixed(2)}}ms "
        f"after=${{(performance.now() - measureMatched).toFixed(2)}}ms`, {{ to: 'debug' }})\n"
    )
    body = replace_once(body, done, log + done)
    return head + body


def function_text(function: str) -> str:
    return 'text' if function == 'quoteToolResult' else 'answer'


text = patch(text, 'quoteToolResult', 'settings.exclude', '    return selection.text', 'tool.call')
text = patch(text, 'quoteAnswer', 'loaded.settings.exclude', '    showAdded($, selection, loaded.settings)\n  } catch', 'turn.step')
open(path, 'w', encoding='utf-8').write(text)
