import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Cpu,
  Database,
  ExternalLink,
  Network,
  Radio,
  RefreshCw,
  Server,
} from 'lucide-react';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000';

interface RobotLinkProfile {
  assigned_id: string;
  mac: string;
  status: string;
  link_health: 'healthy' | 'degraded' | 'disconnected';
  uptime_pct: number;
  packets_received: number;
  packet_rate_hz: number;
  last_seen_age_ms: number;
  inter_arrival_mean_ms: number | null;
  inter_arrival_jitter_ms: number | null;
  inter_arrival_measurement: string;
  detected_seq_gaps_total: number;
  detected_seq_gaps_60s: number;
  missed_heartbeats: number;
  disconnect_count: number;
  reconnect_count: number;
  reconnects_5m: number;
}

interface HopLatency {
  measurement: string;
  samples: number;
  p50_ms: number | null;
  p95_ms: number | null;
  p99_ms: number | null;
  mean_ms: number | null;
}

interface ServicesPayload {
  services: {
    hardware_gateway: {
      connected: boolean;
      host_ip: string;
      ws_port: number;
      udp_beacon_port: number;
      udp_beacon_active: boolean;
      metrics_port: number;
      process: { available?: boolean; measurement?: string; cpu_pct?: number | null; rss_mb?: number | null };
    };
    swarm_brain: {
      connected: boolean;
      mode: string;
      metrics_port: number;
      process: { available?: boolean; measurement?: string; cpu_pct?: number | null; rss_mb?: number | null };
    };
    app_service: {
      connected: boolean;
      ws_clients: number;
      uptime_s: number;
      metrics_port: number;
      process: { available?: boolean; measurement?: string; cpu_pct?: number | null; rss_mb?: number | null };
    };
  };
  hop_latencies: {
    gateway_to_brain: HopLatency;
    brain_to_app: HopLatency;
    gateway_to_app_pc_e2e: HopLatency;
    clock_basis: string;
  };
  throughput: { telemetry_msg_s: number; brain_state_msg_s: number };
  nats_jetstream: {
    available: boolean;
    measurement: string;
    connections: number | null;
    stream: { name: string; messages: number; bytes: number; consumer_count: number } | null;
    total_consumer_pending?: number;
    total_redelivered?: number;
  };
  clickhouse: {
    connected: boolean;
    recording_active: boolean;
    total_rows_written: number;
    pending_telemetry_rows: number;
    failed_flushes: number;
  };
}

function fmtMs(v: number | null | undefined): string {
  return v == null ? 'Unavailable' : `${v.toFixed(2)} ms`;
}

