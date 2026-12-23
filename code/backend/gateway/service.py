"""Hardware Gateway process: UDP beacon, robot WebSocket server, NATS JetStream + Protobuf publisher, Prometheus metrics."""

from __future__ import annotations

import asyncio
import json
import logging
import signal
import socket
import time
from typing import Any

import websockets
from nats.aio.client import Client as NATSClient
from nats.aio.msg import Msg
from nats.js import JetStreamContext
from prometheus_client import Counter, Gauge, start_http_server
from pydantic import ValidationError

from backend.common.nats_bus import (
    GATEWAY_METRICS_PORT,
    SUBJECT_EVENTS_PREFIX,
    SUBJECT_GATEWAY_ADMIN,
    SUBJECT_TELEMETRY_PREFIX,
    UDP_BEACON_INTERVAL_S,
    UDP_BEACON_PORT,
    WS_GATEWAY_HOST,
    WS_GATEWAY_PORT,
    connect_nats,
)
from backend.common.proc_stats import get_process_stats
from backend.common.proto_gen import swarm_pb2
from backend.common.schemas import (
    AdminRequest,
    AdminResponse,
    FleetEventType,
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

# Prometheus Metrics (:9101/metrics)
GATEWAY_PACKETS_IN = Counter(
    "gateway_packets_in_total",
    "Total valid telemetry packets ingested from ESP32 robots",
    ["assigned_id"],
)
GATEWAY_WS_CONNECTIONS = Gauge(
    "gateway_ws_connections",
    "Current number of open ESP32 robot WebSocket connections",
)
GATEWAY_UDP_BEACONS = Counter(
    "gateway_udp_beacons_total",
    "Total UDP discovery beacon rounds broadcast by Hardware Gateway",
)


class HardwareGatewayService:
    def __init__(self) -> None:
        self.local_ip: str = detect_local_ip()
        self.broadcast_targets: list[str] = get_broadcast_targets(self.local_ip)
        self.registry = FleetRegistry()
        self.started_at_monotonic: float = time.monotonic()
        self.udp_beacon_active: bool = False
        self.udp_beacons_sent: int = 0

        self.nc: NATSClient | None = None
        self.js: JetStreamContext | None = None
        self._stop_event = asyncio.Event()
        self._tasks: list[asyncio.Task[Any]] = []

    def request_shutdown(self) -> None:
        self._stop_event.set()

    async def _publish_fleet_event(
        self,
        event_type: FleetEventType,
        record: RobotRecord,
        message: str,
        last_seen_age_ms: float = 0.0,
    ) -> None:
        if self.js is None:
            return
        ev = swarm_pb2.FleetEvent(
            event_type=event_type.value,
            assigned_id=record.assigned_id,
            mac=record.mac,
            status=record.status.value,
            message=message,
            pc_wall_ts=time.time(),
            last_seen_age_ms=float(last_seen_age_ms),
            is_replay=False,
        )
        subject = f"{SUBJECT_EVENTS_PREFIX}.{record.assigned_id}"
        try:
            await self.js.publish(subject, ev.SerializeToString())
        except Exception as exc:
            logger.debug("Failed to publish fleet event to %s: %s", subject, exc)

    async def _udp_beacon_loop(self) -> None:
        """Broadcast gateway discovery beacon every 1.5s on UDP port 4210 (ESP32 compatible)."""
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
                GATEWAY_UDP_BEACONS.inc()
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

    async def _handle_admin_request(self, msg: Msg) -> None:
        """Respond to NATS request-reply health/status probes."""
        try:
            req = AdminRequest.model_validate_json(msg.data)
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
                        "metrics_port": GATEWAY_METRICS_PORT,
                        "uptime_s": round(
                            time.monotonic() - self.started_at_monotonic, 1
                        ),
                        "counts": self.registry.counts(),
                        "process": get_process_stats(),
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

        if msg.reply and self.nc is not None:
            await self.nc.publish(msg.reply, resp.model_dump_json().encode("utf-8"))

    async def _handle_robot_ws(self, websocket: Any) -> None:
        """Handle a single ESP32 robot WebSocket lifecycle (100% backward compatible)."""
        record: RobotRecord | None = None
        remote = getattr(websocket, "remote_address", ("?", 0))
        GATEWAY_WS_CONNECTIONS.inc()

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
            msg_text = f"MAC {record.mac} {action_text} -> Assigned {record.assigned_id}"
            logger.info(msg_text)
            await self._publish_fleet_event(event_type, record, msg_text, last_seen_age_ms=0.0)

            # Step 2: Live telemetry ingestion loop -> Protobuf over NATS JetStream
            async for raw_msg in websocket:
                t_gateway_ns = time.time_ns()
                now_mono = time.monotonic()
                now_wall = time.time()
                try:
                    data = json.loads(raw_msg)
                    if not isinstance(data, dict):
                        continue
                    sensor_dict = (
                        data.get("payload")
                        if isinstance(data.get("payload"), dict)
                        else data
                    )
                    sensor_payload = SensorPayload.model_validate(sensor_dict)
                except (json.JSONDecodeError, ValidationError) as exc:
                    logger.debug(
                        "Malformed telemetry from %s: %s", record.assigned_id, exc
                    )
                    continue

                was_not_online = record.status != RobotStatus.ONLINE
                record.status = RobotStatus.ONLINE
                rate_hz = record.record_packet(now_mono, now_wall, sensor_payload.seq)
                GATEWAY_PACKETS_IN.labels(assigned_id=record.assigned_id).inc()

                if was_not_online:
                    logger.info("%s recovered -> ONLINE", record.assigned_id)
                    await self._publish_fleet_event(
                        FleetEventType.ONLINE,
                        record,
                        f"{record.assigned_id} resumed telemetry -> ONLINE",
                        last_seen_age_ms=0.0,
                    )

                envelope = swarm_pb2.TelemetryEnvelope(
                    session_id="",
                    assigned_id=record.assigned_id,
                    mac=record.mac,
                    seq=sensor_payload.seq,
                    packet_rate_hz=rate_hz,
                    imu=swarm_pb2.ImuData(
                        ax=sensor_payload.imu.accel.ax,
                        ay=sensor_payload.imu.accel.ay,
                        az=sensor_payload.imu.accel.az,
                        gx=sensor_payload.imu.gyro.gx,
                        gy=sensor_payload.imu.gyro.gy,
                        gz=sensor_payload.imu.gyro.gz,
                    ),
                    encoders=swarm_pb2.EncoderData(
                        left_ticks=sensor_payload.encoders.left_ticks,
                        right_ticks=sensor_payload.encoders.right_ticks,
                        left_rpm=float(sensor_payload.encoders.left_rpm or 0.0),
                        right_rpm=float(sensor_payload.encoders.right_rpm or 0.0),
                        has_rpm=(
                            sensor_payload.encoders.left_rpm is not None
                            or sensor_payload.encoders.right_rpm is not None
                        ),
                    ),
                    uwb_ranges=[
                        swarm_pb2.UwbRange(
                            target_id=r.target_id, distance_m=r.distance_m
                        )
                        for r in sensor_payload.uwb_ranges
                    ],
                    timestamps=swarm_pb2.PipelineTimestamps(
                        t_gateway_ns=t_gateway_ns,
                        t_brain_ns=0,
                        t_app_ns=0,
                    ),
                    is_replay=False,
                )

                subject = f"{SUBJECT_TELEMETRY_PREFIX}.{record.assigned_id}"
                if self.nc is not None:
                    # Publishing to a JetStream-backed subject persists in SWARM_TELEMETRY
                    # with sub-millisecond fire-and-forget latency.
                    await self.nc.publish(subject, envelope.SerializeToString())

        except websockets.exceptions.ConnectionClosed:
            pass
        except Exception as exc:
            logger.exception("Error in robot connection %s: %s", remote, exc)
        finally:
            GATEWAY_WS_CONNECTIONS.dec()
            if record is not None and record.websocket is websocket:
                record.websocket = None
                record.status = RobotStatus.DISCONNECTED
                age_ms = round((time.monotonic() - record.last_seen_monotonic) * 1000.0, 1)
                logger.info("%s (%s) disconnected", record.assigned_id, record.mac)
                await self._publish_fleet_event(
                    FleetEventType.DISCONNECTED,
                    record,
                    f"{record.assigned_id} disconnected",
                    last_seen_age_ms=age_ms,
                )

    async def run(self) -> None:
        # Expose Prometheus metrics on :9101/metrics
        start_http_server(GATEWAY_METRICS_PORT)
        logger.info("Prometheus metrics exposed on :%d/metrics", GATEWAY_METRICS_PORT)

        self.nc, self.js = await connect_nats(name="hardware_gateway")
        await self.nc.subscribe(SUBJECT_GATEWAY_ADMIN, cb=self._handle_admin_request)
        logger.info("Connected to NATS JetStream (admin subject: %s)", SUBJECT_GATEWAY_ADMIN)

        self._tasks = [
            asyncio.create_task(self._udp_beacon_loop(), name="udp-beacon"),
            asyncio.create_task(self._watchdog_loop(), name="watchdog"),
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

        if self.nc is not None:
            await self.nc.drain()
        logger.info("Hardware Gateway stopped cleanly.")


def main() -> None:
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
        asyncio.run(_runner())
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
