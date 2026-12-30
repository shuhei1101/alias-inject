"""端末の設定の種類 module の削除で共有する値と処理。"""

import http.client
import json
import random
import re
import shutil
import sys
import time
from collections.abc import Callable
from pathlib import Path

import yaml

sys.dont_write_bytecode = True

# 種類を削除する配信元と、削除する種類
SOURCE = "alias-inject"
KIND = "module"
# 端末の設定のファイルと、バックアップの配置先
SETTINGS = Path("/home/shuhei2441/.config/project-index/settings.yaml")
BACKUP_DIR = Path("/home/shuhei2441/.config/project-index/bk")
BACKUP_NAME = re.compile(r"settings\.yaml\.bak-\d{8}-\d{6}-pr200")
# 稼働中の project-index が配信している、alias-inject の develop の配信元の設定
CONFIG = Path("/home/shuhei2441/repo/alias-inject/.claude/worktrees/develop/project-index.yaml")
# 稼働中の project-index の待ち受け
API_HOST = "127.0.0.1"
API_PORT = 8786
SETTINGS_PATH = "/settings/sources"
# 1 回の応答の待ち。実測（配信元 1 行の書き込みで 0.9 秒）の 3 倍と、下限値の 60 秒の長い方
REQUEST_TIMEOUT_SEC = 60
# 実行の全体の期限。スクリプトの待ちの上限 600 秒から、余裕 50% を除いた値（600 ÷ 1.5）
DEADLINE_SEC = 400
STARTED = time.monotonic()
# 一時的なエラーの試行回数と、指数バックオフの 1 回目の間隔の上限（秒）
ATTEMPTS = 3
BACKOFF_BASE_SEC = 1
HTTP_OK = 200
HTTP_CONFLICT = 409
HTTP_SERVER_ERROR = 500


class ReflectionError(Exception):
    """作業を続けられない失敗。"""


class TransientError(Exception):
    """再試行で解消する可能性がある失敗（通信エラー・5xx・409）。"""


def report(step: str, result: str) -> None:
    """手順の結果を 1 行で出す。"""
    print(f"{step}: {result}", flush=True)


def fail(step: str, detail: object) -> int:
    """失敗の行と詳細を出して、終了コード 1 を返却する。"""
    report(step, "failed")
    print(detail, file=sys.stderr, flush=True)
    return 1


def send(method: str, path: str, body: dict | None = None) -> dict:
    """project-index の API を 1 回呼び、応答の JSON を返却する。"""
    left = DEADLINE_SEC - (time.monotonic() - STARTED)
    if left <= 0:
        raise ReflectionError(f"実行の全体の期限 {DEADLINE_SEC} 秒（DEADLINE_SEC）を過ぎました")
    connection = http.client.HTTPConnection(
        API_HOST, API_PORT, timeout=min(REQUEST_TIMEOUT_SEC, left)
    )
    try:
        data = None if body is None else json.dumps(body).encode()
        connection.request(method, path, body=data, headers={"Content-Type": "application/json"})
        response = connection.getresponse()
        text = response.read().decode(errors="replace")
    except (OSError, http.client.HTTPException) as error:
        raise TransientError(f"{method} {path}: {error!r}") from error
    finally:
        connection.close()
    # 409 は、取得した後に端末の設定がほかの作業で書き換えられた場合
    if response.status == HTTP_CONFLICT or response.status >= HTTP_SERVER_ERROR:
        raise TransientError(f"{method} {path}: {response.status} {text}")
    if response.status != HTTP_OK:
        raise ReflectionError(f"{method} {path}: {response.status} {text}")
    return json.loads(text)


def retry[T](action: Callable[[], T]) -> T:
    """一時的な失敗を、指数バックオフ + ジッターで上限つきで再試行する。"""
    for attempt in range(ATTEMPTS):
        try:
            return action()
        except TransientError as error:
            if attempt == ATTEMPTS - 1:
                raise ReflectionError(f"{ATTEMPTS} 回失敗しました: {error}") from error
            time.sleep(random.uniform(0, BACKOFF_BASE_SEC * 2**attempt))
    raise AssertionError("到達しない")


def fetch_once() -> tuple[str, dict]:
    """端末の設定のバージョンと、対象の配信元の行を取得する。"""
    body = send("GET", SETTINGS_PATH)
    rows = [row for row in body["sources"] if row["id"] == SOURCE]
    if len(rows) != 1:
        raise ReflectionError(f"端末の設定の {SOURCE} の行が {len(rows)} 件あります")
    return body["version"], rows[0]


def fetch() -> dict:
    """対象の配信元の行を取得する。"""
    return retry(fetch_once)[1]


def write_api_kinds(row: dict) -> list[str]:
    """配信元の行から、書き込みの API で直コミットできる種類を取り出す。"""
    return row["directCommit"]["writeApiKinds"]


def update_kinds(plan: Callable[[list[str]], list[str]]) -> None:
    """種類の並びを `plan` の結果へ書き換える。既に同じ並びなら書き込まない。"""

    def attempt() -> None:
        # 再試行のたびに今の値を取得し、ほかの作業の変更を維持する
        version, row = fetch_once()
        current = write_api_kinds(row)
        planned = plan(current)
        if planned == current:
            return
        change = {"direct_commit": {"write_api_kinds": planned}}
        send("PATCH", f"{SETTINGS_PATH}/{SOURCE}", {"expectedVersion": version, "source": change})

    retry(attempt)


def without_kind(kinds: list[str]) -> list[str]:
    """対象の種類を除いた並びを返却する。"""
    return [kind for kind in kinds if kind != KIND]


def config_has_kind() -> bool:
    """配信元の設定に、対象の種類の記載が残っているかを返却する。"""
    config = yaml.safe_load(CONFIG.read_text(encoding="utf-8"))
    documents = [row["id"] for row in config["documents"]]
    return KIND in documents or KIND in config["direct_commit"]["kinds"]


def backup_settings() -> Path:
    """端末の設定をバックアップし、内容が一致することを確認して、パスを返却する。"""
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    target = BACKUP_DIR / f"settings.yaml.bak-{time.strftime('%Y%m%d-%H%M%S')}-pr200"
    shutil.copy2(SETTINGS, target)
    if KIND not in file_kinds(target):
        raise ReflectionError(f"バックアップに変更前の値がありません: {target}")
    return target


def file_kinds(path: Path) -> list[str]:
    """端末の設定のファイルから、対象の配信元の種類の並びを取り出す。"""
    settings = yaml.safe_load(path.read_text(encoding="utf-8"))
    row = next(row for row in settings["sources"] if row.get("id") == SOURCE)
    return row["direct_commit"]["write_api_kinds"]


def find_backup() -> Path | None:
    """この作業のバックアップのうち、変更前の値を持つ最新のものを返却する。"""
    if not BACKUP_DIR.is_dir():
        return None
    paths = sorted(path for path in BACKUP_DIR.iterdir() if BACKUP_NAME.fullmatch(path.name))
    return next((path for path in reversed(paths) if KIND in file_kinds(path)), None)
