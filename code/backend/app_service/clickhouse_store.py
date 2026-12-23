"""Non-blocking ClickHouse batch writer and real-time analytics service."""

from __future__ import annotations

import asyncio
import json
import logging
import time
import uuid
from collections import deque
from datetime import datetime, timedelta, timezone
from typing import Any

import clickhouse_connect
from clickhouse_connect.driver.client import Client as CHClient
from prometheus_client import Counter, Gauge

from backend.common.nats_bus import (
    CLICKHOUSE_DATABASE,
    CLICKHOUSE_HOST,
    CLICKHOUSE_PASSWORD,
    CLICKHOUSE_PORT,
    CLICKHOUSE_USER,
)

logger = logging.getLogger("clickhouse_store")

CLICKHOUSE_ROWS_WRITTEN = Counter(
    "swarm_clickhouse_rows_written_total",
    "Total telemetry rows batch-inserted into ClickHouse",
)
RECORDING_ACTIVE_GAUGE = Gauge(
    "swarm_recording_active",
    "1 if a ClickHouse telemetry recording session is currently active, else 0",
)

BATCH_FLUSH_INTERVAL_S = 1.0
BATCH_MAX_ROWS = 500

TELEMETRY_COLUMNS = [
    "session_id",
    "ts",
    "assigned_id",
    "mac",
    "seq",
    "ax",
    "ay",
    "az",
    "gx",
    "gy",
    "gz",
    "left_ticks",
    "right_ticks",
    "left_rpm",
    "right_rpm",
    "uwb_targets",
    "uwb_distances",
    "gateway_to_brain_ms",
    "brain_to_app_ms",
    "e2e_latency_ms",
]

SYSTEM_EVENT_COLUMNS = [
    "event_id",
    "ts",
    "component",
    "robot_id",
    "severity",
    "category",
    "event_type",
    "message",
    "details",
]

SESSION_COLUMNS = [
    "session_id",
    "name",
    "started_at",
    "ended_at",
    "status",
    "notes",
    "swarm_size",
    "environment",
    "wifi_channel",
    "firmware_version",
    "software_version",
    "tags",
    "updated_at",
]

DDL_STATEMENTS = [
    f"CREATE DATABASE IF NOT EXISTS {CLICKHOUSE_DATABASE}",
    f"""
    CREATE TABLE IF NOT EXISTS {CLICKHOUSE_DATABASE}.sessions (
        session_id       String,
        name             String,
        started_at       DateTime64(3, 'UTC'),
        ended_at         Nullable(DateTime64(3, 'UTC')),
        status           LowCardinality(String),
        notes            String DEFAULT '',
        swarm_size       UInt16 DEFAULT 0,
        environment      String DEFAULT '',
        wifi_channel     String DEFAULT '',
        firmware_version String DEFAULT '',
        software_version String DEFAULT '',
        tags             Array(String) DEFAULT [],
        updated_at       DateTime64(3, 'UTC') DEFAULT now64(3)
    ) ENGINE = ReplacingMergeTree(updated_at) ORDER BY (session_id)
    """,
    f"ALTER TABLE {CLICKHOUSE_DATABASE}.sessions ADD COLUMN IF NOT EXISTS swarm_size UInt16 DEFAULT 0",
    f"ALTER TABLE {CLICKHOUSE_DATABASE}.sessions ADD COLUMN IF NOT EXISTS environment String DEFAULT ''",
    f"ALTER TABLE {CLICKHOUSE_DATABASE}.sessions ADD COLUMN IF NOT EXISTS wifi_channel String DEFAULT ''",
    f"ALTER TABLE {CLICKHOUSE_DATABASE}.sessions ADD COLUMN IF NOT EXISTS firmware_version String DEFAULT ''",
    f"ALTER TABLE {CLICKHOUSE_DATABASE}.sessions ADD COLUMN IF NOT EXISTS software_version String DEFAULT ''",
    f"ALTER TABLE {CLICKHOUSE_DATABASE}.sessions ADD COLUMN IF NOT EXISTS tags Array(String) DEFAULT []",
    f"""
    CREATE TABLE IF NOT EXISTS {CLICKHOUSE_DATABASE}.telemetry_raw (
        session_id          String,
        ts                  DateTime64(6, 'UTC'),
        assigned_id         LowCardinality(String),
        mac                 String,
        seq                 UInt64,
        ax                  Float32,
        ay                  Float32,
        az                  Float32,
        gx                  Float32,
        gy                  Float32,
        gz                  Float32,
        left_ticks          Int64,
        right_ticks         Int64,
        left_rpm            Float32,
        right_rpm           Float32,
        uwb_targets         Array(String),
        uwb_distances       Array(Float32),
        gateway_to_brain_ms Float32,
        brain_to_app_ms     Float32,
        e2e_latency_ms      Float32
    ) ENGINE = MergeTree ORDER BY (session_id, assigned_id, ts)
    """,
    f"""
    CREATE TABLE IF NOT EXISTS {CLICKHOUSE_DATABASE}.telemetry_1s_agg (
        session_id         String,
        assigned_id        LowCardinality(String),
        bucket_sec         DateTime('UTC'),
        packet_count       AggregateFunction(count, UInt64),
        avg_e2e_latency_ms AggregateFunction(avg, Float32),
        p95_e2e_latency_ms AggregateFunction(quantile(0.95), Float32),
        p99_e2e_latency_ms AggregateFunction(quantile(0.99), Float32),
        accel_ax_std       AggregateFunction(stddevPop, Float32),
        accel_ay_std       AggregateFunction(stddevPop, Float32),
        accel_az_std       AggregateFunction(stddevPop, Float32),
        gyro_gz_std        AggregateFunction(stddevPop, Float32),
        min_uwb_distance_m AggregateFunction(min, Nullable(Float32)),
        avg_uwb_distance_m AggregateFunction(avg, Nullable(Float32))
    ) ENGINE = AggregatingMergeTree ORDER BY (session_id, assigned_id, bucket_sec)
    """,
    f"""
    CREATE MATERIALIZED VIEW IF NOT EXISTS {CLICKHOUSE_DATABASE}.telemetry_1s_mv
    TO {CLICKHOUSE_DATABASE}.telemetry_1s_agg AS
    SELECT
        session_id,
        assigned_id,
        toStartOfSecond(ts) AS bucket_sec,
        countState(seq) AS packet_count,
        avgState(e2e_latency_ms) AS avg_e2e_latency_ms,
        quantileState(0.95)(e2e_latency_ms) AS p95_e2e_latency_ms,
        quantileState(0.99)(e2e_latency_ms) AS p99_e2e_latency_ms,
        stddevPopState(ax) AS accel_ax_std,
        stddevPopState(ay) AS accel_ay_std,
        stddevPopState(az) AS accel_az_std,
        stddevPopState(gz) AS gyro_gz_std,
        minState(if(notEmpty(uwb_distances), toNullable(arrayMin(uwb_distances)), CAST(NULL, 'Nullable(Float32)'))) AS min_uwb_distance_m,
        avgState(if(notEmpty(uwb_distances), toNullable(toFloat32(arrayAvg(uwb_distances))), CAST(NULL, 'Nullable(Float32)'))) AS avg_uwb_distance_m
    FROM {CLICKHOUSE_DATABASE}.telemetry_raw
    GROUP BY session_id, assigned_id, bucket_sec
    """,
    f"""
    CREATE TABLE IF NOT EXISTS {CLICKHOUSE_DATABASE}.system_events (
        event_id   String,
        ts         DateTime64(3, 'UTC'),
        component  LowCardinality(String),
        robot_id   LowCardinality(String),
        severity   LowCardinality(String),
        category   LowCardinality(String),
        event_type LowCardinality(String),
        message    String,
        details    String DEFAULT '{{}}'
    ) ENGINE = MergeTree ORDER BY (ts, component, severity)
    """,
]


