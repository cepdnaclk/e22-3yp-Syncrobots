"""Deterministic interactive replay controller publishing historical ClickHouse telemetry onto NATS.

Supports play, pause, resume, dynamic speed (0.25x - 4.0x), and instant millisecond seeking
without polluting LIVE fleet state.
"""

from __future__ import annotations

import asyncio
import bisect
import logging
import time
from typing import Any

from nats.aio.client import Client as NATSClient

from backend.app_service.clickhouse_store import ClickHouseStore
from backend.common.nats_bus import (
    SUBJECT_BRAIN_ADMIN,
    SUBJECT_REPLAY_PREFIX,
)
from backend.common.proto_gen import swarm_pb2
from backend.common.schemas import AdminRequest

logger = logging.getLogger("replay_controller")

SESSION_SPEED_MIN = 0.25
SESSION_SPEED_MAX = 4.0


class ReplayController:
    def __init__(self, store: ClickHouseStore) -> None:
        self.store = store
        self.active: bool = False
        self.paused: bool = False
        self.session_id: str = ""
        self.session_name: str = ""
        self.speed: float = 1.0
        self.progress_pct: float = 0.0
        self.current_offset_ms: int = 0
        self.duration_ms: int = 0

        self._rows: list[dict[str, Any]] = []
        self._offsets_ms: list[int] = []
        self._cursor: int = 0
        self._task: asyncio.Task[Any] | None = None
        self._stop_event = asyncio.Event()
        self._pause_event = asyncio.Event()
        self._pause_event.set()  # set = running, clear = paused
        self._seek_event = asyncio.Event()
        self._nc: NATSClient | None = None

    def get_state(self) -> dict[str, Any]:
        return {
            "active": self.active,
            "paused": self.paused,
            "session_id": self.session_id,
            "session_name": self.session_name,
            "speed": self.speed,
            "current_offset_ms": self.current_offset_ms,
            "duration_ms": self.duration_ms,
            "progress_pct": self.progress_pct,
            "packet_count": len(self._rows),
        }

    async def _set_brain_mode(self, nc: NATSClient, mode: str, session_id: str = "") -> None:
        req = AdminRequest(
            command="set_mode",
            payload={"mode": mode, "session_id": session_id},
        )
        try:
            await nc.request(
                SUBJECT_BRAIN_ADMIN,
                req.model_dump_json().encode("utf-8"),
                timeout=1.5,
            )
        except Exception as exc:
            logger.warning("Failed to switch swarm_brain to mode=%s: %s", mode, exc)

    def _build_envelope(self, row: dict[str, Any], speed: float) -> swarm_pb2.TelemetryEnvelope:
        uwb_list = [
            swarm_pb2.UwbRange(target_id=t, distance_m=d)
            for t, d in zip(row["uwb_targets"], row["uwb_distances"])
        ]
        return swarm_pb2.TelemetryEnvelope(
            session_id=self.session_id,
            assigned_id=row["assigned_id"],
            mac=row["mac"],
            seq=row["seq"],
            packet_rate_hz=20.0 * speed,
            imu=swarm_pb2.ImuData(
                ax=row["ax"],
                ay=row["ay"],
                az=row["az"],
                gx=row["gx"],
                gy=row["gy"],
                gz=row["gz"],
            ),
            encoders=swarm_pb2.EncoderData(
                left_ticks=row["left_ticks"],
                right_ticks=row["right_ticks"],
                left_rpm=row["left_rpm"],
                right_rpm=row["right_rpm"],
                has_rpm=True,
            ),
            uwb_ranges=uwb_list,
            timestamps=swarm_pb2.PipelineTimestamps(
                t_gateway_ns=time.time_ns(),
                t_brain_ns=0,
                t_app_ns=0,
            ),
            is_replay=True,
        )

    async def _publish_row(self, nc: NATSClient, row: dict[str, Any]) -> None:
        env = self._build_envelope(row, self.speed)
        subject = f"{SUBJECT_REPLAY_PREFIX}.{row['assigned_id']}"
        await nc.publish(subject, env.SerializeToString())

    async def _publish_snapshot_at_cursor(self, nc: NATSClient, cursor: int) -> None:
        """Publish the latest telemetry packet for each robot at or before `cursor`."""
        if not self._rows:
            return
        upper = min(len(self._rows) - 1, max(0, cursor))
        latest_by_robot: dict[str, dict[str, Any]] = {}
        for i in range(upper + 1):
            r = self._rows[i]
            latest_by_robot[r["assigned_id"]] = r
        for r in latest_by_robot.values():
            await self._publish_row(nc, r)

    async def start(
        self,
        nc: NATSClient,
        session_id: str,
        speed: float = 1.0,
        offset_ms: int = 0,
    ) -> dict[str, Any]:
        if self.active:
            await self.stop()

        rows = await self.store.fetch_session_telemetry(session_id)
        if not rows:
            raise ValueError(f"No recorded telemetry found for session '{session_id}'")

        # Look up friendly session name
        sess_name = session_id
        try:
            meta = await self.store.get_session_metadata(session_id)
            if meta:
                sess_name = meta.get("name") or session_id
        except Exception:
            pass

        base_ts = float(rows[0]["ts"])
        offsets_ms = [max(0, int(round((float(r["ts"]) - base_ts) * 1000.0))) for r in rows]
        duration_ms = offsets_ms[-1] if offsets_ms else 0

        self._nc = nc
        self._rows = rows
        self._offsets_ms = offsets_ms
        self.duration_ms = duration_ms
        self.speed = max(SESSION_SPEED_MIN, min(SESSION_SPEED_MAX, float(speed)))
        self.session_id = session_id
        self.session_name = sess_name
        self.paused = False
        self._stop_event.clear()
        self._seek_event.clear()
        self._pause_event.set()

        clamped_offset = max(0, min(duration_ms, int(offset_ms)))
        self._cursor = bisect.bisect_left(offsets_ms, clamped_offset)
        if self._cursor >= len(rows):
            self._cursor = max(0, len(rows) - 1)
        self.current_offset_ms = offsets_ms[self._cursor] if offsets_ms else 0
        self.progress_pct = (
            round((self.current_offset_ms / duration_ms) * 100.0, 1)
            if duration_ms > 0
            else 0.0
        )
        self.active = True

        await self._set_brain_mode(nc, "replay", session_id=session_id)
        if self._cursor > 0:
            await self._publish_snapshot_at_cursor(nc, self._cursor)

        self._task = asyncio.create_task(
            self._replay_loop(nc),
            name=f"replay-{session_id}",
        )
        logger.info(
            "Started replay of %s (%d packets, duration=%dms, offset=%dms @ %.2fx)",
            session_id,
            len(rows),
            duration_ms,
            self.current_offset_ms,
            self.speed,
        )
        return {"status": "replaying", **self.get_state()}

    async def pause(self) -> dict[str, Any]:
        if not self.active:
            raise ValueError("No active replay session")
        self.paused = True
        self._pause_event.clear()
        return {"status": "paused", **self.get_state()}

    async def resume(self) -> dict[str, Any]:
        if not self.active:
            raise ValueError("No active replay session")
        self.paused = False
        self._pause_event.set()
        return {"status": "replaying", **self.get_state()}

    async def set_speed(self, speed: float) -> dict[str, Any]:
        if not self.active:
            raise ValueError("No active replay session")
        self.speed = max(SESSION_SPEED_MIN, min(SESSION_SPEED_MAX, float(speed)))
        return {"status": "paused" if self.paused else "replaying", **self.get_state()}

    async def seek(self, offset_ms: int) -> dict[str, Any]:
        if not self.active or not self._rows or self._nc is None:
            raise ValueError("No active replay session")

        clamped = max(0, min(self.duration_ms, int(offset_ms)))
        idx = bisect.bisect_left(self._offsets_ms, clamped)
        if idx >= len(self._rows):
            idx = len(self._rows) - 1

        self._cursor = idx
        self.current_offset_ms = self._offsets_ms[idx]
        self.progress_pct = (
            round((self.current_offset_ms / self.duration_ms) * 100.0, 1)
            if self.duration_ms > 0
            else 100.0
        )
        self._seek_event.set()
        await self._publish_snapshot_at_cursor(self._nc, idx)
        return {"status": "paused" if self.paused else "replaying", **self.get_state()}

    async def stop(self) -> dict[str, Any]:
        self._stop_event.set()
        self._pause_event.set()
        self._seek_event.set()
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

        was_session = self.session_id
        self.active = False
        self.paused = False
        self.session_id = ""
        self.session_name = ""
        self.progress_pct = 0.0
        self.current_offset_ms = 0
        self.duration_ms = 0
        self._rows = []
        self._offsets_ms = []
        self._cursor = 0
        if self._nc is not None:
            await self._set_brain_mode(self._nc, "live")
        logger.info("Stopped replay (session=%s), returned to LIVE mode", was_session)
        return {"status": "stopped", "previous_session_id": was_session}

    async def _replay_loop(self, nc: NATSClient) -> None:
        total = len(self._rows)
        try:
            while not self._stop_event.is_set():
                # Wait cleanly while paused
                if not self._pause_event.is_set():
                    await self._pause_event.wait()
                    if self._stop_event.is_set():
                        break

                if self._cursor >= total:
                    # Reached end of session: pause at end so user can still scrub backward
                    self.paused = True
                    self.progress_pct = 100.0
                    self.current_offset_ms = self.duration_ms
                    self._pause_event.clear()
                    continue

                idx = self._cursor
                row = self._rows[idx]
                cur_off = self._offsets_ms[idx]
                self.current_offset_ms = cur_off
                self.progress_pct = (
                    round((cur_off / self.duration_ms) * 100.0, 1)
                    if self.duration_ms > 0
                    else round(((idx + 1) / total) * 100.0, 1)
                )

                await self._publish_row(nc, row)
                self._cursor = idx + 1

                if self._cursor < total:
                    next_off = self._offsets_ms[self._cursor]
                    delta_s = max(0.0, (next_off - cur_off) / 1000.0) / max(0.25, self.speed)
                    sleep_s = min(delta_s, 0.4)
                    if sleep_s > 0.001:
                        self._seek_event.clear()
                        stop_wait = asyncio.create_task(self._stop_event.wait())
                        seek_wait = asyncio.create_task(self._seek_event.wait())
                        try:
                            await asyncio.wait(
                                {stop_wait, seek_wait},
                                timeout=sleep_s,
                                return_when=asyncio.FIRST_COMPLETED,
                            )
                        finally:
                            stop_wait.cancel()
                            seek_wait.cancel()
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.exception("Replay loop error: %s", exc)
