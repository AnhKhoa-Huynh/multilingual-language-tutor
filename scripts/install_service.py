"""Install or remove the personal macOS background service. No administrator access needed."""

import argparse
import os
import plistlib
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LABEL = "uk.brooklynhuynh.language-practice"


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--remove", action="store_true")
    args = parser.parse_args()
    if sys.platform != "darwin":
        raise SystemExit("This installer is for macOS. Use Docker or uvicorn on other systems.")
    target = Path.home() / "Library/LaunchAgents" / f"{LABEL}.plist"
    domain = f"gui/{os.getuid()}"
    if args.remove:
        subprocess.run(["launchctl", "bootout", f"{domain}/{LABEL}"], check=False)
        target.unlink(missing_ok=True)
        print("Background service removed. Your sessions, vocabulary and models are kept.")
        return
    python = ROOT / ".venv/bin/python"
    if not python.exists() or not (ROOT / "frontend/dist/index.html").exists():
        raise SystemExit("Complete the README setup before installing the service.")
    target.parent.mkdir(parents=True, exist_ok=True)
    runtime = ROOT / ".runtime"
    runtime.mkdir(exist_ok=True)
    configuration = {
        "Label": LABEL,
        "ProgramArguments": [str(python), str(ROOT / "scripts/serve_local.py")],
        "WorkingDirectory": str(ROOT),
        "EnvironmentVariables": {"PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"},
        "RunAtLoad": True,
        "KeepAlive": {"SuccessfulExit": False},
        "ThrottleInterval": 30,
        "StandardOutPath": str(runtime / "service.log"),
        "StandardErrorPath": str(runtime / "service.log"),
    }
    if target.exists():
        subprocess.run(["launchctl", "bootout", f"{domain}/{LABEL}"], check=False)
        time.sleep(2)
    target.write_bytes(plistlib.dumps(configuration))
    target.chmod(0o600)
    subprocess.run(["launchctl", "bootstrap", domain, str(target)], check=True)
    print("Installed. Open http://localhost:8010. The service starts again when you sign in.")


if __name__ == "__main__":
    main()
