"""Modular Communication Intelligence & Observability REST API Router.

Endpoints:
  GET  /api/analytics/topology
  GET  /api/analytics/robots
  GET  /api/analytics/robots/compare
  GET  /api/analytics/robots/{robot_id}
  GET  /api/analytics/services
  GET  /api/analytics/insights
  POST /api/analytics/insights/{insight_id}/acknowledge
  POST /api/analytics/insights/{insight_id}/dismiss
  GET  /api/analytics/events
"""

from __future__ import annotations

import time
from typing import Any

from fastapi import APIRouter, HTTPException, Query

from backend.common.proc_stats import get_process_stats


def create_analytics_router(bridge: Any) -> APIRouter:
    router = APIRouter(prefix="/api/analytics", tags=["communication-analytics"])

    @router.get("/topology")
    async def get_topology() -> dict[str, Any]:
        sys_status = bridge.build_system_status()
        services = sys_status["services"]
        obs = sys_status["observability"]
        profiles = bridge.profiler.get_all_robot_profiles()
        hops = bridge.profiler.get_hop_latencies()
        rates = bridge.profiler.get_throughput_rates()
        nats_mon = bridge.profiler.nats_monitor
        ch_stats = bridge.store.get_ingestion_stats()

        nodes: list[dict[str, Any]] = []
        links: list[dict[str, Any]] = []

        # Robot nodes + directed links: ROBOT_XX -> hardware_gateway
        for prof in profiles:
            rid = prof["assigned_id"]
            health = prof["link_health"]
            nodes.append(
                {
                    "id": rid,
                    "label": rid,
                    "kind": "robot",
                    "status": health,
                    "protocol": f"UDP :{sys_status['udp_beacon_port']} + WS :{sys_status['ws_port']}",
                    "metrics": {
                        "robot_status": prof["status"],
                        "mac": prof["mac"],
                        "packet_rate_hz": prof["packet_rate_hz"],
                        "uptime_pct": prof["uptime_pct"],
                        "inter_arrival_mean_ms": prof["inter_arrival_mean_ms"],
                        "inter_arrival_jitter_ms": prof["inter_arrival_jitter_ms"],
                        "detected_seq_gaps_60s": prof["detected_seq_gaps_60s"],
                        "detected_seq_gaps_total": prof["detected_seq_gaps_total"],
                        "reconnects_5m": prof["reconnects_5m"],
                        "missed_heartbeats": prof["missed_heartbeats"],
                        "last_seen_age_ms": prof["last_seen_age_ms"],
                        "one_way_latency": "Unavailable (unsynchronized ESP32/PC clocks)",
                    },
                    "history": prof["history"],
                }
            )
            links.append(
                {
                    "id": f"{rid}->hardware_gateway",
                    "source": rid,
                    "target": "hardware_gateway",
                    "status": health if services["hardware_gateway"] else "disconnected",
                    "protocol": "WebSocket JSON (:8765)",
                    "throughput_msg_s": prof["packet_rate_hz"],
                    "latency_ms": None,
                    "latency_measurement": "Unavailable (unsynchronized clocks; see inter-arrival jitter)",
                    "inter_arrival_jitter_ms": prof["inter_arrival_jitter_ms"],
                    "seq_gap_rate_60s": prof["detected_seq_gaps_60s"],
                    "history": prof["history"],
                }
            )

        # Core infrastructure nodes
        gw_status = "healthy" if services["hardware_gateway"] else "disconnected"
        nats_status = "healthy" if obs["nats_connected"] else "disconnected"
        brain_status = "healthy" if services["swarm_brain"] else "disconnected"
        app_status = "healthy"
        ch_status = (
            "degraded"
            if (ch_stats["recording_active"] and ch_stats["consecutive_flush_failures"] > 0)
            else ("healthy" if obs["clickhouse_connected"] else "disconnected")
        )

        nodes.extend(
            [
                {
                    "id": "hardware_gateway",
                    "label": "Hardware Gateway",
                    "kind": "service",
                    "status": gw_status,
                    "protocol": f"WS :{sys_status['ws_port']} · Prom :9101",
                    "metrics": {
                        "host_ip": sys_status["host_ip"],
                        "udp_beacon_active": sys_status["udp_beacon_active"],
                        "ingest_msg_s": rates["telemetry_msg_s"],
                        "process": bridge.gateway_health.get("process")
                        or {"measurement": "Unavailable"},
                    },
                },
                {
                    "id": "nats_jetstream",
                    "label": "NATS JetStream",
                    "kind": "broker",
                    "status": nats_status,
                    "protocol": "NATS :4222 · Mon :8222",
                    "metrics": {
                        "stream_name": (nats_mon.get("stream") or {}).get("name", "SWARM_TELEMETRY"),
                        "stream_messages": (nats_mon.get("stream") or {}).get("messages"),
                        "stream_bytes": (nats_mon.get("stream") or {}).get("bytes"),
                        "consumer_pending": nats_mon.get("total_consumer_pending"),
                        "connections": nats_mon.get("connections"),
                        "measurement": nats_mon.get("measurement", "Unavailable"),
                    },
                },
                {
                    "id": "swarm_brain",
                    "label": "Swarm Brain",
                    "kind": "service",
                    "status": brain_status,
                    "protocol": "NATS Protobuf · Prom :9102",
                    "metrics": {
                        "mode": obs["mode"],
                        "publish_msg_s": rates["brain_state_msg_s"],
                        "gw_to_brain_p50_ms": hops["gateway_to_brain"]["p50_ms"],
                        "gw_to_brain_p95_ms": hops["gateway_to_brain"]["p95_ms"],
                        "gw_to_brain_p99_ms": hops["gateway_to_brain"]["p99_ms"],
                        "process": bridge.brain_health.get("process")
                        or {"measurement": "Unavailable"},
                    },
                },
                {
                    "id": "app_service",
                    "label": "App Service",
                    "kind": "service",
                    "status": app_status,
                    "protocol": "FastAPI :8000 · /ws/telemetry",
                    "metrics": {
                        "ws_clients": len(bridge.ws_clients),
                        "pc_e2e_p50_ms": hops["gateway_to_app_pc_e2e"]["p50_ms"],
                        "pc_e2e_p95_ms": hops["gateway_to_app_pc_e2e"]["p95_ms"],
                        "pc_e2e_p99_ms": hops["gateway_to_app_pc_e2e"]["p99_ms"],
                        "process": get_process_stats(),
                    },
                },
                {
                    "id": "clickhouse",
                    "label": "ClickHouse DB",
                    "kind": "database",
                    "status": ch_status,
                    "protocol": "HTTP :8123 · Native :9000",
                    "metrics": ch_stats,
                },
            ]
        )

        # Directed infrastructure links
        gw_br_p95 = hops["gateway_to_brain"]["p95_ms"]
        br_app_p95 = hops["brain_to_app"]["p95_ms"]

        links.extend(
            [
                {
                    "id": "hardware_gateway->nats_jetstream",
                    "source": "hardware_gateway",
                    "target": "nats_jetstream",
                    "status": "healthy" if (services["hardware_gateway"] and obs["nats_connected"]) else "disconnected",
                    "protocol": "NATS Protobuf (swarm.telemetry.>)",
                    "throughput_msg_s": rates["telemetry_msg_s"],
                    "latency_ms": None,
                    "latency_measurement": "Included in gateway->brain PC hop",
                    "seq_gap_rate_60s": sum(p["detected_seq_gaps_60s"] for p in profiles),
                },
                {
                    "id": "nats_jetstream->swarm_brain",
                    "source": "nats_jetstream",
                    "target": "swarm_brain",
                    "status": (
                        "disconnected"
                        if not (obs["nats_connected"] and services["swarm_brain"])
                        else ("degraded" if (gw_br_p95 is not None and gw_br_p95 > 40.0) else "healthy")
                    ),
                    "protocol": "NATS Protobuf (t_gateway_ns -> t_brain_ns)",
                    "throughput_msg_s": rates["telemetry_msg_s"],
                    "latency_ms": hops["gateway_to_brain"],
                    "latency_measurement": hops["gateway_to_brain"]["measurement"],
                    "seq_gap_rate_60s": 0,
                },
                {
                    "id": "swarm_brain->app_service",
                    "source": "swarm_brain",
                    "target": "app_service",
                    "status": (
                        "disconnected"
                        if not services["swarm_brain"]
                        else ("degraded" if (br_app_p95 is not None and br_app_p95 > 40.0) else "healthy")
                    ),
                    "protocol": "NATS Protobuf (swarm.brain.state 30 Hz)",
                    "throughput_msg_s": rates["brain_state_msg_s"],
                    "latency_ms": hops["brain_to_app"],
                    "latency_measurement": hops["brain_to_app"]["measurement"],
                    "seq_gap_rate_60s": 0,
                },
                {
                    "id": "app_service->clickhouse",
                    "source": "app_service",
                    "target": "clickhouse",
                    "status": ch_status,
                    "protocol": "ClickHouse HTTP Batch Insert (1s / 500 rows)",
                    "throughput_msg_s": rates["telemetry_msg_s"] if ch_stats["recording_active"] else 0.0,
                    "latency_ms": None,
                    "latency_measurement": "Async batch flush (1s interval)",
                    "seq_gap_rate_60s": ch_stats["failed_flushes"],
                },
            ]
        )

        return {
            "ts": time.time(),
            "nodes": nodes,
            "links": links,
            "clock_note": "Hop latencies use PC-local time_ns(). ESP32->PC one-way latency is Unavailable due to unsynchronized clocks.",
        }

    @router.get("/robots")
    async def list_robot_profiles() -> dict[str, Any]:
        return {
            "ts": time.time(),
            "robots": bridge.profiler.get_all_robot_profiles(),
        }

    @router.get("/robots/compare")
    async def compare_robot_profiles(
        ids: str = Query("", description="Comma-separated robot IDs (blank = all robots)"),
    ) -> dict[str, Any]:
        all_profiles = bridge.profiler.get_all_robot_profiles()
        if ids.strip():
            wanted = {x.strip() for x in ids.split(",") if x.strip()}
            selected = [p for p in all_profiles if p["assigned_id"] in wanted]
        else:
            selected = all_profiles
        return {
            "ts": time.time(),
            "count": len(selected),
            "robots": selected,
        }

    @router.get("/robots/{robot_id}")
    async def get_robot_profile(robot_id: str) -> dict[str, Any]:
        prof = bridge.profiler.get_robot_profile(robot_id)
        if prof is None:
            raise HTTPException(status_code=404, detail=f"Robot {robot_id} not observed yet")
        return {
            "ts": time.time(),
            "robot": prof,
        }

    @router.get("/services")
    async def get_services_analytics() -> dict[str, Any]:
        sys_status = bridge.build_system_status()
        return {
            "ts": time.time(),
            "services": {
                "hardware_gateway": {
                    "connected": sys_status["services"]["hardware_gateway"],
                    "host_ip": sys_status["host_ip"],
                    "ws_port": sys_status["ws_port"],
                    "udp_beacon_port": sys_status["udp_beacon_port"],
                    "udp_beacon_active": sys_status["udp_beacon_active"],
                    "metrics_port": 9101,
                    "process": bridge.gateway_health.get("process")
                    or {"available": False, "measurement": "Unavailable"},
                },
                "swarm_brain": {
                    "connected": sys_status["services"]["swarm_brain"],
                    "mode": sys_status["observability"]["mode"],
                    "metrics_port": 9102,
                    "process": bridge.brain_health.get("process")
                    or {"available": False, "measurement": "Unavailable"},
                },
                "app_service": {
                    "connected": True,
                    "ws_clients": len(bridge.ws_clients),
                    "uptime_s": sys_status["uptime_s"],
                    "metrics_port": 8000,
                    "process": get_process_stats(),
                },
            },
            "hop_latencies": bridge.profiler.get_hop_latencies(),
            "throughput": bridge.profiler.get_throughput_rates(),
            "nats_jetstream": bridge.profiler.nats_monitor,
            "clickhouse": bridge.store.get_ingestion_stats(),
        }

    @router.get("/insights")
    async def get_insights(include_dismissed: bool = Query(False)) -> dict[str, Any]:
        items = bridge.insights.list_insights(include_dismissed=include_dismissed)
        return {
            "ts": time.time(),
            "ongoing_count": sum(1 for i in items if i["status"] == "ongoing"),
            "insights": items,
        }

    @router.post("/insights/{insight_id}/acknowledge")
    async def acknowledge_insight(insight_id: str) -> dict[str, Any]:
        updated = bridge.insights.acknowledge(insight_id)
        if updated is None:
            raise HTTPException(status_code=404, detail=f"Insight {insight_id} not found")
        return updated

    @router.post("/insights/{insight_id}/dismiss")
    async def dismiss_insight(insight_id: str) -> dict[str, Any]:
        updated = bridge.insights.dismiss(insight_id)
        if updated is None:
            raise HTTPException(status_code=404, detail=f"Insight {insight_id} not found")
        return updated

    @router.get("/events")
    async def get_events(
        time_range: int = Query(3600, ge=60, le=86400 * 7, description="Lookback window in seconds"),
        robot_id: str | None = Query(None),
        component: str | None = Query(None),
        severity: str | None = Query(None),
        category: str | None = Query(None),
        limit: int = Query(100, ge=1, le=500),
        offset: int = Query(0, ge=0),
    ) -> dict[str, Any]:
        return await bridge.store.query_system_events(
            time_range_s=time_range,
            robot_id=robot_id or None,
            component=component or None,
            severity=severity or None,
            category=category or None,
            limit=limit,
            offset=offset,
        )

    return router
