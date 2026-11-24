"""Hardware Gateway process: UDP beacon, robot WebSocket server, and ZeroMQ publisher."""

from __future__ import annotations

import asyncio
import json
import logging
import signal
import socket
import sys
import time
from typing import Any

import websockets
import zmq
import zmq.asyncio
from pydantic import ValidationError

from backend.common.ipc import (
    GATEWAY_PUB_ENDPOINT,
    GATEWAY_REP_ENDPOINT,
    TOPIC_GATEWAY_FLEET_EVENTS,
    TOPIC_GATEWAY_TELEMETRY,
    UDP_BEACON_INTERVAL_S,
    UDP_BEACON_PORT,
    WS_GATEWAY_HOST,
    WS_GATEWAY_PORT,
    configure_asyncio_event_loop,
    encode_zmq_message,
)
from backend.common.schemas import (
    AdminRequest,
    AdminResponse,
    FleetEventType,
    GatewayFleetEventMessage,
    GatewayTelemetryMessage,
    RobotRegisterAck,
    RobotRegisterRequest,
    RobotStatus,
    SensorPayload,
)
from backend.gateway.network import detect_local_ip, get_broadcast_targets
from backend.gateway.registry import FleetRegistry, RobotRecord

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [GATEWAY] %(levelname)s %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger("hardware_gateway")

WATCHDOG_CHECK_INTERVAL_S = 0.100  # 100 ms
STALE_TIMEOUT_S = 0.500  # 500 ms


