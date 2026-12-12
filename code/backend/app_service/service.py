"""FastAPI Application Service: NATS JetStream + Protobuf subscriber, ClickHouse recorder/analytics,
deterministic replay controller, Prometheus /metrics endpoint, and React WebSocket bridge.
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from collections import deque
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any

import numpy as np
import uvicorn
from fastapi import FastAPI, HTTPException, Query, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from nats.aio.client import Client as NATSClient
from nats.aio.msg import Msg
from nats.js import JetStreamContext
from prometheus_client import CONTENT_TYPE_LATEST, Counter, Histogram, generate_latest
from pydantic import BaseModel

from backend.app_service.clickhouse_store import ClickHouseStore
from backend.app_service.replay import ReplayController
from backend.common.nats_bus import (
    APP_SERVICE_HOST,
    APP_SERVICE_PORT,
    SUBJECT_BRAIN_ADMIN,
    SUBJECT_BRAIN_STATE,
    SUBJECT_EVENTS_WILDCARD,
    SUBJECT_GATEWAY_ADMIN,
    UDP_BEACON_PORT,
    WS_GATEWAY_PORT,
    connect_nats,
)
from backend.common.proto_gen import swarm_pb2
from backend.common.schemas import AdminRequest, AdminResponse

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [APP]     %(levelname)s %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger("app_service")

UI_PUSH_HZ = 25.0
UI_PUSH_INTERVAL_S = 1.0 / UI_PUSH_HZ
HEALTH_POLL_INTERVAL_S = 2.0

# Prometheus Metrics (:8000/metrics)
SWARM_E2E_LATENCY_MS = Histogram(
    "swarm_e2e_latency_ms",
    "End-to-end telemetry latency from Hardware Gateway ingress to App Service in ms",
    buckets=(0.25, 0.5, 1.0, 2.0, 5.0, 10.0, 20.0, 35.0, 50.0, 100.0, 250.0),
)
SWARM_DROPPED_SEQ_TOTAL = Counter(
    "swarm_dropped_seq_total",
    "Total detected missing robot sequence numbers",
    ["assigned_id"],
)


class SessionStartRequest(BaseModel):
    name: str | None = None
    notes: str = ""


class ReplayStartRequest(BaseModel):
    speed: float = 1.0


def _robot_proto_to_dict(r: swarm_pb2.RobotState) -> dict[str, Any]:
    imu_dict = None
    if r.has_imu:
        imu_dict = {
            "accel": {
                "ax": round(r.imu.ax, 4),
                "ay": round(r.imu.ay, 4),
                "az": round(r.imu.az, 4),
            },
            "gyro": {
                "gx": round(r.imu.gx, 3),
                "gy": round(r.imu.gy, 3),
                "gz": round(r.imu.gz, 3),
            },
        }

    enc_dict = None
    if r.has_encoders:
        enc_dict = {
            "left_ticks": int(r.encoders.left_ticks),
            "right_ticks": int(r.encoders.right_ticks),
            "left_rpm": round(r.encoders.left_rpm, 2) if r.encoders.has_rpm else None,
            "right_rpm": round(r.encoders.right_rpm, 2) if r.encoders.has_rpm else None,
        }

    return {
        "assigned_id": r.assigned_id,
        "mac": r.mac,
        "status": r.status,
        "last_seen_wall_ts": r.last_seen_wall_ts,
        "last_seen_age_ms": round(r.last_seen_age_ms, 1),
        "packet_rate_hz": round(r.packet_rate_hz, 1),
        "seq": int(r.seq),
        "imu": imu_dict,
        "encoders": enc_dict,
        "uwb_ranges": [
            {"target_id": u.target_id, "distance_m": round(u.distance_m, 3)}
            for u in r.uwb_ranges
        ],
        "is_replay": bool(r.is_replay),
    }


class AppServiceBridge:
    def __init__(self) -> None:
        self.started_at_monotonic: float = time.monotonic()
        self.nc: NATSClient | None = None
        self.js: JetStreamContext | None = None
        self.nats_connected: bool = False

        self.store = ClickHouseStore()
        self.replay = ReplayController(self.store)

        self.latest_robots: dict[str, dict[str, Any]] = {}
        self.latest_counts: dict[str, int] = {
            "total": 0,
            "online": 0,
            "stale": 0,
            "disconnected": 0,
        }
        self.latest_wall_ts: float = time.time()
        self.is_replay_mode: bool = False
        self.replay_session_id: str = ""

        # Rolling observability metrics for UI
        self._e2e_window_ms: deque[float] = deque(maxlen=500)
        self._pkt_timestamps: deque[float] = deque(maxlen=1000)
        self._last_seq_by_robot: dict[str, int] = {}
        self._total_dropped_seq: int = 0

        self.recent_events: deque[dict[str, Any]] = deque(maxlen=200)
        self.ws_clients: set[WebSocket] = set()

        self.gateway_health: dict[str, Any] = {
            "connected": False,
            "host_ip": "detecting...",
            "ws_port": WS_GATEWAY_PORT,
            "udp_beacon_port": UDP_BEACON_PORT,
            "udp_beacon_active": False,
        }
        self.brain_health: dict[str, Any] = {
            "connected": False,
            "mode": "LIVE",
        }

        self._stop_event = asyncio.Event()
        self._tasks: list[asyncio.Task[Any]] = []

    async def start(self) -> None:
        await self.store.start()

        self.nc, self.js = await connect_nats(name="app_service")
        self.nats_connected = True
        await self.nc.subscribe(SUBJECT_BRAIN_STATE, cb=self._on_brain_state)
        await self.nc.subscribe(SUBJECT_EVENTS_WILDCARD, cb=self._on_fleet_event)

        self._tasks = [
            asyncio.create_task(self._health_poll_loop(), name="app-health-poll"),
            asyncio.create_task(self._ws_broadcast_loop(), name="app-ws-broadcast"),
        ]
        logger.info(
            "App Service bridge started (NATS + Protobuf, UI push %.0f Hz, REST/WS/Metrics on :%d)",
            UI_PUSH_HZ,
            APP_SERVICE_PORT,
        )

    async def stop(self) -> None:
        logger.info("Shutting down App Service bridge...")
        self._stop_event.set()
        if self.replay.active:
            await self.replay.stop()

        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)

        for ws in list(self.ws_clients):
            try:
                await ws.close()
            except Exception:
                pass
        self.ws_clients.clear()

        await self.store.stop()
        if self.nc is not None:
            await self.nc.drain()
        self.nats_connected = False
        logger.info("App Service bridge stopped cleanly.")

    async def _probe_service(self, subject: str) -> AdminResponse | None:
        if self.nc is None:
            return None
        try:
            req = AdminRequest(command="status")
            reply = await self.nc.request(
                subject,
                req.model_dump_json().encode("utf-8"),
                timeout=0.6,
            )
            return AdminResponse.model_validate_json(reply.data)
        except Exception:
            return None

    async def _health_poll_loop(self) -> None:
        while not self._stop_event.is_set():
            gw_resp, brain_resp, _ = await asyncio.gather(
                self._probe_service(SUBJECT_GATEWAY_ADMIN),
                self._probe_service(SUBJECT_BRAIN_ADMIN),
                self.store.ping(),
            )

            if gw_resp and gw_resp.ok:
                self.gateway_health = {"connected": True, **gw_resp.data}
            else:
                self.gateway_health = {
                    **self.gateway_health,
                    "connected": False,
                    "udp_beacon_active": False,
                }

            if brain_resp and brain_resp.ok:
                self.brain_health = {"connected": True, **brain_resp.data}
            else:
                self.brain_health = {**self.brain_health, "connected": False}

            try:
                await asyncio.wait_for(
                    self._stop_event.wait(), timeout=HEALTH_POLL_INTERVAL_S
                )
            except asyncio.TimeoutError:
                pass

    async def _on_brain_state(self, msg: Msg) -> None:
        t_app_ns = time.time_ns()
        now_mono = time.monotonic()

        snap = swarm_pb2.BrainStateSnapshot()
        try:
            snap.ParseFromString(msg.data)
        except Exception as exc:
            logger.debug("Invalid BrainStateSnapshot: %s", exc)
            return

        self.latest_wall_ts = snap.pc_wall_ts or time.time()
        self.is_replay_mode = bool(snap.is_replay_mode)
        self.replay_session_id = snap.active_session_id
        self.latest_counts = {
            "total": len(snap.robots),
            "online": int(snap.online_count),
            "stale": int(snap.stale_count),
            "disconnected": int(snap.disconnected_count),
        }

        robots_out: dict[str, dict[str, Any]] = {}
        active_sid = self.store.active_session_id

        for rid, rstate in snap.robots.items():
            robots_out[rid] = _robot_proto_to_dict(rstate)

            # Process newly arrived sequence packets for latency, drop tracking, and ClickHouse recording
            seq = int(rstate.seq)
            prev_seq = self._last_seq_by_robot.get(rid)
            if seq > 0 and prev_seq != seq:
                if prev_seq is not None and seq > prev_seq + 1 and not rstate.is_replay:
                    dropped = seq - prev_seq - 1
                    self._total_dropped_seq += dropped
                    SWARM_DROPPED_SEQ_TOTAL.labels(assigned_id=rid).inc(dropped)
                self._last_seq_by_robot[rid] = seq
                self._pkt_timestamps.append(now_mono)

                t_gw = int(rstate.timestamps.t_gateway_ns)
                t_br = int(rstate.timestamps.t_brain_ns)
                gw_to_br_ms = max(0.0, (t_br - t_gw) / 1_000_000.0) if (t_gw > 0 and t_br > 0) else 0.0
                br_to_app_ms = max(0.0, (t_app_ns - t_br) / 1_000_000.0) if t_br > 0 else 0.0
                e2e_ms = max(0.0, (t_app_ns - t_gw) / 1_000_000.0) if t_gw > 0 else 0.0

                if t_gw > 0:
                    self._e2e_window_ms.append(e2e_ms)
                    SWARM_E2E_LATENCY_MS.observe(e2e_ms)

                # Batch-record to ClickHouse if a recording session is active and not replaying
                if active_sid is not None and not rstate.is_replay and rstate.has_imu and rstate.has_encoders:
                    ts_dt = datetime.fromtimestamp(t_gw / 1e9, tz=timezone.utc) if t_gw > 0 else datetime.now(timezone.utc)
                    row = [
                        active_sid,
                        ts_dt,
                        rid,
                        rstate.mac,
                        seq,
                        float(rstate.imu.ax),
                        float(rstate.imu.ay),
                        float(rstate.imu.az),
                        float(rstate.imu.gx),
                        float(rstate.imu.gy),
                        float(rstate.imu.gz),
                        int(rstate.encoders.left_ticks),
                        int(rstate.encoders.right_ticks),
                        float(rstate.encoders.left_rpm),
                        float(rstate.encoders.right_rpm),
                        [u.target_id for u in rstate.uwb_ranges],
                        [float(u.distance_m) for u in rstate.uwb_ranges],
                        float(round(gw_to_br_ms, 3)),
                        float(round(br_to_app_ms, 3)),
                        float(round(e2e_ms, 3)),
                    ]
                    await self.store.enqueue_telemetry(row)

        self.latest_robots = robots_out

    async def _on_fleet_event(self, msg: Msg) -> None:
        ev = swarm_pb2.FleetEvent()
        try:
            ev.ParseFromString(msg.data)
        except Exception as exc:
            logger.debug("Invalid FleetEvent: %s", exc)
            return

        event_dict = {
            "pc_monotonic_s": time.monotonic(),
            "pc_wall_ts": ev.pc_wall_ts or time.time(),
            "event_type": ev.event_type,
            "assigned_id": ev.assigned_id,
            "mac": ev.mac,
            "status": ev.status,
            "message": ev.message,
            "last_seen_age_ms": round(ev.last_seen_age_ms, 1),
        }
        self.recent_events.append(event_dict)
        await self._broadcast_json({"type": "fleet_event", "event": event_dict})

    def _compute_observability(self) -> dict[str, Any]:
        now_mono = time.monotonic()
        cutoff = now_mono - 1.0
        while self._pkt_timestamps and self._pkt_timestamps[0] < cutoff:
            self._pkt_timestamps.popleft()

        if self._e2e_window_ms:
            arr = np.fromiter(self._e2e_window_ms, dtype=np.float64)
            p50 = round(float(np.percentile(arr, 50)), 2)
            p95 = round(float(np.percentile(arr, 95)), 2)
            p99 = round(float(np.percentile(arr, 99)), 2)
        else:
            p50 = p95 = p99 = 0.0

        return {
            "ipc": "NATS + Protobuf",
            "mode": "REPLAY" if (self.is_replay_mode or self.replay.active) else "LIVE",
            "replay_session_id": self.replay.session_id or self.replay_session_id,
            "replay_progress_pct": self.replay.progress_pct,
            "p50_ms": p50,
            "p95_ms": p95,
            "p99_ms": p99,
            "throughput_pkt_s": round(float(len(self._pkt_timestamps)), 1),
            "dropped_seq_total": self._total_dropped_seq,
            "recording_active": self.store.active_session_id is not None,
            "recording_session_id": self.store.active_session_id,
            "recording_session_name": self.store.active_session_name,
            "clickhouse_connected": self.store.connected,
            "nats_connected": self.nats_connected,
        }

    def build_system_status(self) -> dict[str, Any]:
        return {
            "services": {
                "hardware_gateway": bool(self.gateway_health.get("connected", False)),
                "swarm_brain": bool(self.brain_health.get("connected", False)),
                "app_service": True,
                "nats": self.nats_connected,
                "clickhouse": self.store.connected,
            },
            "host_ip": self.gateway_health.get("host_ip", "detecting..."),
            "ws_port": self.gateway_health.get("ws_port", WS_GATEWAY_PORT),
            "udp_beacon_port": self.gateway_health.get(
                "udp_beacon_port", UDP_BEACON_PORT
            ),
            "udp_beacon_active": bool(
                self.gateway_health.get("udp_beacon_active", False)
            ),
            "counts": self.latest_counts,
            "observability": self._compute_observability(),
            "uptime_s": round(time.monotonic() - self.started_at_monotonic, 1),
        }

    def build_telemetry_frame(self) -> dict[str, Any]:
        return {
            "type": "telemetry_snapshot",
            "pc_wall_ts": self.latest_wall_ts,
            "system": self.build_system_status(),
            "robots": self.latest_robots,
        }

    async def _broadcast_json(self, payload: dict[str, Any]) -> None:
        if not self.ws_clients:
            return
        text = json.dumps(payload)
        dead: list[WebSocket] = []
        for ws in list(self.ws_clients):
            try:
                await ws.send_text(text)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.ws_clients.discard(ws)

    async def _ws_broadcast_loop(self) -> None:
        while not self._stop_event.is_set():
            if self.ws_clients:
                await self._broadcast_json(self.build_telemetry_frame())
            try:
                await asyncio.wait_for(
                    self._stop_event.wait(), timeout=UI_PUSH_INTERVAL_S
                )
            except asyncio.TimeoutError:
                pass


bridge = AppServiceBridge()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await bridge.start()
    try:
        yield
    finally:
        await bridge.stop()


app = FastAPI(
    title="Swarm CPS Telemetry, Analytics & Replay API",
    version="0.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/metrics")
async def prometheus_metrics() -> Response:
    return Response(content=generate_latest(), media_type=CONTENT_TYPE_LATEST)


@app.get("/api/health")
async def get_health() -> dict[str, Any]:
    return {
        "status": "ok",
        **bridge.build_system_status(),
        "gateway": bridge.gateway_health,
        "brain": bridge.brain_health,
    }


@app.get("/api/fleet")
async def get_fleet() -> dict[str, Any]:
    return {
        "system": bridge.build_system_status(),
        "robots": bridge.latest_robots,
        "recent_events": list(bridge.recent_events),
    }


@app.post("/api/sessions/start")
async def start_session(body: SessionStartRequest | None = None) -> dict[str, Any]:
    try:
        req = body or SessionStartRequest()
        return await bridge.store.start_session(name=req.name, notes=req.notes)
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"ClickHouse error: {exc}") from exc


@app.post("/api/sessions/stop")
async def stop_session() -> dict[str, Any]:
    try:
        result = await bridge.store.stop_session()
        if result is None:
            return {"status": "idle", "message": "No active recording session"}
        return result
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"ClickHouse error: {exc}") from exc


@app.get("/api/sessions")
async def list_sessions() -> dict[str, Any]:
    try:
        sessions = await bridge.store.list_sessions()
        return {
            "active_session_id": bridge.store.active_session_id,
            "sessions": sessions,
        }
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"ClickHouse error: {exc}") from exc


@app.get("/api/sessions/compare")
async def compare_sessions(
    a: str = Query(..., description="Session ID A"),
    b: str = Query(..., description="Session ID B"),
) -> dict[str, Any]:
    try:
        return await bridge.store.compare_sessions(a, b)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"ClickHouse error: {exc}") from exc


@app.get("/api/sessions/{session_id}/analytics")
async def get_session_analytics(session_id: str) -> dict[str, Any]:
    try:
        return await bridge.store.get_session_analytics(session_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"ClickHouse error: {exc}") from exc


@app.post("/api/sessions/{session_id}/replay/start")
async def start_replay(
    session_id: str,
    speed: float = Query(1.0, ge=0.1, le=10.0),
    body: ReplayStartRequest | None = None,
) -> dict[str, Any]:
    if bridge.nc is None:
        raise HTTPException(status_code=503, detail="NATS not connected")
    effective_speed = body.speed if body is not None else speed
    try:
        return await bridge.replay.start(bridge.nc, session_id=session_id, speed=effective_speed)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/replay/stop")
async def stop_replay() -> dict[str, Any]:
    return await bridge.replay.stop()


@app.websocket("/ws/telemetry")
async def ws_telemetry(websocket: WebSocket) -> None:
    await websocket.accept()
    bridge.ws_clients.add(websocket)
    try:
        await websocket.send_text(
            json.dumps(
                {
                    "type": "init",
                    "snapshot": bridge.build_telemetry_frame(),
                    "recent_events": list(bridge.recent_events),
                }
            )
        )
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        bridge.ws_clients.discard(websocket)


def main() -> None:
    uvicorn.run(
        "backend.app_service.service:app",
        host=APP_SERVICE_HOST,
        port=APP_SERVICE_PORT,
        log_level="info",
    )


if __name__ == "__main__":
    main()
