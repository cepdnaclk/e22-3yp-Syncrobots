"""Interactive Mock Swarm Simulator for testing UDP discovery, WebSocket handshake,
dynamic ROBOT_XX ID assignment, live telemetry, hot-joining, and STALE timeouts.

Usage:
    python scripts/mock_robots.py [--count 4] [--rate 20] [--udp-port 4210]
"""

from __future__ import annotations

import argparse
import asyncio
import json
import math
import random
import signal
import socket
import sys
import threading
import time
from dataclasses import dataclass, field
from typing import Any

import websockets


@dataclass
class VirtualRobot:
    index: int
    mac: str
    rate_hz: float = 20.0
    assigned_id: str | None = None
    enabled: bool = True
    frozen: bool = False  # Keep WS open but stop sending packets -> triggers STALE
    jitter_ms: float = 0.0  # Optional fault-injection extra sleep jitter
    drop_prob: float = 0.0  # Optional fault-injection sequence skip probability
    seq: int = 0
    left_ticks: int = 0
    right_ticks: int = 0
    phase: float = field(default_factory=lambda: random.uniform(0, 2 * math.pi))
    base_distances: dict[int, float] = field(default_factory=dict)
    _task: asyncio.Task[Any] | None = None
    _ws: Any = None


async def discover_gateway_udp(udp_port: int, timeout_s: float = 15.0) -> tuple[str, int]:
    """Listen on UDP port 4210 for the Hardware Gateway discovery beacon."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    if hasattr(socket, "SO_REUSEPORT"):
        try:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
        except OSError:
            pass
    sock.bind(("", udp_port))
    sock.setblocking(False)

    loop = asyncio.get_running_loop()
    deadline = time.monotonic() + timeout_s
    print(f"[SIM] Listening for UDP discovery beacon on :{udp_port} ...")

    try:
        while time.monotonic() < deadline:
            try:
                remaining = max(0.1, deadline - time.monotonic())
                data, addr = await asyncio.wait_for(
                    loop.sock_recvfrom(sock, 4096), timeout=min(1.0, remaining)
                )
            except asyncio.TimeoutError:
                continue

            try:
                payload = json.loads(data.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                continue

            if payload.get("service") == "swarm-cps-gateway":
                ip = str(payload.get("ip") or addr[0])
                ws_port = int(payload.get("ws_port", 8765))
                print(
                    f"[SIM] Discovered gateway via UDP beacon: ws://{ip}:{ws_port} "
                    f"(protocol v{payload.get('protocol_version', '?')})"
                )
                return ip, ws_port

        raise TimeoutError(f"No UDP discovery beacon received on port {udp_port} within {timeout_s}s")
    finally:
        sock.close()


class SwarmSimulator:
    def __init__(self, ws_url: str, initial_count: int, rate_hz: float) -> None:
        self.ws_url = ws_url
        self.rate_hz = rate_hz
        self.robots: dict[int, VirtualRobot] = {}
        self._stop_event = asyncio.Event()
        self._next_index = 1

        for _ in range(initial_count):
            self._create_robot()

    def _create_robot(self) -> VirtualRobot:
        idx = self._next_index
        self._next_index += 1
        mac = f"AA:BB:CC:DD:EE:{idx:02X}"
        robot = VirtualRobot(index=idx, mac=mac, rate_hz=self.rate_hz)
        self.robots[idx] = robot
        return robot

    def _peer_ranges(self, robot: VirtualRobot, t: float) -> list[dict[str, Any]]:
        """Generate realistic AiThinker BU-03 distances to up to 2 active peer robots."""
        peers = [
            r
            for r in self.robots.values()
            if r.index != robot.index and r.assigned_id is not None
        ]
        if not peers:
            return []

        selected = peers[:2]
        ranges: list[dict[str, Any]] = []
        for peer in selected:
            if peer.index not in robot.base_distances:
                robot.base_distances[peer.index] = round(
                    1.0 + 0.55 * abs(robot.index - peer.index) + random.uniform(-0.15, 0.25),
                    2,
                )
            base = robot.base_distances[peer.index]
            drift = 0.08 * math.sin(0.6 * t + robot.phase + peer.index)
            noise = random.gauss(0.0, 0.015)
            dist = max(0.15, round(base + drift + noise, 3))
            ranges.append({"target_id": peer.assigned_id, "distance_m": dist})
        return ranges

    async def _run_robot(self, robot: VirtualRobot) -> None:
        interval = 1.0 / max(1.0, robot.rate_hz)

        while not self._stop_event.is_set() and robot.enabled:
            try:
                async with websockets.connect(self.ws_url) as ws:
                    robot._ws = ws
                    # Step 1: Send registration handshake
                    await ws.send(json.dumps({"type": "register", "mac": robot.mac}))
                    ack_raw = await asyncio.wait_for(ws.recv(), timeout=5.0)
                    ack = json.loads(ack_raw)
                    if ack.get("type") != "registered":
                        print(f"[SIM] Robot #{robot.index} unexpected ack: {ack}")
                        await asyncio.sleep(1.0)
                        continue

                    robot.assigned_id = str(ack["assigned_id"])
                    print(
                        f"[SIM] Robot #{robot.index} ({robot.mac}) -> {robot.assigned_id} "
                        f"(hb={ack.get('heartbeat_interval_ms')}ms, wd={ack.get('watchdog_timeout_ms')}ms)"
                    )

                    # Step 2: Stream sensor telemetry
                    while not self._stop_event.is_set() and robot.enabled:
                        if robot.frozen:
                            await asyncio.sleep(0.1)
                            continue

                        t = time.monotonic()
                        robot.seq += 1
                        if robot.drop_prob > 0.0 and random.random() < robot.drop_prob:
                            # Skip sending this sequence number to simulate a detected seq gap
                            await asyncio.sleep(interval)
                            continue

                        # Realistic MPU6050 readings (m/s^2 and deg/s)
                        ax = round(0.18 * math.sin(1.4 * t + robot.phase) + random.gauss(0, 0.03), 3)
                        ay = round(0.14 * math.cos(1.1 * t + robot.phase) + random.gauss(0, 0.03), 3)
                        az = round(9.81 + 0.06 * math.sin(2.5 * t) + random.gauss(0, 0.02), 3)

                        gx = round(1.8 * math.sin(0.9 * t + robot.phase) + random.gauss(0, 0.25), 2)
                        gy = round(1.5 * math.cos(0.8 * t + robot.phase) + random.gauss(0, 0.25), 2)
                        gz = round(6.5 * math.sin(0.5 * t + robot.phase) + random.gauss(0, 0.4), 2)

                        # Realistic differential-drive wheel encoders
                        left_rpm = round(42.0 + 8.0 * math.sin(0.4 * t + robot.phase) + random.gauss(0, 0.6), 1)
                        right_rpm = round(42.0 + 8.0 * math.cos(0.4 * t + robot.phase) + random.gauss(0, 0.6), 1)
                        # ~20 ticks/rev -> ticks per interval
                        robot.left_ticks += max(0, int(round((left_rpm / 60.0) * 20.0 * interval)))
                        robot.right_ticks += max(0, int(round((right_rpm / 60.0) * 20.0 * interval)))

                        packet = {
                            "type": "telemetry",
                            "seq": robot.seq,
                            "imu": {
                                "accel": {"ax": ax, "ay": ay, "az": az},
                                "gyro": {"gx": gx, "gy": gy, "gz": gz},
                            },
                            "encoders": {
                                "left_ticks": robot.left_ticks,
                                "right_ticks": robot.right_ticks,
                                "left_rpm": left_rpm,
                                "right_rpm": right_rpm,
                            },
                            "uwb_ranges": self._peer_ranges(robot, t),
                        }
                        await ws.send(json.dumps(packet))
                        extra_s = random.uniform(0.0, robot.jitter_ms / 1000.0) if robot.jitter_ms > 0 else 0.0
                        await asyncio.sleep(interval + extra_s)

            except asyncio.CancelledError:
                break
            except Exception as exc:
                if robot.enabled and not self._stop_event.is_set():
                    print(f"[SIM] Robot #{robot.index} connection lost ({exc}); retrying in 1.5s")
                    await asyncio.sleep(1.5)
            finally:
                robot._ws = None

    def start_robot(self, robot: VirtualRobot) -> None:
        robot.enabled = True
        robot.frozen = False
        if robot._task is None or robot._task.done():
            robot._task = asyncio.create_task(self._run_robot(robot))

    async def stop_robot(self, robot: VirtualRobot) -> None:
        robot.enabled = False
        if robot._ws is not None:
            try:
                await robot._ws.close()
            except Exception:
                pass
        if robot._task is not None:
            robot._task.cancel()
            try:
                await robot._task
            except asyncio.CancelledError:
                pass
            robot._task = None

    def print_status(self) -> None:
        print("\n--- Virtual Swarm Fleet ---")
        for idx, r in sorted(self.robots.items()):
            state = "OFF" if not r.enabled else ("FROZEN (STALE test)" if r.frozen else "STREAMING")
            print(f"  #{idx}  {r.assigned_id or 'UNASSIGNED':<10}  MAC={r.mac}  state={state}  seq={r.seq}")
        print("---------------------------\n")

    async def handle_command(self, line: str) -> None:
        parts = line.strip().split()
        if not parts:
            return
        cmd = parts[0].lower()

        if cmd in ("quit", "exit", "q"):
            self._stop_event.set()
            return
        if cmd in ("list", "ls", "status"):
            self.print_status()
            return
        if cmd == "add":
            r = self._create_robot()
            self.start_robot(r)
            print(f"[SIM] Spawned Robot #{r.index} ({r.mac})")
            return
        if cmd in ("off", "on", "freeze", "resume") and len(parts) == 2:
            try:
                idx = int(parts[1])
            except ValueError:
                print("[SIM] Robot index must be an integer, e.g. `off 2`")
                return
            robot = self.robots.get(idx)
            if not robot:
                print(f"[SIM] Unknown robot #{idx}")
                return
            if cmd == "off":
                await self.stop_robot(robot)
                print(f"[SIM] Powered OFF Robot #{idx} ({robot.assigned_id})")
            elif cmd == "on":
                self.start_robot(robot)
                print(f"[SIM] Powered ON Robot #{idx} ({robot.mac})")
            elif cmd == "freeze":
                robot.frozen = True
                print(f"[SIM] Froze telemetry for Robot #{idx} ({robot.assigned_id}) -> should go STALE in >500ms")
            elif cmd == "resume":
                robot.frozen = False
                print(f"[SIM] Resumed telemetry for Robot #{idx} ({robot.assigned_id})")
            return

        print(
            "[SIM] Commands: list | add | off <n> | on <n> | freeze <n> | resume <n> | quit"
        )

    async def run(self, interactive: bool, duration_s: float | None) -> None:
        for r in self.robots.values():
            self.start_robot(r)

        if interactive:
            print(
                "\n[SIM] Interactive controls ready:\n"
                "  list            Show virtual robots\n"
                "  add             Spawn a new robot\n"
                "  off <n>         Disconnect robot #n\n"
                "  on <n>          Reconnect robot #n (keeps its ROBOT_XX ID)\n"
                "  freeze <n>      Pause telemetry on robot #n (tests >500ms STALE watchdog)\n"
                "  resume <n>      Resume telemetry on robot #n\n"
                "  quit            Stop simulator\n"
            )
            loop = asyncio.get_running_loop()

            def _stdin_reader() -> None:
                while not self._stop_event.is_set():
                    try:
                        line = sys.stdin.readline()
                    except Exception:
                        break
                    if not line:
                        break
                    asyncio.run_coroutine_threadsafe(self.handle_command(line), loop)

            threading.Thread(target=_stdin_reader, daemon=True).start()

        if duration_s is not None:
            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=duration_s)
            except asyncio.TimeoutError:
                self._stop_event.set()
        else:
            await self._stop_event.wait()

        for r in list(self.robots.values()):
            await self.stop_robot(r)
        print("[SIM] Simulator stopped cleanly.")


async def async_main(args: argparse.Namespace) -> None:
    if args.gateway_ip:
        ws_url = f"ws://{args.gateway_ip}:{args.ws_port}"
        print(f"[SIM] Using explicit gateway URL: {ws_url}")
    else:
        ip, ws_port = await discover_gateway_udp(args.udp_port, timeout_s=args.discover_timeout)
        ws_url = f"ws://{ip}:{ws_port}"

    sim = SwarmSimulator(ws_url=ws_url, initial_count=args.count, rate_hz=args.rate)
    if args.degrade_robot and args.degrade_robot in sim.robots:
        target = sim.robots[args.degrade_robot]
        target.jitter_ms = args.jitter_ms
        target.drop_prob = args.drop_prob
        print(
            f"[SIM] Fault injection enabled on Robot #{args.degrade_robot}: "
            f"jitter={args.jitter_ms}ms, drop_prob={args.drop_prob}"
        )
    loop = asyncio.get_running_loop()

    def _on_signal(_signum: int, _frame: Any) -> None:
        loop.call_soon_threadsafe(sim._stop_event.set)

    signal.signal(signal.SIGINT, _on_signal)
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, _on_signal)

    await sim.run(interactive=not args.non_interactive, duration_s=args.duration)


def main() -> None:
    parser = argparse.ArgumentParser(description="Mock ESP32 Swarm Robot Simulator")
    parser.add_argument("--count", type=int, default=4, help="Initial number of virtual robots (default: 4)")
    parser.add_argument("--rate", type=float, default=20.0, help="Telemetry publish rate in Hz per robot (default: 20)")
    parser.add_argument("--udp-port", type=int, default=4210, help="UDP discovery port to listen on (default: 4210)")
    parser.add_argument("--gateway-ip", type=str, default=None, help="Optional gateway IP override (skips UDP discovery)")
    parser.add_argument("--ws-port", type=int, default=8765, help="Gateway WebSocket port when using --gateway-ip")
    parser.add_argument("--discover-timeout", type=float, default=15.0, help="Seconds to wait for UDP beacon")
    parser.add_argument("--non-interactive", action="store_true", help="Disable interactive stdin commands")
    parser.add_argument("--duration", type=float, default=None, help="Optional auto-exit duration in seconds")
    parser.add_argument("--degrade-robot", type=int, default=None, help="Robot index (1-based) to inject jitter/seq-gaps")
    parser.add_argument("--jitter-ms", type=float, default=0.0, help="Max extra random sleep jitter (ms) for --degrade-robot")
    parser.add_argument("--drop-prob", type=float, default=0.0, help="Sequence skip probability (0.0-0.8) for --degrade-robot")
    args = parser.parse_args()

    try:
        asyncio.run(async_main(args))
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
