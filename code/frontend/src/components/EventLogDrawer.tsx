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
  REGISTERED: { color: 'var(--kg-sky)', short: 'REG' },
  RECONNECTED: { color: 'var(--kg-indigo)', short: 'REC' },
  ONLINE: { color: 'var(--kg-ok)', short: 'ON' },
  STALE: { color: 'var(--kg-warn)', short: 'STALE' },
  DISCONNECTED: { color: 'var(--kg-err)', short: 'DROP' },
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

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <motion.aside
      initial={{ opacity: 0, y: 14, scale: 0.98 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 12, scale: 0.98 }}
      transition={{ type: 'spring', stiffness: 400, damping: 34 }}
      className="kg-shell fixed bottom-20 left-3 right-3 z-40 max-h-[55dvh] sm:left-auto sm:right-4 sm:w-[340px]"
    >
      <div className="kg-core flex max-h-[calc(55dvh-10px)] flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--kg-border)] px-3.5 py-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[var(--kg-text)]">
            <Terminal className="h-3.5 w-3.5 text-[var(--kg-sky)]" />
            <span>Event timeline</span>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setAlertsOnly((v) => !v)}
              className={`kg-btn cursor-pointer rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold ${
                alertsOnly
                  ? 'border border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'text-[var(--kg-muted)] hover:bg-[var(--kg-glass-outer)] hover:text-[var(--kg-text)]'
              }`}
            >
              ALERTS ({alertCount})
            </button>
            <button
              onClick={onClear}
              title="Clear event log"
              aria-label="Clear event log"
              className="kg-btn cursor-pointer rounded-md p-1 text-[var(--kg-muted)] hover:bg-[var(--kg-glass-outer)] hover:text-[var(--kg-text)]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={onClose}
              title="Close event timeline (Esc)"
              aria-label="Close event timeline"
              className="kg-btn cursor-pointer rounded-md p-1 text-[var(--kg-muted)] hover:bg-[var(--kg-glass-outer)] hover:text-[var(--kg-text)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-3.5 py-2.5">
          {visibleEvents.length === 0 ? (
            <div className="flex h-36 flex-col items-center justify-center text-center text-xs text-[var(--kg-muted)]">
              <p className="font-medium text-[var(--kg-sub)]">
                {alertsOnly ? 'No alert events recorded' : 'Waiting for fleet events'}
              </p>
              <p className="mt-1 max-w-[220px] text-[11px]">
                Discovery, watchdog timeouts, and reconnects stream here live.
              </p>
            </div>
          ) : (
            <div className="relative space-y-2 border-l border-[var(--kg-border)] pl-3">
              {visibleEvents.map((ev, idx) => {
                const st = EVENT_COLORS[ev.event_type] ?? {
                  color: 'var(--kg-muted)',
                  short: ev.event_type,
                };
                return (
                  <div key={`${ev.pc_monotonic_s}-${idx}`} className="relative">
                    <span
                      className="absolute -left-[16.5px] top-1.5 h-2 w-2 rounded-full ring-2 ring-[var(--kg-glass-solid)]"
                      style={{ backgroundColor: st.color }}
                    />
                    <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                      <span className="tabular-nums text-[var(--kg-muted)]">
                        {formatTime(ev.pc_wall_ts)}
                      </span>
                      <span
                        className="font-semibold tracking-wider"
                        style={{ color: st.color }}
                      >
                        {st.short}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11.5px] leading-snug text-[var(--kg-sub)]">
                      {ev.message}
                    </div>
                  </div>
                );
              })}
              <div ref={bottomRef} />
            </div>
          )}
        </div>
      </div>
    </motion.aside>
  );
};
