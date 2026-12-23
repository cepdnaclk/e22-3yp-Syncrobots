"""Swarm Brain process: subscribes to NATS Protobuf telemetry (live or replay),
stamps t_brain_ns, aggregates fleet state at 30 Hz, and exposes Prometheus metrics on :9102.
"""

from __future__ import annotations

import asyncio
import logging
import signal
import time
from collections import deque
from typing import Any

from nats.aio.client import Client as NATSClient
from nats.aio.msg import Msg
from nats.js import JetStreamContext
from prometheus_client import Gauge, Histogram, start_http_server

from backend.brain.stubs import create_default_pipeline
from backend.common.nats_bus import (
    BRAIN_METRICS_PORT,
    SUBJECT_BRAIN_ADMIN,
    SUBJECT_BRAIN_STATE,
    SUBJECT_EVENTS_WILDCARD,
    SUBJECT_REPLAY_WILDCARD,
    SUBJECT_TELEMETRY_WILDCARD,
    connect_nats,
)
from backend.common.proc_stats import get_process_stats
from backend.common.proto_gen import swarm_pb2
from backend.common.schemas import AdminRequest, AdminResponse

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [BRAIN]   %(levelname)s %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger("swarm_brain")

PUBLISH_HZ = 30.0
PUBLISH_INTERVAL_S = 1.0 / PUBLISH_HZ

# Prometheus Metrics (:9102/metrics)
BRAIN_LOOP_DURATION_MS = Histogram(
    "brain_loop_duration_ms",
    "Swarm Brain 30 Hz state aggregation loop execution duration in ms",
    buckets=(0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0, 25.0, 50.0),
)
BRAIN_GATEWAY_HOP_LATENCY_MS = Histogram(
    "brain_gateway_hop_latency_ms",
    "Hop latency from Hardware Gateway to Swarm Brain in ms",
    buckets=(0.1, 0.25, 0.5, 1.0, 2.0, 5.0, 10.0, 25.0, 50.0, 100.0),
)
BRAIN_ACTIVE_ROBOTS = Gauge(
    "brain_active_robots",
    "Current count of robots tracked by Swarm Brain by status",
    ["status"],
)


