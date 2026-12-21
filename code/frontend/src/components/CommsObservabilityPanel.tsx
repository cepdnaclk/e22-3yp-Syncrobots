import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Database,
  ExternalLink,
  Network,
  Radio,
  RefreshCw,
  Server,
  Settings2,
  ShieldCheck,
  SlidersHorizontal,
} from 'lucide-react';
import type { RobotSnapshot, SystemStatus } from '../types';

interface CommsObservabilityPanelProps {
  wsConnected: boolean;
  system: SystemStatus;
  robots: RobotSnapshot[];
}

interface EndpointConfig {
  appService: string;
  prometheus: string;
  grafana: string;
  natsMonitor: string;
  clickhouse: string;
}

const STORAGE_KEY = 'swarm-cps-obs-endpoints';

function getDefaultEndpoints(): EndpointConfig {
  const host = window.location.hostname || 'localhost';
  return {
    appService: import.meta.env.VITE_API_URL || `http://${host}:8000`,
    prometheus: `http://${host}:9090`,
    grafana: `http://${host}:3000`,
    natsMonitor: `http://${host}:8222`,
    clickhouse: `http://${host}:8123/play`,
  };
}

function loadEndpoints(): EndpointConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      return { ...getDefaultEndpoints(), ...JSON.parse(raw) };
    }
  } catch {
    // ignore storage errors
  }
  return getDefaultEndpoints();
}

interface LatencyBucket {
  le: string;
  cumulative: number;
  delta: number;
}

interface ParsedPromMetrics {
  fetchedAt: string;
  totalObservations: number;
  sumMs: number;
  buckets: LatencyBucket[];
  droppedByRobot: { id: string; count: number }[];
  rawSnippet: string;
}

interface PromTarget {
  job: string;
  instance: string;
  health: string;
  lastScrape: string;
}

interface NatsVarz {
  version?: string;
  connections?: number;
  in_msgs?: number;
  out_msgs?: number;
  in_bytes?: number;
  out_bytes?: number;
  mem?: number;
  cpu?: number;
  uptime?: string;
}

type ProbeStatus = 'idle' | 'ok' | 'blocked_or_offline';

const NATS_SUBJECTS = [
  {
    subject: 'swarm.telemetry.>',
    type: 'JetStream',
    flow: 'Gateway → Brain / Rec',
    encoding: 'Protobuf (RobotTelemetry)',
    desc: 'Raw per-robot IMU, wheel encoder, and BU-03 UWB telemetry packets.',
  },
  {
    subject: 'swarm.brain.state',
    type: 'JetStream',
    flow: 'Brain → App Service',
    encoding: 'Protobuf (BrainStateSnapshot)',
    desc: 'Aggregated 30 Hz fleet state snapshots bridged to React over WebSocket.',
  },
  {
    subject: 'swarm.events.>',
    type: 'JetStream',
    flow: 'Gateway / Brain → App',
    encoding: 'Protobuf (FleetEvent)',
    desc: 'Registration, reconnect, stale, and watchdog disconnect lifecycle events.',
  },
  {
    subject: 'swarm.replay.telemetry.>',
    type: 'JetStream',
    flow: 'ReplayCtrl → Brain',
    encoding: 'Protobuf (is_replay=true)',
    desc: 'Deterministic ClickHouse session playback injected into Swarm Brain.',
  },
  {
    subject: 'swarm.admin.gateway',
    type: 'Req/Reply',
    flow: 'App Service → Gateway',
    encoding: 'JSON (AdminRequest)',
    desc: 'Gateway health, UDP beacon status, and runtime discovery diagnostics.',
  },
  {
    subject: 'swarm.admin.brain',
    type: 'Req/Reply',
    flow: 'App Service → Brain',
    encoding: 'JSON (AdminRequest)',
    desc: 'Swarm Brain health, active mode (LIVE/REPLAY), and service control.',
  },
];

