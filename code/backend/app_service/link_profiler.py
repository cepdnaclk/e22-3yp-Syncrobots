"""Non-blocking Per-Robot Link Profiler & Infrastructure Telemetry Collector.

All latency metrics are strictly PC-side hop latencies (t_gateway_ns -> t_brain_ns -> t_app_ns)
or PC-side inter-arrival intervals/jitter. No unsynchronized ESP32 vs PC clock deltas are ever computed.
Sequence gaps are explicitly tracked as detected sequence gaps (not assumed to be Wi-Fi loss).
"""

from __future__ import annotations

import asyncio
import json
import math
import os
import time
import urllib.request
from collections import deque
from dataclasses import dataclass, field
from typing import Any

import numpy as np

NATS_MONITOR_URL = os.getenv("SWARM_NATS_MONITOR_URL", "http://127.0.0.1:8222")


@dataclass
class RobotLinkState:
    assigned_id: str
    mac: str = ""
    status: str = "ONLINE"
    first_seen_mono: float = field(default_factory=time.monotonic)
    last_packet_mono: float | None = None
    last_status_change_mono: float = field(default_factory=time.monotonic)
    online_accum_s: float = 0.0
    last_seq: int | None = None
    packets_received: int = 0
    disconnect_count: int = 0
    reconnect_count: int = 0
    missed_heartbeats: int = 0
    seq_gap_total: int = 0
    last_seen_age_ms: float = 0.0
    reported_rate_hz: float = 0.0

    # Sliding windows for measured inter-arrival, rate, and rolling gaps/reconnects
    inter_arrival_ms: deque[float] = field(default_factory=lambda: deque(maxlen=200))
    packet_times_mono: deque[float] = field(default_factory=lambda: deque(maxlen=400))
    seq_gap_events: deque[tuple[float, int]] = field(default_factory=lambda: deque(maxlen=200))
    reconnect_times_mono: deque[float] = field(default_factory=lambda: deque(maxlen=100))

    # Mini time-series buckets (1 sample every ~2s, last 30 points = ~1 minute)
    history: deque[dict[str, Any]] = field(default_factory=lambda: deque(maxlen=30))
    last_history_bucket_mono: float = 0.0
    bucket_gaps: int = 0


def _percentiles(values: deque[float]) -> dict[str, Any]:
    if not values:
        return {
            "measurement": "Unavailable",
            "samples": 0,
            "p50_ms": None,
            "p95_ms": None,
            "p99_ms": None,
            "mean_ms": None,
        }
    arr = np.fromiter(values, dtype=np.float64)
    return {
        "measurement": "Measured",
        "samples": int(arr.size),
        "p50_ms": round(float(np.percentile(arr, 50)), 2),
        "p95_ms": round(float(np.percentile(arr, 95)), 2),
        "p99_ms": round(float(np.percentile(arr, 99)), 2),
        "mean_ms": round(float(np.mean(arr)), 2),
    }


