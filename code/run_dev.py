"""Unified development launcher for all three Swarm CPS backend processes.

Starts:
  1. hardware_gateway (UDP beacon :4210, robot WebSocket :8765, ZeroMQ PUB :5555, REP :5557)
  2. swarm_brain      (ZeroMQ SUB :5555, PUB :5556 @ 30Hz, REP :5558)
  3. app_service      (FastAPI REST & WS :8000, ZeroMQ SUB :5556/:5555)

Handles SIGINT/SIGTERM gracefully so no orphaned Python processes remain.
"""

from __future__ import annotations

import argparse
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

CODE_DIR = Path(__file__).resolve().parent

SERVICES: list[tuple[str, list[str]]] = [
    ("hardware_gateway", [sys.executable, "-m", "backend.gateway"]),
    ("swarm_brain", [sys.executable, "-m", "backend.brain"]),
    ("app_service", [sys.executable, "-m", "backend.app_service"]),
]


def terminate_all(procs: list[tuple[str, subprocess.Popen[bytes]]]) -> None:
    print("\n[LAUNCHER] Stopping all backend services gracefully...")
    for name, proc in reversed(procs):
        if proc.poll() is None:
            try:
                if os.name == "nt":
                    proc.terminate()
                else:
                    proc.send_signal(signal.SIGTERM)
            except OSError:
                pass

    deadline = time.monotonic() + 5.0
    for name, proc in reversed(procs):
        if proc.poll() is None:
            remaining = max(0.1, deadline - time.monotonic())
            try:
                proc.wait(timeout=remaining)
                print(f"[LAUNCHER] {name} exited cleanly (code {proc.returncode})")
            except subprocess.TimeoutExpired:
                print(f"[LAUNCHER] {name} did not exit in time; force killing")
                proc.kill()
                proc.wait()


def main() -> None:
    parser = argparse.ArgumentParser(description="Launch Swarm CPS backend processes")
    parser.add_argument(
        "--with-mock",
        action="store_true",
        help="Also launch the non-interactive mock robot simulator after startup",
    )
    parser.add_argument(
        "--mock-count",
        type=int,
        default=4,
        help="Number of mock robots when --with-mock is enabled (default: 4)",
    )
    args = parser.parse_args()

    env = os.environ.copy()
    env["PYTHONPATH"] = str(CODE_DIR) + (
        os.pathsep + env["PYTHONPATH"] if env.get("PYTHONPATH") else ""
    )
    env["PYTHONUNBUFFERED"] = "1"

    procs: list[tuple[str, subprocess.Popen[bytes]]] = []
    shutting_down = False

    def _on_signal(signum: int, _frame: object) -> None:
        nonlocal shutting_down
        if not shutting_down:
            shutting_down = True
            print(f"\n[LAUNCHER] Caught signal {signum}")

    signal.signal(signal.SIGINT, _on_signal)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, _on_signal)

    try:
        for name, cmd in SERVICES:
            print(f"[LAUNCHER] Starting {name} ...")
            proc = subprocess.Popen(cmd, cwd=str(CODE_DIR), env=env)
            procs.append((name, proc))
            time.sleep(0.35)

        if args.with_mock:
            time.sleep(1.0)
            mock_cmd = [
                sys.executable,
                str(CODE_DIR / "scripts" / "mock_robots.py"),
                "--count",
                str(args.mock_count),
                "--non-interactive",
            ]
            print(f"[LAUNCHER] Starting mock_robots ({args.mock_count} robots) ...")
            procs.append(("mock_robots", subprocess.Popen(mock_cmd, cwd=str(CODE_DIR), env=env)))

        print("[LAUNCHER] All services running. Press Ctrl+C to stop.\n")

        while not shutting_down:
            for name, proc in procs:
                code = proc.poll()
                if code is not None:
                    print(f"[LAUNCHER] Process '{name}' exited unexpectedly with code {code}")
                    shutting_down = True
                    break
            time.sleep(0.25)
    except KeyboardInterrupt:
        pass
    finally:
        terminate_all(procs)


if __name__ == "__main__":
    main()
