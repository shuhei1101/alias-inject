# 実セッションの計測で、プラグインのコピーの hooks/lib/entry.ts の loadAliasEntries に区間ごとの時刻を入れ、
# ファイルの一覧（expandFiles）・YAML の参照（readCached と文書への分割）・単語の組み立て（buildEntries）の時間を debug log に出す
# 使い方: python3 patch-entry.py {コピーの hooks/lib/entry.ts}
import sys

path = sys.argv[1]
text = open(path, encoding='utf-8').read()


def replace_once(source: str, old: str, new: str) -> str:
    if source.count(old) != 1:
        raise SystemExit(f'書き換える箇所が 1 か所ではありません: {old}')
    return source.replace(old, new, 1)


text = replace_once(text, '  const stamps = new Map<string, { path: string; mtimeMs: number }>()\n', '  const measureStart = performance.now()\n  const stamps = new Map<string, { path: string; mtimeMs: number }>()\n')
text = replace_once(text, '  const documents: SourceDocument[] = []\n  const failures: LoadedEntries[\'failures\'] = []\n  for (const file of files) {', '  const measureListed = performance.now()\n  const documents: SourceDocument[] = []\n  const failures: LoadedEntries[\'failures\'] = []\n  for (const file of files) {')
text = replace_once(text, '  const built = buildEntries(documents, alias, aliasIndex)\n', '  const measureRead = performance.now()\n  const built = buildEntries(documents, alias, aliasIndex)\n  $.ui.log(`alias-inject-measure-entries files=${files.length} expandFiles=${(measureListed - measureStart).toFixed(2)}ms read=${(measureRead - measureListed).toFixed(2)}ms buildEntries=${(performance.now() - measureRead).toFixed(2)}ms`, { to: \'debug\' })\n')
open(path, 'w', encoding='utf-8').write(text)
