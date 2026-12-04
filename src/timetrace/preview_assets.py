"""Package and verify the same-origin workspace assets without importing the app."""

import json
import re
import shutil
import sys
from hashlib import sha256
from pathlib import Path

SHARED_ASSETS = frozenset(
    {
        "js/settings.js",
        "js/timer_focus.js",
        "js/api_client.js",
        "js/personal_goals.js",
        "js/app_dialogs.js",
        "js/workspace_history.js",
        "js/history_export.js",
        "js/workspace_pins.js",
        "js/plan_create_safety.js",
        "css/appearance.css",
        "css/app_dialogs.css",
        "images/favicon.png",
        "js/multiple_timers.js",
        "js/stop_review.js",
        "js/task_launcher.js",
        "js/timer_corrections.js",
    }
)
MANIFEST = "workspace-manifest.json"
INDEX = "react-agenda/index.html"


def _assets(root: Path) -> dict[str, str]:
    page = (root / INDEX).read_text(encoding="utf-8")
    references = set(re.findall(r'(?:src|href)="/static/(react-agenda/assets/[^"?]+)"', page))
    if not any(path.endswith(".js") for path in references) or not any(path.endswith(".css") for path in references):
        raise ValueError("The built workspace needs both a React entry and stylesheet.")
    paths = {path.relative_to(root).as_posix() for path in (root / "react-agenda/assets").rglob("*") if path.is_file()}
    if not references <= paths:
        raise ValueError("The built index references missing assets.")
    return {path: sha256((root / path).read_bytes()).hexdigest() for path in sorted(paths | SHARED_ASSETS | {INDEX})}


def workspace_assets_ready(root: Path) -> bool:
    try:
        return json.loads((root / MANIFEST).read_text(encoding="utf-8")) == _assets(root)
    except OSError, ValueError:
        return False


def _package_shared_assets(source: Path, target: Path) -> None:
    for path in sorted(SHARED_ASSETS):
        destination = target / path
        destination.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source / path, destination)
    (target / MANIFEST).write_text(json.dumps(_assets(target), indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    _package_shared_assets(Path(sys.argv[1]), Path(sys.argv[2]))
