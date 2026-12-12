"""Non-blocking ClickHouse batch writer and real-time analytics service."""

from __future__ import annotations

import asyncio
import logging
import uuid
from datetime import datetime, timezone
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

DDL_STATEMENTS = [
    f"CREATE DATABASE IF NOT EXISTS {CLICKHOUSE_DATABASE}",
    f"""
    CREATE TABLE IF NOT EXISTS {CLICKHOUSE_DATABASE}.sessions (
        session_id String,
        name       String,
        started_at DateTime64(3, 'UTC'),
        ended_at   Nullable(DateTime64(3, 'UTC')),
        status     LowCardinality(String),
        notes      String DEFAULT '',
        updated_at DateTime64(3, 'UTC') DEFAULT now64(3)
    ) ENGINE = ReplacingMergeTree(updated_at) ORDER BY (session_id)
    """,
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

        self._buffer: list[list[Any]] = []
        self._buffer_lock = asyncio.Lock()
        self._flush_task: asyncio.Task[Any] | None = None
        self._stop_event = asyncio.Event()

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
            CLICKHOUSE_ROWS_WRITTEN.inc(written)
            return written
        except Exception as exc:
            self.connected = False
            logger.warning("ClickHouse batch insert failed (%d rows dropped): %s", len(batch), exc)
            return 0

    async def _flush_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                await asyncio.wait_for(
                    self._stop_event.wait(), timeout=BATCH_FLUSH_INTERVAL_S
                )
            except asyncio.TimeoutError:
                pass
            await self.flush_now()

    async def start_session(self, name: str | None = None, notes: str = "") -> dict[str, Any]:
        if self.active_session_id is not None:
            await self.stop_session()

        now = datetime.now(timezone.utc)
        session_id = f"sess_{now.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
        session_name = (name or "").strip() or f"Run {now.strftime('%H:%M:%S')}"

        def _insert_session_sync() -> None:
            client = _make_client()
            try:
                client.insert(
                    f"{CLICKHOUSE_DATABASE}.sessions",
                    [[session_id, session_name, now, None, "RECORDING", notes, now]],
                    column_names=[
                        "session_id",
                        "name",
                        "started_at",
                        "ended_at",
                        "status",
                        "notes",
                        "updated_at",
                    ],
                )
            finally:
                client.close()

        await asyncio.to_thread(_insert_session_sync)
        self.connected = True
        self.active_session_id = session_id
        self.active_session_name = session_name
        self.active_session_started_at = now
        self.active_session_notes = notes
        RECORDING_ACTIVE_GAUGE.set(1)
        logger.info("Started recording session %s (%s)", session_id, session_name)
        return {
            "session_id": session_id,
            "name": session_name,
            "started_at": now.isoformat(),
            "status": "RECORDING",
            "notes": notes,
        }

    async def stop_session(self) -> dict[str, Any] | None:
        if self.active_session_id is None:
            return None

        session_id = self.active_session_id
        session_name = self.active_session_name
        started_at = self.active_session_started_at or datetime.now(timezone.utc)
        notes = self.active_session_notes

        # Stop accepting new rows for this session, then flush remaining buffer
        self.active_session_id = None
        self.active_session_name = ""
        self.active_session_started_at = None
        self.active_session_notes = ""
        RECORDING_ACTIVE_GAUGE.set(0)

        flushed = await self.flush_now()
        ended_at = datetime.now(timezone.utc)

        def _close_session_sync() -> None:
            client = _make_client()
            try:
                client.insert(
                    f"{CLICKHOUSE_DATABASE}.sessions",
                    [[session_id, session_name, started_at, ended_at, "COMPLETED", notes, ended_at]],
                    column_names=[
                        "session_id",
                        "name",
                        "started_at",
                        "ended_at",
                        "status",
                        "notes",
                        "updated_at",
                    ],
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
        }

    async def list_sessions(self) -> list[dict[str, Any]]:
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
                    coalesce(t.row_count, 0) AS row_count,
                    coalesce(t.robot_count, 0) AS robot_count
                FROM {CLICKHOUSE_DATABASE}.sessions AS s FINAL
                LEFT JOIN (
                    SELECT
                        session_id,
                        count() AS row_count,
                        uniqExact(assigned_id) AS robot_count
                    FROM {CLICKHOUSE_DATABASE}.telemetry_raw
                    GROUP BY session_id
                ) AS t ON s.session_id = t.session_id
                ORDER BY s.started_at DESC
                LIMIT 100
                """
                res = client.query(sql)
                items: list[dict[str, Any]] = []
                for r in res.result_rows:
                    items.append(
                        {
                            "session_id": r[0],
                            "name": r[1],
                            "started_at": r[2].isoformat() if r[2] else None,
                            "ended_at": r[3].isoformat() if r[3] else None,
                            "status": r[4],
                            "notes": r[5],
                            "row_count": int(r[6]),
                            "robot_count": int(r[7]),
                        }
                    )
                return items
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
