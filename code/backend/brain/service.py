"""Swarm Brain process: subscribes to gateway ZeroMQ topics and publishes consolidated brain.state."""

from __future__ import annotations

import asyncio
import logging
import signal
import sys
import time
from typing import Any

import zmq
import zmq.asyncio

from backend.brain.stubs import create_default_pipeline
from backend.common.ipc import (
    BRAIN_PUB_ENDPOINT,
    BRAIN_REP_ENDPOINT,
    GATEWAY_PUB_ENDPOINT,
    TOPIC_BRAIN_STATE,
    TOPIC_GATEWAY_FLEET_EVENTS,
    TOPIC_GATEWAY_TELEMETRY,
    configure_asyncio_event_loop,
    decode_zmq_message,
    encode_zmq_message,
)
from backend.common.schemas import (
    AdminRequest,
    AdminResponse,
    BrainStateMessage,
    GatewayFleetEventMessage,
    GatewayTelemetryMessage,
    RobotSnapshot,
    RobotStatus,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [BRAIN]   %(levelname)s %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger("swarm_brain")

PUBLISH_HZ = 30.0
PUBLISH_INTERVAL_S = 1.0 / PUBLISH_HZ


class SwarmBrainService:
    def __init__(self) -> None:
        self.started_at_monotonic: float = time.monotonic()
        self.fleet: dict[str, RobotSnapshot] = {}

        # Placeholder hooks for future milestones (strictly pass-through for now)
        self.estimator, self.controller, self.safety = create_default_pipeline()

        self.zmq_ctx = zmq.asyncio.Context()
        self.sub_socket = self.zmq_ctx.socket(zmq.SUB)
        self.sub_socket.setsockopt(zmq.LINGER, 0)
        self.pub_socket = self.zmq_ctx.socket(zmq.PUB)
        self.pub_socket.setsockopt(zmq.LINGER, 0)
        self.rep_socket = self.zmq_ctx.socket(zmq.REP)
        self.rep_socket.setsockopt(zmq.LINGER, 0)

        self._stop_event = asyncio.Event()
        self._tasks: list[asyncio.Task[Any]] = []

    def request_shutdown(self) -> None:
        self._stop_event.set()

    async def _ingest_loop(self) -> None:
        """Consume gateway.telemetry and gateway.fleet_events and update authoritative fleet dict."""
        while not self._stop_event.is_set():
            try:
                frames = await asyncio.wait_for(
                    self.sub_socket.recv_multipart(), timeout=0.25
                )
            except asyncio.TimeoutError:
                continue
            except zmq.ZMQError:
                break

            if len(frames) != 2:
                continue

            topic = frames[0].decode("utf-8", errors="ignore")
            if topic == TOPIC_GATEWAY_TELEMETRY:
                try:
                    _, msg = decode_zmq_message(frames, GatewayTelemetryMessage)
                except Exception as exc:
                    logger.debug("Invalid gateway.telemetry: %s", exc)
                    continue

                # Invoke stub hook (no-op in foundation phase)
                self.estimator.update(msg)

                self.fleet[msg.assigned_id] = RobotSnapshot(
                    assigned_id=msg.assigned_id,
                    mac=msg.mac,
                    status=RobotStatus.ONLINE,
                    last_seen_monotonic_s=msg.pc_monotonic_s,
                    last_seen_wall_ts=msg.pc_wall_ts,
                    last_seen_age_ms=0.0,
                    packet_rate_hz=msg.packet_rate_hz,
                    seq=msg.seq,
                    imu=msg.payload.imu,
                    encoders=msg.payload.encoders,
                    uwb_ranges=msg.payload.uwb_ranges,
                )

            elif topic == TOPIC_GATEWAY_FLEET_EVENTS:
                try:
                    _, ev = decode_zmq_message(frames, GatewayFleetEventMessage)
                except Exception as exc:
                    logger.debug("Invalid gateway.fleet_events: %s", exc)
                    continue

                existing = self.fleet.get(ev.assigned_id)
                if existing is None:
                    self.fleet[ev.assigned_id] = RobotSnapshot(
                        assigned_id=ev.assigned_id,
                        mac=ev.mac,
                        status=ev.status,
                        last_seen_monotonic_s=ev.pc_monotonic_s,
                        last_seen_wall_ts=ev.pc_wall_ts,
                        last_seen_age_ms=ev.last_seen_age_ms or 0.0,
                        packet_rate_hz=0.0,
                        seq=0,
                    )
                else:
                    existing.status = ev.status
                    if ev.status != RobotStatus.ONLINE:
                        existing.packet_rate_hz = 0.0

    async def _publish_loop(self) -> None:
        """Publish consolidated brain.state snapshots at 30 Hz."""
        while not self._stop_event.is_set():
            now_mono = time.monotonic()
            now_wall = time.time()

            # Invoke pass-through stubs (no control math)
            raw_cmds = self.controller.compute_commands(self.fleet)
            _ = self.safety.check_constraints(self.fleet, raw_cmds)

            robots_out: dict[str, RobotSnapshot] = {}
            online_count = 0
            stale_count = 0
            disconnected_count = 0

            for robot_id, snap in sorted(self.fleet.items()):
                age_ms = max(0.0, round((now_mono - snap.last_seen_monotonic_s) * 1000.0, 1))
                updated = snap.model_copy(update={"last_seen_age_ms": age_ms})
                robots_out[robot_id] = updated

                if updated.status == RobotStatus.ONLINE:
                    online_count += 1
                elif updated.status == RobotStatus.STALE:
                    stale_count += 1
                else:
                    disconnected_count += 1

            state_msg = BrainStateMessage(
                pc_monotonic_s=now_mono,
                pc_wall_ts=now_wall,
                robots=robots_out,
                online_count=online_count,
                stale_count=stale_count,
                disconnected_count=disconnected_count,
            )
            await self.pub_socket.send_multipart(
                encode_zmq_message(TOPIC_BRAIN_STATE, state_msg)
            )

            try:
                await asyncio.wait_for(
                    self._stop_event.wait(), timeout=PUBLISH_INTERVAL_S
                )
            except asyncio.TimeoutError:
                pass

    async def _admin_rep_loop(self) -> None:
        """Handle ZeroMQ REQ/REP health probes and future command acknowledgements."""
        while not self._stop_event.is_set():
            try:
                raw = await asyncio.wait_for(self.rep_socket.recv(), timeout=0.25)
            except asyncio.TimeoutError:
                continue
            except zmq.ZMQError:
                break

            try:
                req = AdminRequest.model_validate_json(raw)
                if req.command in ("ping", "status", "health"):
                    resp = AdminResponse(
                        ok=True,
                        service="swarm_brain",
                        status="ok",
                        data={
                            "mode": "passthrough_stub",
                            "publish_hz": PUBLISH_HZ,
                            "tracked_robots": len(self.fleet),
                            "uptime_s": round(
                                time.monotonic() - self.started_at_monotonic, 1
                            ),
                        },
                    )
                else:
                    resp = AdminResponse(
                        ok=False,
                        service="swarm_brain",
                        status="not_implemented",
                        error=f"Command '{req.command}' is not implemented in telemetry phase",
                    )
            except Exception as exc:
                resp = AdminResponse(
                    ok=False,
                    service="swarm_brain",
                    status="error",
                    error=str(exc),
                )

            await self.rep_socket.send(resp.model_dump_json().encode("utf-8"))

    async def run(self) -> None:
        self.sub_socket.connect(GATEWAY_PUB_ENDPOINT)
        self.sub_socket.setsockopt_string(zmq.SUBSCRIBE, TOPIC_GATEWAY_TELEMETRY)
        self.sub_socket.setsockopt_string(zmq.SUBSCRIBE, TOPIC_GATEWAY_FLEET_EVENTS)
        self.pub_socket.bind(BRAIN_PUB_ENDPOINT)
        self.rep_socket.bind(BRAIN_REP_ENDPOINT)

        logger.info(
            "Swarm Brain connected to %s; PUB=%s, REP=%s (%.0f Hz)",
            GATEWAY_PUB_ENDPOINT,
            BRAIN_PUB_ENDPOINT,
            BRAIN_REP_ENDPOINT,
            PUBLISH_HZ,
        )

        self._tasks = [
            asyncio.create_task(self._ingest_loop(), name="brain-ingest"),
            asyncio.create_task(self._publish_loop(), name="brain-publish"),
            asyncio.create_task(self._admin_rep_loop(), name="brain-admin-rep"),
        ]

        await self._stop_event.wait()

        logger.info("Shutting down Swarm Brain...")
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)

        self.sub_socket.close(linger=0)
        self.pub_socket.close(linger=0)
        self.rep_socket.close(linger=0)
        self.zmq_ctx.term()
        logger.info("Swarm Brain stopped cleanly.")


def main() -> None:
    configure_asyncio_event_loop()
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
        if sys.platform == "win32":
            asyncio.run(_runner(), loop_factory=asyncio.SelectorEventLoop)
        else:
            asyncio.run(_runner())
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
