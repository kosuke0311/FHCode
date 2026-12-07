"""Check stable PyPI releases under the launcher's setup lock; promote only a tested runtime."""
import hashlib
import importlib.metadata
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen
from urllib.parse import urlparse
from uuid import uuid4

ROOT = Path(__file__).resolve().parent
CHECK_INTERVAL = 24 * 60 * 60


def preserve_usage_events(bridge):
    """Keep the SDK usage payload alongside Freehand's normalized token counts."""
    source = bridge.read_text(encoding="utf-8")
    code = '            self.usage["copilot_usage_events"] = self._fhcode_usage_events'
    start = '        elif kind == "assistant.usage":\n'
    finish = '            self.finish = data.get("finishReason") or ""'
    if code in source or source.count(start) != 1 or source.count(finish) != 1:
        return
    source = source.replace(start, start + '            if not hasattr(self, "_fhcode_usage_events"):\n'
                            '                self._fhcode_usage_events = []\n'
                            '            self._fhcode_usage_events.append(data)\n')
    pending = bridge.with_suffix(".fhcode-tmp")
    pending.write_text(source.replace(finish, code + "\n" + finish), encoding="utf-8")
    os.replace(pending, bridge)


def latest_release():
    with urlopen("https://pypi.org/pypi/freehand-ai/json", timeout=8) as response:
        metadata = json.load(response)
    version = metadata["info"]["version"]
    if not re.fullmatch(r"\d+(?:\.\d+){1,3}", version):
        raise ValueError("No stable Freehand release in the latest metadata")
    wheel = next(item for item in metadata["urls"] if not item.get("yanked")
                 and item["filename"] == f"freehand_ai-{version}-py3-none-any.whl")
    url = urlparse(wheel["url"])
    if url.scheme != "https" or url.hostname != "files.pythonhosted.org":
        raise ValueError("Unexpected wheel distribution host")
    return version, wheel


def stage(runtime, candidate, wheel):
    # Start from the portable interpreter, without packages or credentials from any installed release.
    shutil.copytree(runtime / "cpython", candidate, dirs_exist_ok=True,
                    ignore=shutil.ignore_patterns("Lib", "__pycache__", "*.ready"))
    package = candidate / wheel["filename"]
    with urlopen(wheel["url"], timeout=30) as response, package.open("wb") as target:
        shutil.copyfileobj(response, target)
    with package.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != wheel["digests"]["sha256"]:
            raise ValueError("Freehand wheel checksum mismatch")
    python = candidate / "python.exe"
    site = candidate / "Lib" / "site-packages"
    subprocess.run([runtime / "uv.exe", "pip", "install", "--python", python, "--target", site,
                    f"freehand-ai[copilot] @ {package.as_uri()}"], check=True, timeout=300)
    bridge = site / "freehand" / "copilot_bridge.py"
    source = bridge.read_text(encoding="utf-8")
    old = 'client = CopilotClient(mode="empty", runtime=RuntimeConnection.for_inprocess('
    new = old.replace('"empty"', '"coding-agent"')
    if old in source:
        bridge.write_text(source.replace(old, new), encoding="utf-8")
    elif new not in source:
        raise ValueError("Unrecognized Copilot authentication bridge")
    preserve_usage_events(bridge)
    with tempfile.TemporaryDirectory() as temp:
        env = {**os.environ, "FREEHAND_HOME": temp}
        subprocess.run([python, "-c", "import copilot; from freehand import control,session"], env=env, check=True)
        subprocess.run([python, "-m", "unittest", "discover", "-s", ROOT, "-p", "test_chatgpt.py"],
                       env=env, check=True, timeout=60)


def check(runtime, installed, force=False):
    stamp = runtime / "last-update-check"
    if not force and stamp.exists() and 0 <= time.time() - stamp.stat().st_mtime < CHECK_INTERVAL:
        return
    stamp.touch()
    pointer = runtime / "active-runtime.txt"
    current = installed
    if pointer.exists():
        match = re.fullmatch(r"versions/(\d+(?:\.\d+){1,3})-[0-9a-f]{32}", pointer.read_text().strip())
        if not match:
            raise ValueError("Invalid active Freehand runtime")
        current = match.group(1)
    version, wheel = latest_release()
    if tuple(map(int, version.split("."))) <= tuple(map(int, current.split("."))):
        return
    versions = runtime / "versions"
    versions.mkdir(exist_ok=True)
    candidate = versions / f"{version}-{uuid4().hex}"
    candidate.mkdir()
    try:
        stage(runtime, candidate, wheel)
        pending = pointer.with_suffix(".tmp")
        pending.write_text(candidate.relative_to(runtime).as_posix(), encoding="ascii")
        os.replace(pending, pointer)
    except Exception:
        if candidate.resolve().parent == versions.resolve():
            shutil.rmtree(candidate, ignore_errors=True)
        raise
    print(f"FHCode updated Freehand from {current} to {version}.")


if __name__ == "__main__":
    if "--preserve-copilot-usage" in sys.argv:
        from importlib.util import find_spec
        bridge = find_spec("freehand.copilot_bridge")
        if bridge and bridge.origin:
            preserve_usage_events(Path(bridge.origin))
        sys.exit(0)
    try:
        check(Path(os.environ.get("FHCODE_RUNTIME_DATA", ROOT / ".runtime")), importlib.metadata.version("freehand-ai"), "--force" in sys.argv)
    except Exception as error:
        print(f"Freehand update skipped; keeping the installed runtime: {error}", file=sys.stderr)
