"""ZeroMQ IPC endpoints, topic constants, and wire serialization helpers."""

from __future__ import annotations

import asyncio
import os
import sys
from typing import TypeVar

from pydantic import BaseModel


def configure_asyncio_event_loop() -> None:
    """Use SelectorEventLoop on Windows so pyzmq's zmq.asyncio works without tornado."""
    if sys.platform == "win32":
        asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())

# ZeroMQ endpoints (local TCP for cross-platform Windows/Linux/macOS support)
GATEWAY_PUB_ENDPOINT: str = os.getenv("SWARM_GATEWAY_PUB", "tcp://127.0.0.1:5555")
BRAIN_PUB_ENDPOINT: str = os.getenv("SWARM_BRAIN_PUB", "tcp://127.0.0.1:5556")
GATEWAY_REP_ENDPOINT: str = os.getenv("SWARM_GATEWAY_REP", "tcp://127.0.0.1:5557")
BRAIN_REP_ENDPOINT: str = os.getenv("SWARM_BRAIN_REP", "tcp://127.0.0.1:5558")

# Pub/Sub topics
TOPIC_GATEWAY_TELEMETRY: str = "gateway.telemetry"
TOPIC_GATEWAY_FLEET_EVENTS: str = "gateway.fleet_events"
TOPIC_BRAIN_STATE: str = "brain.state"

# Network discovery & gateway WebSocket settings
UDP_BEACON_PORT: int = int(os.getenv("SWARM_UDP_BEACON_PORT", "4210"))
UDP_BEACON_INTERVAL_S: float = float(os.getenv("SWARM_UDP_BEACON_INTERVAL_S", "1.5"))
WS_GATEWAY_HOST: str = os.getenv("SWARM_WS_GATEWAY_HOST", "0.0.0.0")
WS_GATEWAY_PORT: int = int(os.getenv("SWARM_WS_GATEWAY_PORT", "8765"))
APP_SERVICE_HOST: str = os.getenv("SWARM_APP_HOST", "0.0.0.0")
APP_SERVICE_PORT: int = int(os.getenv("SWARM_APP_PORT", "8000"))

TModel = TypeVar("TModel", bound=BaseModel)


def encode_zmq_message(topic: str, model: BaseModel) -> list[bytes]:
    """Serialize a Pydantic message into a two-frame [topic, json] ZMQ message."""
    return [topic.encode("utf-8"), model.model_dump_json().encode("utf-8")]


def decode_zmq_message(frames: list[bytes], model_cls: type[TModel]) -> tuple[str, TModel]:
    """Deserialize a two-frame [topic, json] ZMQ message into (topic, model)."""
    if len(frames) != 2:
        raise ValueError(f"Expected 2 ZMQ frames, got {len(frames)}")
    topic = frames[0].decode("utf-8")
    model = model_cls.model_validate_json(frames[1])
    return topic, model
