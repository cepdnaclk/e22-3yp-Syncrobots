import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Circle,
  Crosshair,
  Moon,
  Radio,
  Share2,
  Square,
  Sun,
  Terminal,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';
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
  theme: ThemeMode;
  onToggleTheme: () => void;
}

const TAB_META: Record<DashboardTab, { section: string; title: string }> = {
  live: { section: 'OPS / FLEET', title: 'Live Fleet Telemetry' },
  topology: { section: 'OPS / SPATIAL', title: 'Swarm Arena & UWB Mesh' },
  analytics: { section: 'DATA / CLICKHOUSE', title: 'Analytics & Replay' },
};

function formatElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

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
  theme,
  onToggleTheme,
}) => {
  const [sessionName, setSessionName] = useState('');
  const [busy, setBusy] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);

  const obs = system.observability;
  const isRecording = obs.recording_active;
  const isReplay = obs.mode === 'REPLAY';
  const meta = TAB_META[activeTab];

  useEffect(() => {
    if (!isRecording) {
      setRecSeconds(0);
      return;
    }
    const id = window.setInterval(() => setRecSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [isRecording]);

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
    <header className="sticky top-0 z-20 border-b border-[var(--border-subtle)] bg-[var(--bg-shell)]/90 backdrop-blur-md">
      <div className="flex h-[52px] items-center justify-between gap-3 px-4 sm:px-5">
        {/* Left: Breadcrumb & Mode */}
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--accent-primary)] lg:hidden">
            <Crosshair className="h-3.5 w-3.5" />
          </div>
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="hidden font-mono text-[10px] font-medium tracking-[0.12em] text-[var(--text-muted)] sm:inline">
              {meta.section}
            </span>
            <span className="hidden text-[var(--border-strong)] sm:inline">/</span>
            <h1 className="truncate text-sm font-semibold tracking-tight text-[var(--text-primary)]">
              {meta.title}
            </h1>
            <span
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-sm border px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider ${
                isReplay
                  ? 'border-amber-500/40 bg-amber-500/10 text-amber-600 dark:text-amber-300'
                  : wsConnected
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
              }`}
            >
              <span className="relative flex h-1.5 w-1.5 items-center justify-center">
                {wsConnected && (
                  <span
                    className={`absolute inline-flex h-full w-full animate-pulse-ring rounded-full ${
                      isReplay ? 'bg-amber-400' : 'bg-emerald-400'
                    }`}
                  />
                )}
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    isReplay
                      ? 'bg-amber-500'
                      : wsConnected
                      ? 'bg-emerald-500'
                      : 'bg-rose-500'
                  }`}
                />
              </span>
              {isReplay ? `REPLAY ${obs.replay_progress_pct.toFixed(0)}%` : wsConnected ? 'LIVE' : 'OFFLINE'}
            </span>
          </div>
        </div>

        {/* Right: Recording, Host Endpoint, Theme (mobile), Events */}
        <div className="flex items-center gap-2">
          {/* Recording Module */}
          <div className="hidden items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 md:flex">
            {!isRecording && (
              <input
                type="text"
                value={sessionName}
                onChange={(e) => setSessionName(e.target.value)}
                placeholder="Session tag..."
                aria-label="Recording session name"
                className="w-36 bg-transparent px-2 py-1 text-[11px] text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none"
              />
            )}
            <button
              disabled={busy || !wsConnected || !obs.clickhouse_connected}
              onClick={() => void handleToggleRec()}
              className={`flex cursor-pointer items-center gap-1.5 rounded-[5px] px-2.5 py-1 font-mono text-[11px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                isRecording
                  ? 'bg-rose-600 text-white hover:bg-rose-700'
                  : 'border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
              }`}
            >
              {isRecording ? (
                <>
                  <Square className="h-2.5 w-2.5 fill-current" />
                  <span className="tabular-nums">STOP · {formatElapsed(recSeconds)}</span>
                </>
              ) : (
                <>
                  <Circle className="h-2 w-2 fill-rose-500 text-rose-500" />
                  <span>REC</span>
                </>
              )}
            </button>
          </div>

          {/* Gateway Link Endpoint */}
          <div
            title={`Gateway WebSocket ws://${system.host_ip}:${system.ws_port}`}
            className="hidden items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 font-mono text-[10.5px] text-[var(--text-secondary)] tabular-nums xl:flex"
          >
            {wsConnected ? (
              <Wifi className="h-3 w-3 text-[var(--accent-primary)]" />
            ) : (
              <WifiOff className="h-3 w-3 text-[var(--status-offline)]" />
            )}
            <span>
              {system.host_ip}:{system.ws_port}
            </span>
          </div>

          {/* Theme Toggle (Mobile / Quick Access) */}
          <button
            onClick={onToggleTheme}
            title={theme === 'dark' ? 'Switch to Precision Light' : 'Switch to Obsidian Dark'}
            aria-label="Toggle color theme"
            className="flex cursor-pointer items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] lg:hidden"
          >
            {theme === 'dark' ? (
              <Sun className="h-3.5 w-3.5 text-amber-400" />
            ) : (
              <Moon className="h-3.5 w-3.5 text-sky-600" />
            )}
          </button>

          {/* Event Timeline Toggle */}
          <button
            onClick={onToggleEventLog}
            className={`flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
              eventLogOpen
                ? 'border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Events</span>
            <span className="rounded bg-[var(--bg-canvas)] px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-[var(--text-primary)]">
              {eventCount}
            </span>
          </button>
        </div>
      </div>

      {/* Mobile Navigation Strip */}
      <div className="flex items-center gap-1 border-t border-[var(--border-subtle)] px-3 py-1.5 lg:hidden">
        {(
          [
            { id: 'live', label: 'Fleet', icon: Radio },
            { id: 'topology', label: 'Arena', icon: Share2 },
            { id: 'analytics', label: 'Analytics', icon: BarChart3 },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => onChangeTab(tab.id)}
              className={`flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-medium transition-colors ${
                active
                  ? 'border border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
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
