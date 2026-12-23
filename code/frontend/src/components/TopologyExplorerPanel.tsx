import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  GitBranch,
  Info,
  Network,
  Radio,
  RefreshCw,
  Server,
  X,
} from 'lucide-react';
import { Sparkline } from './Sparkline';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000';

interface HistoryPoint {
  ts: number;
  rate_hz: number;
  jitter_ms: number;
  seq_gaps: number;
}

interface TopologyNode {
  id: string;
  label: string;
  kind: 'robot' | 'service' | 'broker' | 'database';
  status: 'healthy' | 'degraded' | 'disconnected';
  protocol: string;
  metrics: Record<string, unknown>;
  history?: HistoryPoint[];
}

interface TopologyLink {
  id: string;
  source: string;
  target: string;
  status: 'healthy' | 'degraded' | 'disconnected';
  protocol: string;
  throughput_msg_s: number;
  latency_ms: Record<string, unknown> | null;
  latency_measurement: string;
  inter_arrival_jitter_ms?: number | null;
  seq_gap_rate_60s: number;
  history?: HistoryPoint[];
}

interface TopologyResponse {
  ts: number;
  nodes: TopologyNode[];
  links: TopologyLink[];
  clock_note: string;
}

const HEALTH_STYLE: Record<string, { stroke: string; badge: string; dot: string }> = {
  healthy: {
    stroke: '#10b981',
    badge: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
    dot: 'bg-emerald-400',
  },
  degraded: {
    stroke: '#f59e0b',
    badge: 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300',
    dot: 'bg-amber-400',
  },
  disconnected: {
    stroke: '#f43f5e',
    badge: 'border-rose-500/40 bg-rose-500/12 text-rose-700 dark:text-rose-300',
    dot: 'bg-rose-400',
  },
};

function fmtVal(val: unknown): string {
  if (val === null || val === undefined) return 'Unavailable';
  if (typeof val === 'boolean') return val ? 'Yes' : 'No';
  if (typeof val === 'number') return Number.isInteger(val) ? String(val) : val.toFixed(2);
  if (typeof val === 'object') return JSON.stringify(val);
  return String(val);
}

