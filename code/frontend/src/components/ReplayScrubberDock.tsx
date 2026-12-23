import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ChevronDown,
  ChevronUp,
  ListFilter,
  Pause,
  Play,
  RotateCcw,
} from 'lucide-react';
import type { SystemStatus } from '../types';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000';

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
  events: TimelineMarker[];
}

interface ReplayScrubberDockProps {
  system: SystemStatus;
  onSelectRobot: (robotId: string) => void;
  onStopReplay: () => Promise<void>;
  /** True when SpatialControlDock is also visible at the bottom */
  aboveSpatialDock?: boolean;
}

const SPEEDS = [0.25, 0.5, 1, 2, 4] as const;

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

export const ReplayScrubberDock: React.FC<ReplayScrubberDockProps> = ({
  system,
  onSelectRobot,
  onStopReplay,
  aboveSpatialDock = false,
}) => {
  const obs = system.observability;
  const sessionId = obs.replay_session_id;
  const [timeline, setTimeline] = useState<SessionTimeline | null>(null);
  const [scrubMs, setScrubMs] = useState<number | null>(null);
  const [eventsOpen, setEventsOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);

  useEffect(() => {
    if (!sessionId) {
      setTimeline(null);
      return;
    }
    fetch(`${API_BASE}/api/sessions/${encodeURIComponent(sessionId)}/timeline`)
      .then((r) => (r.ok ? r.json() : null))
      .then((json) => {
        if (json) setTimeline(json as SessionTimeline);
      })
      .catch(() => {});
  }, [sessionId]);

  const currentOffsetMs = scrubMs ?? (obs.replay_offset_ms ?? 0);
  const durationMs = Math.max(1, timeline?.duration_ms || obs.replay_duration_ms || 1);
  const events = timeline?.events ?? [];

  const handleTogglePause = async () => {
    const ep = obs.replay_paused ? '/api/replay/resume' : '/api/replay/pause';
    await fetch(`${API_BASE}${ep}`, { method: 'POST' });
  };

  const handleSetSpeed = async (speed: number) => {
    await fetch(`${API_BASE}/api/replay/speed?speed=${speed}`, { method: 'POST' });
  };

  const handleSeek = async (offsetMs: number, robotId?: string) => {
    await fetch(`${API_BASE}/api/replay/seek?offset_ms=${Math.round(offsetMs)}`, {
      method: 'POST',
    });
    if (robotId) {
      onSelectRobot(robotId);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 16 }}
      transition={{ type: 'spring', stiffness: 380, damping: 32 }}
      className={`pointer-events-none fixed left-3 right-3 z-30 flex flex-col items-center gap-2 sm:left-4 sm:right-4 ${
        aboveSpatialDock ? 'bottom-[68px] sm:bottom-[74px]' : 'bottom-3 sm:bottom-4'
      }`}
    >
      {/* Compact Non-Blocking Replay Events Popover */}
      <AnimatePresence>
        {eventsOpen && !minimized && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.98 }}
            className="kg-shell pointer-events-auto w-full max-w-[780px]"
          >
            <div className="kg-core max-h-[190px] overflow-y-auto p-2.5">
              <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] font-semibold text-[var(--kg-text)]">
                <span>Correlated Session Events ({events.length}) — click to jump &amp; focus robot</span>
                <button
                  onClick={() => setEventsOpen(false)}
                  className="cursor-pointer font-mono text-[10px] text-[var(--kg-muted)] hover:text-[var(--kg-text)]"
                >
                  Hide
                </button>
              </div>
              {events.length === 0 ? (
                <div className="py-4 text-center font-mono text-[11px] text-[var(--kg-muted)]">
                  No anomaly or lifecycle events recorded in this session window.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                  {events.map((ev) => {
                    const near = Math.abs(ev.offset_ms - currentOffsetMs) <= 2500;
                    return (
                      <button
                        key={ev.event_id}
                        onClick={() => void handleSeek(ev.offset_ms, ev.robot_id)}
                        className={`kg-btn flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-[10.5px] ${
                          near
                            ? 'border-amber-400/70 bg-amber-500/15'
                            : 'border-[var(--kg-border)] bg-[var(--kg-glass-solid)] hover:border-[var(--kg-sky-rim)]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 font-mono text-[10px]">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: markerColor(ev.event_type) }}
                            />
                            <span className="font-semibold text-[var(--kg-text)]">{ev.event_type}</span>
                            {ev.robot_id && (
                              <span className="text-[var(--kg-sky)]">{ev.robot_id}</span>
                            )}
                          </div>
                          <div className="truncate text-[10.5px] text-[var(--kg-sub)]">{ev.message}</div>
                        </div>
                        <span className="shrink-0 font-mono text-[10px] tabular-nums text-[var(--kg-muted)]">
                          {fmtRelMs(ev.offset_ms)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Floating Frosted-Glass Replay Scrubber Bar */}
      <div className="kg-shell pointer-events-auto w-full max-w-[780px]">
        <div className="kg-core border-amber-500/35 px-3 py-2">
          {/* Top Row: Replay Badge, Play/Pause, Time, Speed, Events, Return to Live */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="shrink-0 rounded-md bg-amber-500/20 px-1.5 py-0.5 font-mono text-[9.5px] font-bold tracking-wider text-amber-700 dark:text-amber-300">
                REPLAY
              </span>
              <span className="max-w-[140px] truncate text-xs font-semibold text-[var(--kg-text)] sm:max-w-[200px]">
                {obs.replay_session_name || sessionId}
              </span>
              <span className="font-mono text-[11px] font-semibold tabular-nums text-amber-700 dark:text-amber-300">
                {fmtRelMs(currentOffsetMs)} / {fmtRelMs(durationMs)}
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={() => void handleTogglePause()}
                title={obs.replay_paused ? 'Resume replay' : 'Pause replay'}
                className="kg-btn flex cursor-pointer items-center gap-1 rounded-lg border border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] px-2.5 py-1 font-mono text-[10.5px] font-semibold text-[var(--kg-sky)]"
              >
                {obs.replay_paused ? (
                  <>
                    <Play className="h-3 w-3 fill-current" /> Play
                  </>
                ) : (
                  <>
                    <Pause className="h-3 w-3" /> Pause
                  </>
                )}
              </button>

              {/* Speed Pills */}
              <div className="hidden items-center gap-0.5 rounded-lg border border-[var(--kg-border)] bg-[var(--kg-glass-outer)] p-0.5 font-mono text-[10px] sm:flex">
                {SPEEDS.map((sp) => (
                  <button
                    key={sp}
                    onClick={() => void handleSetSpeed(sp)}
                    className={`kg-btn cursor-pointer rounded-md px-1.5 py-0.5 font-semibold ${
                      (obs.replay_speed ?? 1) === sp
                        ? 'bg-[var(--kg-sky-soft)] text-[var(--kg-sky)]'
                        : 'text-[var(--kg-muted)] hover:text-[var(--kg-text)]'
                    }`}
                  >
                    {sp}x
                  </button>
                ))}
              </div>

              <button
                onClick={() => setEventsOpen((v) => !v)}
                title="Show correlated session events"
                className={`kg-btn flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 font-mono text-[10px] font-semibold ${
                  eventsOpen
                    ? 'border-amber-400/60 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    : 'border-[var(--kg-border)] bg-[var(--kg-glass-solid)] text-[var(--kg-sub)] hover:text-[var(--kg-text)]'
                }`}
              >
                <ListFilter className="h-3 w-3" />
                <span>{events.length}</span>
              </button>

              <button
                onClick={() => void onStopReplay()}
                title="Exit replay and return to LIVE telemetry"
                className="kg-btn flex cursor-pointer items-center gap-1 rounded-lg border border-amber-500/45 bg-amber-500/15 px-2.5 py-1 font-mono text-[10px] font-semibold text-amber-800 hover:bg-amber-500/25 dark:text-amber-200"
              >
                <RotateCcw className="h-3 w-3" />
                <span className="hidden sm:inline">Return to Live</span>
                <span className="sm:hidden">Live</span>
              </button>

              <button
                onClick={() => setMinimized((v) => !v)}
                title={minimized ? 'Expand scrubber track' : 'Minimize scrubber track'}
                className="kg-btn cursor-pointer rounded-md p-1 text-[var(--kg-muted)] hover:text-[var(--kg-text)]"
              >
                {minimized ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
            </div>
          </div>

          {/* Scrubber Track + Clickable Event Marker Pins */}
          {!minimized && (
            <div className="mt-1.5 space-y-1">
              {events.length > 0 && (
                <div className="relative h-3.5">
                  {events.map((ev) => {
                    const pct = Math.min(100, Math.max(0, (ev.offset_ms / durationMs) * 100));
                    return (
                      <button
                        key={ev.event_id}
                        onClick={() => void handleSeek(ev.offset_ms, ev.robot_id)}
                        title={`${fmtRelMs(ev.offset_ms)} · ${ev.event_type} (${ev.robot_id || ev.component})`}
                        style={{ left: `${pct}%`, backgroundColor: markerColor(ev.event_type) }}
                        className="absolute top-0.5 h-3 w-1.5 -translate-x-1/2 cursor-pointer rounded-sm opacity-90 transition-transform hover:scale-125"
                      />
                    );
                  })}
                </div>
              )}
              <input
                type="range"
                min={0}
                max={durationMs}
                value={Math.min(durationMs, currentOffsetMs)}
                onChange={(e) => setScrubMs(Number(e.target.value))}
                onMouseUp={(e) => {
                  const v = Number((e.target as HTMLInputElement).value);
                  setScrubMs(null);
                  void handleSeek(v);
                }}
                onTouchEnd={(e) => {
                  const v = Number((e.target as HTMLInputElement).value);
                  setScrubMs(null);
                  void handleSeek(v);
                }}
                aria-label="Replay timeline scrubber"
                className="block h-1.5 w-full cursor-pointer accent-amber-400"
              />
            </div>
          )}
        </div>
      </div>
    </motion.div>
  );
};