def _make_client() -> CHClient:
    return clickhouse_connect.get_client(
        host=CLICKHOUSE_HOST,
        port=CLICKHOUSE_PORT,
        username=CLICKHOUSE_USER,
        password=CLICKHOUSE_PASSWORD,
        connect_timeout=3,
        send_receive_timeout=10,
    )


class ClickHouseStore:
    """Manages buffered batch writes, recording sessions, and analytics queries."""

    def __init__(self) -> None:
        self.connected: bool = False
        self.active_session_id: str | None = None
        self.active_session_name: str = ""
        self.active_session_started_at: datetime | None = None
        self.active_session_notes: str = ""
        self.active_session_meta: dict[str, Any] = {}

        self._buffer: list[list[Any]] = []
        self._buffer_lock = asyncio.Lock()
        self._event_buffer: list[list[Any]] = []
        self._event_lock = asyncio.Lock()
        self._recent_events_mem: deque[dict[str, Any]] = deque(maxlen=500)
        self._flush_task: asyncio.Task[Any] | None = None
        self._stop_event = asyncio.Event()

        # Ingestion observability metrics
        self.total_rows_written: int = 0
        self.failed_flushes: int = 0
        self.consecutive_flush_failures: int = 0
        self.last_flush_ts: float | None = None
        self.last_flush_ok: bool = True
        self.last_flush_error: str = ""

    def _init_schema_sync(self) -> bool:
        client = _make_client()
        try:
            for stmt in DDL_STATEMENTS:
                client.command(stmt)
            return True
        finally:
            client.close()

    async def start(self) -> None:
        self._stop_event.clear()
        try:
            self.connected = await asyncio.to_thread(self._init_schema_sync)
            logger.info(
                "Connected to ClickHouse (%s:%d/%s)",
                CLICKHOUSE_HOST,
                CLICKHOUSE_PORT,
                CLICKHOUSE_DATABASE,
            )
        except Exception as exc:
            self.connected = False
            logger.warning("ClickHouse unavailable at startup (%s); will retry on demand", exc)

        self._flush_task = asyncio.create_task(self._flush_loop(), name="ch-batch-flush")

    async def stop(self) -> None:
        self._stop_event.set()
        if self._flush_task is not None:
            self._flush_task.cancel()
            try:
                await self._flush_task
            except asyncio.CancelledError:
                pass
        if self.active_session_id is not None:
            try:
                await self.stop_session()
            except Exception as exc:
                logger.warning("Failed to close active ClickHouse session on shutdown: %s", exc)
        else:
            await self.flush_now()

    async def ping(self) -> bool:
        def _ping_sync() -> bool:
            client = _make_client()
            try:
                client.command("SELECT 1")
                return True
            finally:
                client.close()

        try:
            ok = await asyncio.to_thread(_ping_sync)
            self.connected = ok
            return ok
        except Exception:
            self.connected = False
            return False

    async def enqueue_telemetry(self, row: list[Any]) -> None:
        """Append a telemetry row to the batch buffer; triggers early flush at 500 rows."""
        should_flush = False
        async with self._buffer_lock:
            self._buffer.append(row)
            if len(self._buffer) >= BATCH_MAX_ROWS:
                should_flush = True
        if should_flush:
            await self.flush_now()

    async def flush_now(self) -> int:
        async with self._buffer_lock:
            if not self._buffer:
                return 0
            batch = self._buffer
            self._buffer = []

        def _insert_sync(rows: list[list[Any]]) -> int:
            client = _make_client()
            try:
                client.insert(
                    f"{CLICKHOUSE_DATABASE}.telemetry_raw",
                    rows,
                    column_names=TELEMETRY_COLUMNS,
                )
                return len(rows)
            finally:
                client.close()

        try:
            written = await asyncio.to_thread(_insert_sync, batch)
            self.connected = True
            self.total_rows_written += written
            self.last_flush_ts = time.time()
            self.last_flush_ok = True
            self.consecutive_flush_failures = 0
            self.last_flush_error = ""
            CLICKHOUSE_ROWS_WRITTEN.inc(written)
            return written
        except Exception as exc:
            self.connected = False
            self.failed_flushes += 1
            self.consecutive_flush_failures += 1
            self.last_flush_ok = False
            self.last_flush_error = str(exc)
            logger.warning("ClickHouse batch insert failed (%d rows dropped): %s", len(batch), exc)
            return 0

    async def enqueue_system_event(
        self,
        *,
        component: str,
        severity: str,
        category: str,
        event_type: str,
        message: str,
        robot_id: str = "",
        details: dict[str, Any] | None = None,
        ts: datetime | None = None,
    ) -> dict[str, Any]:
        """Record a structured system event into memory and async ClickHouse batch queue."""
        now_dt = ts or datetime.now(timezone.utc)
        event_id = uuid.uuid4().hex[:16]
        details_obj = details or {}
        details_json = json.dumps(details_obj, default=str)

        record = {
            "event_id": event_id,
            "ts": now_dt.isoformat(),
            "ts_epoch": now_dt.timestamp(),
            "component": component,
            "robot_id": robot_id,
            "severity": severity,
            "category": category,
            "event_type": event_type,
            "message": message,
            "details": details_obj,
        }
        self._recent_events_mem.append(record)

        row = [
            event_id,
            now_dt,
            component,
            robot_id,
            severity,
            category,
            event_type,
            message,
            details_json,
        ]
        async with self._event_lock:
            self._event_buffer.append(row)
        return record

    async def flush_events_now(self) -> int:
        async with self._event_lock:
            if not self._event_buffer:
                return 0
            batch = self._event_buffer
            self._event_buffer = []

        def _insert_events_sync(rows: list[list[Any]]) -> int:
            client = _make_client()
            try:
                client.insert(
                    f"{CLICKHOUSE_DATABASE}.system_events",
                    rows,
                    column_names=SYSTEM_EVENT_COLUMNS,
                )
                return len(rows)
            finally:
                client.close()

        try:
            written = await asyncio.to_thread(_insert_events_sync, batch)
            self.connected = True
            return written
        except Exception as exc:
            logger.debug("ClickHouse system_events flush skipped: %s", exc)
            return 0

    def get_ingestion_stats(self) -> dict[str, Any]:
        return {
            "connected": self.connected,
            "recording_active": self.active_session_id is not None,
            "active_session_id": self.active_session_id,
            "pending_telemetry_rows": len(self._buffer),
            "pending_event_rows": len(self._event_buffer),
            "total_rows_written": self.total_rows_written,
            "failed_flushes": self.failed_flushes,
            "consecutive_flush_failures": self.consecutive_flush_failures,
            "last_flush_ok": self.last_flush_ok,
            "last_flush_ts": self.last_flush_ts,
            "last_flush_error": self.last_flush_error,
        }

    async def query_system_events(
        self,
        *,
        time_range_s: int = 3600,
        robot_id: str | None = None,
        component: str | None = None,
        severity: str | None = None,
        category: str | None = None,
        limit: int = 100,
        offset: int = 0,
    ) -> dict[str, Any]:
        """Query chronological system_events from ClickHouse with in-memory fallback."""
        cutoff_dt = datetime.now(timezone.utc) - timedelta(seconds=max(60, time_range_s))

        if self.connected:
            def _query_sync() -> tuple[list[dict[str, Any]], int]:
                client = _make_client()
                try:
                    where = ["ts >= {cutoff:DateTime64(3, 'UTC')}"]
                    params: dict[str, Any] = {"cutoff": cutoff_dt}
                    if robot_id:
                        where.append("robot_id = {robot_id:String}")
                        params["robot_id"] = robot_id
                    if component:
                        where.append("component = {component:String}")
                        params["component"] = component
                    if severity:
                        where.append("severity = {severity:String}")
                        params["severity"] = severity
                    if category:
                        where.append("category = {category:String}")
                        params["category"] = category

                    where_sql = " AND ".join(where)
                    count_res = client.query(
                        f"SELECT count() FROM {CLICKHOUSE_DATABASE}.system_events WHERE {where_sql}",
                        parameters=params,
                    )
                    total = int(count_res.result_rows[0][0]) if count_res.result_rows else 0

                    params["lim"] = limit
                    params["off"] = offset
                    rows_res = client.query(
                        f"""
                        SELECT event_id, ts, component, robot_id, severity, category, event_type, message, details
                        FROM {CLICKHOUSE_DATABASE}.system_events
                        WHERE {where_sql}
                        ORDER BY ts DESC
                        LIMIT {{lim:UInt32}} OFFSET {{off:UInt32}}
                        """,
                        parameters=params,
                    )
                    items: list[dict[str, Any]] = []
                    for r in rows_res.result_rows:
                        try:
                            det = json.loads(r[8]) if r[8] else {}
                        except Exception:
                            det = {}
                        ts_val = r[1]
                        items.append(
                            {
                                "event_id": r[0],
                                "ts": ts_val.isoformat() if hasattr(ts_val, "isoformat") else str(ts_val),
                                "component": r[2],
                                "robot_id": r[3],
                                "severity": r[4],
                                "category": r[5],
                                "event_type": r[6],
                                "message": r[7],
                                "details": det,
                            }
                        )
                    return items, total
                finally:
                    client.close()

            try:
                items, total = await asyncio.to_thread(_query_sync)
                return {
                    "source": "clickhouse",
                    "total": total,
                    "limit": limit,
                    "offset": offset,
                    "events": items,
                }
            except Exception as exc:
                logger.debug("ClickHouse system_events query failed, using memory buffer: %s", exc)

        # Graceful fallback to in-memory ring buffer when ClickHouse is offline
        cutoff_epoch = cutoff_dt.timestamp()
        filtered = [
            ev
            for ev in reversed(self._recent_events_mem)
            if ev["ts_epoch"] >= cutoff_epoch
            and (not robot_id or ev["robot_id"] == robot_id)
            and (not component or ev["component"] == component)
            and (not severity or ev["severity"] == severity)
            and (not category or ev["category"] == category)
        ]
        page = filtered[offset : offset + limit]
        return {
            "source": "memory_fallback",
            "total": len(filtered),
            "limit": limit,
            "offset": offset,
            "events": [
                {k: v for k, v in ev.items() if k != "ts_epoch"} for ev in page
            ],
        }

    async def _flush_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                await asyncio.wait_for(
                    self._stop_event.wait(), timeout=BATCH_FLUSH_INTERVAL_S
                )
            except asyncio.TimeoutError:
                pass
            await self.flush_now()
            await self.flush_events_now()

    async def start_session(
        self,
        name: str | None = None,
        notes: str = "",
        swarm_size: int = 0,
        environment: str = "",
        wifi_channel: str = "",
        firmware_version: str = "",
        software_version: str = "",
        tags: list[str] | None = None,
    ) -> dict[str, Any]:
        if self.active_session_id is not None:
            await self.stop_session()

        now = datetime.now(timezone.utc)
        session_id = f"sess_{now.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
        session_name = (name or "").strip() or f"Run {now.strftime('%H:%M:%S')}"
        clean_tags = [t.strip() for t in (tags or []) if t and t.strip()]
        clean_swarm_size = max(0, int(swarm_size or 0))

        def _insert_session_sync() -> None:
            client = _make_client()
            try:
                client.insert(
                    f"{CLICKHOUSE_DATABASE}.sessions",
                    [
                        [
                            session_id,
                            session_name,
                            now,
                            None,
                            "RECORDING",
                            notes,
                            clean_swarm_size,
                            environment.strip(),
                            wifi_channel.strip(),
                            firmware_version.strip(),
                            software_version.strip(),
                            clean_tags,
                            now,
                        ]
                    ],
                    column_names=SESSION_COLUMNS,
                )
            finally:
                client.close()

        await asyncio.to_thread(_insert_session_sync)
        self.connected = True
        self.active_session_id = session_id
        self.active_session_name = session_name
        self.active_session_started_at = now
        self.active_session_notes = notes
        self.active_session_meta = {
            "swarm_size": clean_swarm_size,
            "environment": environment.strip(),
            "wifi_channel": wifi_channel.strip(),
            "firmware_version": firmware_version.strip(),
            "software_version": software_version.strip(),
            "tags": clean_tags,
        }
        RECORDING_ACTIVE_GAUGE.set(1)
        logger.info("Started recording session %s (%s)", session_id, session_name)
        return {
            "session_id": session_id,
            "name": session_name,
            "started_at": now.isoformat(),
            "status": "RECORDING",
            "notes": notes,
            **self.active_session_meta,
        }

    async def stop_session(self) -> dict[str, Any] | None:
        if self.active_session_id is None:
            return None

        session_id = self.active_session_id
        session_name = self.active_session_name
        started_at = self.active_session_started_at or datetime.now(timezone.utc)
        notes = self.active_session_notes
        meta = dict(self.active_session_meta)

        # Stop accepting new rows for this session, then flush remaining buffer
        self.active_session_id = None
        self.active_session_name = ""
        self.active_session_started_at = None
        self.active_session_notes = ""
        self.active_session_meta = {}
        RECORDING_ACTIVE_GAUGE.set(0)

        flushed = await self.flush_now()
        ended_at = datetime.now(timezone.utc)

        def _close_session_sync() -> None:
            client = _make_client()
            try:
                client.insert(
                    f"{CLICKHOUSE_DATABASE}.sessions",
                    [
                        [
                            session_id,
                            session_name,
                            started_at,
                            ended_at,
                            "COMPLETED",
                            notes,
                            int(meta.get("swarm_size", 0)),
                            str(meta.get("environment", "")),
                            str(meta.get("wifi_channel", "")),
                            str(meta.get("firmware_version", "")),
                            str(meta.get("software_version", "")),
                            list(meta.get("tags", [])),
                            ended_at,
                        ]
                    ],
                    column_names=SESSION_COLUMNS,
                )
            finally:
                client.close()

        await asyncio.to_thread(_close_session_sync)
        logger.info(
            "Stopped recording session %s (%s), flushed %d remaining rows",
            session_id,
            session_name,
            flushed,
        )
        return {
            "session_id": session_id,
            "name": session_name,
            "started_at": started_at.isoformat(),
            "ended_at": ended_at.isoformat(),
            "status": "COMPLETED",
            "flushed_rows": flushed,
            **meta,
        }

    async def get_session_metadata(self, session_id: str) -> dict[str, Any] | None:
        def _query_sync() -> dict[str, Any] | None:
            client = _make_client()
            try:
                res = client.query(
                    f"""
                    SELECT
                        session_id, name, started_at, ended_at, status, notes,
                        swarm_size, environment, wifi_channel, firmware_version,
                        software_version, tags
                    FROM {CLICKHOUSE_DATABASE}.sessions FINAL
                    WHERE session_id = %(sid)s
                    LIMIT 1
                    """,
                    parameters={"sid": session_id},
                )
                if not res.result_rows:
                    return None
                r = res.result_rows[0]
                return {
                    "session_id": r[0],
                    "name": r[1],
                    "started_at": r[2].isoformat() if r[2] else None,
                    "ended_at": r[3].isoformat() if r[3] else None,
                    "status": r[4],
                    "notes": r[5],
                    "swarm_size": int(r[6] or 0),
                    "environment": r[7] or "",
                    "wifi_channel": r[8] or "",
                    "firmware_version": r[9] or "",
                    "software_version": r[10] or "",
                    "tags": list(r[11] or []),
                }
            finally:
                client.close()

        return await asyncio.to_thread(_query_sync)

    async def update_session_metadata(
        self,
        session_id: str,
        *,
        name: str | None = None,
        notes: str | None = None,
        swarm_size: int | None = None,
        environment: str | None = None,
        wifi_channel: str | None = None,
        firmware_version: str | None = None,
        software_version: str | None = None,
        tags: list[str] | None = None,
    ) -> dict[str, Any]:
        def _update_sync() -> dict[str, Any]:
            client = _make_client()
            try:
                res = client.query(
                    f"""
                    SELECT
                        session_id, name, started_at, ended_at, status, notes,
                        swarm_size, environment, wifi_channel, firmware_version,
                        software_version, tags
                    FROM {CLICKHOUSE_DATABASE}.sessions FINAL
                    WHERE session_id = %(sid)s
                    LIMIT 1
                    """,
                    parameters={"sid": session_id},
                )
                if not res.result_rows:
                    raise KeyError(f"Session '{session_id}' not found")
                cur = res.result_rows[0]
                now = datetime.now(timezone.utc)

                new_name = name.strip() if name is not None and name.strip() else cur[1]
                new_notes = notes if notes is not None else cur[5]
                new_swarm_size = max(0, int(swarm_size)) if swarm_size is not None else int(cur[6] or 0)
                new_env = environment.strip() if environment is not None else (cur[7] or "")
                new_wifi = wifi_channel.strip() if wifi_channel is not None else (cur[8] or "")
                new_fw = firmware_version.strip() if firmware_version is not None else (cur[9] or "")
                new_sw = software_version.strip() if software_version is not None else (cur[10] or "")
                new_tags = (
                    [t.strip() for t in tags if t and t.strip()]
                    if tags is not None
                    else list(cur[11] or [])
                )

                client.insert(
                    f"{CLICKHOUSE_DATABASE}.sessions",
                    [
                        [
                            session_id,
                            new_name,
                            cur[2],
                            cur[3],
                            cur[4],
                            new_notes,
                            new_swarm_size,
                            new_env,
                            new_wifi,
                            new_fw,
                            new_sw,
                            new_tags,
                            now,
                        ]
                    ],
                    column_names=SESSION_COLUMNS,
                )
                return {
                    "session_id": session_id,
                    "name": new_name,
                    "started_at": cur[2].isoformat() if cur[2] else None,
                    "ended_at": cur[3].isoformat() if cur[3] else None,
                    "status": cur[4],
                    "notes": new_notes,
                    "swarm_size": new_swarm_size,
                    "environment": new_env,
                    "wifi_channel": new_wifi,
                    "firmware_version": new_fw,
                    "software_version": new_sw,
                    "tags": new_tags,
                }
            finally:
                client.close()

        return await asyncio.to_thread(_update_sync)

    async def list_sessions(
        self,
        *,
        name: str | None = None,
        tag: str | None = None,
        environment: str | None = None,
        swarm_size: int | None = None,
        date_from: str | None = None,
        date_to: str | None = None,
    ) -> list[dict[str, Any]]:
        def _query_sync() -> list[dict[str, Any]]:
            client = _make_client()
            try:
                sql = f"""
                SELECT
                    s.session_id,
                    s.name,
                    s.started_at,
                    s.ended_at,
                    s.status,
                    s.notes,
                    s.swarm_size,
                    s.environment,
                    s.wifi_channel,
                    s.firmware_version,
                    s.software_version,
                    s.tags,
                    coalesce(t.row_count, 0) AS row_count,
                    coalesce(t.robot_count, 0) AS robot_count,
                    coalesce(t.duration_s, 0.0) AS duration_s
                FROM {CLICKHOUSE_DATABASE}.sessions AS s FINAL
                LEFT JOIN (
                    SELECT
                        session_id,
                        count() AS row_count,
                        uniqExact(assigned_id) AS robot_count,
                        dateDiff('millisecond', min(ts), max(ts)) / 1000.0 AS duration_s
                    FROM {CLICKHOUSE_DATABASE}.telemetry_raw
                    GROUP BY session_id
                ) AS t ON s.session_id = t.session_id
                ORDER BY s.started_at DESC
                LIMIT 150
                """
                res = client.query(sql)
                items: list[dict[str, Any]] = []
                for r in res.result_rows:
                    row_count = int(r[12])
                    robot_count = int(r[13])
                    eff_swarm_size = int(r[6] or 0) or robot_count
                    started_dt = r[2]
                    ended_dt = r[3]
                    dur_s = round(float(r[14] or 0.0), 1)
                    if dur_s == 0.0 and started_dt and ended_dt:
                        dur_s = round(max(0.0, (ended_dt - started_dt).total_seconds()), 1)

                    tags_list = list(r[11] or [])
                    env_str = r[7] or ""
                    sess_name = r[1] or ""

                    # Apply optional filters
                    if name and name.lower() not in sess_name.lower() and name.lower() not in r[0].lower():
                        continue
                    if tag and not any(tag.lower() in t.lower() for t in tags_list):
                        continue
                    if environment and environment.lower() not in env_str.lower():
                        continue
                    if swarm_size is not None and eff_swarm_size != swarm_size:
                        continue
                    if date_from and started_dt and started_dt.isoformat() < date_from:
                        continue
                    if date_to and started_dt and started_dt.isoformat() > date_to:
                        continue

                    # Count correlated system events in session window
                    ev_count = 0
                    if started_dt is not None:
                        end_bound = ended_dt or datetime.now(timezone.utc)
                        try:
                            ev_res = client.query(
                                f"""
                                SELECT count() FROM {CLICKHOUSE_DATABASE}.system_events
                                WHERE ts >= %(start)s AND ts <= %(end)s
                                """,
                                parameters={"start": started_dt, "end": end_bound},
                            )
                            ev_count = int(ev_res.result_rows[0][0]) if ev_res.result_rows else 0
                        except Exception:
                            ev_count = 0

                    completeness = (
                        "recording"
                        if r[4] == "RECORDING"
                        else ("complete" if row_count > 0 else "empty")
                    )

                    items.append(
                        {
                            "session_id": r[0],
                            "name": sess_name,
                            "started_at": started_dt.isoformat() if started_dt else None,
                            "ended_at": ended_dt.isoformat() if ended_dt else None,
                            "status": r[4],
                            "completeness": completeness,
                            "notes": r[5] or "",
                            "swarm_size": eff_swarm_size,
                            "environment": env_str,
                            "wifi_channel": r[8] or "",
                            "firmware_version": r[9] or "",
                            "software_version": r[10] or "",
                            "tags": tags_list,
                            "row_count": row_count,
                            "robot_count": robot_count,
                            "duration_s": dur_s,
                            "event_count": ev_count,
                        }
                    )
                return items
            finally:
                client.close()

        return await asyncio.to_thread(_query_sync)

    async def get_session_timeline(self, session_id: str) -> dict[str, Any]:
        """Return session duration and correlated system_events with relative offset_ms."""
        def _query_sync() -> dict[str, Any]:
            client = _make_client()
            try:
                sess_res = client.query(
                    f"""
                    SELECT session_id, name, started_at, ended_at, status, notes,
                           swarm_size, environment, wifi_channel, tags
                    FROM {CLICKHOUSE_DATABASE}.sessions FINAL
                    WHERE session_id = %(sid)s
                    LIMIT 1
                    """,
                    parameters={"sid": session_id},
                )
                if not sess_res.result_rows:
                    raise KeyError(f"Session '{session_id}' not found")
                sr = sess_res.result_rows[0]

                bounds_res = client.query(
                    f"""
                    SELECT min(ts), max(ts), count(), uniqExact(assigned_id)
                    FROM {CLICKHOUSE_DATABASE}.telemetry_raw
                    WHERE session_id = %(sid)s
                    """,
                    parameters={"sid": session_id},
                )
                br = bounds_res.result_rows[0] if bounds_res.result_rows else (None, None, 0, 0)
                t_start = br[0] or sr[2]
                t_end = br[1] or sr[3] or t_start
                duration_ms = (
                    max(0, int(round((t_end - t_start).total_seconds() * 1000.0)))
                    if (t_start and t_end)
                    else 0
                )

                markers: list[dict[str, Any]] = []
                if t_start and t_end:
                    ev_res = client.query(
                        f"""
                        SELECT event_id, ts, component, robot_id, severity, category, event_type, message
                        FROM {CLICKHOUSE_DATABASE}.system_events
                        WHERE ts >= %(start)s AND ts <= %(end)s
                          AND event_type IN (
                              'robot_stale', 'robot_disconnected', 'robot_reconnected',
                              'seq_gap_burst', 'service_degraded', 'robot_registered'
                          )
                        ORDER BY ts ASC
                        LIMIT 500
                        """,
                        parameters={"start": t_start, "end": t_end},
                    )
                    for e in ev_res.result_rows:
                        ev_ts = e[1]
                        off_ms = (
                            max(0, min(duration_ms, int(round((ev_ts - t_start).total_seconds() * 1000.0))))
                            if ev_ts
                            else 0
                        )
                        markers.append(
                            {
                                "event_id": e[0],
                                "ts": ev_ts.isoformat() if hasattr(ev_ts, "isoformat") else str(ev_ts),
                                "offset_ms": off_ms,
                                "component": e[2],
                                "robot_id": e[3],
                                "severity": e[4],
                                "category": e[5],
                                "event_type": e[6],
                                "message": e[7],
                            }
                        )

                return {
                    "session_id": sr[0],
                    "name": sr[1],
                    "started_at": t_start.isoformat() if t_start else None,
                    "ended_at": t_end.isoformat() if t_end else None,
                    "duration_ms": duration_ms,
                    "row_count": int(br[2] or 0),
                    "robot_count": int(br[3] or 0),
                    "events": markers,
                }
            finally:
                client.close()

        return await asyncio.to_thread(_query_sync)

    async def get_session_analytics(self, session_id: str) -> dict[str, Any]:
        def _query_sync() -> dict[str, Any]:
            client = _make_client()
            try:
                sess_res = client.query(
                    f"""
                    SELECT session_id, name, started_at, ended_at, status, notes
                    FROM {CLICKHOUSE_DATABASE}.sessions FINAL
                    WHERE session_id = %(sid)s
                    LIMIT 1
                    """,
                    parameters={"sid": session_id},
                )
                if not sess_res.result_rows:
                    raise KeyError(f"Session '{session_id}' not found")
                sr = sess_res.result_rows[0]
                session_meta = {
                    "session_id": sr[0],
                    "name": sr[1],
                    "started_at": sr[2].isoformat() if sr[2] else None,
                    "ended_at": sr[3].isoformat() if sr[3] else None,
                    "status": sr[4],
                    "notes": sr[5],
                }

                robot_res = client.query(
                    f"""
                    SELECT
                        assigned_id,
                        count() AS packet_count,
                        dateDiff('millisecond', min(ts), max(ts)) / 1000.0 AS duration_s,
                        min(seq) AS min_seq,
                        max(seq) AS max_seq,
                        uniqExact(seq) AS unique_seq,
                        quantile(0.50)(e2e_latency_ms) AS p50_ms,
                        quantile(0.95)(e2e_latency_ms) AS p95_ms,
                        quantile(0.99)(e2e_latency_ms) AS p99_ms,
                        avg(gateway_to_brain_ms) AS avg_gw_brain_ms,
                        avg(brain_to_app_ms) AS avg_brain_app_ms,
                        stddevPop(ax) AS ax_std,
                        stddevPop(ay) AS ay_std,
                        stddevPop(az) AS az_std,
                        stddevPop(gz) AS gz_std,
                        minIf(arrayMin(uwb_distances), notEmpty(uwb_distances)) AS min_uwb_m,
                        avgIf(arrayAvg(uwb_distances), notEmpty(uwb_distances)) AS avg_uwb_m,
                        maxIf(arrayMax(uwb_distances), notEmpty(uwb_distances)) AS max_uwb_m
                    FROM {CLICKHOUSE_DATABASE}.telemetry_raw
                    WHERE session_id = %(sid)s
                    GROUP BY assigned_id
                    ORDER BY assigned_id ASC
                    """,
                    parameters={"sid": session_id},
                )

                per_robot: list[dict[str, Any]] = []
                total_packets = 0
                total_dropped = 0

                def _clean(v: Any, digits: int = 3) -> float:
                    if v is None:
                        return 0.0
                    f = float(v)
                    if f != f:  # NaN check
                        return 0.0
                    return round(f, digits)

                for r in robot_res.result_rows:
                    pkt_count = int(r[1])
                    dur_s = max(0.0, float(r[2] or 0.0))
                    min_seq, max_seq, uniq_seq = int(r[3]), int(r[4]), int(r[5])
                    expected = max(0, (max_seq - min_seq + 1)) if pkt_count > 0 else 0
                    dropped = max(0, expected - uniq_seq)
                    rate_hz = round(pkt_count / dur_s, 1) if dur_s > 0.05 else float(pkt_count)

                    total_packets += pkt_count
                    total_dropped += dropped

                    per_robot.append(
                        {
                            "assigned_id": r[0],
                            "packet_count": pkt_count,
                            "duration_s": round(dur_s, 2),
                            "avg_packet_rate_hz": rate_hz,
                            "dropped_seq_count": dropped,
                            "latency_p50_ms": _clean(r[6], 2),
                            "latency_p95_ms": _clean(r[7], 2),
                            "latency_p99_ms": _clean(r[8], 2),
                            "avg_gw_to_brain_ms": _clean(r[9], 2),
                            "avg_brain_to_app_ms": _clean(r[10], 2),
                            "imu_noise": {
                                "ax_std": _clean(r[11], 4),
                                "ay_std": _clean(r[12], 4),
                                "az_std": _clean(r[13], 4),
                                "gz_std": _clean(r[14], 4),
                            },
                            "uwb_stats": {
                                "min_m": _clean(r[15], 3),
                                "avg_m": _clean(r[16], 3),
                                "max_m": _clean(r[17], 3),
                            },
                        }
                    )

                overall_res = client.query(
                    f"""
                    SELECT
                        quantile(0.50)(e2e_latency_ms),
                        quantile(0.95)(e2e_latency_ms),
                        quantile(0.99)(e2e_latency_ms),
                        stddevPop(ax),
                        stddevPop(gz),
                        avgIf(arrayAvg(uwb_distances), notEmpty(uwb_distances))
                    FROM {CLICKHOUSE_DATABASE}.telemetry_raw
                    WHERE session_id = %(sid)s
                    """,
                    parameters={"sid": session_id},
                )
                ov = overall_res.result_rows[0] if overall_res.result_rows else (0, 0, 0, 0, 0, 0)

                # Query 1-second materialized view rollup
                mv_res = client.query(
                    f"""
                    SELECT
                        bucket_sec,
                        countMerge(packet_count) AS pkts,
                        avgMerge(avg_e2e_latency_ms) AS avg_lat,
                        quantileMerge(0.95)(p95_e2e_latency_ms) AS p95_lat
                    FROM {CLICKHOUSE_DATABASE}.telemetry_1s_agg
                    WHERE session_id = %(sid)s
                    GROUP BY bucket_sec
                    ORDER BY bucket_sec ASC
                    LIMIT 600
                    """,
                    parameters={"sid": session_id},
                )
                timeseries_1s = [
                    {
                        "bucket_sec": row[0].isoformat() if row[0] else None,
                        "packet_count": int(row[1] or 0),
                        "avg_e2e_latency_ms": _clean(row[2], 2),
                        "p95_e2e_latency_ms": _clean(row[3], 2),
                    }
                    for row in mv_res.result_rows
                ]

                return {
                    "session": session_meta,
                    "summary": {
                        "total_packets": total_packets,
                        "total_dropped_seq": total_dropped,
                        "robot_count": len(per_robot),
                        "p50_ms": _clean(ov[0], 2),
                        "p95_ms": _clean(ov[1], 2),
                        "p99_ms": _clean(ov[2], 2),
                        "accel_ax_std": _clean(ov[3], 4),
                        "gyro_gz_std": _clean(ov[4], 4),
                        "avg_uwb_distance_m": _clean(ov[5], 3),
                    },
                    "per_robot": per_robot,
                    "timeseries_1s": timeseries_1s,
                }
            finally:
                client.close()

        return await asyncio.to_thread(_query_sync)

    async def compare_sessions_multi(self, session_ids: list[str]) -> dict[str, Any]:
        """Compare 2 to 3 sessions side-by-side with metadata diff, BU-03 stability, and aligned 1s series."""
        clean_ids = [s.strip() for s in session_ids if s and s.strip()][:3]
        if len(clean_ids) < 2:
            raise ValueError("Provide 2 to 3 session IDs to compare")

        def _query_one_sync(sid: str) -> dict[str, Any]:
            client = _make_client()
            try:
                sess_res = client.query(
                    f"""
                    SELECT session_id, name, started_at, ended_at, status, notes,
                           swarm_size, environment, wifi_channel, firmware_version,
                           software_version, tags
                    FROM {CLICKHOUSE_DATABASE}.sessions FINAL
                    WHERE session_id = %(sid)s
                    LIMIT 1
                    """,
                    parameters={"sid": sid},
                )
                if not sess_res.result_rows:
                    raise KeyError(f"Session '{sid}' not found")
                sr = sess_res.result_rows[0]

                def _c(v: Any, d: int = 2) -> float:
                    if v is None:
                        return 0.0
                    f = float(v)
                    return 0.0 if f != f else round(f, d)

                ov_res = client.query(
                    f"""
                    SELECT
                        count() AS total_packets,
                        uniqExact(assigned_id) AS robot_count,
                        min(ts) AS t_min,
                        max(ts) AS t_max,
                        quantile(0.50)(e2e_latency_ms) AS p50_ms,
                        quantile(0.95)(e2e_latency_ms) AS p95_ms,
                        quantile(0.99)(e2e_latency_ms) AS p99_ms,
                        stddevPop(ax) AS ax_std,
                        stddevPop(gz) AS gz_std
                    FROM {CLICKHOUSE_DATABASE}.telemetry_raw
                    WHERE session_id = %(sid)s
                    """,
                    parameters={"sid": sid},
                )
                ov = ov_res.result_rows[0]
                total_packets = int(ov[0] or 0)
                robot_count = int(ov[1] or 0)
                t_min = ov[2] or sr[2]
                t_max = ov[3] or sr[3] or t_min
                duration_s = (
                    round(max(0.0, (t_max - t_min).total_seconds()), 2)
                    if (t_min and t_max)
                    else 0.0
                )
                avg_throughput = round(total_packets / duration_s, 1) if duration_s > 0.1 else float(total_packets)

                # Per-robot seq gaps & inter-arrival jitter from raw timestamps
                raw_ts_res = client.query(
                    f"""
                    SELECT assigned_id, ts, seq
                    FROM {CLICKHOUSE_DATABASE}.telemetry_raw
                    WHERE session_id = %(sid)s
                    ORDER BY assigned_id ASC, ts ASC
                    LIMIT 100000
                    """,
                    parameters={"sid": sid},
                )
                gaps_by_sec: dict[int, int] = {}
                intervals_all: list[float] = []
                total_seq_gaps = 0
                prev_by_robot: dict[str, tuple[float, int]] = {}
                base_epoch = t_min.timestamp() if t_min else 0.0

                for rr in raw_ts_res.result_rows:
                    rid = rr[0]
                    ts_ep = rr[1].timestamp() if rr[1] else 0.0
                    seq = int(rr[2])
                    prev = prev_by_robot.get(rid)
                    if prev is not None:
                        dt_ms = (ts_ep - prev[0]) * 1000.0
                        if 0.0 < dt_ms < 5000.0:
                            intervals_all.append(dt_ms)
                        if seq > prev[1] + 1:
                            gap = seq - prev[1] - 1
                            total_seq_gaps += gap
                            sec_bucket = max(0, int(ts_ep - base_epoch))
                            gaps_by_sec[sec_bucket] = gaps_by_sec.get(sec_bucket, 0) + gap
                    prev_by_robot[rid] = (ts_ep, seq)

                if len(intervals_all) >= 2:
                    mean_dt = sum(intervals_all) / len(intervals_all)
                    var_dt = sum((x - mean_dt) ** 2 for x in intervals_all) / len(intervals_all)
                    jitter_ms: float | None = round(var_dt ** 0.5, 2)
                else:
                    jitter_ms = None

                # Correlated disconnect/stale events in session window
                stale_events = 0
                disconnect_events = 0
                if t_min and t_max:
                    try:
                        ev_res = client.query(
                            f"""
                            SELECT event_type, count()
                            FROM {CLICKHOUSE_DATABASE}.system_events
                            WHERE ts >= %(start)s AND ts <= %(end)s
                              AND event_type IN ('robot_stale', 'robot_disconnected')
                            GROUP BY event_type
                            """,
                            parameters={"start": t_min, "end": t_max},
                        )
                        for er in ev_res.result_rows:
                            if er[0] == "robot_stale":
                                stale_events = int(er[1])
                            elif er[0] == "robot_disconnected":
                                disconnect_events = int(er[1])
                    except Exception:
                        pass

                # Pairwise BU-03 UWB ranging stability: min / mean / variance per (assigned_id, target_id)
                uwb_res = client.query(
                    f"""
                    SELECT
                        assigned_id,
                        target_id,
                        min(distance_m) AS min_m,
                        avg(distance_m) AS mean_m,
                        varPop(distance_m) AS var_m2,
                        count() AS samples
                    FROM {CLICKHOUSE_DATABASE}.telemetry_raw
                    ARRAY JOIN uwb_targets AS target_id, uwb_distances AS distance_m
                    WHERE session_id = %(sid)s
                    GROUP BY assigned_id, target_id
                    ORDER BY assigned_id ASC, target_id ASC
                    LIMIT 64
                    """,
                    parameters={"sid": sid},
                )
                uwb_pairs = [
                    {
                        "assigned_id": ur[0],
                        "target_id": ur[1],
                        "min_m": _c(ur[2], 3),
                        "mean_m": _c(ur[3], 3),
                        "variance_m2": _c(ur[4], 5),
                        "samples": int(ur[5]),
                    }
                    for ur in uwb_res.result_rows
                ]

                # Aligned 1-second relative-time series from telemetry_1s_agg
                mv_res = client.query(
                    f"""
                    SELECT
                        bucket_sec,
                        countMerge(packet_count) AS pkts,
                        avgMerge(avg_e2e_latency_ms) AS avg_lat,
                        quantileMerge(0.95)(p95_e2e_latency_ms) AS p95_lat,
                        quantileMerge(0.99)(p99_e2e_latency_ms) AS p99_lat
                    FROM {CLICKHOUSE_DATABASE}.telemetry_1s_agg
                    WHERE session_id = %(sid)s
                    GROUP BY bucket_sec
                    ORDER BY bucket_sec ASC
                    LIMIT 600
                    """,
                    parameters={"sid": sid},
                )
                aligned_series: list[dict[str, Any]] = []
                first_bucket = mv_res.result_rows[0][0] if mv_res.result_rows else None
                for mr in mv_res.result_rows:
                    t_rel = int((mr[0] - first_bucket).total_seconds()) if (mr[0] and first_bucket) else 0
                    aligned_series.append(
                        {
                            "t_rel_s": max(0, t_rel),
                            "throughput_pkt_s": int(mr[1] or 0),
                            "avg_latency_ms": _c(mr[2], 2),
                            "p95_latency_ms": _c(mr[3], 2),
                            "p99_latency_ms": _c(mr[4], 2),
                            "seq_gaps": gaps_by_sec.get(max(0, t_rel), 0),
                        }
                    )

                return {
                    "metadata": {
                        "session_id": sr[0],
                        "name": sr[1],
                        "started_at": sr[2].isoformat() if sr[2] else None,
                        "ended_at": sr[3].isoformat() if sr[3] else None,
                        "status": sr[4],
                        "notes": sr[5] or "",
                        "swarm_size": int(sr[6] or 0) or robot_count,
                        "environment": sr[7] or "",
                        "wifi_channel": sr[8] or "",
                        "firmware_version": sr[9] or "",
                        "software_version": sr[10] or "",
                        "tags": list(sr[11] or []),
                        "duration_s": duration_s,
                    },
                    "communication": {
                        "total_packets": total_packets,
                        "avg_throughput_pkt_s": avg_throughput,
                        "p50_ms": _c(ov[4], 2),
                        "p95_ms": _c(ov[5], 2),
                        "p99_ms": _c(ov[6], 2),
                        "inter_arrival_jitter_ms": jitter_ms,
                        "detected_seq_gaps": total_seq_gaps,
                        "stale_events": stale_events,
                        "disconnect_events": disconnect_events,
                    },
                    "sensors": {
                        "accel_ax_std": _c(ov[7], 4),
                        "gyro_gz_std": _c(ov[8], 4),
                        "uwb_pairs": uwb_pairs,
                    },
                    "aligned_timeseries_1s": aligned_series,
                }
            finally:
                client.close()

        runs = await asyncio.gather(*(asyncio.to_thread(_query_one_sync, sid) for sid in clean_ids))

        # Metadata diff across selected runs
        diff_fields = ["swarm_size", "environment", "wifi_channel", "firmware_version", "tags", "duration_s"]
        metadata_diff: dict[str, dict[str, Any]] = {}
        for f in diff_fields:
            vals = [r["metadata"][f] for r in runs]
            has_diff = len({json.dumps(v, sort_keys=True) for v in vals}) > 1
            metadata_diff[f] = {"differs": has_diff, "values": vals}

        # Deltas relative to baseline (runs[0])
        base_c = runs[0]["communication"]
        deltas_vs_baseline = []
        for idx, run in enumerate(runs):
            c = run["communication"]
            if idx == 0:
                deltas_vs_baseline.append({"session_id": run["metadata"]["session_id"], "is_baseline": True})
            else:
                j_delta = (
                    round(c["inter_arrival_jitter_ms"] - base_c["inter_arrival_jitter_ms"], 2)
                    if (c["inter_arrival_jitter_ms"] is not None and base_c["inter_arrival_jitter_ms"] is not None)
                    else None
                )
                deltas_vs_baseline.append(
                    {
                        "session_id": run["metadata"]["session_id"],
                        "is_baseline": False,
                        "p50_ms_delta": round(c["p50_ms"] - base_c["p50_ms"], 2),
                        "p95_ms_delta": round(c["p95_ms"] - base_c["p95_ms"], 2),
                        "p99_ms_delta": round(c["p99_ms"] - base_c["p99_ms"], 2),
                        "throughput_delta": round(c["avg_throughput_pkt_s"] - base_c["avg_throughput_pkt_s"], 1),
                        "jitter_ms_delta": j_delta,
                        "seq_gaps_delta": c["detected_seq_gaps"] - base_c["detected_seq_gaps"],
                    }
                )

        return {
            "sessions": runs,
            "metadata_diff": metadata_diff,
            "deltas_vs_baseline": deltas_vs_baseline,
        }

    async def compare_sessions(self, session_a: str, session_b: str) -> dict[str, Any]:
        analytics_a, analytics_b = await asyncio.gather(
            self.get_session_analytics(session_a),
            self.get_session_analytics(session_b),
        )
        sa = analytics_a["summary"]
        sb = analytics_b["summary"]
        return {
            "session_a": analytics_a,
            "session_b": analytics_b,
            "deltas": {
                "p50_ms": round(sb["p50_ms"] - sa["p50_ms"], 2),
                "p95_ms": round(sb["p95_ms"] - sa["p95_ms"], 2),
                "p99_ms": round(sb["p99_ms"] - sa["p99_ms"], 2),
                "total_dropped_seq": sb["total_dropped_seq"] - sa["total_dropped_seq"],
                "accel_ax_std": round(sb["accel_ax_std"] - sa["accel_ax_std"], 4),
                "gyro_gz_std": round(sb["gyro_gz_std"] - sa["gyro_gz_std"], 4),
                "avg_uwb_distance_m": round(
                    sb["avg_uwb_distance_m"] - sa["avg_uwb_distance_m"], 3
                ),
            },
        }

    async def fetch_session_telemetry(self, session_id: str) -> list[dict[str, Any]]:
        """Fetch ordered raw telemetry rows for deterministic offline replay."""
        def _query_sync() -> list[dict[str, Any]]:
            client = _make_client()
            try:
                res = client.query(
                    f"""
                    SELECT
                        ts, assigned_id, mac, seq,
                        ax, ay, az, gx, gy, gz,
                        left_ticks, right_ticks, left_rpm, right_rpm,
                        uwb_targets, uwb_distances
                    FROM {CLICKHOUSE_DATABASE}.telemetry_raw
                    WHERE session_id = %(sid)s
                    ORDER BY ts ASC
                    LIMIT 100000
                    """,
                    parameters={"sid": session_id},
                )
                rows: list[dict[str, Any]] = []
                for r in res.result_rows:
                    rows.append(
                        {
                            "ts": r[0].timestamp() if r[0] else 0.0,
                            "assigned_id": r[1],
                            "mac": r[2],
                            "seq": int(r[3]),
                            "ax": float(r[4]),
                            "ay": float(r[5]),
                            "az": float(r[6]),
                            "gx": float(r[7]),
                            "gy": float(r[8]),
                            "gz": float(r[9]),
                            "left_ticks": int(r[10]),
                            "right_ticks": int(r[11]),
                            "left_rpm": float(r[12]),
                            "right_rpm": float(r[13]),
                            "uwb_targets": list(r[14] or []),
                            "uwb_distances": [float(d) for d in (r[15] or [])],
                        }
                    )
                return rows
            finally:
                client.close()

        return await asyncio.to_thread(_query_sync)
