import React, { useCallback, useEffect, useState } from 'react';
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

const DeltaCell: React.FC<{ value: number; unit?: string; lowerIsBetter?: boolean }> = ({
  value,
  unit = '',
  lowerIsBetter = true,
}) => {
  const isGood = lowerIsBetter ? value <= 0 : value >= 0;
  const sign = value > 0 ? '+' : '';
  return (
    <span
      className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold tabular-nums ${
        value === 0
          ? 'bg-slate-800 text-slate-400'
          : isGood
          ? 'bg-emerald-500/12 text-emerald-300 ring-1 ring-emerald-500/30'
          : 'bg-rose-500/12 text-rose-300 ring-1 ring-rose-500/30'
      }`}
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

  if (series.length < 2) {
    return (
      <div className="flex h-36 items-center justify-center rounded-xl border border-dashed border-slate-300 text-xs text-slate-500 dark:border-slate-800">
        Not enough 1-second buckets to render a time-series chart.
      </div>
    );
  }

  const W = 720;
  const H = 160;
  const padX = 12;
  const padY = 16;

  const maxPkt = Math.max(1, ...series.map((d) => d.packet_count));
  const maxLat = Math.max(0.5, ...series.map((d) => d.p95_e2e_latency_ms));

  const getCoord = (i: number, val: number, maxVal: number) => {
    const x = padX + (i / (series.length - 1)) * (W - padX * 2);
    const y = H - padY - (val / maxVal) * (H - padY * 2);
    return { x, y };
  };

  const pktPoints = series
    .map((d, i) => {
      const { x, y } = getCoord(i, d.packet_count, maxPkt);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const latPoints = series
    .map((d, i) => {
      const { x, y } = getCoord(i, d.p95_e2e_latency_ms, maxLat);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const hovered = hoverIdx !== null ? series[hoverIdx] : null;
  const hx = hoverIdx !== null ? getCoord(hoverIdx, 0, 1).x : 0;

  return (
    <div className="overflow-hidden rounded-xl border border-slate-200/90 bg-slate-50 p-3.5 dark:border-slate-800/80 dark:bg-[#060911]">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
          <TrendingUp className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
          <span>1-Second Materialized View Rollup ({series.length}s)</span>
        </div>
        <div className="flex flex-wrap items-center gap-4 tabular-nums">
          {hovered ? (
            <span className="rounded-md bg-white px-2 py-0.5 font-semibold text-slate-700 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-200 dark:ring-slate-700">
              {hovered.bucket_sec ? hovered.bucket_sec.slice(11, 19) : ''} ·{' '}
              <span className="text-sky-600 dark:text-sky-300">{hovered.packet_count} pkt/s</span> ·{' '}
              <span className="text-amber-600 dark:text-amber-300">p95 {hovered.p95_e2e_latency_ms} ms</span>
            </span>
          ) : (
            <>
              <span className="inline-flex items-center gap-1.5 font-medium text-sky-700 dark:text-sky-300">
                <span className="h-2 w-2 rounded-full bg-sky-500 dark:bg-sky-400" /> Packet Rate (peak {maxPkt}/s)
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 dark:text-amber-300">
                <span className="h-2 w-2 rounded-full bg-amber-500 dark:bg-amber-400" /> p95 Latency (peak {maxLat.toFixed(2)} ms)
              </span>
            </>
          )}
        </div>
      </div>

      <div className="relative h-36 w-full overflow-hidden rounded-lg">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="block h-full w-full cursor-crosshair"
          onMouseLeave={() => setHoverIdx(null)}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            const idx = Math.round(relX * (series.length - 1));
            setHoverIdx(Math.max(0, Math.min(series.length - 1, idx)));
          }}
        >
          {[0.25, 0.5, 0.75].map((f) => (
            <line
              key={f}
              x1={padX}
              y1={padY + f * (H - padY * 2)}
              x2={W - padX}
              y2={padY + f * (H - padY * 2)}
              stroke="currentColor"
              vectorEffect="non-scaling-stroke"
              className="text-slate-200 dark:text-slate-800/80"
              strokeDasharray="3 3"
            />
          ))}
          <polyline
            fill="none"
            stroke="#0ea5e9"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={pktPoints}
          />
          <polyline
            fill="none"
            stroke="#f59e0b"
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            strokeLinecap="round"
            strokeLinejoin="round"
            points={latPoints}
          />
          {hoverIdx !== null && hovered && (
            <line
              x1={hx}
              y1={padY}
              x2={hx}
              y2={H - padY}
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
    <div className="flex flex-col gap-5">
      {/* Toolbar: Search, Replay Speed, Refresh */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-[#0C121E]/90 p-3.5">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter sessions by name or ID..."
            className="w-full rounded-xl border border-slate-800 bg-slate-950/70 py-1.5 pl-9 pr-3 text-xs text-slate-200 placeholder-slate-500 focus:border-sky-500/50 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          <div className="flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-1.5">
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            <label htmlFor="replay-speed" className="font-medium text-slate-400">
              Replay speed
            </label>
            <select
              id="replay-speed"
              value={replaySpeed}
              onChange={(e) => setReplaySpeed(Number(e.target.value))}
              className="cursor-pointer bg-transparent font-semibold text-slate-100 focus:outline-none"
            >
              <option value={0.5} className="bg-slate-900">0.5x</option>
              <option value={1} className="bg-slate-900">1.0x</option>
              <option value={2} className="bg-slate-900">2.0x</option>
            </select>
          </div>

          <button
            onClick={() => void loadSessions()}
            className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 font-semibold text-slate-200 transition-colors hover:border-sky-500/40 hover:text-sky-200"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs font-medium text-rose-200">
          {error}
        </div>
      )}

      {/* A/B Compare Selector Bar */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-800/80 bg-[#0C121E]/90 p-3.5 text-xs">
        <div className="flex items-center gap-2 font-semibold text-slate-200">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-500/10 text-sky-400">
            <ArrowLeftRight className="h-3.5 w-3.5" />
          </span>
          <span>A/B Run Comparison</span>
        </div>
        <select
          value={selectedA}
          onChange={(e) => setSelectedA(e.target.value)}
          aria-label="Select Run A"
          className="cursor-pointer rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-slate-200 focus:border-sky-500/50 focus:outline-none"
        >
          <option value="">Select Run A...</option>
          {sessions.map((s) => (
            <option key={s.session_id} value={s.session_id}>
              {s.name} ({s.row_count} pkts)
            </option>
          ))}
        </select>
        <span className="font-medium text-slate-500">vs</span>
        <select
          value={selectedB}
          onChange={(e) => setSelectedB(e.target.value)}
          aria-label="Select Run B"
          className="cursor-pointer rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-1.5 text-slate-200 focus:border-sky-500/50 focus:outline-none"
        >
          <option value="">Select Run B...</option>
          {sessions.map((s) => (
            <option key={s.session_id} value={s.session_id}>
              {s.name} ({s.row_count} pkts)
            </option>
          ))}
        </select>
        <button
          disabled={!selectedA || !selectedB || selectedA === selectedB}
          onClick={() => void runCompare()}
          className="cursor-pointer rounded-xl bg-sky-500/15 px-3.5 py-1.5 font-semibold text-sky-200 ring-1 ring-sky-500/40 transition-colors hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Compare A vs B
        </button>
      </div>

      {/* Recorded Sessions Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-800/80 bg-[#0C121E]/90">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800/80 bg-slate-950/60 text-[11px] font-semibold text-slate-400">
              <tr>
                <th className="px-4 py-3">Session Name</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Nodes</th>
                <th className="px-4 py-3">Packets</th>
                <th className="px-4 py-3">Started (UTC)</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filteredSessions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-400">
                    {sessions.length === 0
                      ? 'No recorded sessions yet. Click Start Recording in the top bar while robots are streaming.'
                      : 'No sessions match your search filter.'}
                  </td>
                </tr>
              ) : (
                filteredSessions.map((s) => {
                  const thisReplaying = isReplaying && replaySessionId === s.session_id;
                  return (
                    <tr key={s.session_id} className="transition-colors hover:bg-slate-800/30">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-100">{s.name}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
                          {s.session_id}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ${
                            s.status === 'RECORDING'
                              ? 'bg-rose-500/15 text-rose-300 ring-rose-500/30'
                              : 'bg-emerald-500/12 text-emerald-300 ring-emerald-500/30'
                          }`}
                        >
                          {s.status === 'RECORDING' ? 'Recording' : 'Completed'}
                        </span>
                      </td>
                      <td className="px-4 py-3 font-medium tabular-nums text-slate-300">
                        {s.robot_count}
                      </td>
                      <td className="px-4 py-3 font-medium tabular-nums text-slate-200">
                        {s.row_count.toLocaleString()}
                      </td>
                      <td className="px-4 py-3 tabular-nums text-slate-400">
                        {s.started_at ? s.started_at.slice(0, 19).replace('T', ' ') : '—'}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            onClick={() => void loadSingle(s.session_id)}
                            className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-slate-200 transition-colors hover:border-sky-500/40 hover:text-sky-200"
                          >
                            <BarChart3 className="h-3 w-3 text-sky-400" />
                            Inspect
                          </button>
                          {thisReplaying ? (
                            <button
                              onClick={() => void onStopReplay()}
                              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 ring-1 ring-amber-500/40"
                            >
                              <Square className="h-3 w-3 fill-current" />
                              Stop
                            </button>
                          ) : (
                            <button
                              disabled={s.row_count === 0}
                              onClick={() => void onStartReplay(s.session_id, replaySpeed)}
                              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-indigo-500/15 px-2.5 py-1 text-[11px] font-semibold text-indigo-200 ring-1 ring-indigo-500/40 transition-colors hover:bg-indigo-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              <Play className="h-3 w-3 fill-current" />
                              Replay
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

      {/* Single Session Detailed Analytics */}
      {singleAnalytics && (
        <section className="flex flex-col gap-4 rounded-2xl border border-slate-800/80 bg-[#0C121E]/95 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-3.5">
            <div>
              <h3 className="text-sm font-bold tracking-tight text-slate-100">
                Session Report: {singleAnalytics.session.name}
              </h3>
              <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
                {singleAnalytics.session.session_id}
              </p>
            </div>
            <div className="flex flex-wrap gap-4 text-xs tabular-nums">
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-1.5">
                <span className="text-slate-400">p50 / p95 / p99: </span>
                <strong className="font-semibold text-sky-200">
                  {singleAnalytics.summary.p50_ms} / {singleAnalytics.summary.p95_ms} /{' '}
                  {singleAnalytics.summary.p99_ms} ms
                </strong>
              </div>
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-1.5">
                <span className="text-slate-400">Dropped sequences: </span>
                <strong className="font-semibold text-amber-300">
                  {singleAnalytics.summary.total_dropped_seq}
                </strong>
              </div>
            </div>
          </div>

          <TimeSeriesChart series={singleAnalytics.timeseries_1s} />

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="border-b border-slate-800 text-[11px] font-semibold text-slate-400">
                <tr>
                  <th className="py-2.5 pr-3">Robot</th>
                  <th className="py-2.5 pr-3">Packets</th>
                  <th className="py-2.5 pr-3">Rate (Hz)</th>
                  <th className="py-2.5 pr-3">Dropped</th>
                  <th className="py-2.5 pr-3">p50 / p95 / p99 (ms)</th>
                  <th className="py-2.5 pr-3">IMU Noise (ax / gz σ)</th>
                  <th className="py-2.5">UWB Min / Avg / Max (m)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {singleAnalytics.per_robot.map((r) => (
                  <tr key={r.assigned_id}>
                    <td className="py-2.5 pr-3 font-semibold text-sky-300">{r.assigned_id}</td>
                    <td className="py-2.5 pr-3 text-slate-200">{r.packet_count}</td>
                    <td className="py-2.5 pr-3 text-emerald-300">{r.avg_packet_rate_hz}</td>
                    <td className="py-2.5 pr-3 text-amber-300">{r.dropped_seq_count}</td>
                    <td className="py-2.5 pr-3 text-slate-200">
                      {r.latency_p50_ms} / {r.latency_p95_ms} / {r.latency_p99_ms}
                    </td>
                    <td className="py-2.5 pr-3 text-violet-300">
                      {r.imu_noise.ax_std} / {r.imu_noise.gz_std}
                    </td>
                    <td className="py-2.5 text-amber-200">
                      {r.uwb_stats.min_m} / {r.uwb_stats.avg_m} / {r.uwb_stats.max_m}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Side-by-Side A/B Comparison */}
      {compareData && (
        <section className="rounded-2xl border border-sky-500/30 bg-[#0C121E]/95 p-5 text-xs">
          <h3 className="mb-3.5 text-sm font-bold tracking-tight text-slate-100">
            A/B Run Comparison: <span className="text-sky-300">{compareData.session_a.session.name}</span>{' '}
            <span className="text-slate-500">vs</span>{' '}
            <span className="text-indigo-300">{compareData.session_b.session.name}</span>
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left tabular-nums">
              <thead className="border-b border-slate-800 text-[11px] font-semibold text-slate-400">
                <tr>
                  <th className="py-2.5 pr-4">Metric</th>
                  <th className="py-2.5 pr-4">Run A ({compareData.session_a.session.name})</th>
                  <th className="py-2.5 pr-4">Run B ({compareData.session_b.session.name})</th>
                  <th className="py-2.5">Delta (B − A)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                <tr>
                  <td className="py-2.5 pr-4 text-slate-400">Total packets</td>
                  <td className="py-2.5 pr-4 font-medium">{compareData.session_a.summary.total_packets}</td>
                  <td className="py-2.5 pr-4 font-medium">{compareData.session_b.summary.total_packets}</td>
                  <td className="py-2.5 font-medium text-slate-300">
                    {compareData.session_b.summary.total_packets -
                      compareData.session_a.summary.total_packets}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 text-slate-400">Latency p50 (ms)</td>
                  <td className="py-2.5 pr-4 font-medium">{compareData.session_a.summary.p50_ms}</td>
                  <td className="py-2.5 pr-4 font-medium">{compareData.session_b.summary.p50_ms}</td>
                  <td className="py-2.5">
                    <DeltaCell value={compareData.deltas.p50_ms} unit=" ms" />
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 text-slate-400">Latency p95 (ms)</td>
                  <td className="py-2.5 pr-4 font-medium">{compareData.session_a.summary.p95_ms}</td>
                  <td className="py-2.5 pr-4 font-medium">{compareData.session_b.summary.p95_ms}</td>
                  <td className="py-2.5">
                    <DeltaCell value={compareData.deltas.p95_ms} unit=" ms" />
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 text-slate-400">Latency p99 (ms)</td>
                  <td className="py-2.5 pr-4 font-medium">{compareData.session_a.summary.p99_ms}</td>
                  <td className="py-2.5 pr-4 font-medium">{compareData.session_b.summary.p99_ms}</td>
                  <td className="py-2.5">
                    <DeltaCell value={compareData.deltas.p99_ms} unit=" ms" />
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 text-slate-400">Dropped sequence count</td>
                  <td className="py-2.5 pr-4 font-medium">{compareData.session_a.summary.total_dropped_seq}</td>
                  <td className="py-2.5 pr-4 font-medium">{compareData.session_b.summary.total_dropped_seq}</td>
                  <td className="py-2.5">
                    <DeltaCell value={compareData.deltas.total_dropped_seq} />
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 text-slate-400">IMU accel noise (ax σ)</td>
                  <td className="py-2.5 pr-4 font-medium">{compareData.session_a.summary.accel_ax_std}</td>
                  <td className="py-2.5 pr-4 font-medium">{compareData.session_b.summary.accel_ax_std}</td>
                  <td className="py-2.5">
                    <DeltaCell value={compareData.deltas.accel_ax_std} />
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 text-slate-400">IMU gyro noise (gz σ)</td>
                  <td className="py-2.5 pr-4 font-medium">{compareData.session_a.summary.gyro_gz_std}</td>
                  <td className="py-2.5 pr-4 font-medium">{compareData.session_b.summary.gyro_gz_std}</td>
                  <td className="py-2.5">
                    <DeltaCell value={compareData.deltas.gyro_gz_std} />
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pr-4 text-slate-400">Avg UWB peer distance (m)</td>
                  <td className="py-2.5 pr-4 font-medium">{compareData.session_a.summary.avg_uwb_distance_m}</td>
                  <td className="py-2.5 pr-4 font-medium">{compareData.session_b.summary.avg_uwb_distance_m}</td>
                  <td className="py-2.5">
                    <DeltaCell
                      value={compareData.deltas.avg_uwb_distance_m}
                      unit=" m"
                      lowerIsBetter={false}
                    />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
