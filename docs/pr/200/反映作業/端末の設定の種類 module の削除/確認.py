"""端末の設定の alias-inject に種類 module が無く、project-index が配信しているかを観測する。"""

import sys

sys.dont_write_bytecode = True

import common


def main() -> int:
    """観測した値を出す。"""
    try:
        row = common.fetch()
    except common.ReflectionError as error:
        return common.fail("端末の設定の API", error)
    failed = 0
    kinds = common.write_api_kinds(row)
    if common.KIND in kinds:
        failed |= common.fail(f"{common.KIND} の削除", f"write_api_kinds: {kinds}")
    else:
        common.report(f"{common.KIND} の削除", f"ok（write_api_kinds: {', '.join(kinds)}）")
    step = f"{common.SOURCE} の配信"
    if row["status"] == "serving":
        common.report(step, "ok（serving）")
    else:
        failed |= common.fail(step, f"{row['status']}: {row['errors']}")
    return failed


if __name__ == "__main__":
    sys.exit(main())
