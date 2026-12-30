"""端末の設定の alias-inject の write_api_kinds へ、削除した種類 module を戻す。"""

import sys

sys.dont_write_bytecode = True

import common


def main() -> int:
    """バックアップと同じ位置へ種類を戻し、ほかの種類は今の値を維持する。"""
    backup = common.find_backup()
    if backup is None:
        return common.fail(
            "退避したファイル", f"該当するバックアップがありません: {common.BACKUP_DIR}"
        )
    common.report("退避したファイル", f"ok（{backup}）")
    before = common.file_kinds(backup)
    previous = before[: before.index(common.KIND)]

    def with_kind(kinds: list[str]) -> list[str]:
        # 既に戻っている場合は変えない
        if common.KIND in kinds:
            return kinds
        # バックアップで前に並んでいた種類の直後へ戻す
        position = max((kinds.index(kind) + 1 for kind in previous if kind in kinds), default=0)
        return [*kinds[:position], common.KIND, *kinds[position:]]

    step = "種類 module の書き戻し"
    try:
        current = common.write_api_kinds(common.fetch())
        if with_kind(current) == current:
            common.report(step, "skipped")
            return 0
        common.update_kinds(with_kind)
    except common.ReflectionError as error:
        return common.fail(step, error)
    common.report(step, "changed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
