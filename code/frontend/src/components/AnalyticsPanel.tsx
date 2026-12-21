import React, { useCallback, useEffect, useId, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  Clock,
  Play,
  RefreshCw,
  Search,
  Square,
  TrendingUp,
} from 'lucide-react';
import type {
  CompareAnalyticsResponse,
  SessionAnalytics,
  SessionItem,
} from '../types';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000';

interface AnalyticsPanelProps {
  isReplaying: boolean;
  replaySessionId: string;
  onStartReplay: (sessionId: string, speed: number) => Promise<void>;
  onStopReplay: () => Promise<void>;
}

const DeltaChip: React.FC<{ value: number; unit?: string; lowerIsBetter?: boolean }> = ({
  value,
  unit = '',
  lowerIsBetter = true,
}) => {
  const isGood = lowerIsBetter ? value <= 0 : value >= 0;
  const sign = value > 0 ? '+' : '';
  return (
    <span
      className="inline-flex items-center rounded-sm px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums"
      style={{
        color:
          value === 0
            ? 'var(--text-muted)'
            : isGood
            ? 'var(--status-online)'
            : 'var(--status-offline)',
        backgroundColor:
          value === 0
            ? 'var(--bg-surface)'
            : isGood
            ? 'rgba(16, 185, 129, 0.12)'
            : 'rgba(244, 63, 94, 0.12)',
      }}
    >
      {sign}
      {value}
      {unit}
    </span>
  );
};

