import React, { useState } from 'react';
import {
  Activity,
  BarChart3,
  Circle,
  Radio,
  Share2,
  Square,
  Terminal,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { SystemStatus } from '../types';
import type { DashboardTab } from './Sidebar';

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

const TAB_TITLES: Record<DashboardTab, { title: string; subtitle: string }> = {
  live: {
    title: 'Active Fleet Telemetry',
    subtitle: 'Live sensor streams, link health, and real-time pipeline latency',
  },
  topology: {
    title: 'Swarm UWB Topology',
    subtitle: 'Peer-to-peer AiThinker BU-03 ranging mesh and pairwise distance matrix',
  },
  analytics: {
    title: 'Session Analytics & Deterministic Replay',
    subtitle: 'ClickHouse telemetry reports, A/B run comparisons, and offline playback',
  },
};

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
  const meta = TAB_TITLES[activeTab];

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
    <header className="sticky top-0 z-20 border-b border-slate-800/80 bg-[#090E17]/90 backdrop-blur-md">
      <div className="flex h-16 items-center justify-between gap-4 px-4 sm:px-6">
        {/* Left: View Title & Mode Pill */}
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/15 text-sky-400 ring-1 ring-sky-500/30 lg:hidden">
            <Activity className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <h1 className="truncate text-base font-bold tracking-tight text-slate-50">
                {meta.title}
              </h1>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-tight ring-1 ${
                  isReplay
                    ? 'bg-amber-500/15 text-amber-300 ring-amber-500/30'
                    : wsConnected
                    ? 'bg-emerald-500/12 text-emerald-300 ring-emerald-500/30'
                    : 'bg-rose-500/12 text-rose-300 ring-rose-500/30'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isReplay
                      ? 'animate-pulse bg-amber-400'
                      : wsConnected
                      ? 'bg-emerald-400'
                      : 'bg-rose-400'
                  }`}
                />
                {isReplay
                  ? `Replay ${obs.replay_progress_pct.toFixed(0)}%`
                  : wsConnected
                  ? 'Live Stream'
                  : 'Disconnected'}
              </span>
            </div>
            <p className="hidden truncate text-xs font-normal text-slate-400 sm:block">
              {meta.subtitle}
            </p>
          </div>
        </div>

        {/* Right: Connection Pill, Recording Controls & Event Drawer Toggle */}
        <div className="flex items-center gap-2.5">
          {isReplay && (
            <button
              onClick={() => void onStopReplay()}
              className="flex cursor-pointer items-center gap-1.5 rounded-lg bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 ring-1 ring-amber-500/40 transition-colors hover:bg-amber-500/25"
            >
              <Square className="h-3 w-3 fill-current" />
              Stop Replay
            </button>
          )}

          {/* Recording Bar */}
          <div className="hidden items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/70 p-1 md:flex">
            {!isRecording && (
              <input
                type="text"
                value={sessionName}
                onChange={(e) => setSessionName(e.target.value)}
                placeholder="Session name (optional)"
                aria-label="Recording session name"
                className="w-44 bg-transparent px-2.5 py-1 text-xs font-normal text-slate-200 placeholder-slate-500 focus:outline-none"
              />
            )}
            <button
              disabled={busy || !wsConnected || !obs.clickhouse_connected}
              onClick={() => void handleToggleRec()}
              className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all duration-150 disabled:cursor-not-allowed disabled:opacity-40 ${
                isRecording
                  ? 'bg-rose-500/20 text-rose-200 ring-1 ring-rose-500/50 hover:bg-rose-500/30'
                  : 'bg-emerald-500/15 text-emerald-200 ring-1 ring-emerald-500/40 hover:bg-emerald-500/25'
              }`}
            >
              {isRecording ? (
                <>
                  <Square className="h-3 w-3 fill-current text-rose-400" />
                  <span>Stop ({obs.recording_session_name})</span>
                </>
              ) : (
                <>
                  <Circle className="h-2.5 w-2.5 fill-rose-400 text-rose-400" />
                  <span>Start Recording</span>
                </>
              )}
            </button>
          </div>

          {/* WS Status Pill */}
          <div
            title={`WebSocket Bridge (${system.host_ip}:${system.ws_port})`}
            className="hidden items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 text-xs font-medium text-slate-300 xl:flex"
          >
            {wsConnected ? (
              <Wifi className="h-3.5 w-3.5 text-sky-400" />
            ) : (
              <WifiOff className="h-3.5 w-3.5 text-rose-400" />
            )}
            <span className="tabular-nums">
              {system.host_ip}:{system.ws_port}
            </span>
          </div>

          {/* Event Log Toggle */}
          <button
            onClick={onToggleEventLog}
            className={`flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ring-1 ${
              eventLogOpen
                ? 'bg-sky-500/15 text-sky-200 ring-sky-500/40'
                : 'bg-slate-900/80 text-slate-300 ring-slate-800 hover:ring-slate-700'
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Events</span>
            <span className="rounded-md bg-slate-800/90 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-slate-200">
              {eventCount}
            </span>
          </button>
        </div>
      </div>

      {/* Mobile / Tablet Navigation Bar */}
      <div className="flex items-center gap-1 border-t border-slate-800/80 px-4 py-2 lg:hidden">
        {(
          [
            { id: 'live', label: 'Live Fleet', icon: Radio },
            { id: 'topology', label: 'Topology', icon: Share2 },
            { id: 'analytics', label: 'Analytics', icon: BarChart3 },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => onChangeTab(tab.id)}
              className={`flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-semibold transition-colors ${
                active
                  ? 'bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/30'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {tab.label}
            </button>
          );
        })}
      </div>
    </header>
  );
};
