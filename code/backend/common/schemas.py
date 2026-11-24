"""Versioned Pydantic schemas shared across all Swarm CPS services."""

from __future__ import annotations

from enum import Enum
from typing import Any, Literal, Optional

from pydantic import BaseModel, Field

SCHEMA_VERSION = 1


class RobotStatus(str, Enum):
    ONLINE = "ONLINE"
    STALE = "STALE"
    DISCONNECTED = "DISCONNECTED"


class FleetEventType(str, Enum):
    REGISTERED = "REGISTERED"
    RECONNECTED = "RECONNECTED"
    ONLINE = "ONLINE"
    STALE = "STALE"
    DISCONNECTED = "DISCONNECTED"


# ---------------------------------------------------------------------------
# Robot <-> Hardware Gateway WebSocket Protocol Schemas
# ---------------------------------------------------------------------------


class RobotRegisterRequest(BaseModel):
    type: Literal["register"] = "register"
    mac: str = Field(..., min_length=1, description="Unique hardware MAC address")


class RobotRegisterAck(BaseModel):
    type: Literal["registered"] = "registered"
    assigned_id: str
    heartbeat_interval_ms: int = 100
    watchdog_timeout_ms: int = 300


class AccelReading(BaseModel):
    ax: float
    ay: float
    az: float


class GyroReading(BaseModel):
    gx: float
    gy: float
    gz: float


class ImuReading(BaseModel):
    accel: AccelReading
    gyro: GyroReading


class EncoderReading(BaseModel):
    left_ticks: int
    right_ticks: int
    left_rpm: Optional[float] = None
    right_rpm: Optional[float] = None


class UwbRangeReading(BaseModel):
    target_id: str
    distance_m: float = Field(..., ge=0.0)


class SensorPayload(BaseModel):
    seq: int = Field(..., ge=0)
    imu: ImuReading
    encoders: EncoderReading
    uwb_ranges: list[UwbRangeReading] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# ZeroMQ PUB/SUB IPC Schemas
# ---------------------------------------------------------------------------


class GatewayTelemetryMessage(BaseModel):
    schema_version: int = SCHEMA_VERSION
    topic: Literal["gateway.telemetry"] = "gateway.telemetry"
    pc_monotonic_s: float
    pc_wall_ts: float
    assigned_id: str
    mac: str
    seq: int
    packet_rate_hz: float
    payload: SensorPayload


class GatewayFleetEventMessage(BaseModel):
    schema_version: int = SCHEMA_VERSION
    topic: Literal["gateway.fleet_events"] = "gateway.fleet_events"
    pc_monotonic_s: float
    pc_wall_ts: float
    event_type: FleetEventType
    assigned_id: str
    mac: str
    status: RobotStatus
    message: str
    last_seen_age_ms: Optional[float] = None


class RobotSnapshot(BaseModel):
    assigned_id: str
    mac: str
    status: RobotStatus
    last_seen_monotonic_s: float
    last_seen_wall_ts: float
    last_seen_age_ms: float
    packet_rate_hz: float
    seq: int = 0
    imu: Optional[ImuReading] = None
    encoders: Optional[EncoderReading] = None
    uwb_ranges: list[UwbRangeReading] = Field(default_factory=list)


class BrainStateMessage(BaseModel):
    schema_version: int = SCHEMA_VERSION
    topic: Literal["brain.state"] = "brain.state"
    pc_monotonic_s: float
    pc_wall_ts: float
    robots: dict[str, RobotSnapshot] = Field(default_factory=dict)
    online_count: int = 0
    stale_count: int = 0
    disconnected_count: int = 0


# ---------------------------------------------------------------------------
# ZeroMQ REQ/REP Control & Admin Schemas
# ---------------------------------------------------------------------------


class AdminRequest(BaseModel):
    schema_version: int = SCHEMA_VERSION
    command: str
    payload: dict[str, Any] = Field(default_factory=dict)


class AdminResponse(BaseModel):
    schema_version: int = SCHEMA_VERSION
    ok: bool
    service: str
    status: str = "ok"
    data: dict[str, Any] = Field(default_factory=dict)
    error: Optional[str] = None
