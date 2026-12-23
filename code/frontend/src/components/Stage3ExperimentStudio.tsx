import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Edit3,
  Film,
  GitCompare,
  Orbit,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Square,
  Tag,
  X,
} from 'lucide-react';
import type { RobotSnapshot, SystemStatus } from '../types';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000';

interface SessionRow {
  session_id: string;
  name: string;
  started_at: string | null;
  ended_at: string | null;
  status: string;
  completeness?: string;
  notes: string;
  swarm_size?: number;
  environment?: string;
  wifi_channel?: string;
  firmware_version?: string;
  software_version?: string;
  tags?: string[];
  row_count: number;
  robot_count: number;
  duration_s?: number;
  event_count?: number;
}

interface TimelineMarker {
  event_id: string;
  ts: string;
  offset_ms: number;
  component: string;
  robot_id: string;
  severity: string;
  category: string;
  event_type: string;
  message: string;
}

interface SessionTimeline {
  session_id: string;
  name: string;
  duration_ms: number;
  row_count: number;
  robot_count: number;
  events: TimelineMarker[];
}

interface MultiCompareRun {
  metadata: {
    session_id: string;
    name: string;
    swarm_size: number;
    environment: string;
    wifi_channel: string;
    firmware_version: string;
    tags: string[];
    duration_s: number;
  };
  communication: {
    total_packets: number;
    avg_throughput_pkt_s: number;
    p50_ms: number;
    p95_ms: number;
    p99_ms: number;
    inter_arrival_jitter_ms: number | null;
    detected_seq_gaps: number;
    stale_events: number;
    disconnect_events: number;
  };
  sensors: {
    accel_ax_std: number;
    gyro_gz_std: number;
    uwb_pairs: {
      assigned_id: string;
      target_id: string;
      min_m: number;
      mean_m: number;
      variance_m2: number;
      samples: number;
    }[];
  };
  aligned_timeseries_1s: {
    t_rel_s: number;
    throughput_pkt_s: number;
    avg_latency_ms: number;
    p95_latency_ms: number;
    p99_latency_ms: number;
    seq_gaps: number;
  }[];
}

interface MultiCompareResponse {
  sessions: MultiCompareRun[];
  metadata_diff: Record<string, { differs: boolean; values: unknown[] }>;
  deltas_vs_baseline: {
    session_id: string;
    is_baseline: boolean;
    p50_ms_delta?: number;
    p95_ms_delta?: number;
    p99_ms_delta?: number;
    throughput_delta?: number;
    jitter_ms_delta?: number | null;
    seq_gaps_delta?: number;
  }[];
}

interface Stage3ExperimentStudioProps {
  system: SystemStatus;
  robots: RobotSnapshot[];
  onStopReplay: () => Promise<void>;
  onOpenArena: () => void;
}

type StudioSubTab = 'browser' | 'replay' | 'compare';

const SPEEDS = [0.25, 0.5, 1, 2, 4] as const;
const RUN_COLORS = ['#38bdf8', '#a78bfa', '#34d399'] as const;

