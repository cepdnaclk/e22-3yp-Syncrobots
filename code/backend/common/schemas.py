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
# NATS Request/Reply Control & Admin Schemas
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