function parsePrometheusText(text: string): ParsedPromMetrics {
  const bucketMap: { le: string; num: number; val: number }[] = [];
  const droppedMap = new Map<string, number>();
  let totalObservations = 0;
  let sumMs = 0;

  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const bMatch = trimmed.match(/^swarm_e2e_latency_ms_bucket\{le="([^"]+)"\}\s+([0-9.eE+-]+)/);
    if (bMatch) {
      const le = bMatch[1];
      const val = Number(bMatch[2]);
      bucketMap.push({ le, num: le === '+Inf' ? Infinity : Number(le), val });
      continue;
    }

    const cMatch = trimmed.match(/^swarm_e2e_latency_ms_count\s+([0-9.eE+-]+)/);
    if (cMatch) {
      totalObservations = Number(cMatch[1]);
      continue;
    }

    const sMatch = trimmed.match(/^swarm_e2e_latency_ms_sum\s+([0-9.eE+-]+)/);
    if (sMatch) {
      sumMs = Number(sMatch[1]);
      continue;
    }

    const dMatch = trimmed.match(/^swarm_dropped_seq_total\{assigned_id="([^"]+)"\}\s+([0-9.eE+-]+)/);
    if (dMatch) {
      droppedMap.set(dMatch[1], Number(dMatch[2]));
    }
  }

  bucketMap.sort((a, b) => a.num - b.num);
  const buckets: LatencyBucket[] = [];
  let prev = 0;
  for (const b of bucketMap) {
    if (b.le === '+Inf') continue;
    buckets.push({
      le: `${b.le}ms`,
      cumulative: b.val,
      delta: Math.max(0, b.val - prev),
    });
    prev = b.val;
  }

  const droppedByRobot = Array.from(droppedMap.entries())
    .map(([id, count]) => ({ id, count }))
    .sort((a, b) => a.id.localeCompare(b.id));

  const swarmLines = text
    .split('\n')
    .filter((l) => l.startsWith('swarm_') || l.startsWith('# HELP swarm_') || l.startsWith('# TYPE swarm_'))
    .slice(0, 28)
    .join('\n');

  return {
    fetchedAt: new Date().toTimeString().slice(0, 8),
    totalObservations,
    sumMs,
    buckets,
    droppedByRobot,
    rawSnippet: swarmLines || '# No swarm_* metrics found yet — send telemetry packets to populate.',
  };
}