export const TopologyExplorerPanel: React.FC = () => {
  const [data, setData] = useState<TopologyResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ type: 'node' | 'link'; id: string } | null>(null);

  const fetchTopology = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/analytics/topology`, {
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as TopologyResponse;
      setData(json);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load topology');
    }
  }, []);

  useEffect(() => {
    void fetchTopology();
    const id = window.setInterval(() => void fetchTopology(), 2500);
    return () => window.clearInterval(id);
  }, [fetchTopology]);

  // Compute deterministic horizontal pipeline coordinates for SVG
  const layout = useMemo(() => {
    const W = 1040;
    const H = 420;
    const nodes = data?.nodes ?? [];
    const links = data?.links ?? [];

    const robotNodes = nodes.filter((n) => n.kind === 'robot');
    const pos: Record<string, { x: number; y: number }> = {
      hardware_gateway: { x: 300, y: H / 2 },
      nats_jetstream: { x: 485, y: H / 2 },
      swarm_brain: { x: 670, y: H / 2 },
      app_service: { x: 845, y: H / 2 },
      clickhouse: { x: 965, y: H / 2 + 125 },
    };

    const rCount = Math.max(1, robotNodes.length);
    const spanY = Math.min(300, rCount * 76);
    const startY = H / 2 - spanY / 2 + (rCount === 1 ? 0 : 0);
    robotNodes.forEach((r, idx) => {
      const y = rCount === 1 ? H / 2 : startY + (spanY * idx) / (rCount - 1);
      pos[r.id] = { x: 105, y };
    });

    return { W, H, nodes, links, pos };
  }, [data]);

  const selectedNode =
    selected?.type === 'node'
      ? data?.nodes.find((n) => n.id === selected.id) ?? null
      : null;
  const selectedLink =
    selected?.type === 'link'
      ? data?.links.find((l) => l.id === selected.id) ?? null
      : null;

  const history = selectedNode?.history ?? selectedLink?.history ?? [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--kg-text)]">
            <GitBranch className="h-4 w-4 text-[var(--kg-sky)]" />
            Communication Topology Explorer
          </h2>
          <p className="mt-0.5 text-xs text-[var(--kg-sub)]">
            Live directed node-link graph from ESP32 robots through Hardware Gateway, NATS JetStream, Swarm Brain, App Service, and ClickHouse.
          </p>
        </div>
        <button
          onClick={() => void fetchTopology()}
          className="kg-btn flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--kg-sky)]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </div>

      {error && (
        <div className="kg-well flex items-center gap-2 rounded-xl border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>Topology API unavailable ({error}). Ensure App Service is running on {API_BASE}.</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        {/* Directed Node-Link Graph */}
        <div className={`kg-card rounded-2xl p-3.5 ${selected ? 'xl:col-span-8' : 'xl:col-span-12'}`}>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-3 font-mono text-[10px]">
              <span className="flex items-center gap-1.5 text-[var(--kg-sub)]">
                <span className="h-2 w-2 rounded-full bg-emerald-400" /> Healthy
              </span>
              <span className="flex items-center gap-1.5 text-[var(--kg-sub)]">
                <span className="h-2 w-2 rounded-full bg-amber-400" /> Degraded
              </span>
              <span className="flex items-center gap-1.5 text-[var(--kg-sub)]">
                <span className="h-2 w-2 rounded-full bg-rose-400" /> Disconnected
              </span>
            </div>
            <span className="font-mono text-[10px] text-[var(--kg-muted)]">
              Click any node or link to inspect measured telemetry
            </span>
          </div>

          <div className="kg-well overflow-x-auto rounded-xl">
            <svg
              viewBox={`0 0 ${layout.W} ${layout.H}`}
              className="block h-[390px] w-full min-w-[780px] select-none"
            >
              <defs>
                <marker id="arrow-healthy" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#10b981" />
                </marker>
                <marker id="arrow-degraded" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#f59e0b" />
                </marker>
                <marker id="arrow-disconnected" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1 L 10 5 L 0 9 z" fill="#f43f5e" />
                </marker>
              </defs>

              {/* Directed Links */}
              {layout.links.map((link) => {
                const a = layout.pos[link.source];
                const b = layout.pos[link.target];
                if (!a || !b) return null;
                const dx = b.x - a.x;
                const dy = b.y - a.y;
                const dist = Math.hypot(dx, dy) || 1;
                const ux = dx / dist;
                const uy = dy / dist;
                const x1 = a.x + ux * 64;
                const y1 = a.y + uy * 26;
                const x2 = b.x - ux * 68;
                const y2 = b.y - uy * 28;
                const mx = (x1 + x2) / 2;
                const my = (y1 + y2) / 2;

                const st = HEALTH_STYLE[link.status] ?? HEALTH_STYLE.disconnected;
                const isSel = selected?.type === 'link' && selected.id === link.id;
                const p50 =
                  link.latency_ms && typeof link.latency_ms.p50_ms === 'number'
                    ? `${link.latency_ms.p50_ms.toFixed(1)}ms`
                    : link.inter_arrival_jitter_ms != null
                    ? `±${link.inter_arrival_jitter_ms.toFixed(1)}ms`
                    : `${link.throughput_msg_s.toFixed(0)}/s`;

                return (
                  <g
                    key={link.id}
                    onClick={() => setSelected({ type: 'link', id: link.id })}
                    className="cursor-pointer"
                  >
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke="transparent"
                      strokeWidth={16}
                    />
                    <line
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                      stroke={st.stroke}
                      strokeWidth={isSel ? 3.2 : 2}
                      strokeDasharray={link.status === 'disconnected' ? '5 5' : undefined}
                      markerEnd={`url(#arrow-${link.status})`}
                      opacity={isSel ? 1 : 0.82}
                    />
                    <rect
                      x={mx - 30}
                      y={my - 10}
                      width={60}
                      height={20}
                      rx={6}
                      fill="var(--kg-canvas)"
                      stroke={isSel ? '#38bdf8' : st.stroke}
                      strokeWidth={isSel ? 1.6 : 1}
                    />
                    <text
                      x={mx}
                      y={my + 3.5}
                      textAnchor="middle"
                      fill="var(--kg-text)"
                      fontSize={9.5}
                      fontFamily="JetBrains Mono, monospace"
                      fontWeight={600}
                    >
                      {p50}
                    </text>
                  </g>
                );
              })}

              {/* Nodes */}
              {layout.nodes.map((node) => {
                const p = layout.pos[node.id];
                if (!p) return null;
                const st = HEALTH_STYLE[node.status] ?? HEALTH_STYLE.disconnected;
                const isSel = selected?.type === 'node' && selected.id === node.id;
                return (
                  <g
                    key={node.id}
                    transform={`translate(${p.x - 62}, ${p.y - 26})`}
                    onClick={() => setSelected({ type: 'node', id: node.id })}
                    className="cursor-pointer"
                  >
                    <rect
                      width={124}
                      height={52}
                      rx={12}
                      fill="var(--kg-glass-solid)"
                      stroke={isSel ? '#38bdf8' : st.stroke}
                      strokeWidth={isSel ? 2.4 : 1.4}
                    />
                    <circle cx={14} cy={17} r={4} fill={st.stroke} />
                    <text
                      x={24}
                      y={21}
                      fill="var(--kg-text)"
                      fontSize={11}
                      fontFamily="Inter, sans-serif"
                      fontWeight={600}
                    >
                      {node.label.length > 14 ? `${node.label.slice(0, 13)}…` : node.label}
                    </text>
                    <text
                      x={12}
                      y={39}
                      fill="var(--kg-muted)"
                      fontSize={9}
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {node.kind === 'robot'
                        ? `${fmtVal(node.metrics.packet_rate_hz)} Hz · ${fmtVal(node.metrics.uptime_pct)}%`
                        : node.status.toUpperCase()}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {data?.clock_note && (
            <div className="mt-2.5 flex items-center gap-1.5 text-[11px] text-[var(--kg-muted)]">
              <Info className="h-3.5 w-3.5 shrink-0 text-[var(--kg-sky)]" />
              <span>{data.clock_note}</span>
            </div>
          )}
        </div>

        {/* Right Inspection Drawer */}
        {(selectedNode || selectedLink) && (
          <aside className="kg-card flex flex-col gap-3 rounded-2xl p-4 xl:col-span-4">
            <div className="flex items-start justify-between gap-2 border-b border-[var(--kg-border)] pb-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  {selectedNode ? (
                    selectedNode.kind === 'robot' ? (
                      <Radio className="h-4 w-4 text-[var(--kg-sky)]" />
                    ) : selectedNode.kind === 'database' ? (
                      <Database className="h-4 w-4 text-[var(--kg-indigo)]" />
                    ) : selectedNode.kind === 'broker' ? (
                      <Network className="h-4 w-4 text-[var(--kg-indigo)]" />
                    ) : (
                      <Server className="h-4 w-4 text-[var(--kg-sky)]" />
                    )
                  ) : (
                    <GitBranch className="h-4 w-4 text-[var(--kg-sky)]" />
                  )}
                  <h3 className="truncate font-mono text-xs font-bold text-[var(--kg-text)]">
                    {selectedNode ? selectedNode.label : selectedLink?.id}
                  </h3>
                </div>
                <div className="mt-1 font-mono text-[10px] text-[var(--kg-muted)]">
                  {selectedNode ? selectedNode.protocol : selectedLink?.protocol}
                </div>
              </div>
              <button
                onClick={() => setSelected(null)}
                aria-label="Close inspector"
                className="kg-btn cursor-pointer rounded-md p-1 text-[var(--kg-muted)] hover:text-[var(--kg-text)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--kg-muted)]">Measured Status</span>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                  HEALTH_STYLE[(selectedNode ?? selectedLink)!.status]?.badge ?? ''
                }`}
              >
                <CheckCircle2 className="h-3 w-3" />
                {(selectedNode ?? selectedLink)!.status}
              </span>
            </div>

            {/* Mini Trend Sparklines when available */}
            {history.length >= 2 && (
              <div className="kg-well grid grid-cols-2 gap-2.5 rounded-xl p-2.5">
                <div>
                  <div className="mb-1 font-mono text-[9.5px] text-[var(--kg-muted)]">
                    PACKET RATE (Hz)
                  </div>
                  <Sparkline
                    values={history.map((h) => h.rate_hz)}
                    stroke="#38bdf8"
                    width={120}
                    height={28}
                  />
                </div>
                <div>
                  <div className="mb-1 font-mono text-[9.5px] text-[var(--kg-muted)]">
                    JITTER (ms)
                  </div>
                  <Sparkline
                    values={history.map((h) => h.jitter_ms)}
                    stroke="#f59e0b"
                    width={120}
                    height={28}
                  />
                </div>
              </div>
            )}

            {/* Exact Key-Value Measured Telemetry */}
            <div className="kg-well max-h-[260px] space-y-1.5 overflow-y-auto rounded-xl p-3 font-mono text-[10.5px] tabular-nums">
              {selectedNode &&
                Object.entries(selectedNode.metrics).map(([k, v]) => (
                  <div key={k} className="flex items-start justify-between gap-3 border-b border-[var(--kg-border)]/50 pb-1 last:border-0 last:pb-0">
                    <span className="text-[var(--kg-muted)]">{k}</span>
                    <span className="text-right font-semibold text-[var(--kg-text)] break-all">
                      {fmtVal(v)}
                    </span>
                  </div>
                ))}

              {selectedLink && (
                <>
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--kg-muted)]">throughput_msg_s</span>
                    <span className="font-semibold text-[var(--kg-text)]">
                      {selectedLink.throughput_msg_s.toFixed(1)} msg/s
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--kg-muted)]">latency_measurement</span>
                    <span className="text-right font-semibold text-[var(--kg-sky)]">
                      {selectedLink.latency_measurement}
                    </span>
                  </div>
                  {selectedLink.latency_ms &&
                    Object.entries(selectedLink.latency_ms).map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-2">
                        <span className="text-[var(--kg-muted)]">latency.{k}</span>
                        <span className="font-semibold text-[var(--kg-text)]">{fmtVal(v)}</span>
                      </div>
                    ))}
                  {selectedLink.inter_arrival_jitter_ms !== undefined && (
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--kg-muted)]">inter_arrival_jitter_ms</span>
                      <span className="font-semibold text-[var(--kg-text)]">
                        {fmtVal(selectedLink.inter_arrival_jitter_ms)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2">
                    <span className="text-[var(--kg-muted)]">detected_seq_gaps_60s</span>
                    <span className="font-semibold text-[var(--kg-text)]">
                      {selectedLink.seq_gap_rate_60s}
                    </span>
                  </div>
                </>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
