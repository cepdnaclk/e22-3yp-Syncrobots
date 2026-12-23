"""Deterministic, rule-based explainable engineering insights engine.

Evaluates live and sliding-window metrics every 2-5 seconds with zero ML dependencies.
Every insight is deduplicated by key, tracks ongoing/resolved lifecycle, and frames
causes explicitly as hypotheses rather than confirmed root causes.
"""

from __future__ import annotations

import time
from typing import Any


class InsightsEngine:
    def __init__(self) -> None:
        # Keyed by deterministic deduplication key, e.g. "isolated_robot:ROBOT_02"
        self._insights: dict[str, dict[str, Any]] = {}

    def _upsert(
        self,
        *,
        key: str,
        rule_id: str,
        title: str,
        severity: str,
        affected_component: str,
        observed_summary: str,
        supporting_metrics: dict[str, Any],
        possible_explanations: list[str],
        recommended_investigation_steps: list[str],
    ) -> None:
        now = time.time()
        existing = self._insights.get(key)
        if existing is None:
            self._insights[key] = {
                "id": key,
                "rule_id": rule_id,
                "title": title,
                "severity": severity,
                "status": "ongoing",
                "acknowledged": False,
                "dismissed": False,
                "affected_component": affected_component,
                "observed_summary": observed_summary,
                "supporting_metrics": supporting_metrics,
                "possible_explanations": possible_explanations,
                "recommended_investigation_steps": recommended_investigation_steps,
                "first_seen_ts": now,
                "last_updated_ts": now,
                "resolved_ts": None,
            }
        else:
            was_resolved = existing["status"] == "resolved"
            existing.update(
                {
                    "title": title,
                    "severity": severity,
                    "status": "ongoing",
                    "affected_component": affected_component,
                    "observed_summary": observed_summary,
                    "supporting_metrics": supporting_metrics,
                    "possible_explanations": possible_explanations,
                    "recommended_investigation_steps": recommended_investigation_steps,
                    "last_updated_ts": now,
                    "resolved_ts": None,
                }
            )
            if was_resolved:
                # Re-surface if a previously resolved issue recurs
                existing["dismissed"] = False
                existing["acknowledged"] = False

    def _resolve_inactive(self, active_keys: set[str]) -> None:
        now = time.time()
        for key, item in self._insights.items():
            if key not in active_keys and item["status"] == "ongoing":
                item["status"] = "resolved"
                item["last_updated_ts"] = now
                item["resolved_ts"] = now

    def evaluate(
        self,
        *,
        robot_profiles: list[dict[str, Any]],
        hop_latencies: dict[str, Any],
        nats_monitor: dict[str, Any],
        ingestion_stats: dict[str, Any],
        services: dict[str, bool],
    ) -> list[dict[str, Any]]:
        """Run all 5 engineering rules against current sliding-window measurements."""
        active_keys: set[str] = set()

        gw_ok = bool(services.get("hardware_gateway", False))
        nats_ok = bool(services.get("nats", False))

        # --- Helper: classify degraded robots (high jitter, seq gaps, or STALE) ---
        degraded_robots: list[dict[str, Any]] = []
        healthy_jitters: list[float] = []
        for prof in robot_profiles:
            jitter = prof.get("inter_arrival_jitter_ms")
            gaps_60s = int(prof.get("detected_seq_gaps_60s", 0))
            status = prof.get("status", "ONLINE")

            is_jitter_high = jitter is not None and jitter > 25.0
            is_gap_high = gaps_60s >= 5
            is_stale = status == "STALE"

            if is_jitter_high or is_gap_high or is_stale:
                degraded_robots.append(prof)
            elif status == "ONLINE" and jitter is not None:
                healthy_jitters.append(float(jitter))

        peer_median_jitter = (
            round(sorted(healthy_jitters)[len(healthy_jitters) // 2], 2)
            if healthy_jitters
            else None
        )

        # Rule 1: Isolated Robot Degradation
        if len(degraded_robots) == 1 and len(robot_profiles) >= 2 and gw_ok and nats_ok:
            r = degraded_robots[0]
            rid = r["assigned_id"]
            jitter = r.get("inter_arrival_jitter_ms")
            gaps_60s = int(r.get("detected_seq_gaps_60s", 0))
            jitter_ratio_high = (
                jitter is not None
                and peer_median_jitter is not None
                and jitter > max(25.0, peer_median_jitter * 2.5)
            )
            if jitter_ratio_high or gaps_60s >= 5 or r.get("status") == "STALE":
                key = f"isolated_robot:{rid}"
                active_keys.add(key)
                self._upsert(
                    key=key,
                    rule_id="isolated_robot_degradation",
                    title=f"Isolated Link Degradation on {rid}",
                    severity="warning" if gaps_60s < 20 and r.get("status") != "STALE" else "critical",
                    affected_component=rid,
                    observed_summary=(
                        f"{rid} shows elevated link instability (jitter="
                        f"{f'{jitter} ms' if jitter is not None else 'Unavailable'}, "
                        f"detected seq gaps={gaps_60s}/60s, status={r.get('status')}) while "
                        f"other fleet peers and PC services remain healthy."
                    ),
                    supporting_metrics={
                        "robot_id": rid,
                        "inter_arrival_jitter_ms": jitter,
                        "fleet_peer_median_jitter_ms": peer_median_jitter,
                        "detected_seq_gaps_60s": gaps_60s,
                        "packet_rate_hz": r.get("packet_rate_hz"),
                        "window": "rolling 60s / last 200 packets",
                    },
                    possible_explanations=[
                        "Hypothesis: Localized Wi-Fi RSSI attenuation, antenna obstruction, or RF interference near this specific robot.",
                        "Hypothesis: ESP32 firmware loop stall, I2C/SPI sensor read blocking, or brownout power dip on this unit.",
                        "Hypothesis: Local WebSocket send-buffer drops on the robot (detected seq gaps do not distinguish RF loss from firmware drops).",
                    ],
                    recommended_investigation_steps=[
                        f"Inspect {rid} physical distance/line-of-sight to the Wi-Fi AP and check battery voltage.",
                        f"Open Robot & Service Analytics to compare {rid} inter-arrival jitter against healthy peers.",
                        "Check serial monitor logs on the ESP32 unit for watchdog resets or sensor timeout warnings.",
                    ],
                )

        # Rule 2: Gateway / Shared Network Bottleneck
        if len(degraded_robots) >= 2:
            rids = [r["assigned_id"] for r in degraded_robots]
            key = "shared_network_bottleneck"
            active_keys.add(key)
            avg_jitter = [
                float(r["inter_arrival_jitter_ms"])
                for r in degraded_robots
                if r.get("inter_arrival_jitter_ms") is not None
            ]
            total_gaps_60s = sum(int(r.get("detected_seq_gaps_60s", 0)) for r in degraded_robots)
            self._upsert(
                key=key,
                rule_id="shared_network_bottleneck",
                title="Shared Network or Gateway Bottleneck",
                severity="critical" if len(degraded_robots) >= 3 or total_gaps_60s >= 25 else "warning",
                affected_component="hardware_gateway",
                observed_summary=(
                    f"{len(degraded_robots)} of {len(robot_profiles)} robots ({', '.join(rids)}) "
                    f"simultaneously exhibit elevated jitter, sequence gaps, or STALE heartbeats."
                ),
                supporting_metrics={
                    "affected_robots": rids,
                    "affected_count": len(degraded_robots),
                    "total_fleet_count": len(robot_profiles),
                    "mean_affected_jitter_ms": round(sum(avg_jitter) / len(avg_jitter), 2) if avg_jitter else None,
                    "combined_seq_gaps_60s": total_gaps_60s,
                    "window": "rolling 60s",
                },
                possible_explanations=[
                    "Hypothesis: Shared 2.4 GHz Wi-Fi channel congestion or AP airtime saturation affecting multiple robots.",
                    "Hypothesis: Host PC Wi-Fi NIC throttling or Hardware Gateway event-loop contention on :8765.",
                    "Hypothesis: OS power-saving or firewall packet inspection delaying incoming WebSocket frames.",
                ],
                recommended_investigation_steps=[
                    "Check Hardware Gateway CPU load and Prometheus :9101/metrics ingest rate.",
                    "Verify the Wi-Fi access point channel utilization and ensure robots are on a dedicated 2.4 GHz SSID.",
                    "Temporarily reduce per-robot publish rate (e.g., 20 Hz -> 10 Hz) to test if shared jitter subsides.",
                ],
            )

        # Rule 3: Internal Pipeline Lag (PC-side hop latency or NATS consumer lag)
        gw_br_p95 = hop_latencies.get("gateway_to_brain", {}).get("p95_ms")
        br_app_p95 = hop_latencies.get("brain_to_app", {}).get("p95_ms")
        pending_hist: list[int] = nats_monitor.get("pending_history") or []
        nats_pending_growing = (
            len(pending_hist) >= 4
            and pending_hist[-1] > 20
            and pending_hist[-1] > pending_hist[0]
            and all(pending_hist[i] <= pending_hist[i + 1] for i in range(len(pending_hist) - 3, len(pending_hist) - 1))
        )
        hop_lag_high = (gw_br_p95 is not None and gw_br_p95 > 40.0) or (
            br_app_p95 is not None and br_app_p95 > 40.0
        )
        if hop_lag_high or nats_pending_growing:
            key = "internal_pipeline_lag"
            active_keys.add(key)
            self._upsert(
                key=key,
                rule_id="internal_pipeline_lag",
                title="Internal PC Pipeline Lag Detected",
                severity="critical" if (gw_br_p95 or 0) > 100 or (br_app_p95 or 0) > 100 else "warning",
                affected_component="nats_jetstream" if nats_pending_growing else "swarm_brain",
                observed_summary=(
                    f"Measured PC-side hop latency or NATS consumer backlog exceeds target bounds "
                    f"(gw→brain p95={gw_br_p95} ms, brain→app p95={br_app_p95} ms, "
                    f"NATS pending={pending_hist[-1] if pending_hist else 'Unavailable'})."
                ),
                supporting_metrics={
                    "gateway_to_brain_p95_ms": gw_br_p95,
                    "brain_to_app_p95_ms": br_app_p95,
                    "nats_consumer_pending": pending_hist[-1] if pending_hist else None,
                    "nats_pending_trend": pending_hist[-5:] if pending_hist else [],
                    "clock_basis": "PC local time_ns()",
                    "window": "last 500 frames",
                },
                possible_explanations=[
                    "Hypothesis: Swarm Brain 30 Hz aggregation loop or App Service event loop is competing for host CPU.",
                    "Hypothesis: NATS JetStream FILE storage disk I/O contention slowing stream acknowledgments.",
                    "Hypothesis: High WebSocket fan-out or heavy ClickHouse query running concurrently on the same host.",
                ],
                recommended_investigation_steps=[
                    "Check brain_loop_duration_ms on Prometheus (:9102/metrics) and NATS JetStream storage on :8222/jsz.",
                    "Inspect host CPU/disk utilization across Docker containers and Python processes.",
                ],
            )

        # Rule 4: Frequent Reconnection Flapping (>2 reconnects in 5m)
        for prof in robot_profiles:
            rec_5m = int(prof.get("reconnects_5m", 0))
            if rec_5m >= 3:
                rid = prof["assigned_id"]
                key = f"reconnect_flapping:{rid}"
                active_keys.add(key)
                self._upsert(
                    key=key,
                    rule_id="reconnection_flapping",
                    title=f"Reconnection Flapping on {rid}",
                    severity="warning" if rec_5m < 5 else "critical",
                    affected_component=rid,
                    observed_summary=(
                        f"{rid} reconnected {rec_5m} times within the rolling 5-minute window "
                        f"(total disconnects={prof.get('disconnect_count', 0)})."
                    ),
                    supporting_metrics={
                        "robot_id": rid,
                        "reconnects_5m": rec_5m,
                        "disconnect_count_total": prof.get("disconnect_count", 0),
                        "uptime_pct": prof.get("uptime_pct"),
                        "window": "rolling 5 minutes",
                    },
                    possible_explanations=[
                        "Hypothesis: ESP32 brownout or motor current spike resetting the microcontroller under load.",
                        "Hypothesis: Marginal Wi-Fi coverage causing repeated WebSocket keepalive timeouts.",
                        "Hypothesis: Duplicate MAC address or rogue client contending for the same robot identity.",
                    ],
                    recommended_investigation_steps=[
                        f"Check power rail decoupling and battery state-of-charge on {rid}.",
                        f"Filter Event Timeline by robot_id={rid} to inspect disconnect-to-reconnect intervals.",
                    ],
                )

        # Rule 5: ClickHouse Ingestion Stall
        online_robots = sum(1 for r in robot_profiles if r.get("status") == "ONLINE")
        recording_active = bool(ingestion_stats.get("recording_active", False))
        consecutive_fails = int(ingestion_stats.get("consecutive_flush_failures", 0))
        pending_rows = int(ingestion_stats.get("pending_telemetry_rows", 0))
        if online_robots > 0 and recording_active and (consecutive_fails >= 1 or pending_rows > 1500):
            key = "clickhouse_ingestion_stall"
            active_keys.add(key)
            self._upsert(
                key=key,
                rule_id="clickhouse_ingestion_stall",
                title="ClickHouse Recording Ingestion Stall",
                severity="critical",
                affected_component="clickhouse",
                observed_summary=(
                    f"Recording is active with {online_robots} ONLINE robot(s), but ClickHouse batch writes "
                    f"are failing or backing up (consecutive failures={consecutive_fails}, pending={pending_rows})."
                ),
                supporting_metrics={
                    "online_robots": online_robots,
                    "recording_session_id": ingestion_stats.get("active_session_id"),
                    "consecutive_flush_failures": consecutive_fails,
                    "failed_flushes_total": ingestion_stats.get("failed_flushes", 0),
                    "pending_telemetry_rows": pending_rows,
                    "last_error": ingestion_stats.get("last_flush_error") or "None",
                },
                possible_explanations=[
                    "Hypothesis: ClickHouse Docker container stopped, restarted, or ran out of disk space.",
                    "Hypothesis: Local HTTP port :8123 connection refused or query timeout under load.",
                ],
                recommended_investigation_steps=[
                    "Verify container health via `docker ps` and `docker logs swarm-cps-clickhouse`.",
                    "Stop and restart the recording session once ClickHouse connectivity recovers.",
                ],
            )

        self._resolve_inactive(active_keys)
        return self.list_insights()

    def list_insights(self, include_dismissed: bool = False) -> list[dict[str, Any]]:
        items = [
            v for v in self._insights.values() if include_dismissed or not v.get("dismissed", False)
        ]
        # Ongoing first, then severity (critical > warning > info), then most recently updated
        sev_rank = {"critical": 0, "warning": 1, "info": 2}
        items.sort(
            key=lambda x: (
                0 if x["status"] == "ongoing" else 1,
                sev_rank.get(x["severity"], 3),
                -x["last_updated_ts"],
            )
        )
        return items

    def acknowledge(self, insight_id: str) -> dict[str, Any] | None:
        item = self._insights.get(insight_id)
        if item is None:
            return None
        item["acknowledged"] = True
        return item

    def dismiss(self, insight_id: str) -> dict[str, Any] | None:
        item = self._insights.get(insight_id)
        if item is None:
            return None
        item["dismissed"] = True
        return item
