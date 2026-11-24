"""Dynamic ID allocator and active fleet registry for Hardware Gateway."""

from __future__ import annotations

import time
from collections import deque
from dataclasses import dataclass, field
from typing import Any, Optional

from backend.common.schemas import RobotStatus


@dataclass
class RobotRecord:
    assigned_id: str
    mac: str
    status: RobotStatus = RobotStatus.ONLINE
    last_seen_monotonic: float = field(default_factory=time.monotonic)
    last_seen_wall: float = field(default_factory=time.time)
    last_seq: int = 0
    websocket: Any = None
    packet_timestamps: deque[float] = field(default_factory=lambda: deque(maxlen=120))

    def record_packet(self, now_mono: float, now_wall: float, seq: int) -> float:
        self.last_seen_monotonic = now_mono
        self.last_seen_wall = now_wall
        self.last_seq = seq
        self.packet_timestamps.append(now_mono)
        return self.compute_packet_rate_hz(now_mono)

    def compute_packet_rate_hz(self, now_mono: Optional[float] = None) -> float:
        now = now_mono if now_mono is not None else time.monotonic()
        cutoff = now - 1.0
        while self.packet_timestamps and self.packet_timestamps[0] < cutoff:
            self.packet_timestamps.popleft()
        return round(float(len(self.packet_timestamps)), 1)


class FleetRegistry:
    """Assigns sequential ROBOT_XX IDs per MAC and tracks active link health."""

    def __init__(self) -> None:
        self._mac_to_id: dict[str, str] = {}
        self._records: dict[str, RobotRecord] = {}
        self._next_id_number: int = 1

    def register(self, mac: str, websocket: Any) -> tuple[RobotRecord, bool]:
        """Register or reconnect a robot by MAC. Returns (record, is_reconnection)."""
        normalized_mac = mac.strip().upper()
        now_mono = time.monotonic()
        now_wall = time.time()

        if normalized_mac in self._mac_to_id:
            assigned_id = self._mac_to_id[normalized_mac]
            record = self._records[assigned_id]
            record.websocket = websocket
            record.status = RobotStatus.ONLINE
            record.last_seen_monotonic = now_mono
            record.last_seen_wall = now_wall
            record.packet_timestamps.clear()
            return record, True

        assigned_id = f"ROBOT_{self._next_id_number:02d}"
        self._next_id_number += 1
        self._mac_to_id[normalized_mac] = assigned_id
        record = RobotRecord(
            assigned_id=assigned_id,
            mac=normalized_mac,
            status=RobotStatus.ONLINE,
            last_seen_monotonic=now_mono,
            last_seen_wall=now_wall,
            websocket=websocket,
        )
        self._records[assigned_id] = record
        return record, False

    def get(self, assigned_id: str) -> Optional[RobotRecord]:
        return self._records.get(assigned_id)

    def all_records(self) -> list[RobotRecord]:
        return list(self._records.values())

    def counts(self) -> dict[str, int]:
        online = sum(1 for r in self._records.values() if r.status == RobotStatus.ONLINE)
        stale = sum(1 for r in self._records.values() if r.status == RobotStatus.STALE)
        disconnected = sum(1 for r in self._records.values() if r.status == RobotStatus.DISCONNECTED)
        return {
            "total": len(self._records),
            "online": online,
            "stale": stale,
            "disconnected": disconnected,
        }