const TimeSeriesChart: React.FC<{
  series: SessionAnalytics['timeseries_1s'];
}> = ({ series }) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const pktGradId = useId().replace(/:/g, '') + 'p';
  const latGradId = useId().replace(/:/g, '') + 'l';

  if (series.length < 2) {
    return (
      <div className="flex h-40 items-center justify-center rounded-md border border-dashed border-[var(--border-subtle)] text-xs text-[var(--text-muted)]">
        Not enough 1-second buckets to render time-series rollup.
      </div>
    );
  }

  const W = 720;
  const H = 170;
  const padL = 40;
  const padR = 14;
  const padT = 16;
  const padB = 22;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;

  const maxPkt = Math.max(1, ...series.map((d) => d.packet_count));
  const maxLat = Math.max(0.5, ...series.map((d) => d.p95_e2e_latency_ms));

  const getCoord = (i: number, val: number, maxVal: number) => ({
    x: padL + (i / (series.length - 1)) * innerW,
    y: padT + (1 - val / maxVal) * innerH,
  });

  const pktLine = series
    .map((d, i) => {
      const { x, y } = getCoord(i, d.packet_count, maxPkt);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const pktArea = `${padL},${H - padB} ${pktLine} ${W - padR},${H - padB}`;

  const latLine = series
    .map((d, i) => {
      const { x, y } = getCoord(i, d.p95_e2e_latency_ms, maxLat);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const latArea = `${padL},${H - padB} ${latLine} ${W - padR},${H - padB}`;

  const hovered = hoverIdx !== null ? series[hoverIdx] : null;
  const hx = hoverIdx !== null ? getCoord(hoverIdx, 0, 1).x : 0;

  return (
    <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
          <TrendingUp className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
          <span>1-second materialized rollup ({series.length}s)</span>
        </div>
        <div className="flex flex-wrap items-center gap-4 font-mono text-[10.5px] tabular-nums">
          {hovered ? (
            <span className="rounded-sm border border-[var(--border-strong)] bg-[var(--bg-shell)] px-2 py-0.5 font-semibold text-[var(--text-primary)]">
              {hovered.bucket_sec ? hovered.bucket_sec.slice(11, 19) : ''} ·{' '}
              <span className="text-[var(--accent-primary)]">{hovered.packet_count} pkt/s</span> ·{' '}
              <span className="text-[var(--status-stale)]">p95 {hovered.p95_e2e_latency_ms} ms</span>
            </span>
          ) : (
            <>
              <span className="inline-flex items-center gap-1.5 text-[var(--accent-primary)]">
                <span className="h-2 w-2 rounded-full bg-[var(--accent-primary)]" /> Rate (peak {maxPkt}/s)
              </span>
              <span className="inline-flex items-center gap-1.5 text-[var(--status-stale)]">
                <span className="h-2 w-2 rounded-full bg-[var(--status-stale)]" /> p95 latency (peak {maxLat.toFixed(2)} ms)
              </span>
            </>
          )}
        </div>
      </div>

      <div className="relative h-44 w-full overflow-hidden">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="block h-full w-full cursor-crosshair"
          onMouseLeave={() => setHoverIdx(null)}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = Math.max(0, Math.min(1, (e.clientX - rect.left - (padL / W) * rect.width) / ((innerW / W) * rect.width)));
            const idx = Math.round(relX * (series.length - 1));
            setHoverIdx(Math.max(0, Math.min(series.length - 1, idx)));
          }}
        >
          <defs>
            <linearGradient id={pktGradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.22" />
              <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0.0" />
            </linearGradient>
            <linearGradient id={latGradId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {[0, 0.5, 1].map((f) => {
            const y = padT + f * innerH;
            const labelVal = Math.round((1 - f) * maxPkt);
            return (
              <g key={f}>
                <line
                  x1={padL}
                  y1={y}
                  x2={W - padR}
                  y2={y}
                  stroke="currentColor"
                  vectorEffect="non-scaling-stroke"
                  className="text-slate-300/60 dark:text-slate-800"
                  strokeDasharray="3 3"
                />
                <text
                  x={padL - 6}
                  y={y + 3}
                  textAnchor="end"
                  fill="currentColor"
                  className="text-slate-500"
                  fontSize={9}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {labelVal}
                </text>
              </g>
            );
          })}

          <polygon fill={`url(#${pktGradId})`} points={pktArea} />
          <polygon fill={`url(#${latGradId})`} points={latArea} />
          <polyline
            fill="none"
            stroke="#0ea5e9"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
            points={pktLine}
          />
          <polyline
            fill="none"
            stroke="#f59e0b"
            strokeWidth="1.8"
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
            points={latLine}
          />

          {hoverIdx !== null && hovered && (
            <line
              x1={hx}
              y1={padT}
              x2={hx}
              y2={H - padB}
              stroke="#64748b"
              strokeWidth="1"
              vectorEffect="non-scaling-stroke"
              strokeDasharray="2 2"
            />
          )}
        </svg>
      </div>
    </div>
  );
};

export const AnalyticsPanel: React.FC<AnalyticsPanelProps> = ({
  isReplaying,
  replaySessionId,
  onStartReplay,
  onStopReplay,
}) => {
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [replaySpeed, setReplaySpeed] = useState<number>(1.0);
  const [search, setSearch] = useState('');

  const [selectedA, setSelectedA] = useState<string>('');
  const [selectedB, setSelectedB] = useState<string>('');

  const [singleAnalytics, setSingleAnalytics] = useState<SessionAnalytics | null>(null);
  const [compareData, setCompareData] = useState<CompareAnalyticsResponse | null>(null);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/sessions`);
      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        throw new Error(errBody?.detail || `HTTP ${res.status}`);
      }
      const data = await res.json();
      setSessions(data.sessions || []);
    } catch (err) {
      setError(`Could not load ClickHouse sessions: ${String(err)}`);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const loadSingle = async (sid: string) => {
    setSelectedA(sid);
    setSelectedB('');
    setCompareData(null);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/sessions/${encodeURIComponent(sid)}/analytics`);
      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        throw new Error(errBody?.detail || `HTTP ${res.status}`);
      }
      setSingleAnalytics(await res.json());
    } catch (err) {
      setError(`Failed to fetch analytics: ${String(err)}`);
    }
  };

  const runCompare = async () => {
    if (!selectedA || !selectedB || selectedA === selectedB) return;
    setSingleAnalytics(null);
    setError(null);
    try {
      const res = await fetch(
        `${API_BASE}/api/sessions/compare?a=${encodeURIComponent(selectedA)}&b=${encodeURIComponent(selectedB)}`
      );
      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        throw new Error(errBody?.detail || `HTTP ${res.status}`);
      }
      setCompareData(await res.json());
    } catch (err) {
      setError(`Comparison failed: ${String(err)}`);
    }
  };

  const filteredSessions = sessions.filter(
    (s) =>
      s.name.toLowerCase().includes(search.toLowerCase()) ||
      s.session_id.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <div className="flex flex-col gap-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-3">
        <div className="relative min-w-[220px] max-w-sm flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter sessions by name or ID..."
            className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1.5 pl-9 pr-3 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[11px]">
            <Clock className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <label htmlFor="replay-speed" className="text-[var(--text-muted)]">
              SPEED
            </label>
            <select
              id="replay-speed"
              value={replaySpeed}
              onChange={(e) => setReplaySpeed(Number(e.target.value))}
              className="cursor-pointer bg-transparent font-semibold text-[var(--text-primary)] focus:outline-none"
            >
              <option value={0.5} className="bg-[var(--bg-shell)]">0.5x</option>
              <option value={1} className="bg-[var(--bg-shell)]">1.0x</option>
              <option value={2} className="bg-[var(--bg-shell)]">2.0x</option>
            </select>
          </div>

          <button
            onClick={() => void loadSessions()}
            className="flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-rose-500/35 bg-rose-500/10 px-4 py-2.5 font-mono text-xs text-rose-600 dark:text-rose-200">
          {error}
        </div>
      )}

      {/* A/B Compare Bar */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-3 text-xs">
        <div className="flex items-center gap-2 font-semibold text-[var(--text-primary)]">
          <ArrowLeftRight className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
          <span>A/B compare</span>
        </div>
        <select
          value={selectedA}
          onChange={(e) => setSelectedA(e.target.value)}
          aria-label="Select Run A"
          className="cursor-pointer rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
        >
          <option value="">Select run A...</option>
          {sessions.map((s) => (
            <option key={s.session_id} value={s.session_id}>
              {s.name} ({s.row_count} pkts)
            </option>
          ))}
        </select>
        <span className="font-mono text-[10px] text-[var(--text-muted)]">VS</span>
        <select
          value={selectedB}
          onChange={(e) => setSelectedB(e.target.value)}
          aria-label="Select Run B"
          className="cursor-pointer rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent-primary)] focus:outline-none"
        >
          <option value="">Select run B...</option>
          {sessions.map((s) => (
            <option key={s.session_id} value={s.session_id}>
              {s.name} ({s.row_count} pkts)
            </option>
          ))}
        </select>
        <button
          disabled={!selectedA || !selectedB || selectedA === selectedB}
          onClick={() => void runCompare()}
          className="cursor-pointer rounded-md border border-[var(--border-strong)] bg-[var(--accent-soft)] px-3 py-1.5 font-mono text-[11px] font-semibold text-[var(--accent-primary)] transition-colors hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-40"
        >
          COMPARE
        </button>
      </div>

      {/* Sessions Table */}
      <div className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-shell)]">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
              <tr>
                <th className="px-4 py-2.5 font-medium">Session</th>
                <th className="px-4 py-2.5 font-medium">Status</th>
                <th className="px-4 py-2.5 font-medium">Nodes</th>
                <th className="px-4 py-2.5 font-medium">Packets</th>
                <th className="px-4 py-2.5 font-medium">Started (UTC)</th>
                <th className="px-4 py-2.5 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {filteredSessions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-[var(--text-muted)]">
                    {sessions.length === 0
                      ? 'No recorded sessions yet. Use REC in the command ribbon while robots are streaming.'
                      : 'No sessions match your filter.'}
                  </td>
                </tr>
              ) : (
                filteredSessions.map((s) => {
                  const thisReplaying = isReplaying && replaySessionId === s.session_id;
                  return (
                    <tr
                      key={s.session_id}
                      className="transition-colors hover:bg-[var(--bg-surface)]"
                    >
                      <td className="px-4 py-2.5">
                        <div className="font-semibold text-[var(--text-primary)]">{s.name}</div>
                        <div className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                          {s.session_id}
                        </div>
                      </td>
                      <td className="px-4 py-2.5">
                        <span
                          className="inline-flex rounded-sm px-2 py-0.5 font-mono text-[10px] font-semibold"
                          style={{
                            color: s.status === 'RECORDING' ? 'var(--status-offline)' : 'var(--status-online)',
                            backgroundColor:
                              s.status === 'RECORDING'
                                ? 'rgba(244, 63, 94, 0.12)'
                                : 'rgba(16, 185, 129, 0.12)',
                          }}
                        >
                          {s.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-[var(--text-secondary)]">
                        {s.robot_count}
                      </td>
                      <td className="px-4 py-2.5 font-mono font-semibold tabular-nums text-[var(--text-primary)]">
                        {s.row_count.toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                        {s.started_at ? s.started_at.slice(0, 19).replace('T', ' ') : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => void loadSingle(s.session_id)}
                            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-[10px] font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
                          >
                            <BarChart3 className="h-3 w-3" />
                            INSPECT
                          </button>
                          {thisReplaying ? (
                            <button
                              onClick={() => void onStopReplay()}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 font-mono text-[10px] font-semibold text-amber-600 dark:text-amber-200"
                            >
                              <Square className="h-2.5 w-2.5 fill-current" />
                              STOP
                            </button>
                          ) : (
                            <button
                              disabled={s.row_count === 0}
                              onClick={() => void onStartReplay(s.session_id, replaySpeed)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-indigo-500/35 bg-indigo-500/10 px-2.5 py-1 font-mono text-[10px] font-semibold text-indigo-600 transition-colors hover:bg-indigo-500/20 disabled:cursor-not-allowed disabled:opacity-40 dark:text-indigo-300"
                            >
                              <Play className="h-2.5 w-2.5 fill-current" />
                              REPLAY
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Single Session Report */}
      {singleAnalytics && (
        <section className="flex flex-col gap-4 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)]">
                {singleAnalytics.session.name}
              </h3>
              <p className="font-mono text-[10.5px] text-[var(--text-muted)]">
                {singleAnalytics.session.session_id}
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5 font-mono text-[11px] tabular-nums">
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1">
                <span className="text-[var(--text-muted)]">p50/p95/p99 </span>
                <strong className="text-[var(--accent-primary)]">
                  {singleAnalytics.summary.p50_ms} / {singleAnalytics.summary.p95_ms} /{' '}
                  {singleAnalytics.summary.p99_ms} ms
                </strong>
              </div>
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1">
                <span className="text-[var(--text-muted)]">DROPS </span>
                <strong className="text-[var(--status-stale)]">
                  {singleAnalytics.summary.total_dropped_seq}
                </strong>
              </div>
            </div>
          </div>

          <TimeSeriesChart series={singleAnalytics.timeseries_1s} />

          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono text-[11px] tabular-nums">
              <thead className="border-b border-[var(--border-subtle)] text-[10px] uppercase text-[var(--text-muted)]">
                <tr>
                  <th className="py-2 pr-3 font-medium">Robot</th>
                  <th className="py-2 pr-3 font-medium">Packets</th>
                  <th className="py-2 pr-3 font-medium">Rate</th>
                  <th className="py-2 pr-3 font-medium">Drops</th>
                  <th className="py-2 pr-3 font-medium">p50/p95/p99 (ms)</th>
                  <th className="py-2 pr-3 font-medium">Hop (GW→BR / BR→AP)</th>
                  <th className="py-2 pr-3 font-medium">IMU σ (ax / gz)</th>
                  <th className="py-2 font-medium">UWB min/avg/max</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {singleAnalytics.per_robot.map((r) => {
                  const totalHop = Math.max(0.01, r.avg_gw_to_brain_ms + r.avg_brain_to_app_ms);
                  const gwPct = (r.avg_gw_to_brain_ms / totalHop) * 100;
                  return (
                    <tr key={r.assigned_id}>
                      <td className="py-2.5 pr-3 font-semibold text-[var(--accent-primary)]">
                        {r.assigned_id}
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--text-primary)]">{r.packet_count}</td>
                      <td className="py-2.5 pr-3 text-[var(--status-online)]">
                        {r.avg_packet_rate_hz} Hz
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--status-stale)]">
                        {r.dropped_seq_count}
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--text-primary)]">
                        {r.latency_p50_ms} / {r.latency_p95_ms} / {r.latency_p99_ms}
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="flex flex-col gap-1">
                          <span className="text-[10px] text-[var(--text-secondary)]">
                            {r.avg_gw_to_brain_ms} / {r.avg_brain_to_app_ms} ms
                          </span>
                          <div className="flex h-1 w-24 overflow-hidden rounded-full bg-[var(--border-subtle)]">
                            <div className="h-full bg-sky-500" style={{ width: `${gwPct}%` }} />
                            <div className="h-full bg-indigo-500" style={{ width: `${100 - gwPct}%` }} />
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-[var(--signal-gyro)]">
                        {r.imu_noise.ax_std} / {r.imu_noise.gz_std}
                      </td>
                      <td className="py-2.5 text-[var(--text-primary)]">
                        {r.uwb_stats.min_m} / {r.uwb_stats.avg_m} / {r.uwb_stats.max_m} m
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* A/B Comparison */}
      {compareData && (
        <section className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-shell)] p-4 text-xs">
          <h3 className="mb-3 text-sm font-bold text-[var(--text-primary)]">
            A/B comparison:{' '}
            <span className="text-[var(--accent-primary)]">{compareData.session_a.session.name}</span>{' '}
            <span className="text-[var(--text-muted)]">vs</span>{' '}
            <span className="text-[var(--signal-gyro)]">{compareData.session_b.session.name}</span>
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono text-[11px] tabular-nums">
              <thead className="border-b border-[var(--border-subtle)] text-[10px] uppercase text-[var(--text-muted)]">
                <tr>
                  <th className="py-2 pr-4 font-medium">Metric</th>
                  <th className="py-2 pr-4 font-medium">Run A</th>
                  <th className="py-2 pr-4 font-medium">Run B</th>
                  <th className="py-2 font-medium">Delta (B − A)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                <tr>
                  <td className="py-2 pr-4 font-sans text-[var(--text-secondary)]">Total packets</td>
                  <td className="py-2 pr-4 text-[var(--text-primary)]">{compareData.session_a.summary.total_packets}</td>
                  <td className="py-2 pr-4 text-[var(--text-primary)]">{compareData.session_b.summary.total_packets}</td>
                  <td className="py-2 text-[var(--text-secondary)]">
                    {compareData.session_b.summary.total_packets -
                      compareData.session_a.summary.total_packets}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 font-sans text-[var(--text-secondary)]">Latency p50 (ms)</td>
                  <td className="py-2 pr-4 text-[var(--text-primary)]">{compareData.session_a.summary.p50_ms}</td>
                  <td className="py-2 pr-4 text-[var(--text-primary)]">{compareData.session_b.summary.p50_ms}</td>
                  <td className="py-2"><DeltaChip value={compareData.deltas.p50_ms} unit=" ms" /></td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 font-sans text-[var(--text-secondary)]">Latency p95 (ms)</td>
                  <td className="py-2 pr-4 text-[var(--text-primary)]">{compareData.session_a.summary.p95_ms}</td>
                  <td className="py-2 pr-4 text-[var(--text-primary)]">{compareData.session_b.summary.p95_ms}</td>
                  <td className="py-2"><DeltaChip value={compareData.deltas.p95_ms} unit=" ms" /></td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 font-sans text-[var(--text-secondary)]">Latency p99 (ms)</td>
                  <td className="py-2 pr-4 text-[var(--text-primary)]">{compareData.session_a.summary.p99_ms}</td>
                  <td className="py-2 pr-4 text-[var(--text-primary)]">{compareData.session_b.summary.p99_ms}</td>
                  <td className="py-2"><DeltaChip value={compareData.deltas.p99_ms} unit=" ms" /></td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 font-sans text-[var(--text-secondary)]">Dropped sequence count</td>
                  <td className="py-2 pr-4 text-[var(--text-primary)]">{compareData.session_a.summary.total_dropped_seq}</td>
                  <td className="py-2 pr-4 text-[var(--text-primary)]">{compareData.session_b.summary.total_dropped_seq}</td>
                  <td className="py-2"><DeltaChip value={compareData.deltas.total_dropped_seq} /></td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 font-sans text-[var(--text-secondary)]">IMU accel noise (ax σ)</td>
                  <td className="py-2 pr-4 text-[var(--text-primary)]">{compareData.session_a.summary.accel_ax_std}</td>
                  <td className="py-2 pr-4 text-[var(--text-primary)]">{compareData.session_b.summary.accel_ax_std}</td>
                  <td className="py-2"><DeltaChip value={compareData.deltas.accel_ax_std} /></td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 font-sans text-[var(--text-secondary)]">IMU gyro noise (gz σ)</td>
                  <td className="py-2 pr-4 text-[var(--text-primary)]">{compareData.session_a.summary.gyro_gz_std}</td>
                  <td className="py-2 pr-4 text-[var(--text-primary)]">{compareData.session_b.summary.gyro_gz_std}</td>
                  <td className="py-2"><DeltaChip value={compareData.deltas.gyro_gz_std} /></td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 font-sans text-[var(--text-secondary)]">Avg UWB distance (m)</td>
                  <td className="py-2 pr-4 text-[var(--text-primary)]">{compareData.session_a.summary.avg_uwb_distance_m}</td>
                  <td className="py-2 pr-4 text-[var(--text-primary)]">{compareData.session_b.summary.avg_uwb_distance_m}</td>
                  <td className="py-2"><DeltaChip value={compareData.deltas.avg_uwb_distance_m} unit=" m" lowerIsBetter={false} /></td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
