import React, { useState } from 'react';
import {
  Activity,
  BarChart3,
  Circle,
  Cpu,
  ExternalLink,
  Gauge,
  Network,
  Radio,
  Server,
  Square,
  Terminal,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import type { SystemStatus } from '../types';

export type DashboardTab = 'live' | 'analytics';

interface HeaderBarProps {
  wsConnected: boolean;
  system: SystemStatus;
  activeTab: DashboardTab;
  onChangeTab: (tab: DashboardTab) => void;
  eventLogOpen: boolean;
  eventCount: number;
  onToggleEventLog: () => void;
  onStartRecording: (name: string) => Promise<void>;
  onStopRecording: () => Promise<void>;
  onStopReplay: () => Promise<void>;
}

const ServicePill: React.FC<{ label: string; ok: boolean; icon: React.ReactNode }> = ({
  label,
  ok,
  icon,
}) => (
  <div
    className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
      ok
        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
        : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
    }`}
  >
    <span
      className={`h-1.5 w-1.5 rounded-full ${
        ok ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]' : 'bg-rose-400'
      }`}
    />
    {icon}
    <span>{label}</span>
  </div>
);

export const HeaderBar: React.FC<HeaderBarProps> = ({
  wsConnected,
  system,
  activeTab,
  onChangeTab,
  eventLogOpen,
  eventCount,
  onToggleEventLog,
  onStartRecording,
  onStopRecording,
  onStopReplay,
}) => {
  const [sessionName, setSessionName] = useState('');
  const [busy, setBusy] = useState(false);

  const obs = system.observability;
  const isRecording = obs.recording_active;
  const isReplay = obs.mode === 'REPLAY';

  const handleToggleRec = async () => {
    setBusy(true);
    try {
      if (isRecording) {
        await onStopRecording();
      } else {
        await onStartRecording(sessionName);
        setSessionName('');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/95 backdrop-blur">
      {/* Top Row: Brand, Tabs, Service Health, Network & Fleet Counts */}
      <div className="mx-auto flex max-w-[1920px] flex-wrap items-center justify-between gap-3 px-4 py-2.5">
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-cyan-500/40 bg-cyan-500/10 text-cyan-400">
              <Activity className="h-4 w-4" />
            </div>
            <div>
              <h1 className="font-mono text-sm font-bold tracking-wider text-slate-100">
                SWARM CPS <span className="text-cyan-400">//</span> TELEMETRY
              </h1>
              <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-400">
                <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 text-indigo-300 border border-indigo-500/30">
                  IPC: {obs.ipc}
                </span>
                <span
                  className={`rounded px-1.5 py-0.5 font-semibold border ${
                    isReplay
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                      : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  }`}
                >
                  {isReplay ? `REPLAY ${obs.replay_progress_pct.toFixed(0)}%` : 'LIVE'}
                </span>
              </div>
            </div>
          </div>

          {/* Primary Navigation Tabs */}
          <nav className="flex items-center rounded-lg border border-slate-800 bg-slate-900 p-0.5 font-mono text-xs">
            <button
              onClick={() => onChangeTab('live')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 transition-colors ${
                activeTab === 'live'
                  ? 'bg-cyan-500/20 text-cyan-200 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Radio className="h-3.5 w-3.5" />
              Live Fleet
            </button>
            <button
              onClick={() => onChangeTab('analytics')}
              className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 transition-colors ${
                activeTab === 'analytics'
                  ? 'bg-cyan-500/20 text-cyan-200 font-semibold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              Analytics &amp; A/B
            </button>
          </nav>
        </div>

        {/* Backend Service Health */}
        <div className="flex flex-wrap items-center gap-1.5">
          <ServicePill
            label="Gateway"
            ok={wsConnected && system.services.hardware_gateway}
            icon={<Network className="h-3 w-3" />}
          />
          <ServicePill
            label="Brain"
            ok={wsConnected && system.services.swarm_brain}
            icon={<Cpu className="h-3 w-3" />}
          />
          <ServicePill
            label="App"
            ok={wsConnected && system.services.app_service}
            icon={<Server className="h-3 w-3" />}
          />
          <ServicePill
            label="ClickHouse"
            ok={wsConnected && obs.clickhouse_connected}
            icon={<Zap className="h-3 w-3" />}
          />
        </div>

        {/* Network Discovery & Fleet Counts */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex items-center gap-1.5 rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1 font-mono text-slate-300">
            {wsConnected ? (
              <Wifi className="h-3.5 w-3.5 text-cyan-400" />
            ) : (
              <WifiOff className="h-3.5 w-3.5 text-rose-400" />
            )}
            <span className="font-semibold text-slate-100">
              {system.host_ip}:{system.ws_port}
            </span>
          </div>

          <div
            className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono ${
              system.udp_beacon_active
                ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300'
                : 'border-slate-800 bg-slate-900 text-slate-500'
            }`}
          >
            <Radio
              className={`h-3.5 w-3.5 ${
                system.udp_beacon_active ? 'animate-pulse text-cyan-400' : 'text-slate-600'
              }`}
            />
            <span>:{system.udp_beacon_port}</span>
          </div>

          <div className="flex items-center divide-x divide-slate-800 rounded-md border border-slate-800 bg-slate-900 font-mono">
            <div className="flex items-center gap-1.5 px-2 py-1">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              <span className="text-slate-400">ON</span>
              <span className="font-bold text-emerald-300 tabular-nums">
                {system.counts.online}
              </span>
            </div>
            <div className="flex items-center gap-1.5 px-2 py-1">
              <span className="h-2 w-2 rounded-full bg-amber-400" />
              <span className="text-slate-400">STALE</span>
              <span className="font-bold text-amber-300 tabular-nums">
                {system.counts.stale}
              </span>
            </div>
          </div>

          <button
            onClick={onToggleEventLog}
            className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-xs font-medium transition-colors ${
              eventLogOpen
                ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600'
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
            <span className="tabular-nums">{eventCount}</span>
          </button>
        </div>
      </div>

      {/* Bottom Row: Observability Telemetry & Session Recording Bar */}
      <div className="border-t border-slate-800/80 bg-slate-900/60">
        <div className="mx-auto flex max-w-[1920px] flex-wrap items-center justify-between gap-3 px-4 py-2 font-mono text-xs">
          {/* Live Pipeline Latency & Throughput */}
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 text-slate-400">
              <Gauge className="h-3.5 w-3.5 text-cyan-400" />
              <span>E2E Latency:</span>
              <span className="text-slate-200 tabular-nums">
                p50 <strong className="text-cyan-300">{obs.p50_ms.toFixed(2)}</strong>
              </span>
              <span className="text-slate-200 tabular-nums">
                p95 <strong className="text-amber-300">{obs.p95_ms.toFixed(2)}</strong>
              </span>
              <span className="text-slate-200 tabular-nums">
                p99 <strong className="text-rose-300">{obs.p99_ms.toFixed(2)}</strong> ms
              </span>
            </div>

            <div className="h-4 w-px bg-slate-800" />

            <div className="text-slate-400 tabular-nums">
              Throughput:{' '}
              <strong className="text-emerald-300">{obs.throughput_pkt_s.toFixed(1)}</strong>{' '}
              pkt/s
            </div>

            <div className="h-4 w-px bg-slate-800" />

            <div className="text-slate-400 tabular-nums">
              Dropped Seq:{' '}
              <strong className={obs.dropped_seq_total > 0 ? 'text-rose-400' : 'text-slate-200'}>
                {obs.dropped_seq_total}
              </strong>
            </div>

            <a
              href="http://localhost:3000"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 rounded border border-orange-500/30 bg-orange-500/10 px-2 py-0.5 text-[11px] text-orange-300 hover:bg-orange-500/20"
            >
              Grafana
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>

          {/* Session Recording & Replay Stop Controls */}
          <div className="flex flex-wrap items-center gap-2">
            {isReplay && (
              <button
                onClick={() => void onStopReplay()}
                className="flex items-center gap-1.5 rounded-md border border-amber-500/50 bg-amber-500/15 px-2.5 py-1 text-xs font-semibold text-amber-200 hover:bg-amber-500/25"
              >
                <Square className="h-3 w-3 fill-current" />
                Stop Replay
              </button>
            )}

            {!isRecording && (
              <input
                type="text"
                value={sessionName}
                onChange={(e) => setSessionName(e.target.value)}
                placeholder="Session name (optional)"
                className="w-44 rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200 placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
              />
            )}

            <button
              disabled={busy || !wsConnected || !obs.clickhouse_connected}
              onClick={() => void handleToggleRec()}
              className={`flex items-center gap-1.5 rounded-md border px-3 py-1 text-xs font-semibold transition-colors disabled:opacity-40 ${
                isRecording
                  ? 'border-rose-500/60 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30'
                  : 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
              }`}
            >
              {isRecording ? (
                <>
                  <Square className="h-3 w-3 fill-current" />
                  Stop Recording ({obs.recording_session_name})
                </>
              ) : (
                <>
                  <Circle className="h-3 w-3 fill-rose-400 text-rose-400" />
                  Start Recording
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </header>
  );
};