function formatBytes(bytes?: number): string {
  if (bytes == null || Number.isNaN(bytes)) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const CommsObservabilityPanel: React.FC<CommsObservabilityPanelProps> = ({
  wsConnected,
  system,
  robots,
}) => {
  const [endpoints, setEndpoints] = useState<EndpointConfig>(loadEndpoints);
  const [showConfig, setShowConfig] = useState(false);
  const [selectedNodeId, setSelectedNodeId] = useState<string>('nats');
  const [showRawProm, setShowRawProm] = useState(false);
  const [probing, setProbing] = useState(false);

  const [promMetrics, setPromMetrics] = useState<ParsedPromMetrics | null>(null);
  const [appPromStatus, setAppPromStatus] = useState<ProbeStatus>('idle');
  const [promTargets, setPromTargets] = useState<PromTarget[]>([]);
  const [promApiStatus, setPromApiStatus] = useState<ProbeStatus>('idle');
  const [natsVarz, setNatsVarz] = useState<NatsVarz | null>(null);
  const [natsStatus, setNatsStatus] = useState<ProbeStatus>('idle');

  const saveEndpoints = (next: EndpointConfig) => {
    setEndpoints(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const probeAll = useCallback(async () => {
    setProbing(true);

    // 1. App Service /metrics (CORS-enabled via FastAPI)
    const p1 = fetch(`${endpoints.appService.replace(/\/$/, '')}/metrics`, {
      signal: AbortSignal.timeout(2500),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        setPromMetrics(parsePrometheusText(text));
        setAppPromStatus('ok');
      })
      .catch(() => {
        setAppPromStatus('blocked_or_offline');
      });

    // 2. Prometheus HTTP API (:9090/api/v1/targets)
    const p2 = fetch(`${endpoints.prometheus.replace(/\/$/, '')}/api/v1/targets`, {
      signal: AbortSignal.timeout(2500),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = await res.json();
        const active: PromTarget[] = (json?.data?.activeTargets ?? []).map((t: Record<string, unknown>) => {
          const labels = (t.labels as Record<string, string>) ?? {};
          return {
            job: labels.job ?? 'unknown',
            instance: labels.instance ?? '—',
            health: String(t.health ?? 'unknown'),
            lastScrape: typeof t.lastScrape === 'string' ? t.lastScrape.slice(11, 19) : '—',
          };
        });
        setPromTargets(active);
        setPromApiStatus('ok');
      })
      .catch(() => {
        setPromApiStatus('blocked_or_offline');
      });

    // 3. NATS Monitor HTTP (:8222/varz)
    const p3 = fetch(`${endpoints.natsMonitor.replace(/\/$/, '')}/varz`, {
      signal: AbortSignal.timeout(2500),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as NatsVarz;
        setNatsVarz(json);
        setNatsStatus('ok');
      })
      .catch(() => {
        setNatsStatus('blocked_or_offline');
      });

    await Promise.allSettled([p1, p2, p3]);
    setProbing(false);
  }, [endpoints]);

  useEffect(() => {
    void probeAll();
    const id = window.setInterval(() => void probeAll(), 8000);
    return () => window.clearInterval(id);
  }, [probeAll]);

  const obs = system.observability;
  const svc = system.services;

  const pipelineNodes = useMemo(
    () => [
      {
        id: 'fleet',
        title: 'ESP32 Fleet',
        sub: `${system.counts.online}/${robots.length} online`,
        proto: `UDP :${system.udp_beacon_port} · WS :${system.ws_port}`,
        ok: system.counts.online > 0,
        warn: system.counts.stale > 0,
        role: 'Differential-drive robots running ESP32, MPU6050 IMU, wheel encoders, and AiThinker BU-03 UWB ranging.',
      },
      {
        id: 'gateway',
        title: 'Hardware GW',
        sub: 'Ingest + Beacon',
        proto: 'Prom :9101',
        ok: svc.hardware_gateway,
        warn: false,
        role: 'Discovers robots via UDP beacon, ingests binary telemetry over WebSocket, validates sequence IDs, and publishes Protobuf to NATS.',
      },
      {
        id: 'nats',
        title: 'NATS JetStream',
        sub: 'SWARM_TELEMETRY',
        proto: 'TCP :4222 · HTTP :8222',
        ok: obs.nats_connected,
        warn: false,
        role: 'Decoupled message bus carrying telemetry, lifecycle events, brain state, replay packets, and admin RPC subjects.',
      },
      {
        id: 'brain',
        title: 'Swarm Brain',
        sub: `Mode: ${obs.mode}`,
        proto: 'Prom :9102',
        ok: svc.swarm_brain,
        warn: obs.mode === 'REPLAY',
        role: 'Consumes live or replayed telemetry from JetStream and emits aggregated 30 Hz BrainStateSnapshot frames.',
      },
      {
        id: 'app',
        title: 'App Service',
        sub: `${obs.throughput_pkt_s.toFixed(0)} pkt/s`,
        proto: 'FastAPI :8000 · /metrics',
        ok: wsConnected && svc.app_service,
        warn: false,
        role: 'Bridges NATS state to React over /ws/telemetry, exposes ClickHouse session APIs, replay control, and Prometheus /metrics.',
      },
      {
        id: 'clickhouse',
        title: 'ClickHouse',
        sub: obs.recording_active ? 'Recording' : 'Standby',
        proto: 'HTTP :8123 · Native :9000',
        ok: obs.clickhouse_connected,
        warn: false,
        role: 'Columnar time-series database storing session recordings for A/B analytics and deterministic replay.',
      },
    ],
    [system, robots.length, svc, obs, wsConnected]
  );

  const selectedNode =
    pipelineNodes.find((n) => n.id === selectedNodeId) ?? pipelineNodes[2];

  // Plain-English automated diagnostics grounded in live telemetry
  const insights = useMemo(() => {
    const list: { level: 'ok' | 'warn' | 'err'; title: string; detail: string }[] = [];

    if (!wsConnected) {
      list.push({
        level: 'err',
        title: 'Frontend WebSocket disconnected',
        detail: `Cannot reach App Service at ${endpoints.appService}/ws/telemetry. Verify python run_dev.py is running.`,
      });
    } else if (obs.p99_ms > 50) {
      list.push({
        level: 'warn',
        title: `Elevated tail latency (p99 ${obs.p99_ms.toFixed(1)} ms)`,
        detail: 'Check CPU load, Wi-Fi jitter, or NATS JetStream backlog if running high packet rates.',
      });
    } else if (obs.p99_ms > 0) {
      list.push({
        level: 'ok',
        title: `Healthy IPC latency (p50 ${obs.p50_ms.toFixed(1)} ms · p99 ${obs.p99_ms.toFixed(1)} ms)`,
        detail: 'Pipeline overhead between Hardware Gateway ingress and App Service bridge is well within real-time bounds.',
      });
    }

    if (obs.dropped_seq_total > 0) {
      list.push({
        level: 'warn',
        title: `${obs.dropped_seq_total} sequence gap(s) detected`,
        detail: 'Missing sequence numbers usually indicate Wi-Fi contention on ESP32 nodes or Gateway restart bursts.',
      });
    } else if (wsConnected) {
      list.push({
        level: 'ok',
        title: 'Zero sequence drops reported',
        detail: 'Telemetry sequence numbering is continuous across the active bridge stream.',
      });
    }

    if (!obs.nats_connected) {
      list.push({
        level: 'err',
        title: 'NATS JetStream unreachable',
        detail: 'Inter-process pub/sub is down. Start Docker container swarm-cps-nats (:4222 / :8222).',
      });
    }
    if (!obs.clickhouse_connected) {
      list.push({
        level: 'warn',
        title: 'ClickHouse offline',
        detail: 'Live monitoring still runs, but session recording, A/B analytics, and deterministic replay are unavailable.',
      });
    }
    if (system.counts.stale > 0 || system.counts.disconnected > 0) {
      list.push({
        level: 'warn',
        title: `${system.counts.stale} stale · ${system.counts.disconnected} offline robot(s)`,
        detail: 'Inspect the Event Timeline or Swarm Roster to pinpoint watchdog timeout events.',
      });
    }

    if (list.length === 0) {
      list.push({
        level: 'ok',
        title: 'System standing by',
        detail: 'Core services are connected and waiting for ESP32 or mock swarm telemetry packets.',
      });
    }
    return list;
  }, [wsConnected, obs, system.counts, endpoints.appService]);

  const maxBucketDelta = useMemo(
    () => Math.max(1, ...(promMetrics?.buckets.map((b) => b.delta) ?? [1])),
    [promMetrics]
  );

  return (
    <div className="space-y-4">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--kg-text)]">
            <Network className="h-4 w-4 text-[var(--kg-sky)]" />
            Communications &amp; Observability Hub
          </h2>
          <p className="mt-0.5 text-xs text-[var(--kg-sub)]">
            Inspect NATS JetStream subjects, Prometheus metrics, inter-process pipeline health, and Grafana endpoints.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowConfig((v) => !v)}
            className={`kg-btn flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
              showConfig
                ? 'border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] text-[var(--kg-sky)]'
                : 'border-[var(--kg-border)] bg-[var(--kg-glass-solid)] text-[var(--kg-sub)] hover:text-[var(--kg-text)]'
            }`}
          >
            <Settings2 className="h-3.5 w-3.5" />
            Endpoints
          </button>
          <button
            onClick={() => void probeAll()}
            disabled={probing}
            className="kg-btn flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--kg-sky)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${probing ? 'animate-spin' : ''}`} />
            Re-probe
          </button>
        </div>
      </div>

      {/* Configurable Endpoints Drawer */}
      {showConfig && (
        <div className="kg-well grid grid-cols-1 gap-2.5 rounded-xl p-3.5 sm:grid-cols-2 lg:grid-cols-5">
          {(
            [
              { key: 'appService', label: 'App Service API' },
              { key: 'prometheus', label: 'Prometheus UI' },
              { key: 'grafana', label: 'Grafana UI' },
              { key: 'natsMonitor', label: 'NATS Monitor' },
              { key: 'clickhouse', label: 'ClickHouse Play' },
            ] as const
          ).map((item) => (
            <label key={item.key} className="space-y-1">
              <span className="block font-mono text-[9.5px] font-semibold text-[var(--kg-muted)]">
                {item.label}
              </span>
              <input
                type="text"
                value={endpoints[item.key]}
                onChange={(e) => saveEndpoints({ ...endpoints, [item.key]: e.target.value })}
                className="w-full rounded-lg border border-[var(--kg-border)] bg-[var(--kg-canvas)] px-2.5 py-1.5 font-mono text-[10.5px] text-[var(--kg-text)] focus:border-[var(--kg-sky)] focus:outline-none"
              />
            </label>
          ))}
        </div>
      )}

      {/* 1. Interactive Inter-Process Communication Pipeline */}
      <section className="kg-card space-y-3 rounded-2xl p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--kg-text)]">
            <SlidersHorizontal className="h-3.5 w-3.5 text-[var(--kg-sky)]" />
            <span>Inter-Process Communication Pipeline</span>
          </div>
          <span className="font-mono text-[10px] text-[var(--kg-muted)]">
            Click any service node to inspect protocol &amp; role
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
          {pipelineNodes.map((node, idx) => {
            const active = selectedNode.id === node.id;
            const dotClass = node.warn
              ? 'bg-amber-400'
              : node.ok
              ? 'bg-emerald-400'
              : 'bg-rose-400';
            return (
              <React.Fragment key={node.id}>
                <button
                  onClick={() => setSelectedNodeId(node.id)}
                  className={`kg-btn flex min-w-[138px] flex-1 cursor-pointer flex-col items-start rounded-xl border p-2.5 text-left ${
                    active
                      ? 'border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)]'
                      : 'border-[var(--kg-border)] bg-[var(--kg-glass-solid)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-1.5">
                    <span className="truncate text-[11.5px] font-semibold text-[var(--kg-text)]">
                      {node.title}
                    </span>
                    <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
                  </div>
                  <div className="mt-1 truncate font-mono text-[10px] text-[var(--kg-sub)]">
                    {node.sub}
                  </div>
                  <div className="mt-1 truncate font-mono text-[9.5px] text-[var(--kg-muted)]">
                    {node.proto}
                  </div>
                </button>
                {idx < pipelineNodes.length - 1 && (
                  <ArrowRight className="hidden h-3.5 w-3.5 shrink-0 text-[var(--kg-muted)] lg:block" />
                )}
              </React.Fragment>
            );
          })}
        </div>

        <div className="kg-well flex flex-wrap items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-xs">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2 font-mono text-[11px] font-semibold text-[var(--kg-sky)]">
              <span>{selectedNode.title}</span>
              <span className="text-[var(--kg-muted)]">·</span>
              <span className="text-[var(--kg-sub)]">{selectedNode.proto}</span>
            </div>
            <p className="text-[11.5px] text-[var(--kg-sub)]">{selectedNode.role}</p>
          </div>
          <span
            className={`rounded-full border px-2 py-0.5 font-mono text-[9.5px] font-semibold ${
              selectedNode.ok
                ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                : 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300'
            }`}
          >
            {selectedNode.ok ? 'HEALTHY' : 'OFFLINE'}
          </span>
        </div>
      </section>

      {/* 2. Automated System Insights + Quick-Launch External Consoles */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <section className="kg-card space-y-2.5 rounded-2xl p-4 xl:col-span-7">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--kg-text)]">
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--kg-ok)]" />
            <span>Live System Diagnostics &amp; Insights</span>
          </div>
          <div className="space-y-2">
            {insights.map((ins, i) => (
              <div
                key={i}
                className="kg-well flex items-start gap-2.5 rounded-xl px-3 py-2.5 text-xs"
              >
                {ins.level === 'ok' ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--kg-ok)]" />
                ) : (
                  <AlertTriangle
                    className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                      ins.level === 'err' ? 'text-[var(--kg-err)]' : 'text-[var(--kg-warn)]'
                    }`}
                  />
                )}
                <div className="min-w-0">
                  <div className="font-semibold text-[var(--kg-text)]">{ins.title}</div>
                  <div className="mt-0.5 text-[11px] leading-relaxed text-[var(--kg-sub)]">
                    {ins.detail}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="kg-card space-y-2.5 rounded-2xl p-4 xl:col-span-5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--kg-text)]">
            <Server className="h-3.5 w-3.5 text-[var(--kg-indigo)]" />
            <span>Observability Consoles</span>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {[
              {
                label: 'Grafana Dashboard',
                sub: 'Pre-provisioned CPS panels',
                href: endpoints.grafana,
                icon: Activity,
                badge: 'UI :3000',
              },
              {
                label: 'Prometheus UI',
                sub: 'PromQL & scrape targets',
                href: endpoints.prometheus,
                icon: Radio,
                badge: promApiStatus === 'ok' ? 'LIVE' : ':9090',
              },
              {
                label: 'NATS Monitoring',
                sub: 'JetStream & connections',
                href: `${endpoints.natsMonitor.replace(/\/$/, '')}/jsz`,
                icon: Network,
                badge: natsStatus === 'ok' ? 'LIVE' : ':8222',
              },
              {
                label: 'ClickHouse Play',
                sub: 'Direct SQL console',
                href: endpoints.clickhouse,
                icon: Database,
                badge: obs.clickhouse_connected ? 'ONLINE' : ':8123',
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <a
                  key={item.label}
                  href={item.href}
                  target="_blank"
                  rel="noreferrer"
                  className="kg-btn kg-well flex items-start justify-between gap-2 rounded-xl p-2.5 hover:border-[var(--kg-sky-rim)]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[var(--kg-text)]">
                      <Icon className="h-3.5 w-3.5 text-[var(--kg-sky)]" />
                      <span className="truncate">{item.label}</span>
                    </div>
                    <div className="mt-0.5 truncate text-[10.5px] text-[var(--kg-muted)]">
                      {item.sub}
                    </div>
                    <span className="mt-1.5 inline-block rounded bg-[var(--kg-sky-soft)] px-1.5 py-[1px] font-mono text-[9.5px] font-semibold text-[var(--kg-sky)]">
                      {item.badge}
                    </span>
                  </div>
                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[var(--kg-muted)]" />
                </a>
              );
            })}
          </div>
        </section>
      </div>

      {/* 3. Prometheus Live Metrics Inspector */}
      <section className="kg-card space-y-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--kg-text)]">
            <Activity className="h-3.5 w-3.5 text-[var(--kg-sky)]" />
            <span>Prometheus Telemetry Metrics</span>
            <span
              className={`rounded-full border px-1.5 py-[1px] font-mono text-[9.5px] font-semibold ${
                appPromStatus === 'ok'
                  ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300'
              }`}
            >
              {appPromStatus === 'ok' ? `LIVE · ${promMetrics?.fetchedAt}` : 'UNREACHABLE'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowRawProm((v) => !v)}
              className="kg-btn cursor-pointer rounded-md border border-[var(--kg-border)] bg-[var(--kg-glass-solid)] px-2 py-1 font-mono text-[10px] font-semibold text-[var(--kg-sub)] hover:text-[var(--kg-text)]"
            >
              {showRawProm ? 'Hide raw /metrics' : 'View raw /metrics'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Histogram Distribution */}
          <div className="kg-well space-y-2 rounded-xl p-3 lg:col-span-7">
            <div className="flex items-center justify-between font-mono text-[10px] text-[var(--kg-muted)]">
              <span>swarm_e2e_latency_ms histogram buckets</span>
              <span className="tabular-nums">
                {promMetrics
                  ? `${promMetrics.totalObservations} samples · avg ${
                      promMetrics.totalObservations > 0
                        ? (promMetrics.sumMs / promMetrics.totalObservations).toFixed(2)
                        : '0.00'
                    } ms`
                  : 'Waiting for /metrics'}
              </span>
            </div>
            {promMetrics && promMetrics.buckets.length > 0 ? (
              <div className="grid grid-cols-11 items-end gap-1 pt-2" style={{ height: 112 }}>
                {promMetrics.buckets.map((b) => {
                  const pct = Math.max(4, Math.round((b.delta / maxBucketDelta) * 100));
                  return (
                    <div key={b.le} className="flex h-full flex-col items-center justify-end gap-1">
                      <span className="font-mono text-[8.5px] tabular-nums text-[var(--kg-muted)]">
                        {b.delta > 0 ? b.delta : ''}
                      </span>
                      <div
                        className="w-full rounded-t bg-gradient-to-t from-sky-500/80 to-indigo-400/90 transition-[height] duration-500 ease-out"
                        style={{ height: `${pct}%` }}
                        title={`≤ ${b.le}: ${b.delta} samples`}
                      />
                      <span className="truncate font-mono text-[8px] text-[var(--kg-muted)]">
                        {b.le.replace('ms', '')}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="flex h-24 items-center justify-center font-mono text-[10.5px] text-[var(--kg-muted)]">
                No histogram observations scraped yet.
              </div>
            )}
          </div>

          {/* Scrape Targets + Dropped Seq */}
          <div className="kg-well space-y-2.5 rounded-xl p-3 lg:col-span-5">
            <div className="font-mono text-[10px] font-semibold text-[var(--kg-muted)]">
              Prometheus Scrape Targets (:9090)
            </div>
            {promApiStatus === 'ok' && promTargets.length > 0 ? (
              <div className="space-y-1.5 font-mono text-[10.5px]">
                {promTargets.map((t) => (
                  <div
                    key={`${t.job}-${t.instance}`}
                    className="flex items-center justify-between rounded-lg border border-[var(--kg-border)] bg-[var(--kg-glass-outer)] px-2.5 py-1.5"
                  >
                    <span className="truncate text-[var(--kg-text)]">{t.job}</span>
                    <span
                      className={`font-semibold uppercase ${
                        t.health === 'up' ? 'text-[var(--kg-ok)]' : 'text-[var(--kg-err)]'
                      }`}
                    >
                      {t.health}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="space-y-1.5 font-mono text-[10.5px] text-[var(--kg-sub)]">
                <div className="flex justify-between">
                  <span>hardware_gateway</span>
                  <span className={svc.hardware_gateway ? 'text-[var(--kg-ok)]' : 'text-[var(--kg-muted)]'}>
                    :9101
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>swarm_brain</span>
                  <span className={svc.swarm_brain ? 'text-[var(--kg-ok)]' : 'text-[var(--kg-muted)]'}>
                    :9102
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>app_service</span>
                  <span className={appPromStatus === 'ok' ? 'text-[var(--kg-ok)]' : 'text-[var(--kg-muted)]'}>
                    :8000
                  </span>
                </div>
                <p className="pt-1 text-[10px] text-[var(--kg-muted)]">
                  Direct browser probe to :9090 blocked by CORS or offline — use the Prometheus UI link above.
                </p>
              </div>
            )}

            {promMetrics && promMetrics.droppedByRobot.length > 0 && (
              <div className="border-t border-[var(--kg-border)] pt-2 font-mono text-[10px]">
                <div className="mb-1 text-[var(--kg-muted)]">swarm_dropped_seq_total</div>
                <div className="flex flex-wrap gap-1.5">
                  {promMetrics.droppedByRobot.map((d) => (
                    <span
                      key={d.id}
                      className="rounded border border-amber-500/35 bg-amber-500/12 px-1.5 py-0.5 tabular-nums text-amber-700 dark:text-amber-300"
                    >
                      {d.id}: {d.count}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {showRawProm && promMetrics && (
          <pre className="kg-well max-h-56 overflow-auto rounded-xl p-3 font-mono text-[10px] leading-relaxed text-[var(--kg-sub)]">
            {promMetrics.rawSnippet}
          </pre>
        )}
      </section>

      {/* 4. NATS JetStream Streams & Subject Matrix */}
      <section className="kg-card space-y-3 rounded-2xl p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--kg-text)]">
            <Network className="h-3.5 w-3.5 text-[var(--kg-indigo)]" />
            <span>NATS JetStream: SWARM_TELEMETRY</span>
            <span
              className={`rounded-full border px-1.5 py-[1px] font-mono text-[9.5px] font-semibold ${
                obs.nats_connected
                  ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300'
              }`}
            >
              {obs.nats_connected ? 'CONNECTED' : 'OFFLINE'}
            </span>
          </div>
          <span className="font-mono text-[10px] text-[var(--kg-muted)]">
            FILE storage · 24h max age · 512 MiB cap
          </span>
        </div>

        {natsStatus === 'ok' && natsVarz && (
          <div className="grid grid-cols-2 gap-2 font-mono text-[10.5px] tabular-nums sm:grid-cols-4">
            <div className="kg-well rounded-xl p-2.5">
              <div className="text-[9.5px] text-[var(--kg-muted)]">CONNECTIONS</div>
              <div className="mt-0.5 text-sm font-bold text-[var(--kg-text)]">
                {natsVarz.connections ?? 0}
              </div>
            </div>
            <div className="kg-well rounded-xl p-2.5">
              <div className="text-[9.5px] text-[var(--kg-muted)]">IN / OUT MSGS</div>
              <div className="mt-0.5 text-sm font-bold text-[var(--kg-sky)]">
                {(natsVarz.in_msgs ?? 0).toLocaleString()} / {(natsVarz.out_msgs ?? 0).toLocaleString()}
              </div>
            </div>
            <div className="kg-well rounded-xl p-2.5">
              <div className="text-[9.5px] text-[var(--kg-muted)]">IN / OUT BYTES</div>
              <div className="mt-0.5 text-sm font-bold text-[var(--kg-indigo)]">
                {formatBytes(natsVarz.in_bytes)} / {formatBytes(natsVarz.out_bytes)}
              </div>
            </div>
            <div className="kg-well rounded-xl p-2.5">
              <div className="text-[9.5px] text-[var(--kg-muted)]">MEMORY / CPU</div>
              <div className="mt-0.5 text-sm font-bold text-[var(--kg-ok)]">
                {formatBytes(natsVarz.mem)} · {(natsVarz.cpu ?? 0).toFixed(1)}%
              </div>
            </div>
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-[11px]">
            <thead>
              <tr className="border-b border-[var(--kg-border)] font-mono text-[9.5px] uppercase text-[var(--kg-muted)]">
                <th className="py-2 pr-3">Subject</th>
                <th className="py-2 pr-3">Channel</th>
                <th className="py-2 pr-3">Route</th>
                <th className="py-2 pr-3">Encoding</th>
                <th className="py-2">Purpose</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--kg-border)]">
              {NATS_SUBJECTS.map((s) => (
                <tr key={s.subject}>
                  <td className="py-2 pr-3 font-mono font-semibold text-[var(--kg-sky)] whitespace-nowrap">
                    {s.subject}
                  </td>
                  <td className="py-2 pr-3">
                    <span className="rounded bg-[var(--kg-glass-solid)] px-1.5 py-0.5 font-mono text-[9.5px] text-[var(--kg-text)]">
                      {s.type}
                    </span>
                  </td>
                  <td className="py-2 pr-3 font-mono text-[10.5px] text-[var(--kg-sub)] whitespace-nowrap">
                    {s.flow}
                  </td>
                  <td className="py-2 pr-3 font-mono text-[10px] text-[var(--kg-muted)] whitespace-nowrap">
                    {s.encoding}
                  </td>
                  <td className="py-2 text-[var(--kg-sub)]">{s.desc}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
