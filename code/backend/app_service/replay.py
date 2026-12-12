"""Deterministic offline replay controller publishing historical ClickHouse telemetry onto NATS."""

from __future__ import annotations

import asyncio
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


class ReplayController:
    def __init__(self, store: ClickHouseStore) -> None:
        self.store = store
        self.active: bool = False
        self.session_id: str = ""
        self.speed: float = 1.0
        self.progress_pct: float = 0.0
        self._task: asyncio.Task[Any] | None = None
        self._stop_event = asyncio.Event()
        self._nc: NATSClient | None = None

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

    async def start(self, nc: NATSClient, session_id: str, speed: float = 1.0) -> dict[str, Any]:
        if self.active:
            await self.stop()

        rows = await self.store.fetch_session_telemetry(session_id)
        if not rows:
            raise ValueError(f"No recorded telemetry found for session '{session_id}'")

        self._nc = nc
        self.speed = max(0.1, min(10.0, float(speed)))
        self.session_id = session_id
        self.progress_pct = 0.0
        self._stop_event.clear()
        self.active = True

        await self._set_brain_mode(nc, "replay", session_id=session_id)
        self._task = asyncio.create_task(
            self._replay_loop(nc, session_id, rows, self.speed),
            name=f"replay-{session_id}",
        )
        logger.info(
            "Started deterministic replay of %s (%d packets @ %.2fx)",
            session_id,
            len(rows),
            self.speed,
        )
        return {
            "status": "replaying",
            "session_id": session_id,
            "packet_count": len(rows),
            "speed": self.speed,
        }

    async def stop(self) -> dict[str, Any]:
        self._stop_event.set()
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

        was_session = self.session_id
        self.active = False
        self.session_id = ""
        self.progress_pct = 0.0
        if self._nc is not None:
            await self._set_brain_mode(self._nc, "live")
        logger.info("Stopped replay (session=%s), returned to LIVE mode", was_session)
        return {"status": "stopped", "previous_session_id": was_session}

    async def _replay_loop(
        self,
        nc: NATSClient,
        session_id: str,
        rows: list[dict[str, Any]],
        speed: float,
    ) -> None:
        total = len(rows)
        prev_ts: float | None = None

        try:
            for idx, row in enumerate(rows):
                if self._stop_event.is_set():
                    break

                cur_ts = float(row["ts"])
                if prev_ts is not None:
                    delta_s = max(0.0, cur_ts - prev_ts) / speed
                    # Cap extreme gaps so replay never stalls indefinitely
                    sleep_s = min(delta_s, 0.5)
                    if sleep_s > 0.001:
                        try:
                            await asyncio.wait_for(
                                self._stop_event.wait(), timeout=sleep_s
                            )
                            break
                        except asyncio.TimeoutError:
                            pass
                prev_ts = cur_ts

                uwb_list = [
                    swarm_pb2.UwbRange(target_id=t, distance_m=d)
                    for t, d in zip(row["uwb_targets"], row["uwb_distances"])
                ]
                env = swarm_pb2.TelemetryEnvelope(
                    session_id=session_id,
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
                subject = f"{SUBJECT_REPLAY_PREFIX}.{row['assigned_id']}"
                await nc.publish(subject, env.SerializeToString())
                self.progress_pct = round(((idx + 1) / total) * 100.0, 1)
        except asyncio.CancelledError:
            raise
        finally:
            self.active = False
            self.session_id = ""
            self.progress_pct = 0.0
            await self._set_brain_mode(nc, "live")
            logger.info("Replay finished for session %s; returned to LIVE mode", session_id)
