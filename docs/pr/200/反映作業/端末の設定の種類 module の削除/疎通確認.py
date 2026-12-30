"""配信元の設定・端末の設定・稼働中の project-index を参照できるかを確認する。"""

import sys

sys.dont_write_bytecode = True

import common


def main() -> int:
    """対象ごとに結果を 1 行で出す。"""
    failed = 0
    for name, path in (("配信元の設定", common.CONFIG), ("端末の設定", common.SETTINGS)):
        if path.is_file():
            common.report(name, "ok")
        else:
            failed |= common.fail(name, f"ファイルがありません: {path}")
    step = "端末の設定の API"
    try:
        kinds = common.write_api_kinds(common.fetch())
    except common.ReflectionError as error:
        return common.fail(step, error)
    common.report(step, f"ok（{common.SOURCE} の write_api_kinds は {len(kinds)} 件）")
    return failed


if __name__ == "__main__":
    sys.exit(main())
