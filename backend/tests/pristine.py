"""Throwaway copies of tests/content, a frozen snapshot of the study packs. Tests use it instead of
the live content/ folder, which changes whenever you accept a draft or correct a question. Imports
nothing from the app, so it can run before the app reads its environment (see e2e_server.py)."""

import shutil
from pathlib import Path

CONTENT = Path(__file__).resolve().parent / "content"


def pristine_copy(dest: Path) -> Path:
    shutil.copytree(CONTENT, dest, dirs_exist_ok=True)
    return dest