class HardwareGatewayService:
    def __init__(self) -> None:
        self.local_ip: str = detect_local_ip()
        self.broadcast_targets: list[str] = get_broadcast_targets(self.local_ip)
        self.registry = FleetRegistry()
        self.started_at_monotonic: float = time.monotonic()
        self.udp_beacon_active: bool = False
        self.udp_beacons_sent: int = 0

        self.zmq_ctx = zmq.asyncio.Context()
        self.pub_socket = self.zmq_ctx.socket(zmq.PUB)
        self.pub_socket.setsockopt(zmq.LINGER, 0)
        self.rep_socket = self.zmq_ctx.socket(zmq.REP)
        self.rep_socket.setsockopt(zmq.LINGER, 0)

        self._stop_event = asyncio.Event()
        self._tasks: list[asyncio.Task[Any]] = []

    def request_shutdown(self) -> None:
        self._stop_event.set()

    async def _publish_fleet_event(
        self,
        event_type: FleetEventType,
        record: RobotRecord,
        message: str,
        last_seen_age_ms: float | None = None,
    ) -> None:
        event = GatewayFleetEventMessage(
            pc_monotonic_s=time.monotonic(),
            pc_wall_ts=time.time(),
            event_type=event_type,
            assigned_id=record.assigned_id,
            mac=record.mac,
            status=record.status,
            message=message,
            last_seen_age_ms=last_seen_age_ms,
        )
        await self.pub_socket.send_multipart(
            encode_zmq_message(TOPIC_GATEWAY_FLEET_EVENTS, event)
        )

    async def _udp_beacon_loop(self) -> None:
        """Broadcast gateway discovery beacon every 1.5s on UDP port 4210."""
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.setblocking(False)

        beacon_payload = json.dumps(
            {
                "service": "swarm-cps-gateway",
                "ip": self.local_ip,
                "ws_port": WS_GATEWAY_PORT,
                "protocol_version": 1,
            }
        ).encode("utf-8")

        self.udp_beacon_active = True
        warned_targets: set[str] = set()
        logger.info(
            "UDP discovery beacon active on :%d (local_ip=%s, targets=%s)",
            UDP_BEACON_PORT,
            self.local_ip,
            ", ".join(self.broadcast_targets),
        )

        try:
            while not self._stop_event.is_set():
                for target in self.broadcast_targets:
                    try:
                        sock.sendto(beacon_payload, (target, UDP_BEACON_PORT))
                    except OSError as exc:
                        if target not in warned_targets:
                            logger.warning("UDP broadcast to %s failed: %s", target, exc)
                            warned_targets.add(target)
                self.udp_beacons_sent += 1
                try:
                    await asyncio.wait_for(
                        self._stop_event.wait(), timeout=UDP_BEACON_INTERVAL_S
                    )
                except asyncio.TimeoutError:
                    pass
        finally:
            self.udp_beacon_active = False
            sock.close()

    async def _watchdog_loop(self) -> None:
        """Every 100ms, mark silent ONLINE robots as STALE (>500ms) and clean dead sockets."""
        while not self._stop_event.is_set():
            now_mono = time.monotonic()
            for record in self.registry.all_records():
                age_s = now_mono - record.last_seen_monotonic
                age_ms = round(age_s * 1000.0, 1)

                if record.status == RobotStatus.ONLINE and age_s > STALE_TIMEOUT_S:
                    record.status = RobotStatus.STALE
                    logger.warning(
                        "%s (%s) marked STALE (no packet for %.0f ms)",
                        record.assigned_id,
                        record.mac,
                        age_ms,
                    )
                    await self._publish_fleet_event(
                        FleetEventType.STALE,
                        record,
                        f"{record.assigned_id} marked STALE (timeout {age_ms:.0f} ms)",
                        last_seen_age_ms=age_ms,
                    )

                if record.websocket is not None:
                    ws_closed = getattr(record.websocket, "state", None)
                    is_closed = (
                        str(ws_closed).endswith("CLOSED")
                        if ws_closed is not None
                        else bool(getattr(record.websocket, "closed", False))
                    )
                    if is_closed and record.status != RobotStatus.DISCONNECTED:
                        record.websocket = None
                        record.status = RobotStatus.DISCONNECTED
                        await self._publish_fleet_event(
                            FleetEventType.DISCONNECTED,
                            record,
                            f"{record.assigned_id} socket closed (DISCONNECTED)",
                            last_seen_age_ms=age_ms,
                        )

            try:
                await asyncio.wait_for(
                    self._stop_event.wait(), timeout=WATCHDOG_CHECK_INTERVAL_S
                )
            except asyncio.TimeoutError:
                pass

    async def _admin_rep_loop(self) -> None:
        """Handle ZeroMQ REQ/REP health and status probes."""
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
                        service="hardware_gateway",
                        status="ok",
                        data={
                            "host_ip": self.local_ip,
                            "ws_port": WS_GATEWAY_PORT,
                            "udp_beacon_port": UDP_BEACON_PORT,
                            "udp_beacon_active": self.udp_beacon_active,
                            "udp_beacons_sent": self.udp_beacons_sent,
                            "uptime_s": round(
                                time.monotonic() - self.started_at_monotonic, 1
                            ),
                            "counts": self.registry.counts(),
                        },
                    )
                else:
                    resp = AdminResponse(
                        ok=False,
                        service="hardware_gateway",
                        status="unknown_command",
                        error=f"Unsupported command: {req.command}",
                    )
            except Exception as exc:
                resp = AdminResponse(
                    ok=False,
                    service="hardware_gateway",
                    status="error",
                    error=str(exc),
                )

            await self.rep_socket.send(resp.model_dump_json().encode("utf-8"))

    async def _handle_robot_ws(self, websocket: Any) -> None:
        """Handle a single ESP32 robot WebSocket lifecycle."""
        record: RobotRecord | None = None
        remote = getattr(websocket, "remote_address", ("?", 0))

        try:
            # Step 1: Registration handshake
            try:
                raw_first = await asyncio.wait_for(websocket.recv(), timeout=5.0)
            except asyncio.TimeoutError:
                logger.warning("Robot from %s timed out before registration", remote)
                await websocket.close(code=4000, reason="Registration timeout")
                return

            try:
                reg_req = RobotRegisterRequest.model_validate_json(raw_first)
            except ValidationError as exc:
                logger.warning("Invalid registration from %s: %s", remote, exc)
                await websocket.close(code=4001, reason="Invalid register payload")
                return

            record, is_reconnect = self.registry.register(reg_req.mac, websocket)
            ack = RobotRegisterAck(
                assigned_id=record.assigned_id,
                heartbeat_interval_ms=100,
                watchdog_timeout_ms=300,
            )
            await websocket.send(ack.model_dump_json())

            event_type = (
                FleetEventType.RECONNECTED if is_reconnect else FleetEventType.REGISTERED
            )
            action_text = "reconnected" if is_reconnect else "connected"
            msg = f"MAC {record.mac} {action_text} -> Assigned {record.assigned_id}"
            logger.info(msg)
            await self._publish_fleet_event(event_type, record, msg, last_seen_age_ms=0.0)

            # Step 2: Live telemetry ingestion loop
            async for raw_msg in websocket:
                now_mono = time.monotonic()
                now_wall = time.time()
                try:
                    data = json.loads(raw_msg)
                    if not isinstance(data, dict):
                        continue
                    # Support optional envelope {"type": "telemetry", "payload": {...}} or flat packet
                    sensor_dict = data.get("payload") if isinstance(data.get("payload"), dict) else data
                    sensor_payload = SensorPayload.model_validate(sensor_dict)
                except (json.JSONDecodeError, ValidationError) as exc:
                    logger.debug(
                        "Malformed telemetry from %s: %s", record.assigned_id, exc
                    )
                    continue

                was_not_online = record.status != RobotStatus.ONLINE
                record.status = RobotStatus.ONLINE
                rate_hz = record.record_packet(now_mono, now_wall, sensor_payload.seq)

                if was_not_online:
                    logger.info("%s recovered -> ONLINE", record.assigned_id)
                    await self._publish_fleet_event(
                        FleetEventType.ONLINE,
                        record,
                        f"{record.assigned_id} resumed telemetry -> ONLINE",
                        last_seen_age_ms=0.0,
                    )

                telemetry_msg = GatewayTelemetryMessage(
                    pc_monotonic_s=now_mono,
                    pc_wall_ts=now_wall,
                    assigned_id=record.assigned_id,
                    mac=record.mac,
                    seq=sensor_payload.seq,
                    packet_rate_hz=rate_hz,
                    payload=sensor_payload,
                )
                await self.pub_socket.send_multipart(
                    encode_zmq_message(TOPIC_GATEWAY_TELEMETRY, telemetry_msg)
                )

        except websockets.exceptions.ConnectionClosed:
            pass
        except Exception as exc:
            logger.exception("Error in robot connection %s: %s", remote, exc)
        finally:
            if record is not None and record.websocket is websocket:
                record.websocket = None
                record.status = RobotStatus.DISCONNECTED
                age_ms = round((time.monotonic() - record.last_seen_monotonic) * 1000.0, 1)
                logger.info("%s (%s) disconnected", record.assigned_id, record.mac)
                try:
                    await self._publish_fleet_event(
                        FleetEventType.DISCONNECTED,
                        record,
                        f"{record.assigned_id} disconnected",
                        last_seen_age_ms=age_ms,
                    )
                except zmq.ZMQError:
                    pass

    async def run(self) -> None:
        self.pub_socket.bind(GATEWAY_PUB_ENDPOINT)
        self.rep_socket.bind(GATEWAY_REP_ENDPOINT)
        logger.info(
            "ZeroMQ PUB bound at %s, REP bound at %s",
            GATEWAY_PUB_ENDPOINT,
            GATEWAY_REP_ENDPOINT,
        )

        self._tasks = [
            asyncio.create_task(self._udp_beacon_loop(), name="udp-beacon"),
            asyncio.create_task(self._watchdog_loop(), name="watchdog"),
            asyncio.create_task(self._admin_rep_loop(), name="admin-rep"),
        ]

        async with websockets.serve(
            self._handle_robot_ws,
            WS_GATEWAY_HOST,
            WS_GATEWAY_PORT,
            ping_interval=10,
            ping_timeout=10,
        ):
            logger.info(
                "Robot WebSocket server listening on ws://%s:%d (LAN IP: %s)",
                WS_GATEWAY_HOST,
                WS_GATEWAY_PORT,
                self.local_ip,
            )
            await self._stop_event.wait()

        logger.info("Shutting down Hardware Gateway...")
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)

        self.pub_socket.close(linger=0)
        self.rep_socket.close(linger=0)
        self.zmq_ctx.term()
        logger.info("Hardware Gateway stopped cleanly.")


def main() -> None:
    configure_asyncio_event_loop()
    service = HardwareGatewayService()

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
