"""端末の設定の alias-inject の write_api_kinds から、種類 module を削除する。"""

import difflib
import sys

sys.dont_write_bytecode = True

import common

STEP = "種類 module の削除"


def main(argv: list[str]) -> int:
    """前提確認 → 計画 → 適用の順に進める。"""
    # 前提確認
    if argv not in ([], ["--dry-run"]):
        return common.fail("前提確認", f"受け付けない引数です: {argv}")
    dry_run = bool(argv)
    try:
        config_ready = not common.config_has_kind()
        current = common.write_api_kinds(common.fetch())
    except (common.ReflectionError, OSError) as error:
        return common.fail("前提確認", error)
    if config_ready:
        common.report("前提確認", "ok")
    else:
        # 作業 PR のマージ前。dry-run のみ、変更の計画を出してから失敗で終える
        common.fail("前提確認", f"種類 {common.KIND} の記載が残っています: {common.CONFIG}")
        if not dry_run:
            return 1

    # 計画（--dry-run もここを通る）
    planned = common.without_kind(current)
    if planned == current:
        common.report(STEP, "skipped")
        return 0 if config_ready else 1
    label = f"{common.SETTINGS}（{common.SOURCE} の write_api_kinds）"
    print("\n".join(difflib.unified_diff(current, planned, label, label, lineterm="")))
    if dry_run:
        common.report(STEP, "changed")
        return 0 if config_ready else 1

    # 適用
    try:
        backup = common.backup_settings()
        common.report("端末の設定のバックアップ", f"changed（{backup}）")
        common.update_kinds(common.without_kind)
    except (common.ReflectionError, OSError) as error:
        return common.fail(STEP, error)
    common.report(STEP, "changed")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
