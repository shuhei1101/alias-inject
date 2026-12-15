# 利用者の端末の設定（~/.config/alias-inject/settings.yaml）の repositories が指す設定の、alias_type を持つ行の paths から、
# `*` を含む最初の区切りより前の起点のフォルダを、`**` を含まない pattern（real-shallow.txt）と含む pattern（real-deep.txt）に分けて記載する
# 使い方: python3 real-bases.py {書き出すフォルダ}
import os
import sys

import yaml

out = sys.argv[1]
settings = yaml.safe_load(open(os.path.expanduser('~/.config/alias-inject/settings.yaml')))
shallow, deep = set(), set()
for repository in settings['global']['repositories']:
    config = repository['config']
    if not os.path.exists(config):
        continue
    for document in yaml.safe_load(open(config)).get('documents') or []:
        if not isinstance(document, dict) or 'alias_type' not in document:
            continue
        for path in document.get('paths', []):
            parts = os.path.join(os.path.dirname(config), path).split('/')
            star = next((index for index, part in enumerate(parts) if '*' in part), None)
            if star is not None:
                (deep if '**' in path else shallow).add('/'.join(parts[:star]))
open(os.path.join(out, 'real-shallow.txt'), 'w').write('\n'.join(sorted(shallow)) + '\n')
open(os.path.join(out, 'real-deep.txt'), 'w').write('\n'.join(sorted(deep)) + '\n')
print(f'起点 浅い {len(shallow)}・深い {len(deep)}')