function fmtRelMs(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalSec = clamped / 1000;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${secs.toFixed(1).padStart(4, '0')}`;
}

function markerColor(eventType: string): string {
  if (eventType === 'robot_disconnected') return '#fb7185';
  if (eventType === 'robot_stale') return '#fbbf24';
  if (eventType === 'seq_gap_burst') return '#818cf8';
  if (eventType === 'robot_reconnected') return '#34d399';
  return '#38bdf8';
}

const OverlayChart: React.FC<{
  title: string;
  unit: string;
  runs: MultiCompareRun[];
  accessor: (pt: MultiCompareRun['aligned_timeseries_1s'][number]) => number;
}> = ({ title, unit, runs, accessor }) => {
  const W = 460;
  const H = 138;
  const pad = { l: 38, r: 14, t: 14, b: 22 };

  const { maxT, maxY } = useMemo(() => {
    let mt = 1;
    let my = 1;
    for (const r of runs) {
      for (const p of r.aligned_timeseries_1s) {
        mt = Math.max(mt, p.t_rel_s);
        my = Math.max(my, accessor(p));
      }
    }
    return { maxT: mt, maxY: my * 1.12 };
  }, [runs, accessor]);

  const toX = (t: number) => pad.l + (t / maxT) * (W - pad.l - pad.r);
  const toY = (v: number) => H - pad.b - (v / maxY) * (H - pad.t - pad.b);

  return (
    <div className="kg-well space-y-1.5 rounded-xl p-3">
      <div className="flex items-center justify-between font-mono text-[10px]">
        <span className="font-semibold text-[var(--kg-text)]">{title}</span>
        <span className="text-[var(--kg-muted)]">{unit} · relative t (s)</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-[138px] w-full">
        {[0, 0.5, 1].map((frac) => {
          const y = pad.t + frac * (H - pad.t - pad.b);
          const val = maxY * (1 - frac);
          return (
            <g key={frac}>
              <line
                x1={pad.l}
                y1={y}
                x2={W - pad.r}
                y2={y}
                stroke="var(--kg-border)"
                strokeDasharray="3 3"
              />
              <text
                x={pad.l - 5}
                y={y + 3}
                textAnchor="end"
                fill="var(--kg-muted)"
                fontSize={8.5}
                fontFamily="JetBrains Mono, monospace"
              >
                {val.toFixed(val < 10 ? 1 : 0)}
              </text>
            </g>
          );
        })}

        {runs.map((run, idx) => {
          const pts = run.aligned_timeseries_1s;
          if (pts.length < 2) return null;
          const d = pts
            .map((p, i) => `${i === 0 ? 'M' : 'L'} ${toX(p.t_rel_s).toFixed(1)} ${toY(accessor(p)).toFixed(1)}`)
            .join(' ');
          return (
            <path
              key={run.metadata.session_id}
              d={d}
              fill="none"
              stroke={RUN_COLORS[idx % RUN_COLORS.length]}
              strokeWidth={2}
              strokeLinejoin="round"
            />
          );
        })}

        <text
          x={pad.l}
          y={H - 5}
          fill="var(--kg-muted)"
          fontSize={8.5}
          fontFamily="JetBrains Mono, monospace"
        >
          0s
        </text>
        <text
          x={W - pad.r}
          y={H - 5}
          textAnchor="end"
          fill="var(--kg-muted)"
          fontSize={8.5}
          fontFamily="JetBrains Mono, monospace"
        >
          {maxT}s
        </text>
      </svg>
    </div>
  );
};

export const Stage3ExperimentStudio: React.FC<Stage3ExperimentStudioProps> = ({
  system,
  robots,
  onStopReplay,
  onOpenArena,
}) => {
  const obs = system.observability;
  const isReplay = obs.mode === 'REPLAY';

  const [subTab, setSubTab] = useState<StudioSubTab>(isReplay ? 'replay' : 'browser');
  const [sessions, setSessions] = useState<SessionRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [nameFilter, setNameFilter] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [envFilter, setEnvFilter] = useState('');
  const [sizeFilter, setSizeFilter] = useState('');

  // Metadata editor modal state
  const [editing, setEditing] = useState<SessionRow | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    environment: '',
    wifi_channel: '',
    firmware_version: '',
    software_version: '',
    tags: '',
    notes: '',
  });

  // Replay studio state
  const [timeline, setTimeline] = useState<SessionTimeline | null>(null);
  const [highlightedRobotId, setHighlightedRobotId] = useState<string | null>(null);
  const [scrubValueMs, setScrubValueMs] = useState<number | null>(null);

  // Multi-run comparison state (2-3 sessions)
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [compareData, setCompareData] = useState<MultiCompareResponse | null>(null);
  const [compareLoading, setCompareLoading] = useState(false);

  const fetchSessions = useCallback(async () => {
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (nameFilter.trim()) params.set('name', nameFilter.trim());
    if (tagFilter.trim()) params.set('tag', tagFilter.trim());
    if (envFilter.trim()) params.set('environment', envFilter.trim());
    if (sizeFilter.trim()) params.set('swarm_size', sizeFilter.trim());
    try {
      const res = await fetch(`${API_BASE}/api/sessions?${params.toString()}`, {
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || `HTTP ${res.status}`);
      }
      const json = await res.json();
      setSessions(json.sessions ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load sessions');
    } finally {
      setLoading(false);
    }
  }, [nameFilter, tagFilter, envFilter, sizeFilter]);

  useEffect(() => {
    void fetchSessions();
  }, [fetchSessions]);

  // Fetch timeline whenever replay session changes
  const activeReplayId = obs.replay_session_id;
  useEffect(() => {
    if (!activeReplayId) {
      setTimeline(null);
      return;
    }
    fetch(`${API_BASE}/api/sessions/${encodeURIComponent(activeReplayId)}/timeline`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (json) setTimeline(json as SessionTimeline);
      })
      .catch(() => {});
  }, [activeReplayId]);

  const handleStartReplay = async (sessionId: string, speed = 1.0, offsetMs = 0) => {
    const res = await fetch(
      `${API_BASE}/api/sessions/${encodeURIComponent(sessionId)}/replay/start?speed=${speed}&offset_ms=${offsetMs}`,
      { method: 'POST' }
    );
    if (res.ok) {
      // Drop straight into the unobstructed 3D Swarm Arena with the floating Replay Scrubber Dock
      onOpenArena();
    }
  };

  const handleTogglePause = async () => {
    const ep = obs.replay_paused ? '/api/replay/resume' : '/api/replay/pause';
    await fetch(`${API_BASE}${ep}`, { method: 'POST' });
  };

  const handleSetSpeed = async (speed: number) => {
    await fetch(`${API_BASE}/api/replay/speed?speed=${speed}`, { method: 'POST' });
  };

  const handleSeek = async (offsetMs: number, robotToHighlight?: string) => {
    await fetch(`${API_BASE}/api/replay/seek?offset_ms=${Math.round(offsetMs)}`, {
      method: 'POST',
    });
    if (robotToHighlight) {
      setHighlightedRobotId(robotToHighlight);
    }
  };

  const openEditor = (s: SessionRow) => {
    setEditing(s);
    setEditForm({
      name: s.name || '',
      environment: s.environment || '',
      wifi_channel: s.wifi_channel || '',
      firmware_version: s.firmware_version || '',
      software_version: s.software_version || '',
      tags: (s.tags ?? []).join(', '),
      notes: s.notes || '',
    });
  };

  const handleSaveMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const tags = editForm.tags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const res = await fetch(
      `${API_BASE}/api/sessions/${encodeURIComponent(editing.session_id)}/metadata`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: editForm.name,
          environment: editForm.environment,
          wifi_channel: editForm.wifi_channel,
          firmware_version: editForm.firmware_version,
          software_version: editForm.software_version,
          tags,
          notes: editForm.notes,
        }),
      }
    );
    if (res.ok) {
      setEditing(null);
      void fetchSessions();
    }
  };

  const toggleCompareId = (sid: string) => {
    setCompareIds((prev) => {
      if (prev.includes(sid)) return prev.filter((x) => x !== sid);
      if (prev.length >= 3) return [...prev.slice(1), sid];
      return [...prev, sid];
    });
  };

  const runComparison = useCallback(async (ids: string[]) => {
    if (ids.length < 2) {
      setCompareData(null);
      return;
    }
    setCompareLoading(true);
    try {
      const res = await fetch(
        `${API_BASE}/api/sessions/compare?ids=${encodeURIComponent(ids.join(','))}`,
        { signal: AbortSignal.timeout(5000) }
      );
      if (res.ok) {
        setCompareData(await res.json());
      }
    } finally {
      setCompareLoading(false);
    }
  }, []);

  useEffect(() => {
    if (subTab === 'compare' && compareIds.length >= 2) {
      void runComparison(compareIds);
    }
  }, [subTab, compareIds, runComparison]);

  const currentOffsetMs = scrubValueMs ?? (obs.replay_offset_ms ?? 0);
  const durationMs = timeline?.duration_ms || obs.replay_duration_ms || 1;

  return (
    <div className="space-y-4">
      {/* Sub-navigation Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 rounded-xl border border-[var(--kg-border)] bg-[var(--kg-glass-outer)] p-1">
          {(
            [
              { id: 'browser', label: 'Experiment Browser', icon: BarChart3 },
              { id: 'replay', label: 'Replay Studio', icon: Film },
              { id: 'compare', label: `Compare (${compareIds.length}/3)`, icon: GitCompare },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setSubTab(t.id)}
                className={`kg-btn flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
                  active
                    ? 'border border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] text-[var(--kg-sky)]'
                    : 'text-[var(--kg-sub)] hover:text-[var(--kg-text)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <button
          onClick={() => void fetchSessions()}
          disabled={loading}
          className="kg-btn flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--kg-sky)]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh Sessions
        </button>
      </div>

      {error && (
        <div className="kg-well flex items-center gap-2 rounded-xl border-rose-500/40 px-3.5 py-2.5 text-xs text-rose-600 dark:text-rose-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>Could not load ClickHouse sessions: {error}</span>
        </div>
      )}

      {/* VIEW 1: EXPERIMENT BROWSER & METADATA EDITOR */}
      {subTab === 'browser' && (
        <div className="space-y-3">
          {/* Filter Bar */}
          <div className="kg-well grid grid-cols-1 gap-2 rounded-xl p-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="relative lg:col-span-2">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--kg-muted)]" />
              <input
                type="text"
                value={nameFilter}
                onChange={(e) => setNameFilter(e.target.value)}
                placeholder="Search experiment name or ID..."
                className="w-full rounded-lg border border-[var(--kg-border)] bg-[var(--kg-canvas)] py-1.5 pl-8 pr-2.5 text-xs text-[var(--kg-text)] placeholder-[var(--kg-muted)] focus:border-[var(--kg-sky)] focus:outline-none"
              />
            </div>
            <input
              type="text"
              value={tagFilter}
              onChange={(e) => setTagFilter(e.target.value)}
              placeholder="Filter tag..."
              className="rounded-lg border border-[var(--kg-border)] bg-[var(--kg-canvas)] px-2.5 py-1.5 text-xs text-[var(--kg-text)] placeholder-[var(--kg-muted)] focus:border-[var(--kg-sky)] focus:outline-none"
            />
            <input
              type="text"
              value={envFilter}
              onChange={(e) => setEnvFilter(e.target.value)}
              placeholder="Environment (lab/room)..."
              className="rounded-lg border border-[var(--kg-border)] bg-[var(--kg-canvas)] px-2.5 py-1.5 text-xs text-[var(--kg-text)] placeholder-[var(--kg-muted)] focus:border-[var(--kg-sky)] focus:outline-none"
            />
            <input
              type="number"
              min={0}
              value={sizeFilter}
              onChange={(e) => setSizeFilter(e.target.value)}
              placeholder="Swarm size..."
              className="rounded-lg border border-[var(--kg-border)] bg-[var(--kg-canvas)] px-2.5 py-1.5 text-xs text-[var(--kg-text)] placeholder-[var(--kg-muted)] focus:border-[var(--kg-sky)] focus:outline-none"
            />
          </div>

          {compareIds.length >= 2 && (
            <div className="kg-well flex items-center justify-between rounded-xl border-[var(--kg-sky-rim)] px-3.5 py-2 text-xs">
              <span className="text-[var(--kg-sub)]">
                Selected <strong className="text-[var(--kg-sky)]">{compareIds.length}</strong> runs for side-by-side comparison.
              </span>
              <button
                onClick={() => setSubTab('compare')}
                className="kg-btn cursor-pointer rounded-lg bg-sky-600 px-3 py-1 font-semibold text-white hover:bg-sky-500"
              >
                Open Multi-Run Comparison
              </button>
            </div>
          )}

          {/* Sessions List */}
          {sessions.length === 0 ? (
            <div className="kg-card rounded-2xl p-10 text-center text-xs text-[var(--kg-muted)]">
              No recorded ClickHouse experiments found. Click <strong>REC</strong> in the top bar to record a run.
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {sessions.map((s) => {
                const isSelectedCompare = compareIds.includes(s.session_id);
                return (
                  <article key={s.session_id} className="kg-card flex flex-col justify-between gap-3 rounded-2xl p-4">
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="truncate text-xs font-semibold text-[var(--kg-text)]">
                              {s.name}
                            </h3>
                            <span
                              className={`rounded-full border px-1.5 py-[1px] font-mono text-[9px] font-semibold uppercase ${
                                s.completeness === 'recording'
                                  ? 'border-rose-500/40 bg-rose-500/12 text-rose-600 dark:text-rose-300'
                                  : s.completeness === 'complete'
                                  ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                  : 'border-[var(--kg-border)] text-[var(--kg-muted)]'
                              }`}
                            >
                              {s.completeness || s.status}
                            </span>
                          </div>
                          <div className="mt-0.5 font-mono text-[10px] text-[var(--kg-muted)]">
                            {s.session_id} · {s.started_at?.slice(0, 19).replace('T', ' ') ?? '—'}
                          </div>
                        </div>
                        <button
                          onClick={() => openEditor(s)}
                          title="Edit experiment metadata"
                          className="kg-btn cursor-pointer rounded-md border border-[var(--kg-border)] bg-[var(--kg-glass-solid)] p-1.5 text-[var(--kg-sub)] hover:text-[var(--kg-text)]"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-2 font-mono text-[10px] tabular-nums text-[var(--kg-sub)]">
                        <span>Swarm: <strong>{s.swarm_size ?? s.robot_count}</strong></span>
                        <span>·</span>
                        <span>Dur: <strong>{(s.duration_s ?? 0).toFixed(1)}s</strong></span>
                        <span>·</span>
                        <span>Rows: <strong>{s.row_count.toLocaleString()}</strong></span>
                        <span>·</span>
                        <span>Events: <strong>{s.event_count ?? 0}</strong></span>
                        {s.environment && (
                          <>
                            <span>·</span>
                            <span>Env: <strong>{s.environment}</strong></span>
                          </>
                        )}
                        {s.wifi_channel && (
                          <>
                            <span>·</span>
                            <span>Wi-Fi: <strong>{s.wifi_channel}</strong></span>
                          </>
                        )}
                      </div>

                      {(s.tags ?? []).length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {(s.tags ?? []).map((t) => (
                            <span
                              key={t}
                              className="inline-flex items-center gap-1 rounded-md border border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] px-1.5 py-0.5 font-mono text-[9.5px] font-medium text-[var(--kg-sky)]"
                            >
                              <Tag className="h-2.5 w-2.5" />
                              {t}
                            </span>
                          ))}
                        </div>
                      )}
                      {s.notes && (
                        <p className="line-clamp-2 text-[11px] text-[var(--kg-muted)]">{s.notes}</p>
                      )}
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-[var(--kg-border)] pt-2.5">
                      <button
                        onClick={() => toggleCompareId(s.session_id)}
                        disabled={s.row_count === 0}
                        className={`kg-btn cursor-pointer rounded-lg border px-2.5 py-1 font-mono text-[10px] font-semibold disabled:opacity-40 ${
                          isSelectedCompare
                            ? 'border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] text-[var(--kg-sky)]'
                            : 'border-[var(--kg-border)] bg-[var(--kg-glass-solid)] text-[var(--kg-sub)] hover:text-[var(--kg-text)]'
                        }`}
                      >
                        {isSelectedCompare ? '✓ In Compare' : '+ Compare'}
                      </button>

                      <button
                        onClick={() => void handleStartReplay(s.session_id, 1.0, 0)}
                        disabled={s.row_count === 0}
                        className="kg-btn flex cursor-pointer items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1 font-mono text-[10.5px] font-semibold text-amber-700 hover:bg-amber-500/25 disabled:opacity-40 dark:text-amber-300"
                      >
                        <Play className="h-3 w-3 fill-current" />
                        Replay in Arena
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {/* Metadata Edit Modal */}
          {editing && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-sm">
              <form onSubmit={(e) => void handleSaveMeta(e)} className="kg-shell w-full max-w-md">
                <div className="kg-core space-y-3 p-4">
                  <div className="flex items-center justify-between border-b border-[var(--kg-border)] pb-2">
                    <h3 className="text-xs font-semibold text-[var(--kg-text)]">
                      Edit Experiment Metadata
                    </h3>
                    <button
                      type="button"
                      onClick={() => setEditing(null)}
                      className="cursor-pointer text-[var(--kg-muted)] hover:text-[var(--kg-text)]"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="space-y-2 text-xs">
                    <input
                      type="text"
                      value={editForm.name}
                      onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                      placeholder="Session name"
                      className="w-full rounded-lg border border-[var(--kg-border)] bg-[var(--kg-canvas)] px-2.5 py-1.5 text-[var(--kg-text)]"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={editForm.environment}
                        onChange={(e) => setEditForm({ ...editForm, environment: e.target.value })}
                        placeholder="Environment (e.g. Lab 3B)"
                        className="rounded-lg border border-[var(--kg-border)] bg-[var(--kg-canvas)] px-2.5 py-1.5 text-[var(--kg-text)]"
                      />
                      <input
                        type="text"
                        value={editForm.wifi_channel}
                        onChange={(e) => setEditForm({ ...editForm, wifi_channel: e.target.value })}
                        placeholder="Wi-Fi Channel"
                        className="rounded-lg border border-[var(--kg-border)] bg-[var(--kg-canvas)] px-2.5 py-1.5 text-[var(--kg-text)]"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={editForm.firmware_version}
                        onChange={(e) => setEditForm({ ...editForm, firmware_version: e.target.value })}
                        placeholder="Firmware version"
                        className="rounded-lg border border-[var(--kg-border)] bg-[var(--kg-canvas)] px-2.5 py-1.5 text-[var(--kg-text)]"
                      />
                      <input
                        type="text"
                        value={editForm.software_version}
                        onChange={(e) => setEditForm({ ...editForm, software_version: e.target.value })}
                        placeholder="Software version"
                        className="rounded-lg border border-[var(--kg-border)] bg-[var(--kg-canvas)] px-2.5 py-1.5 text-[var(--kg-text)]"
                      />
                    </div>
                    <input
                      type="text"
                      value={editForm.tags}
                      onChange={(e) => setEditForm({ ...editForm, tags: e.target.value })}
                      placeholder="Tags (comma-separated)"
                      className="w-full rounded-lg border border-[var(--kg-border)] bg-[var(--kg-canvas)] px-2.5 py-1.5 text-[var(--kg-text)]"
                    />
                    <textarea
                      rows={3}
                      value={editForm.notes}
                      onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                      placeholder="Experiment notes..."
                      className="w-full rounded-lg border border-[var(--kg-border)] bg-[var(--kg-canvas)] px-2.5 py-1.5 text-[var(--kg-text)]"
                    />
                  </div>
                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setEditing(null)}
                      className="kg-btn cursor-pointer rounded-lg px-3 py-1.5 text-xs text-[var(--kg-sub)]"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      className="kg-btn flex cursor-pointer items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500"
                    >
                      <Save className="h-3.5 w-3.5" />
                      Save Metadata
                    </button>
                  </div>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* VIEW 2: SYNCHRONIZED REPLAY STUDIO */}
      {subTab === 'replay' && (
        <div className="space-y-4">
          {!isReplay ? (
            <div className="kg-card flex flex-col items-center justify-center gap-3 rounded-2xl p-10 text-center">
              <Film className="h-7 w-7 text-[var(--kg-sky)]" />
              <div className="text-sm font-semibold text-[var(--kg-text)]">
                No replay session active (currently showing LIVE fleet)
              </div>
              <p className="max-w-md text-xs text-[var(--kg-sub)]">
                Select any recorded session from the Experiment Browser to launch the Synchronized Replay Scrubber.
              </p>
              <button
                onClick={() => setSubTab('browser')}
                className="kg-btn cursor-pointer rounded-lg border border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] px-3.5 py-1.5 text-xs font-semibold text-[var(--kg-sky)]"
              >
                Open Experiment Browser
              </button>
            </div>
          ) : (
            <>
              {/* Prominent REPLAY MODE Banner */}
              <div className="kg-well flex flex-wrap items-center justify-between gap-3 rounded-2xl border-amber-500/45 bg-amber-500/10 px-4 py-3">
                <div className="flex items-center gap-3">
                  <span className="rounded-md bg-amber-500/25 px-2 py-1 font-mono text-[10px] font-bold tracking-wider text-amber-800 dark:text-amber-200">
                    REPLAY MODE · HISTORICAL DATA
                  </span>
                  <span className="text-xs font-semibold text-[var(--kg-text)]">
                    {obs.replay_session_name || obs.replay_session_id}
                  </span>
                  <span className="font-mono text-xs font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                    {fmtRelMs(currentOffsetMs)} / {fmtRelMs(durationMs)}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={onOpenArena}
                    className="kg-btn flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] px-3 py-1.5 font-mono text-[11px] font-semibold text-[var(--kg-sky)]"
                  >
                    <Orbit className="h-3.5 w-3.5" />
                    Watch in 3D Arena
                  </button>
                  <button
                    onClick={() => void onStopReplay()}
                    className="kg-btn flex cursor-pointer items-center gap-1.5 rounded-lg border border-amber-500/50 bg-[var(--kg-glass-solid)] px-3 py-1.5 font-mono text-[11px] font-semibold text-amber-800 hover:bg-amber-500/20 dark:text-amber-200"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Return to Live
                  </button>
                </div>
              </div>

              {/* Timeline Scrubber + Clickable Event Markers */}
              <section className="kg-card space-y-3 rounded-2xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => void handleTogglePause()}
                      className="kg-btn flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] px-3 py-1.5 font-mono text-xs font-semibold text-[var(--kg-sky)]"
                    >
                      {obs.replay_paused ? (
                        <>
                          <Play className="h-3.5 w-3.5 fill-current" /> Resume
                        </>
                      ) : (
                        <>
                          <Pause className="h-3.5 w-3.5" /> Pause
                        </>
                      )}
                    </button>
                    <button
                      onClick={() => void onStopReplay()}
                      className="kg-btn flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--kg-border)] bg-[var(--kg-glass-solid)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--kg-sub)] hover:text-[var(--kg-text)]"
                    >
                      <Square className="h-3 w-3 fill-current" /> Stop
                    </button>
                  </div>

                  {/* Speed Selector */}
                  <div className="flex items-center gap-1 rounded-lg border border-[var(--kg-border)] bg-[var(--kg-glass-outer)] p-0.5 font-mono text-[10.5px]">
                    {SPEEDS.map((sp) => (
                      <button
                        key={sp}
                        onClick={() => void handleSetSpeed(sp)}
                        className={`kg-btn cursor-pointer rounded-md px-2 py-1 font-semibold ${
                          (obs.replay_speed ?? 1) === sp
                            ? 'bg-[var(--kg-sky-soft)] text-[var(--kg-sky)]'
                            : 'text-[var(--kg-muted)] hover:text-[var(--kg-text)]'
                        }`}
                      >
                        {sp}x
                      </button>
                    ))}
                  </div>
                </div>

                {/* Scrubber Track + Event Marker Pins */}
                <div className="space-y-2 pt-2">
                  <div className="relative h-6">
                    {(timeline?.events ?? []).map((ev) => {
                      const pct = Math.min(100, Math.max(0, (ev.offset_ms / Math.max(1, durationMs)) * 100));
                      return (
                        <button
                          key={ev.event_id}
                          onClick={() => void handleSeek(ev.offset_ms, ev.robot_id)}
                          title={`${fmtRelMs(ev.offset_ms)} · ${ev.event_type} (${ev.robot_id || ev.component}): ${ev.message}`}
                          style={{ left: `${pct}%`, backgroundColor: markerColor(ev.event_type) }}
                          className="absolute top-1 h-3.5 w-2 -translate-x-1/2 cursor-pointer rounded-sm opacity-90 transition-transform hover:scale-125"
                        />
                      );
                    })}
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={durationMs}
                    value={Math.min(durationMs, currentOffsetMs)}
                    onChange={(e) => setScrubValueMs(Number(e.target.value))}
                    onMouseUp={(e) => {
                      const v = Number((e.target as HTMLInputElement).value);
                      setScrubValueMs(null);
                      void handleSeek(v);
                    }}
                    onTouchEnd={(e) => {
                      const v = Number((e.target as HTMLInputElement).value);
                      setScrubValueMs(null);
                      void handleSeek(v);
                    }}
                    className="w-full cursor-pointer accent-amber-400"
                  />
                </div>
              </section>

              {/* Synced Replay Robot Cards + Event Inspector */}
              <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:col-span-8">
                  {robots.map((r) => {
                    const isHi = highlightedRobotId === r.assigned_id;
                    return (
                      <div
                        key={r.assigned_id}
                        className={`kg-card rounded-2xl p-3.5 font-mono text-xs tabular-nums ${
                          isHi ? 'ring-2 ring-amber-400' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between border-b border-[var(--kg-border)] pb-2">
                          <div className="flex items-center gap-2">
                            <Radio className="h-3.5 w-3.5 text-amber-400" />
                            <span className="font-bold text-[var(--kg-text)]">{r.assigned_id}</span>
                          </div>
                          <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-700 dark:text-amber-300">
                            REPLAY · SEQ {r.seq}
                          </span>
                        </div>
                        <div className="mt-2 grid grid-cols-3 gap-2 text-[10.5px]">
                          <div>
                            <div className="text-[9px] text-[var(--kg-muted)]">RPM L/R</div>
                            <div className="font-semibold text-[var(--kg-text)]">
                              {r.encoders?.left_rpm?.toFixed(0) ?? '—'} / {r.encoders?.right_rpm?.toFixed(0) ?? '—'}
                            </div>
                          </div>
                          <div>
                            <div className="text-[9px] text-[var(--kg-muted)]">YAW gz</div>
                            <div className="font-semibold text-[var(--kg-indigo)]">
                              {r.imu ? `${r.imu.gyro.gz.toFixed(1)}°/s` : '—'}
                            </div>
                          </div>
                          <div>
                            <div className="text-[9px] text-[var(--kg-muted)]">UWB LINKS</div>
                            <div className="font-semibold text-[var(--kg-sky)]">
                              {r.uwb_ranges.length}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Synchronized Event Inspector */}
                <aside className="kg-card flex max-h-[360px] flex-col rounded-2xl p-3.5 xl:col-span-4">
                  <div className="mb-2 text-xs font-semibold text-[var(--kg-text)]">
                    Correlated Session Events ({timeline?.events.length ?? 0})
                  </div>
                  <div className="flex-1 space-y-1.5 overflow-y-auto">
                    {(timeline?.events ?? []).length === 0 ? (
                      <div className="py-8 text-center text-xs text-[var(--kg-muted)]">
                        No system events recorded in this session window.
                      </div>
                    ) : (
                      (timeline?.events ?? []).map((ev) => {
                        const near = Math.abs(ev.offset_ms - currentOffsetMs) <= 2500;
                        return (
                          <button
                            key={ev.event_id}
                            onClick={() => void handleSeek(ev.offset_ms, ev.robot_id)}
                            className={`kg-btn w-full cursor-pointer rounded-xl border p-2 text-left text-[11px] ${
                              near
                                ? 'border-amber-400/70 bg-amber-500/12'
                                : 'border-[var(--kg-border)] bg-[var(--kg-glass-solid)] hover:border-[var(--kg-sky-rim)]'
                            }`}
                          >
                            <div className="flex items-center justify-between font-mono text-[10px] tabular-nums">
                              <span style={{ color: markerColor(ev.event_type) }} className="font-semibold">
                                {ev.event_type}
                              </span>
                              <span className="text-[var(--kg-muted)]">{fmtRelMs(ev.offset_ms)}</span>
                            </div>
                            <div className="mt-0.5 text-[var(--kg-sub)]">{ev.message}</div>
                          </button>
                        );
                      })
                    )}
                  </div>
                </aside>
              </div>
            </>
          )}
        </div>
      )}

      {/* VIEW 3: MULTI-RUN COMPARISON (2-3 SESSIONS) */}
      {subTab === 'compare' && (
        <div className="space-y-4">
          {compareIds.length < 2 ? (
            <div className="kg-card rounded-2xl p-10 text-center text-xs text-[var(--kg-sub)]">
              Select <strong>2 to 3 sessions</strong> in the Experiment Browser using <strong>+ Compare</strong> to inspect side-by-side deltas and overlaid 1s charts.
            </div>
          ) : compareLoading || !compareData ? (
            <div className="kg-card rounded-2xl p-10 text-center font-mono text-xs text-[var(--kg-muted)]">
              Querying ClickHouse multi-run comparison...
            </div>
          ) : (
            <>
              {/* Legend + Metadata Diff */}
              <section className="kg-card space-y-3 rounded-2xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-3">
                    {compareData.sessions.map((s, idx) => (
                      <div key={s.metadata.session_id} className="flex items-center gap-2 text-xs">
                        <span
                          className="h-2.5 w-2.5 rounded-full"
                          style={{ backgroundColor: RUN_COLORS[idx % RUN_COLORS.length] }}
                        />
                        <span className="font-semibold text-[var(--kg-text)]">{s.metadata.name}</span>
                        {idx === 0 && (
                          <span className="rounded bg-[var(--kg-sky-soft)] px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-[var(--kg-sky)]">
                            BASELINE
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                  <button
                    onClick={() => setCompareIds([])}
                    className="kg-btn cursor-pointer font-mono text-[10.5px] text-[var(--kg-muted)] hover:text-[var(--kg-text)]"
                  >
                    Clear selection
                  </button>
                </div>

                {/* Metadata Differences */}
                <div className="kg-well overflow-x-auto rounded-xl p-2.5">
                  <table className="w-full text-left font-mono text-[10.5px]">
                    <thead>
                      <tr className="border-b border-[var(--kg-border)] text-[9.5px] uppercase text-[var(--kg-muted)]">
                        <th className="py-1.5 pr-3">Metadata Field</th>
                        {compareData.sessions.map((s) => (
                          <th key={s.metadata.session_id} className="px-2 py-1.5">
                            {s.metadata.name}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--kg-border)]">
                      {Object.entries(compareData.metadata_diff).map(([field, info]) => (
                        <tr key={field} className={info.differs ? 'bg-amber-500/8' : ''}>
                          <td className="py-1.5 pr-3 font-semibold text-[var(--kg-sub)]">
                            {field} {info.differs ? '•' : ''}
                          </td>
                          {info.values.map((v, i) => (
                            <td key={i} className="px-2 py-1.5 text-[var(--kg-text)]">
                              {Array.isArray(v) ? (v.length ? v.join(', ') : '—') : String(v || '—')}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* Side-by-Side KPI Table with Baseline Deltas */}
              <section className="kg-card overflow-x-auto rounded-2xl p-4">
                <table className="w-full text-left font-mono text-[11px] tabular-nums">
                  <thead>
                    <tr className="border-b border-[var(--kg-border)] text-[9.5px] uppercase text-[var(--kg-muted)]">
                      <th className="py-2 pr-3">Metric</th>
                      {compareData.sessions.map((s, idx) => (
                        <th key={s.metadata.session_id} className="px-3 py-2">
                          <span style={{ color: RUN_COLORS[idx % RUN_COLORS.length] }}>
                            {s.metadata.name}
                          </span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--kg-border)]">
                    {[
                      {
                        label: 'PC E2E Latency p50 / p95 / p99 (ms)',
                        val: (r: MultiCompareRun) =>
                          `${r.communication.p50_ms} / ${r.communication.p95_ms} / ${r.communication.p99_ms}`,
                        delta: (idx: number) => {
                          const d = compareData.deltas_vs_baseline[idx]?.p95_ms_delta;
                          return d != null ? `p95 ${d >= 0 ? '+' : ''}${d}ms` : '';
                        },
                      },
                      {
                        label: 'Inter-Arrival Jitter (ms)',
                        val: (r: MultiCompareRun) =>
                          r.communication.inter_arrival_jitter_ms != null
                            ? `${r.communication.inter_arrival_jitter_ms} ms`
                            : 'Unavailable',
                        delta: (idx: number) => {
                          const d = compareData.deltas_vs_baseline[idx]?.jitter_ms_delta;
                          return d != null ? `${d >= 0 ? '+' : ''}${d}ms` : '';
                        },
                      },
                      {
                        label: 'Avg Throughput (pkt/s)',
                        val: (r: MultiCompareRun) => `${r.communication.avg_throughput_pkt_s} pkt/s`,
                        delta: (idx: number) => {
                          const d = compareData.deltas_vs_baseline[idx]?.throughput_delta;
                          return d != null ? `${d >= 0 ? '+' : ''}${d}` : '';
                        },
                      },
                      {
                        label: 'Detected Seq Gaps',
                        val: (r: MultiCompareRun) => String(r.communication.detected_seq_gaps),
                        delta: (idx: number) => {
                          const d = compareData.deltas_vs_baseline[idx]?.seq_gaps_delta;
                          return d != null ? `${d >= 0 ? '+' : ''}${d}` : '';
                        },
                      },
                      {
                        label: 'Stale / Disconnect Events',
                        val: (r: MultiCompareRun) =>
                          `${r.communication.stale_events} stale · ${r.communication.disconnect_events} drop`,
                        delta: () => '',
                      },
                      {
                        label: 'IMU Stability (ax / gz std)',
                        val: (r: MultiCompareRun) =>
                          `${r.sensors.accel_ax_std} / ${r.sensors.gyro_gz_std}`,
                        delta: () => '',
                      },
                    ].map((row) => (
                      <tr key={row.label}>
                        <td className="py-2 pr-3 text-[var(--kg-sub)]">{row.label}</td>
                        {compareData.sessions.map((r, idx) => {
                          const dStr = idx > 0 ? row.delta(idx) : '';
                          return (
                            <td key={r.metadata.session_id} className="px-3 py-2 text-[var(--kg-text)]">
                              <span className="font-semibold">{row.val(r)}</span>
                              {dStr && (
                                <span className="ml-2 text-[10px] text-[var(--kg-muted)]">({dStr})</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>

              {/* Overlaid 1s Relative-Time Charts */}
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
                <OverlayChart
                  title="PC E2E Latency p95"
                  unit="ms"
                  runs={compareData.sessions}
                  accessor={(p) => p.p95_latency_ms}
                />
                <OverlayChart
                  title="Throughput"
                  unit="pkt/s"
                  runs={compareData.sessions}
                  accessor={(p) => p.throughput_pkt_s}
                />
                <OverlayChart
                  title="Detected Seq Gaps"
                  unit="gaps/s"
                  runs={compareData.sessions}
                  accessor={(p) => p.seq_gaps}
                />
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
