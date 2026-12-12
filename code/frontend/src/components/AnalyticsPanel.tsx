import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  BarChart3,
  Play,
  RefreshCw,
  Square,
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
      className={`font-semibold tabular-nums ${
        value === 0 ? 'text-slate-400' : isGood ? 'text-emerald-300' : 'text-rose-300'
      }`}
    >
      {sign}
      {value}
      {unit}
    </span>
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

  const [selectedA, setSelectedA] = useState<string>('');
  const [selectedB, setSelectedB] = useState<string>('');

  const [singleAnalytics, setSingleAnalytics] = useState<SessionAnalytics | null>(null);
  const [compareData, setCompareData] = useState<CompareAnalyticsResponse | null>(null);

  const loadSessions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`${API_BASE}/api/sessions`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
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
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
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
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setCompareData(await res.json());
    } catch (err) {
      setError(`Comparison failed: ${String(err)}`);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-mono text-xs font-semibold uppercase tracking-widest text-slate-400">
            ClickHouse Session Analytics &amp; Deterministic Replay
          </h2>
          <p className="text-xs text-slate-500">
            Inspect a single recorded session, compare Run A vs Run B, or replay historical telemetry into Swarm Brain.
          </p>
        </div>

        <div className="flex items-center gap-2 font-mono text-xs">
          <label className="text-slate-400">Replay Speed:</label>
          <select
            value={replaySpeed}
            onChange={(e) => setReplaySpeed(Number(e.target.value))}
            className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-200"
          >
            <option value={0.5}>0.5x</option>
            <option value={1}>1.0x</option>
            <option value={2}>2.0x</option>
          </select>
          <button
            onClick={() => void loadSessions()}
            className="flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-slate-200 hover:border-cyan-500/50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 font-mono text-xs text-rose-300">
          {error}
        </div>
      )}

      {/* A/B Compare Selector Bar */}
      <div className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/70 p-3 font-mono text-xs">
        <ArrowLeftRight className="h-4 w-4 text-cyan-400" />
        <span className="text-slate-400">A/B Compare:</span>
        <select
          value={selectedA}
          onChange={(e) => setSelectedA(e.target.value)}
          className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-200"
        >
          <option value="">Select Run A...</option>
          {sessions.map((s) => (
            <option key={s.session_id} value={s.session_id}>
              {s.name} ({s.row_count} pkts)
            </option>
          ))}
        </select>
        <span className="text-slate-500">vs</span>
        <select
          value={selectedB}
          onChange={(e) => setSelectedB(e.target.value)}
          className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-slate-200"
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
          className="rounded-md border border-cyan-500/50 bg-cyan-500/15 px-3 py-1 font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-40"
        >
          Compare A vs B
        </button>
      </div>

      {/* Recorded Sessions Table */}
      <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
        <table className="w-full text-left font-mono text-xs">
          <thead className="border-b border-slate-800 bg-slate-950/70 text-[11px] uppercase text-slate-400">
            <tr>
              <th className="px-4 py-2.5">Session Name</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5">Robots</th>
              <th className="px-4 py-2.5">Packets</th>
              <th className="px-4 py-2.5">Started (UTC)</th>
              <th className="px-4 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-800/80">
            {sessions.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                  No recorded sessions yet. Click <strong>Start Recording</strong> in the header bar while robots are streaming.
                </td>
              </tr>
            ) : (
              sessions.map((s) => {
                const thisReplaying = isReplaying && replaySessionId === s.session_id;
                return (
                  <tr key={s.session_id} className="hover:bg-slate-800/40">
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-100">{s.name}</div>
                      <div className="text-[10px] text-slate-500">{s.session_id}</div>
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                          s.status === 'RECORDING'
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-emerald-500/15 text-emerald-300'
                        }`}
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 tabular-nums text-slate-300">{s.robot_count}</td>
                    <td className="px-4 py-2.5 tabular-nums text-slate-300">
                      {s.row_count.toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 text-slate-400">
                      {s.started_at ? s.started_at.slice(0, 19).replace('T', ' ') : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          onClick={() => void loadSingle(s.session_id)}
                          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:border-cyan-500/50"
                        >
                          <BarChart3 className="h-3 w-3 text-cyan-400" />
                          Inspect
                        </button>
                        {thisReplaying ? (
                          <button
                            onClick={() => void onStopReplay()}
                            className="inline-flex items-center gap-1 rounded border border-amber-500/50 bg-amber-500/15 px-2 py-1 text-[11px] text-amber-200"
                          >
                            <Square className="h-3 w-3 fill-current" />
                            Stop
                          </button>
                        ) : (
                          <button
                            disabled={s.row_count === 0}
                            onClick={() => void onStartReplay(s.session_id, replaySpeed)}
                            className="inline-flex items-center gap-1 rounded border border-indigo-500/50 bg-indigo-500/15 px-2 py-1 text-[11px] text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-40"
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

      {/* Single Session Detailed Analytics */}
      {singleAnalytics && (
        <section className="flex flex-col gap-4 rounded-xl border border-slate-800 bg-slate-900/80 p-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <h3 className="font-mono text-sm font-bold text-cyan-300">
                Session Report: {singleAnalytics.session.name}
              </h3>
              <p className="font-mono text-[11px] text-slate-400">
                {singleAnalytics.session.session_id}
              </p>
            </div>
            <div className="flex gap-4 font-mono text-xs tabular-nums">
              <div>
                <span className="text-slate-500">p50/p95/p99: </span>
                <strong className="text-cyan-200">
                  {singleAnalytics.summary.p50_ms} / {singleAnalytics.summary.p95_ms} /{' '}
                  {singleAnalytics.summary.p99_ms} ms
                </strong>
              </div>
              <div>
                <span className="text-slate-500">Dropped Seq: </span>
                <strong className="text-amber-300">
                  {singleAnalytics.summary.total_dropped_seq}
                </strong>
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono text-xs tabular-nums">
              <thead className="border-b border-slate-800 text-[10px] uppercase text-slate-400">
                <tr>
                  <th className="py-2 pr-3">Robot</th>
                  <th className="py-2 pr-3">Packets</th>
                  <th className="py-2 pr-3">Rate (Hz)</th>
                  <th className="py-2 pr-3">Dropped</th>
                  <th className="py-2 pr-3">p50 / p95 / p99 (ms)</th>
                  <th className="py-2 pr-3">IMU Noise (ax / gz σ)</th>
                  <th className="py-2">UWB Min / Avg / Max (m)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {singleAnalytics.per_robot.map((r) => (
                  <tr key={r.assigned_id}>
                    <td className="py-2 pr-3 font-semibold text-cyan-300">{r.assigned_id}</td>
                    <td className="py-2 pr-3 text-slate-200">{r.packet_count}</td>
                    <td className="py-2 pr-3 text-emerald-300">{r.avg_packet_rate_hz}</td>
                    <td className="py-2 pr-3 text-amber-300">{r.dropped_seq_count}</td>
                    <td className="py-2 pr-3 text-slate-200">
                      {r.latency_p50_ms} / {r.latency_p95_ms} / {r.latency_p99_ms}
                    </td>
                    <td className="py-2 pr-3 text-violet-300">
                      {r.imu_noise.ax_std} / {r.imu_noise.gz_std}
                    </td>
                    <td className="py-2 text-amber-200">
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
        <section className="rounded-xl border border-cyan-500/30 bg-slate-900/80 p-4 font-mono text-xs">
          <h3 className="mb-3 text-sm font-bold text-cyan-300">
            A/B Run Comparison: {compareData.session_a.session.name} vs{' '}
            {compareData.session_b.session.name}
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-left tabular-nums">
              <thead className="border-b border-slate-800 text-[11px] uppercase text-slate-400">
                <tr>
                  <th className="py-2 pr-4">Metric</th>
                  <th className="py-2 pr-4">Run A ({compareData.session_a.session.name})</th>
                  <th className="py-2 pr-4">Run B ({compareData.session_b.session.name})</th>
                  <th className="py-2">Delta (B - A)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                <tr>
                  <td className="py-2 pr-4 text-slate-400">Total Packets</td>
                  <td className="py-2 pr-4">{compareData.session_a.summary.total_packets}</td>
                  <td className="py-2 pr-4">{compareData.session_b.summary.total_packets}</td>
                  <td className="py-2 text-slate-300">
                    {compareData.session_b.summary.total_packets -
                      compareData.session_a.summary.total_packets}
                  </td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 text-slate-400">Latency p50 (ms)</td>
                  <td className="py-2 pr-4">{compareData.session_a.summary.p50_ms}</td>
                  <td className="py-2 pr-4">{compareData.session_b.summary.p50_ms}</td>
                  <td className="py-2">
                    <DeltaCell value={compareData.deltas.p50_ms} unit=" ms" />
                  </td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 text-slate-400">Latency p95 (ms)</td>
                  <td className="py-2 pr-4">{compareData.session_a.summary.p95_ms}</td>
                  <td className="py-2 pr-4">{compareData.session_b.summary.p95_ms}</td>
                  <td className="py-2">
                    <DeltaCell value={compareData.deltas.p95_ms} unit=" ms" />
                  </td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 text-slate-400">Latency p99 (ms)</td>
                  <td className="py-2 pr-4">{compareData.session_a.summary.p99_ms}</td>
                  <td className="py-2 pr-4">{compareData.session_b.summary.p99_ms}</td>
                  <td className="py-2">
                    <DeltaCell value={compareData.deltas.p99_ms} unit=" ms" />
                  </td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 text-slate-400">Dropped Sequence Count</td>
                  <td className="py-2 pr-4">{compareData.session_a.summary.total_dropped_seq}</td>
                  <td className="py-2 pr-4">{compareData.session_b.summary.total_dropped_seq}</td>
                  <td className="py-2">
                    <DeltaCell value={compareData.deltas.total_dropped_seq} />
                  </td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 text-slate-400">IMU Accel Noise (ax σ)</td>
                  <td className="py-2 pr-4">{compareData.session_a.summary.accel_ax_std}</td>
                  <td className="py-2 pr-4">{compareData.session_b.summary.accel_ax_std}</td>
                  <td className="py-2">
                    <DeltaCell value={compareData.deltas.accel_ax_std} />
                  </td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 text-slate-400">IMU Gyro Noise (gz σ)</td>
                  <td className="py-2 pr-4">{compareData.session_a.summary.gyro_gz_std}</td>
                  <td className="py-2 pr-4">{compareData.session_b.summary.gyro_gz_std}</td>
                  <td className="py-2">
                    <DeltaCell value={compareData.deltas.gyro_gz_std} />
                  </td>
                </tr>
                <tr>
                  <td className="py-2 pr-4 text-slate-400">Avg UWB Peer Distance (m)</td>
                  <td className="py-2 pr-4">{compareData.session_a.summary.avg_uwb_distance_m}</td>
                  <td className="py-2 pr-4">{compareData.session_b.summary.avg_uwb_distance_m}</td>
                  <td className="py-2">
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