def _fetch_json_sync(url: str, timeout_s: float = 1.5) -> dict[str, Any] | None:
    try:
        req = urllib.request.Request(url, headers={"Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except Exception:
        return None


class CommunicationProfiler:
    """Tracks per-robot link quality, PC-side hop latencies, and NATS JetStream stats."""

    def __init__(self) -> None:
        self.robots: dict[str, RobotLinkState] = {}
        self.gw_to_brain_ms: deque[float] = deque(maxlen=500)
        self.brain_to_app_ms: deque[float] = deque(maxlen=500)
        self.e2e_pc_ms: deque[float] = deque(maxlen=500)
        self.telemetry_msg_times: deque[float] = deque(maxlen=1500)
        self.brain_msg_times: deque[float] = deque(maxlen=300)

        # NATS JetStream monitoring snapshot (polled asynchronously every ~2s)
        self.nats_monitor: dict[str, Any] = {
            "available": False,
            "measurement": "Unavailable",
            "url": NATS_MONITOR_URL,
            "last_poll_ts": None,
            "connections": None,
            "in_msgs": None,
            "out_msgs": None,
            "stream": None,
            "consumers": [],
            "pending_history": [],
        }
        self._nats_pending_history: deque[int] = deque(maxlen=15)

    def _get_or_create(self, robot_id: str, mac: str = "") -> RobotLinkState:
        st = self.robots.get(robot_id)
        if st is None:
            st = RobotLinkState(assigned_id=robot_id, mac=mac)
            self.robots[robot_id] = st
        elif mac and not st.mac:
            st.mac = mac
        return st

    def _accumulate_uptime(self, st: RobotLinkState, now_mono: float) -> None:
        dt = max(0.0, now_mono - st.last_status_change_mono)
        if st.status == "ONLINE":
            st.online_accum_s += dt
        st.last_status_change_mono = now_mono

    def record_raw_telemetry(
        self,
        *,
        robot_id: str,
        mac: str,
        seq: int,
        reported_rate_hz: float,
        is_replay: bool = False,
    ) -> int:
        """Record exact packet arrival from `swarm.telemetry.>`. Returns detected seq gap count."""
        if is_replay:
            return 0
        now_mono = time.monotonic()
        st = self._get_or_create(robot_id, mac)

        if st.status != "ONLINE":
            self._accumulate_uptime(st, now_mono)
            st.status = "ONLINE"

        if st.last_packet_mono is not None:
            dt_ms = (now_mono - st.last_packet_mono) * 1000.0
            # Filter out huge idle pauses (>5s) from inter-arrival jitter stats
            if 0.0 < dt_ms < 5000.0:
                st.inter_arrival_ms.append(dt_ms)

        st.last_packet_mono = now_mono
        st.last_seen_age_ms = 0.0
        st.reported_rate_hz = reported_rate_hz
        st.packets_received += 1
        st.packet_times_mono.append(now_mono)
        self.telemetry_msg_times.append(now_mono)

        gap = 0
        if seq > 0 and st.last_seq is not None and seq > st.last_seq + 1:
            gap = seq - st.last_seq - 1
            st.seq_gap_total += gap
            st.bucket_gaps += gap
            st.seq_gap_events.append((now_mono, gap))
        if seq > 0:
            st.last_seq = seq

        self._maybe_append_history(st, now_mono)
        return gap

    def record_brain_snapshot_hop(
        self,
        *,
        gw_to_brain_ms: float | None,
        brain_to_app_ms: float | None,
        e2e_pc_ms: float | None,
    ) -> None:
        now_mono = time.monotonic()
        self.brain_msg_times.append(now_mono)
        if gw_to_brain_ms is not None and gw_to_brain_ms >= 0.0:
            self.gw_to_brain_ms.append(gw_to_brain_ms)
        if brain_to_app_ms is not None and brain_to_app_ms >= 0.0:
            self.brain_to_app_ms.append(brain_to_app_ms)
        if e2e_pc_ms is not None and e2e_pc_ms >= 0.0:
            self.e2e_pc_ms.append(e2e_pc_ms)

    def sync_robot_status(
        self,
        *,
        robot_id: str,
        mac: str,
        status: str,
        last_seen_age_ms: float,
        reported_rate_hz: float,
    ) -> None:
        now_mono = time.monotonic()
        st = self._get_or_create(robot_id, mac)
        if st.status != status:
            self._accumulate_uptime(st, now_mono)
            st.status = status
        st.last_seen_age_ms = last_seen_age_ms
        st.reported_rate_hz = reported_rate_hz
        self._maybe_append_history(st, now_mono)

    def record_fleet_event(self, *, robot_id: str, mac: str, event_type: str, status: str) -> None:
        now_mono = time.monotonic()
        st = self._get_or_create(robot_id, mac)
        self._accumulate_uptime(st, now_mono)
        st.status = status
        if event_type == "DISCONNECTED":
            st.disconnect_count += 1
        elif event_type == "RECONNECTED":
            st.reconnect_count += 1
            st.reconnect_times_mono.append(now_mono)
        elif event_type == "STALE":
            st.missed_heartbeats += 1

    def _maybe_append_history(self, st: RobotLinkState, now_mono: float) -> None:
        if now_mono - st.last_history_bucket_mono < 2.0:
            return
        st.last_history_bucket_mono = now_mono
        rate = self._compute_rate_hz(st, now_mono)
        _, jitter = self._compute_inter_arrival(st)
        st.history.append(
            {
                "ts": round(time.time(), 1),
                "rate_hz": rate,
                "jitter_ms": jitter if jitter is not None else 0.0,
                "seq_gaps": st.bucket_gaps,
            }
        )
        st.bucket_gaps = 0

    @staticmethod
    def _compute_rate_hz(st: RobotLinkState, now_mono: float) -> float:
        cutoff = now_mono - 3.0
        while st.packet_times_mono and st.packet_times_mono[0] < cutoff:
            st.packet_times_mono.popleft()
        if not st.packet_times_mono:
            return 0.0
        span = max(1.0, min(3.0, now_mono - st.first_seen_mono))
        return round(len(st.packet_times_mono) / span, 1)

    @staticmethod
    def _compute_inter_arrival(st: RobotLinkState) -> tuple[float | None, float | None]:
        if len(st.inter_arrival_ms) < 2:
            return None, None
        vals = list(st.inter_arrival_ms)
        mean = sum(vals) / len(vals)
        variance = sum((x - mean) ** 2 for x in vals) / len(vals)
        jitter = math.sqrt(variance)
        return round(mean, 2), round(jitter, 2)

    def get_robot_profile(self, robot_id: str) -> dict[str, Any] | None:
        st = self.robots.get(robot_id)
        if st is None:
            return None
        now_mono = time.monotonic()

        # Live uptime without mutating accumulators
        extra_online = max(0.0, now_mono - st.last_status_change_mono) if st.status == "ONLINE" else 0.0
        total_obs = max(0.001, now_mono - st.first_seen_mono)
        uptime_pct = round(min(100.0, ((st.online_accum_s + extra_online) / total_obs) * 100.0), 1)

        # Rolling 60s seq gaps
        gap_cutoff = now_mono - 60.0
        while st.seq_gap_events and st.seq_gap_events[0][0] < gap_cutoff:
            st.seq_gap_events.popleft()
        gaps_last_60s = sum(g for _, g in st.seq_gap_events)

        # Rolling 5m reconnects
        rec_cutoff = now_mono - 300.0
        while st.reconnect_times_mono and st.reconnect_times_mono[0] < rec_cutoff:
            st.reconnect_times_mono.popleft()
        reconnects_5m = len(st.reconnect_times_mono)

        mean_ms, jitter_ms = self._compute_inter_arrival(st)
        rate_hz = self._compute_rate_hz(st, now_mono)

        # Determine honest link health classification
        if st.status == "DISCONNECTED":
            health = "disconnected"
        elif st.status == "STALE" or (jitter_ms is not None and jitter_ms > 25.0) or gaps_last_60s >= 5:
            health = "degraded"
        else:
            health = "healthy"

        return {
            "assigned_id": st.assigned_id,
            "mac": st.mac,
            "status": st.status,
            "link_health": health,
            "observation_window_s": round(total_obs, 1),
            "uptime_pct": uptime_pct,
            "packets_received": st.packets_received,
            "packet_rate_hz": rate_hz,
            "last_seen_age_ms": round(st.last_seen_age_ms, 1),
            "inter_arrival_mean_ms": mean_ms,
            "inter_arrival_jitter_ms": jitter_ms,
            "inter_arrival_measurement": "Measured" if mean_ms is not None else "Unavailable",
            "detected_seq_gaps_total": st.seq_gap_total,
            "detected_seq_gaps_60s": gaps_last_60s,
            "seq_gap_note": "Detected sequence gaps on PC ingest (not confirmed Wi-Fi loss)",
            "one_way_network_latency_ms": None,
            "one_way_latency_measurement": "Unavailable (ESP32 and PC clocks are unsynchronized)",
            "missed_heartbeats": st.missed_heartbeats,
            "disconnect_count": st.disconnect_count,
            "reconnect_count": st.reconnect_count,
            "reconnects_5m": reconnects_5m,
            "history": list(st.history),
        }

    def get_all_robot_profiles(self) -> list[dict[str, Any]]:
        profiles = []
        for rid in sorted(self.robots.keys()):
            prof = self.get_robot_profile(rid)
            if prof is not None:
                profiles.append(prof)
        return profiles

    def get_hop_latencies(self) -> dict[str, Any]:
        return {
            "gateway_to_brain": _percentiles(self.gw_to_brain_ms),
            "brain_to_app": _percentiles(self.brain_to_app_ms),
            "gateway_to_app_pc_e2e": _percentiles(self.e2e_pc_ms),
            "clock_basis": "PC monotonic/epoch time_ns() across local processes",
        }

    def get_throughput_rates(self) -> dict[str, float]:
        now_mono = time.monotonic()
        cutoff = now_mono - 2.0
        while self.telemetry_msg_times and self.telemetry_msg_times[0] < cutoff:
            self.telemetry_msg_times.popleft()
        while self.brain_msg_times and self.brain_msg_times[0] < cutoff:
            self.brain_msg_times.popleft()
        return {
            "telemetry_msg_s": round(len(self.telemetry_msg_times) / 2.0, 1),
            "brain_state_msg_s": round(len(self.brain_msg_times) / 2.0, 1),
        }

    async def poll_nats_monitoring(self) -> None:
        """Poll NATS HTTP monitoring (:8222/jsz and /connz) off the event loop."""
        jsz, connz = await asyncio.gather(
            asyncio.to_thread(_fetch_json_sync, f"{NATS_MONITOR_URL}/jsz?streams=true&consumers=true"),
            asyncio.to_thread(_fetch_json_sync, f"{NATS_MONITOR_URL}/connz"),
        )
        if jsz is None and connz is None:
            self.nats_monitor = {
                **self.nats_monitor,
                "available": False,
                "measurement": "Unavailable",
                "last_poll_ts": time.time(),
            }
            return

        stream_info = None
        consumers_out: list[dict[str, Any]] = []
        total_pending = 0
        total_redelivered = 0

        if jsz:
            # Find SWARM_TELEMETRY stream across accounts
            accounts = jsz.get("account_details") or []
            for acc in accounts:
                for st in acc.get("stream_detail") or []:
                    if st.get("name") == "SWARM_TELEMETRY" or stream_info is None:
                        state = st.get("state") or {}
                        cfg = st.get("config") or {}
                        stream_info = {
                            "name": st.get("name", "SWARM_TELEMETRY"),
                            "messages": int(state.get("messages", 0)),
                            "bytes": int(state.get("bytes", 0)),
                            "first_seq": int(state.get("first_seq", 0)),
                            "last_seq": int(state.get("last_seq", 0)),
                            "consumer_count": int(state.get("consumer_count", 0)),
                            "subjects": cfg.get("subjects") or [],
                        }
                        for c in st.get("consumer_detail") or []:
                            pending = int(c.get("num_pending", 0))
                            redeliv = int(c.get("num_redelivered", 0))
                            ack_pending = int(c.get("num_ack_pending", 0))
                            total_pending += pending
                            total_redelivered += redeliv
                            consumers_out.append(
                                {
                                    "name": c.get("name", "unknown"),
                                    "num_pending": pending,
                                    "num_ack_pending": ack_pending,
                                    "num_redelivered": redeliv,
                                }
                            )

        self._nats_pending_history.append(total_pending)

        self.nats_monitor = {
            "available": True,
            "measurement": "Measured",
            "url": NATS_MONITOR_URL,
            "last_poll_ts": time.time(),
            "connections": int(connz.get("num_connections", 0)) if connz else None,
            "in_msgs": int(connz.get("in_msgs", 0)) if connz else None,
            "out_msgs": int(connz.get("out_msgs", 0)) if connz else None,
            "stream": stream_info,
            "consumers": consumers_out,
            "total_consumer_pending": total_pending,
            "total_redelivered": total_redelivered,
            "pending_history": list(self._nats_pending_history),
        }
