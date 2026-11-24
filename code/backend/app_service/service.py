"""FastAPI application service bridging ZeroMQ IPC to the React operator dashboard."""

from __future__ import annotations

import asyncio
import json
import logging
import sys
import time
from collections import deque
from contextlib import asynccontextmanager
from typing import Any

import uvicorn
import zmq
import zmq.asyncio
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from backend.common.ipc import (
    APP_SERVICE_HOST,
    APP_SERVICE_PORT,
    BRAIN_PUB_ENDPOINT,
    BRAIN_REP_ENDPOINT,
    GATEWAY_PUB_ENDPOINT,
    GATEWAY_REP_ENDPOINT,
    TOPIC_BRAIN_STATE,
    TOPIC_GATEWAY_FLEET_EVENTS,
    UDP_BEACON_PORT,
    WS_GATEWAY_PORT,
    configure_asyncio_event_loop,
    decode_zmq_message,
)
from backend.common.schemas import (
    AdminRequest,
    AdminResponse,
    BrainStateMessage,
    GatewayFleetEventMessage,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [APP]     %(levelname)s %(message)s",
    datefmt="%H:%M:%S",
)
logger = logging.getLogger("app_service")

UI_PUSH_HZ = 25.0
UI_PUSH_INTERVAL_S = 1.0 / UI_PUSH_HZ
HEALTH_POLL_INTERVAL_S = 2.0


