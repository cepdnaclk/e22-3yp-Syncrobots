"""Unified development launcher for all three native Swarm CPS backend processes.

Verifies local Docker infrastructure (NATS JetStream :4222, ClickHouse :8123) is reachable,
then starts:
  1. hardware_gateway (UDP beacon :4210, robot WS :8765, NATS+Protobuf, Prometheus :9101)
  2. swarm_brain      (NATS+Protobuf 30 Hz aggregator, Prometheus :9102)
  3. app_service      (FastAPI REST/WS/Prometheus :8000, ClickHouse writer, Replay controller)

Handles SIGINT/SIGTERM gracefully so no orphaned Python processes remain.
"""

from __future__ import annotations

import argparse
import os
import signal
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

CODE_DIR = Path(__file__).resolve().parent

SERVICES: list[tuple[str, list[str]]] = [
    ("hardware_gateway", [sys.executable, "-m", "backend.gateway"]),
    ("swarm_brain", [sys.executable, "-m", "backend.brain"]),
    ("app_service", [sys.executable, "-m", "backend.app_service"]),
]


def _check_tcp(host: str, port: int, timeout: float = 1.5) -> bool:
    sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    sock.settimeout(timeout)
    try:
        sock.connect((host, port))
        return True
    except OSError:
        return False
    finally:
        sock.close()


def _check_clickhouse(host: str, port: int) -> bool:
    try:
        with urllib.request.urlopen(f"http://{host}:{port}/ping", timeout=2.0) as resp:
            return resp.status == 200
    except Exception:
        return False


def verify_infrastructure() -> bool:
    nats_host = os.getenv("SWARM_NATS_HOST", "127.0.0.1")
    nats_port = int(os.getenv("SWARM_NATS_PORT", "4222"))
    ch_host = os.getenv("SWARM_CLICKHOUSE_HOST", "127.0.0.1")
    ch_port = int(os.getenv("SWARM_CLICKHOUSE_PORT", "8123"))

    nats_ok = _check_tcp(nats_host, nats_port)
    ch_ok = _check_clickhouse(ch_host, ch_port)

    print(
        f"[LAUNCHER] Infrastructure check: "
        f"NATS ({nats_host}:{nats_port})={'OK' if nats_ok else 'UNREACHABLE'} | "
        f"ClickHouse ({ch_host}:{ch_port})={'OK' if ch_ok else 'UNREACHABLE'}"
    )

    if not nats_ok or not ch_ok:
        print(
            "\n[LAUNCHER] ERROR: Required Docker infrastructure is not running.\n"
            "           From the repository root, start the stack first:\n"
            "               docker compose up -d\n"
            "           Or pass --skip-infra-check to bypass this preflight check.\n"
        )
        return False
    return True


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
    parser.add_argument(
        "--skip-infra-check",
        action="store_true",
        help="Skip preflight reachability checks for NATS (4222) and ClickHouse (8123)",
    )
    args = parser.parse_args()

    if not args.skip_infra_check and not verify_infrastructure():
        sys.exit(1)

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
            time.sleep(0.4)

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

        print(
            "[LAUNCHER] All services running.\n"
            "  - App API / WS / Metrics: http://localhost:8000\n"
            "  - Gateway Metrics:        http://localhost:9101/metrics\n"
            "  - Brain Metrics:          http://localhost:9102/metrics\n"
            "  - Grafana Dashboard:      http://localhost:3000\n"
            "  - Prometheus:             http://localhost:9090\n"
            "Press Ctrl+C to stop.\n"
        )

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