class SwarmBrainService:
    def __init__(self) -> None:
        self.started_at_monotonic: float = time.monotonic()
        self.live_fleet: dict[str, swarm_pb2.RobotState] = {}
        self.live_last_seen_mono: dict[str, float] = {}

        self.replay_mode: bool = False
        self.replay_session_id: str = ""
        self.replay_fleet: dict[str, swarm_pb2.RobotState] = {}
        self.replay_last_seen_mono: dict[str, float] = {}

        self.hop_latencies_ms: deque[float] = deque(maxlen=200)
        self.last_loop_duration_ms: float = 0.0

        # Placeholder hooks for future milestones (strictly pass-through for now)
        self.estimator, self.controller, self.safety = create_default_pipeline()

        self.nc: NATSClient | None = None
        self.js: JetStreamContext | None = None
        self._stop_event = asyncio.Event()
        self._tasks: list[asyncio.Task[Any]] = []

    def request_shutdown(self) -> None:
        self._stop_event.set()

    def _active_maps(
        self,
    ) -> tuple[dict[str, swarm_pb2.RobotState], dict[str, float]]:
        if self.replay_mode:
            return self.replay_fleet, self.replay_last_seen_mono
        return self.live_fleet, self.live_last_seen_mono

    def _ingest_envelope(
        self,
        env: swarm_pb2.TelemetryEnvelope,
        fleet: dict[str, swarm_pb2.RobotState],
        last_seen_mono: dict[str, float],
    ) -> None:
        t_brain_ns = time.time_ns()
        env.timestamps.t_brain_ns = t_brain_ns

        if env.timestamps.t_gateway_ns > 0:
            hop_ms = max(0.0, (t_brain_ns - env.timestamps.t_gateway_ns) / 1_000_000.0)
            self.hop_latencies_ms.append(hop_ms)
            BRAIN_GATEWAY_HOP_LATENCY_MS.observe(hop_ms)

        # Invoke pass-through StateEstimator stub
        self.estimator.update(env)

        state = swarm_pb2.RobotState(
            assigned_id=env.assigned_id,
            mac=env.mac,
            status="ONLINE",
            last_seen_wall_ts=time.time(),
            last_seen_age_ms=0.0,
            packet_rate_hz=env.packet_rate_hz,
            seq=env.seq,
            imu=env.imu,
            encoders=env.encoders,
            uwb_ranges=list(env.uwb_ranges),
            timestamps=env.timestamps,
            is_replay=env.is_replay,
            has_imu=True,
            has_encoders=True,
        )
        fleet[env.assigned_id] = state
        last_seen_mono[env.assigned_id] = time.monotonic()

    async def _on_live_telemetry(self, msg: Msg) -> None:
        env = swarm_pb2.TelemetryEnvelope()
        try:
            env.ParseFromString(msg.data)
        except Exception as exc:
            logger.debug("Invalid live TelemetryEnvelope: %s", exc)
            return
        self._ingest_envelope(env, self.live_fleet, self.live_last_seen_mono)

    async def _on_replay_telemetry(self, msg: Msg) -> None:
        if not self.replay_mode:
            return
        env = swarm_pb2.TelemetryEnvelope()
        try:
            env.ParseFromString(msg.data)
        except Exception as exc:
            logger.debug("Invalid replay TelemetryEnvelope: %s", exc)
            return
        self._ingest_envelope(env, self.replay_fleet, self.replay_last_seen_mono)

    async def _on_fleet_event(self, msg: Msg) -> None:
        ev = swarm_pb2.FleetEvent()
        try:
            ev.ParseFromString(msg.data)
        except Exception as exc:
            logger.debug("Invalid FleetEvent: %s", exc)
            return

        existing = self.live_fleet.get(ev.assigned_id)
        if existing is None:
            self.live_fleet[ev.assigned_id] = swarm_pb2.RobotState(
                assigned_id=ev.assigned_id,
                mac=ev.mac,
                status=ev.status,
                last_seen_wall_ts=ev.pc_wall_ts or time.time(),
                last_seen_age_ms=ev.last_seen_age_ms,
                packet_rate_hz=0.0,
                seq=0,
                is_replay=False,
                has_imu=False,
                has_encoders=False,
            )
            self.live_last_seen_mono[ev.assigned_id] = time.monotonic()
        else:
            existing.status = ev.status
            if ev.status != "ONLINE":
                existing.packet_rate_hz = 0.0

    async def _handle_admin_request(self, msg: Msg) -> None:
        try:
            req = AdminRequest.model_validate_json(msg.data)
            if req.command in ("ping", "status", "health"):
                fleet, _ = self._active_maps()
                resp = AdminResponse(
                    ok=True,
                    service="swarm_brain",
                    status="ok",
                    data={
                        "mode": "REPLAY" if self.replay_mode else "LIVE",
                        "replay_session_id": self.replay_session_id,
                        "publish_hz": PUBLISH_HZ,
                        "tracked_robots": len(fleet),
                        "metrics_port": BRAIN_METRICS_PORT,
                        "uptime_s": round(
                            time.monotonic() - self.started_at_monotonic, 1
                        ),
                        "process": get_process_stats(),
                    },
                )
            elif req.command == "set_mode":
                mode = str(req.payload.get("mode", "live")).lower()
                if mode == "replay":
                    self.replay_mode = True
                    self.replay_session_id = str(req.payload.get("session_id", ""))
                    self.replay_fleet.clear()
                    self.replay_last_seen_mono.clear()
                    logger.info(
                        "Switched Swarm Brain to REPLAY mode (session=%s)",
                        self.replay_session_id,
                    )
                else:
                    self.replay_mode = False
                    self.replay_session_id = ""
                    self.replay_fleet.clear()
                    self.replay_last_seen_mono.clear()
                    logger.info("Switched Swarm Brain back to LIVE mode")
                resp = AdminResponse(
                    ok=True,
                    service="swarm_brain",
                    status="ok",
                    data={"mode": "REPLAY" if self.replay_mode else "LIVE"},
                )
            else:
                resp = AdminResponse(
                    ok=False,
                    service="swarm_brain",
                    status="not_implemented",
                    error=f"Unsupported command: {req.command}",
                )
        except Exception as exc:
            resp = AdminResponse(
                ok=False,
                service="swarm_brain",
                status="error",
                error=str(exc),
            )

        if msg.reply and self.nc is not None:
            await self.nc.publish(msg.reply, resp.model_dump_json().encode("utf-8"))

    async def _publish_loop(self) -> None:
        """Publish consolidated BrainStateSnapshot protobufs at 30 Hz."""
        while not self._stop_event.is_set():
            t_loop_start = time.perf_counter()
            now_mono = time.monotonic()
            now_wall = time.time()

            fleet, last_seen_mono = self._active_maps()

            # Invoke pass-through stubs (no control math)
            raw_cmds = self.controller.compute_commands(fleet)
            _ = self.safety.check_constraints(fleet, raw_cmds)

            online_count = 0
            stale_count = 0
            disconnected_count = 0

            avg_hop = (
                sum(self.hop_latencies_ms) / len(self.hop_latencies_ms)
                if self.hop_latencies_ms
                else 0.0
            )

            snapshot = swarm_pb2.BrainStateSnapshot(
                pc_wall_ts=now_wall,
                t_brain_publish_ns=time.time_ns(),
                is_replay_mode=self.replay_mode,
                active_session_id=self.replay_session_id,
                avg_gateway_to_brain_ms=round(avg_hop, 3),
                last_loop_duration_ms=round(self.last_loop_duration_ms, 3),
            )

            for robot_id, rstate in sorted(fleet.items()):
                age_ms = max(
                    0.0,
                    round((now_mono - last_seen_mono.get(robot_id, now_mono)) * 1000.0, 1),
                )
                out_robot = snapshot.robots[robot_id]
                out_robot.CopyFrom(rstate)
                out_robot.last_seen_age_ms = age_ms

                if out_robot.status == "ONLINE":
                    online_count += 1
                elif out_robot.status == "STALE":
                    stale_count += 1
                else:
                    disconnected_count += 1

            snapshot.online_count = online_count
            snapshot.stale_count = stale_count
            snapshot.disconnected_count = disconnected_count

            BRAIN_ACTIVE_ROBOTS.labels(status="ONLINE").set(online_count)
            BRAIN_ACTIVE_ROBOTS.labels(status="STALE").set(stale_count)
            BRAIN_ACTIVE_ROBOTS.labels(status="DISCONNECTED").set(disconnected_count)

            if self.nc is not None:
                await self.nc.publish(SUBJECT_BRAIN_STATE, snapshot.SerializeToString())

            self.last_loop_duration_ms = (time.perf_counter() - t_loop_start) * 1000.0
            BRAIN_LOOP_DURATION_MS.observe(self.last_loop_duration_ms)

            try:
                await asyncio.wait_for(
                    self._stop_event.wait(), timeout=PUBLISH_INTERVAL_S
                )
            except asyncio.TimeoutError:
                pass

    async def run(self) -> None:
        start_http_server(BRAIN_METRICS_PORT)
        logger.info("Prometheus metrics exposed on :%d/metrics", BRAIN_METRICS_PORT)

        self.nc, self.js = await connect_nats(name="swarm_brain")
        await self.nc.subscribe(SUBJECT_TELEMETRY_WILDCARD, cb=self._on_live_telemetry)
        await self.nc.subscribe(SUBJECT_REPLAY_WILDCARD, cb=self._on_replay_telemetry)
        await self.nc.subscribe(SUBJECT_EVENTS_WILDCARD, cb=self._on_fleet_event)
        await self.nc.subscribe(SUBJECT_BRAIN_ADMIN, cb=self._handle_admin_request)

        logger.info(
            "Swarm Brain connected to NATS JetStream; publishing %s at %.0f Hz",
            SUBJECT_BRAIN_STATE,
            PUBLISH_HZ,
        )

        self._tasks = [
            asyncio.create_task(self._publish_loop(), name="brain-publish"),
        ]

        await self._stop_event.wait()

        logger.info("Shutting down Swarm Brain...")
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)

        if self.nc is not None:
            await self.nc.drain()
        logger.info("Swarm Brain stopped cleanly.")


def main() -> None:
    service = SwarmBrainService()

    async def _runner() -> None:
        loop = asyncio.get_running_loop()

        def _handle_signal(signum: int, _frame: Any) -> None:
            logger.info("Received signal %s, initiating graceful shutdown", signum)
            loop.call_soon_threadsafe(service.request_shutdown)

        signal.signal(signal.SIGINT, _handle_signal)
        if hasattr(signal, "SIGTERM"):
            signal.signal(signal.SIGTERM, _handle_signal)

        await service.run()

    try:
        asyncio.run(_runner())
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