class AppServiceBridge:
    """Manages ZeroMQ subscriptions, health probes, and frontend WebSocket fan-out."""

    def __init__(self) -> None:
        self.started_at_monotonic: float = time.monotonic()
        self.zmq_ctx: zmq.asyncio.Context | None = None
        self.sub_brain: zmq.asyncio.Socket | None = None
        self.sub_events: zmq.asyncio.Socket | None = None

        self.latest_state: BrainStateMessage = BrainStateMessage(
            pc_monotonic_s=time.monotonic(),
            pc_wall_ts=time.time(),
            robots={},
        )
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
            "mode": "passthrough_stub",
        }

        self._stop_event = asyncio.Event()
        self._tasks: list[asyncio.Task[Any]] = []

    async def start(self) -> None:
        self.zmq_ctx = zmq.asyncio.Context()
        self.sub_brain = self.zmq_ctx.socket(zmq.SUB)
        self.sub_brain.setsockopt(zmq.LINGER, 0)
        self.sub_events = self.zmq_ctx.socket(zmq.SUB)
        self.sub_events.setsockopt(zmq.LINGER, 0)

        self.sub_brain.connect(BRAIN_PUB_ENDPOINT)
        self.sub_brain.setsockopt_string(zmq.SUBSCRIBE, TOPIC_BRAIN_STATE)

        self.sub_events.connect(GATEWAY_PUB_ENDPOINT)
        self.sub_events.setsockopt_string(zmq.SUBSCRIBE, TOPIC_GATEWAY_FLEET_EVENTS)

        self._tasks = [
            asyncio.create_task(self._brain_sub_loop(), name="app-sub-brain"),
            asyncio.create_task(self._events_sub_loop(), name="app-sub-events"),
            asyncio.create_task(self._health_poll_loop(), name="app-health-poll"),
            asyncio.create_task(self._ws_broadcast_loop(), name="app-ws-broadcast"),
        ]
        logger.info(
            "App Service bridge started (UI push %.0f Hz, REST/WS on :%d)",
            UI_PUSH_HZ,
            APP_SERVICE_PORT,
        )

    async def stop(self) -> None:
        logger.info("Shutting down App Service bridge...")
        self._stop_event.set()
        for task in self._tasks:
            task.cancel()
        await asyncio.gather(*self._tasks, return_exceptions=True)

        for ws in list(self.ws_clients):
            try:
                await ws.close()
            except Exception:
                pass
        self.ws_clients.clear()

        if self.sub_brain is not None:
            self.sub_brain.close(linger=0)
        if self.sub_events is not None:
            self.sub_events.close(linger=0)
        if self.zmq_ctx is not None:
            self.zmq_ctx.term()
        logger.info("App Service bridge stopped cleanly.")

    async def _probe_service(self, endpoint: str) -> AdminResponse | None:
        """One-shot non-blocking REQ/REP probe with short timeout."""
        sock = self.zmq_ctx.socket(zmq.REQ)
        sock.setsockopt(zmq.LINGER, 0)
        try:
            sock.connect(endpoint)
            req = AdminRequest(command="status")
            await sock.send(req.model_dump_json().encode("utf-8"))
            raw = await asyncio.wait_for(sock.recv(), timeout=0.5)
            return AdminResponse.model_validate_json(raw)
        except Exception:
            return None
        finally:
            sock.close(linger=0)

    async def _health_poll_loop(self) -> None:
        while not self._stop_event.is_set():
            gw_resp, brain_resp = await asyncio.gather(
                self._probe_service(GATEWAY_REP_ENDPOINT),
                self._probe_service(BRAIN_REP_ENDPOINT),
            )

            if gw_resp and gw_resp.ok:
                self.gateway_health = {
                    "connected": True,
                    **gw_resp.data,
                }
            else:
                self.gateway_health = {
                    **self.gateway_health,
                    "connected": False,
                    "udp_beacon_active": False,
                }

            if brain_resp and brain_resp.ok:
                self.brain_health = {
                    "connected": True,
                    **brain_resp.data,
                }
            else:
                self.brain_health = {
                    **self.brain_health,
                    "connected": False,
                }

            try:
                await asyncio.wait_for(
                    self._stop_event.wait(), timeout=HEALTH_POLL_INTERVAL_S
                )
            except asyncio.TimeoutError:
                pass

    async def _brain_sub_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                frames = await asyncio.wait_for(
                    self.sub_brain.recv_multipart(), timeout=0.25
                )
            except asyncio.TimeoutError:
                continue
            except zmq.ZMQError:
                break

            try:
                _, msg = decode_zmq_message(frames, BrainStateMessage)
                self.latest_state = msg
            except Exception as exc:
                logger.debug("Invalid brain.state frame: %s", exc)

    async def _events_sub_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                frames = await asyncio.wait_for(
                    self.sub_events.recv_multipart(), timeout=0.25
                )
            except asyncio.TimeoutError:
                continue
            except zmq.ZMQError:
                break

            try:
                _, ev = decode_zmq_message(frames, GatewayFleetEventMessage)
            except Exception as exc:
                logger.debug("Invalid gateway.fleet_events frame: %s", exc)
                continue

            event_dict = ev.model_dump()
            self.recent_events.append(event_dict)
            await self._broadcast_json({"type": "fleet_event", "event": event_dict})

    def build_system_status(self) -> dict[str, Any]:
        return {
            "services": {
                "hardware_gateway": bool(self.gateway_health.get("connected", False)),
                "swarm_brain": bool(self.brain_health.get("connected", False)),
                "app_service": True,
            },
            "host_ip": self.gateway_health.get("host_ip", "detecting..."),
            "ws_port": self.gateway_health.get("ws_port", WS_GATEWAY_PORT),
            "udp_beacon_port": self.gateway_health.get(
                "udp_beacon_port", UDP_BEACON_PORT
            ),
            "udp_beacon_active": bool(
                self.gateway_health.get("udp_beacon_active", False)
            ),
            "counts": {
                "total": len(self.latest_state.robots),
                "online": self.latest_state.online_count,
                "stale": self.latest_state.stale_count,
                "disconnected": self.latest_state.disconnected_count,
            },
            "uptime_s": round(time.monotonic() - self.started_at_monotonic, 1),
        }

    def build_telemetry_frame(self) -> dict[str, Any]:
        return {
            "type": "telemetry_snapshot",
            "pc_wall_ts": self.latest_state.pc_wall_ts,
            "system": self.build_system_status(),
            "robots": {
                rid: snap.model_dump()
                for rid, snap in self.latest_state.robots.items()
            },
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
    title="Swarm CPS Telemetry API",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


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
        "robots": {
            rid: snap.model_dump()
            for rid, snap in bridge.latest_state.robots.items()
        },
        "recent_events": list(bridge.recent_events),
    }


@app.websocket("/ws/telemetry")
async def ws_telemetry(websocket: WebSocket) -> None:
    await websocket.accept()
    bridge.ws_clients.add(websocket)
    try:
        # Send immediate initial state + recent event history
        await websocket.send_text(
            json.dumps(
                {
                    "type": "init",
                    "snapshot": bridge.build_telemetry_frame(),
                    "recent_events": list(bridge.recent_events),
                }
            )
        )
        # Keep connection open; ignore any client keepalive pings
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        bridge.ws_clients.discard(websocket)


def main() -> None:
    configure_asyncio_event_loop()
    config = uvicorn.Config(
        app,
        host=APP_SERVICE_HOST,
        port=APP_SERVICE_PORT,
        log_level="info",
    )
    server = uvicorn.Server(config)

    if sys.platform == "win32":
        asyncio.run(server.serve(), loop_factory=asyncio.SelectorEventLoop)
    else:
        asyncio.run(server.serve())


if __name__ == "__main__":
    main()
