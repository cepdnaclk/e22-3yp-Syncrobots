"""NATS JetStream connection, stream provisioning, and subject constants."""

from __future__ import annotations

import logging
import os

import nats
from nats.aio.client import Client as NATSClient
from nats.js import JetStreamContext
from nats.js.api import RetentionPolicy, StorageType, StreamConfig
from nats.js.errors import BadRequestError, NotFoundError

logger = logging.getLogger("nats_bus")

NATS_URL: str = os.getenv("SWARM_NATS_URL", "nats://127.0.0.1:4222")

# JetStream Stream
STREAM_NAME: str = "SWARM_TELEMETRY"
STREAM_SUBJECTS: list[str] = [
    "swarm.telemetry.>",
    "swarm.events.>",
    "swarm.brain.state",
    "swarm.replay.telemetry.>",
]

# Core & JetStream Subjects
SUBJECT_TELEMETRY_PREFIX: str = "swarm.telemetry"
SUBJECT_TELEMETRY_WILDCARD: str = "swarm.telemetry.>"
SUBJECT_REPLAY_PREFIX: str = "swarm.replay.telemetry"
SUBJECT_REPLAY_WILDCARD: str = "swarm.replay.telemetry.>"
SUBJECT_EVENTS_PREFIX: str = "swarm.events"
SUBJECT_EVENTS_WILDCARD: str = "swarm.events.>"
SUBJECT_BRAIN_STATE: str = "swarm.brain.state"

# Request-Reply Admin & Control Subjects
SUBJECT_GATEWAY_ADMIN: str = "swarm.admin.gateway"
SUBJECT_BRAIN_ADMIN: str = "swarm.admin.brain"

# Network / Service Ports
UDP_BEACON_PORT: int = int(os.getenv("SWARM_UDP_BEACON_PORT", "4210"))
UDP_BEACON_INTERVAL_S: float = float(os.getenv("SWARM_UDP_BEACON_INTERVAL_S", "1.5"))
WS_GATEWAY_HOST: str = os.getenv("SWARM_WS_GATEWAY_HOST", "0.0.0.0")
WS_GATEWAY_PORT: int = int(os.getenv("SWARM_WS_GATEWAY_PORT", "8765"))
APP_SERVICE_HOST: str = os.getenv("SWARM_APP_HOST", "0.0.0.0")
APP_SERVICE_PORT: int = int(os.getenv("SWARM_APP_PORT", "8000"))

# Prometheus Metrics Ports
GATEWAY_METRICS_PORT: int = int(os.getenv("SWARM_GATEWAY_METRICS_PORT", "9101"))
BRAIN_METRICS_PORT: int = int(os.getenv("SWARM_BRAIN_METRICS_PORT", "9102"))

# ClickHouse Connection Defaults
CLICKHOUSE_HOST: str = os.getenv("SWARM_CLICKHOUSE_HOST", "127.0.0.1")
CLICKHOUSE_PORT: int = int(os.getenv("SWARM_CLICKHOUSE_PORT", "8123"))
CLICKHOUSE_USER: str = os.getenv("SWARM_CLICKHOUSE_USER", "default")
CLICKHOUSE_PASSWORD: str = os.getenv("SWARM_CLICKHOUSE_PASSWORD", "")
CLICKHOUSE_DATABASE: str = os.getenv("SWARM_CLICKHOUSE_DB", "swarm_cps")


async def connect_nats(name: str, url: str = NATS_URL) -> tuple[NATSClient, JetStreamContext]:
    """Connect to NATS Server and ensure the SWARM_TELEMETRY JetStream stream exists."""
    nc = await nats.connect(
        servers=[url],
        name=name,
        reconnect_time_wait=1.0,
        max_reconnect_attempts=-1,
    )
    js = nc.jetstream()
    await ensure_jetstream_stream(js)
    return nc, js


async def ensure_jetstream_stream(js: JetStreamContext) -> None:
    """Idempotently create or update the SWARM_TELEMETRY JetStream stream."""
    cfg = StreamConfig(
        name=STREAM_NAME,
        subjects=STREAM_SUBJECTS,
        retention=RetentionPolicy.LIMITS,
        storage=StorageType.FILE,
        max_age=24 * 3600,  # 24h retention for local dev
        max_bytes=512 * 1024 * 1024,  # 512 MiB cap
    )
    try:
        info = await js.stream_info(STREAM_NAME)
        existing_subjects = set(info.config.subjects or [])
        if not set(STREAM_SUBJECTS).issubset(existing_subjects):
            await js.update_stream(cfg)
            logger.info("Updated JetStream stream %s subjects", STREAM_NAME)
    except NotFoundError:
        try:
            await js.add_stream(cfg)
            logger.info("Created JetStream stream %s", STREAM_NAME)
        except BadRequestError as exc:
            # Another service may have created the stream concurrently
            logger.debug("Stream %s creation race ignored: %s", STREAM_NAME, exc)
