import React, { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Terminal, Trash2, X } from 'lucide-react';
import type { FleetEvent, FleetEventType } from '../types';

interface EventLogDrawerProps {
  events: FleetEvent[];
  onClose: () => void;
  onClear: () => void;
}

const EVENT_COLORS: Record<FleetEventType, { color: string; short: string }> = {
  REGISTERED: { color: 'var(--accent-primary)', short: 'REG' },
  RECONNECTED: { color: 'var(--signal-gyro)', short: 'REC' },
  ONLINE: { color: 'var(--status-online)', short: 'ON' },
  STALE: { color: 'var(--status-stale)', short: 'STALE' },
  DISCONNECTED: { color: 'var(--status-offline)', short: 'DROP' },
};

function formatTime(wallTs: number): string {
  const d = new Date(wallTs * 1000);
  return d.toTimeString().slice(0, 8);
}

export const EventLogDrawer: React.FC<EventLogDrawerProps> = ({
  events,
  onClose,
  onClear,
}) => {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const [alertsOnly, setAlertsOnly] = useState(false);

  const alertCount = events.filter(
    (e) => e.event_type === 'STALE' || e.event_type === 'DISCONNECTED'
  ).length;
  const visibleEvents = alertsOnly
    ? events.filter((e) => e.event_type === 'STALE' || e.event_type === 'DISCONNECTED')
    : events;

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [visibleEvents.length]);

  return (
    <motion.aside
      initial={{ opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 16 }}
      transition={{ type: 'spring', stiffness: 400, damping: 36 }}
      className="flex w-full shrink-0 flex-col border-t border-[var(--border-subtle)] bg-[var(--bg-shell)] lg:w-72 xl:w-80 lg:border-l lg:border-t-0"
      style={{ maxWidth: '100%' }}
    >
      <div className="flex h-[46px] items-center justify-between border-b border-[var(--border-subtle)] px-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--text-primary)]">
          <Terminal className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
          <span>Event timeline</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setAlertsOnly((v) => !v)}
            className={`cursor-pointer rounded-sm px-2 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
              alertsOnly
                ? 'border border-amber-500/40 bg-amber-500/15 text-amber-600 dark:text-amber-300'
                : 'text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
            }`}
          >
            ALERTS ({alertCount})
          </button>
          <button
            onClick={onClear}
            title="Clear event log"
            aria-label="Clear event log"
            className="cursor-pointer rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={onClose}
            title="Hide event drawer"
            aria-label="Hide event drawer"
            className="cursor-pointer rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-2.5">
        {visibleEvents.length === 0 ? (
          <div className="flex h-44 flex-col items-center justify-center text-center text-xs text-[var(--text-muted)]">
            <p className="font-medium text-[var(--text-secondary)]">
              {alertsOnly ? 'No alert events recorded' : 'Waiting for fleet events'}
            </p>
            <p className="mt-1 max-w-[200px] text-[11px]">
              Discovery, watchdog timeouts, and reconnects stream here live.
            </p>
          </div>
        ) : (
          <div className="relative space-y-2 border-l border-[var(--border-subtle)] pl-3">
            {visibleEvents.map((ev, idx) => {
              const st = EVENT_COLORS[ev.event_type] ?? {
                color: 'var(--text-muted)',
                short: ev.event_type,
              };
              return (
                <div key={`${ev.pc_monotonic_s}-${idx}`} className="relative">
                  <span
                    className="absolute -left-[16.5px] top-1.5 h-2 w-2 rounded-full ring-2 ring-[var(--bg-shell)]"
                    style={{ backgroundColor: st.color }}
                  />
                  <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                    <span className="tabular-nums text-[var(--text-muted)]">
                      {formatTime(ev.pc_wall_ts)}
                    </span>
                    <span className="font-semibold tracking-wider" style={{ color: st.color }}>
                      {st.short}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11.5px] leading-snug text-[var(--text-secondary)]">
                    {ev.message}
                  </div>
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>
        )}
      </div>
    </motion.aside>
  );
};
