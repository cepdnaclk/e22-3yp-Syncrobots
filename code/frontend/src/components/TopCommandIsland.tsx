import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  Activity,
  BarChart3,
  Circle,
  GitBranch,
  Grid2X2,
  Moon,
  Orbit,
  Square,
  Sun,
  Terminal,
} from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';
import type { SystemStatus } from '../types';

export type WorkspaceMode =
  | 'spatial'
  | 'fleet'
  | 'topology'
  | 'comms'
  | 'analytics';

export interface StartSessionMetadata {
  name?: string;
  environment?: string;
  wifi_channel?: string;
  tags?: string[];
  notes?: string;
}

interface TopCommandIslandProps {
  wsConnected: boolean;
  system: SystemStatus;
  mode: WorkspaceMode;
  onChangeMode: (mode: WorkspaceMode) => void;
  eventLogOpen: boolean;
  eventCount: number;
  alertCount: number;
  onToggleEventLog: () => void;
  onStartRecording: (meta: StartSessionMetadata) => Promise<void>;
  onStopRecording: () => Promise<void>;
  theme: ThemeMode;
  onToggleTheme: () => void;
}

function formatElapsed(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export const TopCommandIsland: React.FC<TopCommandIslandProps> = ({
  wsConnected,
  system,
  mode,
  onChangeMode,
  eventLogOpen,
  eventCount,
  alertCount,
  onToggleEventLog,
  onStartRecording,
  onStopRecording,
  theme,
  onToggleTheme,
}) => {
  const [recOpen, setRecOpen] = useState(false);
  const [sessionName, setSessionName] = useState('');
  const [environment, setEnvironment] = useState('');
  const [wifiChannel, setWifiChannel] = useState('');
  const [tagsRaw, setTagsRaw] = useState('');
  const [busy, setBusy] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const popoverRef = useRef<HTMLDivElement>(null);

  const obs = system.observability;
  const isRecording = obs.recording_active;
  const isReplay = obs.mode === 'REPLAY';

  useEffect(() => {
    if (!isRecording) {
      setRecSeconds(0);
      return;
    }
    const id = window.setInterval(() => setRecSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [isRecording]);

  useEffect(() => {
    if (!recOpen) return;
    const onDown = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setRecOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [recOpen]);

  const handleRecAction = async () => {
    if (isRecording) {
      setBusy(true);
      try {
        await onStopRecording();
      } finally {
        setBusy(false);
      }
      return;
    }
    setRecOpen((v) => !v);
  };

  const handleStartWithMeta = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const tags = tagsRaw
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      await onStartRecording({
        name: sessionName.trim() || undefined,
        environment: environment.trim() || undefined,
        wifi_channel: wifiChannel.trim() || undefined,
        tags,
      });
      setSessionName('');
      setEnvironment('');
      setWifiChannel('');
      setTagsRaw('');
      setRecOpen(false);
    } finally {
      setBusy(false);
    }
  };

  const tabs: {
    id: WorkspaceMode;
    label: string;
    short: string;
    icon: React.ComponentType<{ className?: string }>;
  }[] = [
    { id: 'spatial', label: 'Arena', short: '3D', icon: Orbit },
    { id: 'fleet', label: 'Live Fleet', short: 'Fleet', icon: Grid2X2 },
    { id: 'topology', label: 'Topology', short: 'Topo', icon: GitBranch },
    { id: 'comms', label: 'Comms', short: 'Comms', icon: Activity },
    { id: 'analytics', label: 'Replay & Compare', short: 'Replay', icon: BarChart3 },
  ];

  return (
    <header className="pointer-events-none fixed left-3 right-3 top-3 z-30 flex items-start justify-center sm:left-4 sm:right-4 sm:top-4">
      <div className="kg-shell pointer-events-auto w-full max-w-[1060px]">
        <div className="kg-core flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 sm:flex-nowrap sm:gap-3 sm:px-3.5">
          {/* Left: Clean Brand + Mode Pill */}
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] text-[var(--kg-sky)]">
                <Orbit className="h-4 w-4" />
              </div>
              <span className="text-[13px] font-semibold tracking-tight text-[var(--kg-text)]">
                SyncRobots
              </span>
            </div>

            <span
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold tracking-wider tabular-nums ${
                isReplay
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : wsConnected
                  ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  : 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300'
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
              {isReplay
                ? `REPLAY ${obs.replay_progress_pct.toFixed(0)}%`
                : wsConnected
                ? 'LIVE'
                : 'OFFLINE'}
            </span>
          </div>

          {/* Center: 5 Clean Workspace Tabs */}
          <nav
            aria-label="Primary workspace navigation"
            className="order-3 flex w-full items-center gap-0.5 rounded-xl border border-[var(--kg-border)] bg-[var(--kg-glass-outer)] p-0.5 sm:order-none sm:w-auto"
          >
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const active = mode === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => onChangeMode(tab.id)}
                  className={`kg-btn relative flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-[10px] px-2.5 py-1.5 text-[11.5px] font-medium whitespace-nowrap sm:flex-none sm:px-3 ${
                    active
                      ? 'text-[var(--kg-text)]'
                      : 'text-[var(--kg-sub)] hover:text-[var(--kg-text)]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="kg-nav-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                      className="absolute inset-0 rounded-[10px] border border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)]"
                    />
                  )}
                  <Icon
                    className={`relative h-3.5 w-3.5 ${
                      active ? 'text-[var(--kg-sky)]' : ''
                    }`}
                  />
                  <span className="relative hidden md:inline">{tab.label}</span>
                  <span className="relative md:hidden">{tab.short}</span>
                </button>
              );
            })}
          </nav>

          {/* Right: Compact REC, Events, Theme */}
          <div className="flex items-center gap-1.5">
            <div ref={popoverRef} className="relative">
              <button
                disabled={busy || !wsConnected || !obs.clickhouse_connected}
                onClick={() => void handleRecAction()}
                title={
                  !obs.clickhouse_connected
                    ? 'ClickHouse offline'
                    : isRecording
                    ? 'Stop recording session'
                    : 'Record ClickHouse experiment with metadata'
                }
                className={`kg-btn flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-mono text-[10.5px] font-semibold tabular-nums disabled:cursor-not-allowed disabled:opacity-40 ${
                  isRecording
                    ? 'border-rose-500/60 bg-rose-600 text-white hover:bg-rose-700'
                    : 'border-[var(--kg-border)] bg-[var(--kg-glass-solid)] text-[var(--kg-text)] hover:border-[var(--kg-sky-rim)]'
                }`}
              >
                {isRecording ? (
                  <>
                    <Square className="h-2.5 w-2.5 fill-current" />
                    <span>{formatElapsed(recSeconds)}</span>
                  </>
                ) : (
                  <>
                    <Circle className="h-2 w-2 fill-rose-500 text-rose-500" />
                    <span>REC</span>
                  </>
                )}
              </button>

              {recOpen && !isRecording && (
                <form
                  onSubmit={(e) => void handleStartWithMeta(e)}
                  className="kg-shell absolute right-0 top-[calc(100%+10px)] z-40 w-72"
                >
                  <div className="kg-core space-y-2 p-3">
                    <div className="text-[11px] font-semibold text-[var(--kg-text)]">
                      Record Experiment Run
                    </div>
                    <input
                      type="text"
                      value={sessionName}
                      onChange={(e) => setSessionName(e.target.value)}
                      placeholder="Experiment name..."
                      autoFocus
                      className="w-full rounded-lg border border-[var(--kg-border)] bg-[var(--kg-glass-solid)] px-2.5 py-1.5 text-xs text-[var(--kg-text)] placeholder-[var(--kg-muted)] focus:border-[var(--kg-sky)] focus:outline-none"
                    />
                    <div className="grid grid-cols-2 gap-1.5">
                      <input
                        type="text"
                        value={environment}
                        onChange={(e) => setEnvironment(e.target.value)}
                        placeholder="Lab / room..."
                        className="rounded-lg border border-[var(--kg-border)] bg-[var(--kg-glass-solid)] px-2 py-1 text-[11px] text-[var(--kg-text)] placeholder-[var(--kg-muted)] focus:border-[var(--kg-sky)] focus:outline-none"
                      />
                      <input
                        type="text"
                        value={wifiChannel}
                        onChange={(e) => setWifiChannel(e.target.value)}
                        placeholder="Wi-Fi ch..."
                        className="rounded-lg border border-[var(--kg-border)] bg-[var(--kg-glass-solid)] px-2 py-1 text-[11px] text-[var(--kg-text)] placeholder-[var(--kg-muted)] focus:border-[var(--kg-sky)] focus:outline-none"
                      />
                    </div>
                    <input
                      type="text"
                      value={tagsRaw}
                      onChange={(e) => setTagsRaw(e.target.value)}
                      placeholder="Tags (comma-separated, e.g. baseline, 20hz)"
                      className="w-full rounded-lg border border-[var(--kg-border)] bg-[var(--kg-glass-solid)] px-2.5 py-1 text-[11px] text-[var(--kg-text)] placeholder-[var(--kg-muted)] focus:border-[var(--kg-sky)] focus:outline-none"
                    />
                    <div className="flex items-center justify-end gap-1.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setRecOpen(false)}
                        className="kg-btn cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-medium text-[var(--kg-sub)] hover:text-[var(--kg-text)]"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={busy}
                        className="kg-btn cursor-pointer rounded-md bg-rose-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                      >
                        Start REC
                      </button>
                    </div>
                  </div>
                </form>
              )}
            </div>

            <button
              onClick={onToggleEventLog}
              aria-label="Toggle event timeline"
              className={`kg-btn flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1.5 text-[11px] font-medium ${
                eventLogOpen
                  ? 'border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] text-[var(--kg-sky)]'
                  : 'border-[var(--kg-border)] bg-[var(--kg-glass-solid)] text-[var(--kg-sub)] hover:border-[var(--kg-sky-rim)] hover:text-[var(--kg-text)]'
              }`}
            >
              <Terminal className="h-3.5 w-3.5" />
              <span
                className={`rounded px-1.5 py-[1px] font-mono text-[10px] font-semibold tabular-nums ${
                  alertCount > 0
                    ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300'
                    : 'bg-[var(--kg-glass-outer)] text-[var(--kg-text)]'
                }`}
              >
                {eventCount}
              </span>
            </button>

            <button
              onClick={onToggleTheme}
              title={
                theme === 'dark'
                  ? 'Switch to Frosted Ice Light'
                  : 'Switch to Obsidian Dark'
              }
              aria-label="Toggle color theme"
              className="kg-btn flex cursor-pointer items-center justify-center rounded-lg border border-[var(--kg-border)] bg-[var(--kg-glass-solid)] p-1.5 text-[var(--kg-sub)] hover:border-[var(--kg-sky-rim)] hover:text-[var(--kg-text)]"
            >
              {theme === 'dark' ? (
                <Sun className="h-3.5 w-3.5 text-amber-300" />
              ) : (
                <Moon className="h-3.5 w-3.5 text-sky-600" />
              )}
            </button>
          </div>
        </div>
      </div>
    </header>
  );
};