function fmtBytes(b?: number | null): string {
  if (b == null) return 'Unavailable';
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

export const CommsAnalyticsPanel: React.FC = () => {
  const [robots, setRobots] = useState<RobotLinkProfile[]>([]);
  const [servicesData, setServicesData] = useState<ServicesPayload | null>(null);
  const [compareMetric, setCompareMetric] = useState<'jitter' | 'rate' | 'gaps'>('jitter');
  const [loading, setLoading] = useState(false);

  const host = window.location.hostname || 'localhost';

  const fetchAll = useCallback(async () => {
    setLoading(true);
    try {
      const [rRes, sRes] = await Promise.all([
        fetch(`${API_BASE}/api/analytics/robots`, { signal: AbortSignal.timeout(3000) }),
        fetch(`${API_BASE}/api/analytics/services`, { signal: AbortSignal.timeout(3000) }),
      ]);
      if (rRes.ok) {
        const rJson = await rRes.json();
        setRobots(rJson.robots ?? []);
      }
      if (sRes.ok) {
        setServicesData(await sRes.json());
      }
    } catch {
      // keep last known snapshot
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchAll();
    const id = window.setInterval(() => void fetchAll(), 3000);
    return () => window.clearInterval(id);
  }, [fetchAll]);

  const maxCompareVal = useMemo(() => {
    if (robots.length === 0) return 1;
    return Math.max(
      1,
      ...robots.map((r) =>
        compareMetric === 'jitter'
          ? r.inter_arrival_jitter_ms ?? 0
          : compareMetric === 'rate'
          ? r.packet_rate_hz
          : r.detected_seq_gaps_60s
      )
    );
  }, [robots, compareMetric]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--kg-text)]">
            <Activity className="h-4 w-4 text-[var(--kg-sky)]" />
            Robot &amp; Service Communication Analytics
          </h2>
          <p className="mt-0.5 text-xs text-[var(--kg-sub)]">
            Per-robot link reliability profiles, side-by-side fleet comparison, PC-side hop latency, and NATS/ClickHouse backbone health.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a
            href={`http://${host}:3000`}
            target="_blank"
            rel="noreferrer"
            className="kg-btn flex items-center gap-1 rounded-lg border border-[var(--kg-border)] bg-[var(--kg-glass-solid)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--kg-sub)] hover:text-[var(--kg-text)]"
          >
            Grafana <ExternalLink className="h-3 w-3" />
          </a>
          <a
            href={`http://${host}:9090`}
            target="_blank"
            rel="noreferrer"
            className="kg-btn flex items-center gap-1 rounded-lg border border-[var(--kg-border)] bg-[var(--kg-glass-solid)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--kg-sub)] hover:text-[var(--kg-text)]"
          >
            Prometheus <ExternalLink className="h-3 w-3" />
          </a>
          <button
            onClick={() => void fetchAll()}
            disabled={loading}
            className="kg-btn flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--kg-sky)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Section 1: Per-Robot Reliability Profiles + Side-by-Side Comparison */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <section className="kg-card space-y-3 rounded-2xl p-4 xl:col-span-7">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--kg-text)]">
              <Radio className="h-3.5 w-3.5 text-[var(--kg-sky)]" />
              <span>Per-Robot Communication Profiles</span>
            </div>
            <span className="font-mono text-[10px] text-[var(--kg-muted)]">
              Seq gaps = detected on PC ingest
            </span>
          </div>

          {robots.length === 0 ? (
            <div className="kg-well rounded-xl py-10 text-center text-xs text-[var(--kg-muted)]">
              No robots profiled yet. Start mock_robots.py or connect ESP32 nodes.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-[11px] tabular-nums">
                <thead>
                  <tr className="border-b border-[var(--kg-border)] text-[9.5px] uppercase text-[var(--kg-muted)]">
                    <th className="py-2 pr-2">Robot</th>
                    <th className="px-2 py-2">Health</th>
                    <th className="px-2 py-2 text-right">Uptime</th>
                    <th className="px-2 py-2 text-right">Rate</th>
                    <th className="px-2 py-2 text-right">Jitter</th>
                    <th className="px-2 py-2 text-right">Seq Gaps (60s)</th>
                    <th className="pl-2 py-2 text-right">Reconn (5m)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--kg-border)]">
                  {robots.map((r) => (
                    <tr key={r.assigned_id}>
                      <td className="py-2 pr-2 font-semibold text-[var(--kg-text)]">
                        {r.assigned_id}
                      </td>
                      <td className="px-2 py-2">
                        <span
                          className={`rounded-full border px-1.5 py-[1px] text-[9.5px] font-semibold uppercase ${
                            r.link_health === 'healthy'
                              ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                              : r.link_health === 'degraded'
                              ? 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : 'border-rose-500/40 bg-rose-500/12 text-rose-700 dark:text-rose-300'
                          }`}
                        >
                          {r.link_health}
                        </span>
                      </td>
                      <td className="px-2 py-2 text-right text-[var(--kg-text)]">
                        {r.uptime_pct.toFixed(1)}%
                      </td>
                      <td className="px-2 py-2 text-right text-[var(--kg-sky)]">
                        {r.packet_rate_hz.toFixed(1)} Hz
                      </td>
                      <td className="px-2 py-2 text-right text-[var(--kg-text)]">
                        {r.inter_arrival_jitter_ms != null
                          ? `${r.inter_arrival_jitter_ms.toFixed(1)} ms`
                          : 'N/A'}
                      </td>
                      <td className="px-2 py-2 text-right font-semibold text-[var(--kg-warn)]">
                        {r.detected_seq_gaps_60s}
                      </td>
                      <td className="pl-2 py-2 text-right text-[var(--kg-sub)]">
                        {r.reconnects_5m}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Side-by-Side Multi-Robot Comparison */}
        <section className="kg-card space-y-3 rounded-2xl p-4 xl:col-span-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[var(--kg-text)]">
              Multi-Robot Comparison
            </span>
            <div className="flex items-center gap-1 rounded-lg border border-[var(--kg-border)] bg-[var(--kg-glass-outer)] p-0.5 font-mono text-[10px]">
              {(
                [
                  { id: 'jitter', label: 'Jitter ms' },
                  { id: 'rate', label: 'Rate Hz' },
                  { id: 'gaps', label: 'Seq Gaps' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  onClick={() => setCompareMetric(m.id)}
                  className={`kg-btn cursor-pointer rounded-md px-2 py-1 font-semibold ${
                    compareMetric === m.id
                      ? 'bg-[var(--kg-sky-soft)] text-[var(--kg-sky)]'
                      : 'text-[var(--kg-muted)] hover:text-[var(--kg-text)]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          <div className="kg-well space-y-2.5 rounded-xl p-3">
            {robots.length === 0 ? (
              <div className="py-8 text-center font-mono text-[11px] text-[var(--kg-muted)]">
                Waiting for fleet data...
              </div>
            ) : (
              robots.map((r) => {
                const rawVal =
                  compareMetric === 'jitter'
                    ? r.inter_arrival_jitter_ms ?? 0
                    : compareMetric === 'rate'
                    ? r.packet_rate_hz
                    : r.detected_seq_gaps_60s;
                const pct = Math.max(3, Math.min(100, (rawVal / maxCompareVal) * 100));
                const barColor =
                  compareMetric === 'jitter'
                    ? rawVal > 25
                      ? 'bg-amber-400'
                      : 'bg-sky-400'
                    : compareMetric === 'gaps'
                    ? rawVal >= 5
                      ? 'bg-rose-400'
                      : 'bg-indigo-400'
                    : 'bg-emerald-400';

                return (
                  <div key={r.assigned_id} className="space-y-1 font-mono text-[10.5px] tabular-nums">
                    <div className="flex justify-between">
                      <span className="font-semibold text-[var(--kg-text)]">{r.assigned_id}</span>
                      <span className="text-[var(--kg-sub)]">
                        {compareMetric === 'jitter'
                          ? r.inter_arrival_jitter_ms != null
                            ? `${r.inter_arrival_jitter_ms.toFixed(2)} ms`
                            : 'Unavailable'
                          : compareMetric === 'rate'
                          ? `${r.packet_rate_hz.toFixed(1)} Hz`
                          : `${r.detected_seq_gaps_60s} gaps/60s`}
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-[var(--kg-glass-outer)]">
                      <div
                        className={`h-full rounded-full ${barColor} transition-[width] duration-500 ease-out`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Section 2: Internal Backbone & Hop Latencies */}
      {servicesData && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {/* PC Hop-by-Hop Latency */}
          <section className="kg-card space-y-2.5 rounded-2xl p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--kg-text)]">
              <Server className="h-3.5 w-3.5 text-[var(--kg-sky)]" />
              <span>PC-Side Hop Latencies (Measured)</span>
            </div>
            <div className="space-y-2 font-mono text-[10.5px] tabular-nums">
              {[
                { label: 'Gateway → Brain', hop: servicesData.hop_latencies.gateway_to_brain },
                { label: 'Brain → App', hop: servicesData.hop_latencies.brain_to_app },
                { label: 'PC E2E (GW → App)', hop: servicesData.hop_latencies.gateway_to_app_pc_e2e },
              ].map((row) => (
                <div key={row.label} className="kg-well rounded-xl p-2.5">
                  <div className="flex justify-between">
                    <span className="font-semibold text-[var(--kg-text)]">{row.label}</span>
                    <span className="text-[9.5px] text-[var(--kg-muted)]">{row.hop.measurement}</span>
                  </div>
                  <div className="mt-1 grid grid-cols-3 gap-1 text-[10px]">
                    <span>p50 {fmtMs(row.hop.p50_ms)}</span>
                    <span>p95 {fmtMs(row.hop.p95_ms)}</span>
                    <span className="text-[var(--kg-sky)]">p99 {fmtMs(row.hop.p99_ms)}</span>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* NATS JetStream Health */}
          <section className="kg-card space-y-2.5 rounded-2xl p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-semibold text-[var(--kg-text)]">
                <Network className="h-3.5 w-3.5 text-[var(--kg-indigo)]" />
                <span>NATS JetStream Backbone</span>
              </div>
              <span className="font-mono text-[9.5px] text-[var(--kg-muted)]">
                {servicesData.nats_jetstream.measurement}
              </span>
            </div>
            <div className="kg-well space-y-1.5 rounded-xl p-3 font-mono text-[10.5px] tabular-nums">
              <div className="flex justify-between">
                <span className="text-[var(--kg-muted)]">Stream</span>
                <span className="font-semibold text-[var(--kg-sky)]">
                  {servicesData.nats_jetstream.stream?.name ?? 'SWARM_TELEMETRY'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--kg-muted)]">Stored Messages</span>
                <span className="font-semibold text-[var(--kg-text)]">
                  {servicesData.nats_jetstream.stream?.messages?.toLocaleString() ?? 'Unavailable'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--kg-muted)]">Storage Bytes</span>
                <span className="font-semibold text-[var(--kg-text)]">
                  {fmtBytes(servicesData.nats_jetstream.stream?.bytes)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--kg-muted)]">Consumer Pending</span>
                <span className="font-semibold text-[var(--kg-ok)]">
                  {servicesData.nats_jetstream.total_consumer_pending ?? 'Unavailable'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--kg-muted)]">Redeliveries</span>
                <span className="font-semibold text-[var(--kg-sub)]">
                  {servicesData.nats_jetstream.total_redelivered ?? 'Unavailable'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--kg-muted)]">Active Connections</span>
                <span className="font-semibold text-[var(--kg-text)]">
                  {servicesData.nats_jetstream.connections ?? 'Unavailable'}
                </span>
              </div>
            </div>
          </section>

          {/* Processes & ClickHouse Ingestion */}
          <section className="kg-card space-y-2.5 rounded-2xl p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-[var(--kg-text)]">
              <Cpu className="h-3.5 w-3.5 text-[var(--kg-ok)]" />
              <span>Services &amp; ClickHouse Ingestion</span>
            </div>
            <div className="space-y-1.5 font-mono text-[10.5px] tabular-nums">
              {(
                [
                  { name: 'hardware_gateway', data: servicesData.services.hardware_gateway },
                  { name: 'swarm_brain', data: servicesData.services.swarm_brain },
                  { name: 'app_service', data: servicesData.services.app_service },
                ] as const
              ).map((s) => (
                <div key={s.name} className="kg-well flex items-center justify-between rounded-xl px-3 py-2">
                  <div>
                    <div className="font-semibold text-[var(--kg-text)]">{s.name}</div>
                    <div className="text-[9.5px] text-[var(--kg-muted)]">
                      CPU/RSS:{' '}
                      {s.data.process?.available
                        ? `${s.data.process.cpu_pct}% · ${s.data.process.rss_mb} MB`
                        : 'Unavailable (no psutil)'}
                    </div>
                  </div>
                  <span
                    className={`h-2 w-2 rounded-full ${
                      s.data.connected ? 'bg-emerald-400' : 'bg-rose-400'
                    }`}
                  />
                </div>
              ))}
              <div className="kg-well flex items-center justify-between rounded-xl px-3 py-2">
                <div className="flex items-center gap-2">
                  <Database className="h-3.5 w-3.5 text-[var(--kg-sky)]" />
                  <div>
                    <div className="font-semibold text-[var(--kg-text)]">ClickHouse Store</div>
                    <div className="text-[9.5px] text-[var(--kg-muted)]">
                      {servicesData.clickhouse.total_rows_written.toLocaleString()} rows ·{' '}
                      {servicesData.clickhouse.failed_flushes} failed flushes
                    </div>
                  </div>
                </div>
                <span
                  className={`h-2 w-2 rounded-full ${
                    servicesData.clickhouse.connected ? 'bg-emerald-400' : 'bg-rose-400'
                  }`}
                />
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
