import React, { useEffect, useRef, useState } from 'react';
import { Terminal, Trash2, X } from 'lucide-react';
import type { FleetEvent, FleetEventType } from '../types';

interface EventLogDrawerProps {
  open: boolean;
  events: FleetEvent[];
  onClose: () => void;
  onClear: () => void;
}

const EVENT_STYLES: Record<
  FleetEventType,
  { badge: string; accent: string; label: string }
> = {
  REGISTERED: {
    badge: 'bg-sky-500/12 text-sky-300 ring-sky-500/30',
    accent: 'border-l-sky-400',
    label: 'Registered',
  },
  RECONNECTED: {
    badge: 'bg-indigo-500/12 text-indigo-300 ring-indigo-500/30',
    accent: 'border-l-indigo-400',
    label: 'Reconnected',
  },
  ONLINE: {
    badge: 'bg-emerald-500/12 text-emerald-300 ring-emerald-500/30',
    accent: 'border-l-emerald-400',
    label: 'Online',
  },
  STALE: {
    badge: 'bg-amber-500/12 text-amber-300 ring-amber-500/30',
    accent: 'border-l-amber-400',
    label: 'Stale',
  },
  DISCONNECTED: {
    badge: 'bg-rose-500/12 text-rose-300 ring-rose-500/30',
    accent: 'border-l-rose-400',
    label: 'Disconnected',
  },
};

function formatTime(wallTs: number): string {
  const d = new Date(wallTs * 1000);
  return d.toTimeString().slice(0, 8);
}

export const EventLogDrawer: React.FC<EventLogDrawerProps> = ({
  open,
  events,
  onClose,
  onClear,
}) => {
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const [alertsOnly, setAlertsOnly] = useState(false);

  const visibleEvents = alertsOnly
    ? events.filter((e) => e.event_type === 'STALE' || e.event_type === 'DISCONNECTED')
    : events;

  useEffect(() => {
    if (open) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [visibleEvents.length, open]);

  if (!open) return null;

  return (
    <aside className="flex w-full shrink-0 flex-col border-t border-slate-800/80 bg-[#090E17] lg:w-80 xl:w-96 lg:border-l lg:border-t-0">
      <div className="flex items-center justify-between border-b border-slate-800/80 px-4 py-3.5">
        <div className="flex items-center gap-2 text-xs font-semibold tracking-tight text-slate-100">
          <Terminal className="h-4 w-4 text-sky-400" />
          <span>Fleet Event Timeline</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setAlertsOnly((v) => !v)}
            className={`cursor-pointer rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
              alertsOnly
                ? 'bg-amber-500/15 text-amber-300 ring-1 ring-amber-500/30'
                : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
            }`}
          >
            Alerts only
          </button>
          <button
            onClick={onClear}
            title="Clear event log"
            aria-label="Clear event log"
            className="cursor-pointer rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-800/70 hover:text-slate-200"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={onClose}
            title="Hide event drawer"
            aria-label="Hide event drawer"
            className="cursor-pointer rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-800/70 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3">
        {visibleEvents.length === 0 ? (
          <div className="flex h-48 flex-col items-center justify-center text-center text-xs text-slate-500">
            <p className="font-medium text-slate-400">
              {alertsOnly ? 'No warning or disconnect events' : 'No fleet events yet'}
            </p>
            <p className="mt-1 max-w-[220px] text-[11px] font-normal">
              Discovery, watchdog timeouts, and reconnects stream here in real time.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {visibleEvents.map((ev, idx) => {
              const st = EVENT_STYLES[ev.event_type] ?? {
                badge: 'bg-slate-800 text-slate-300 ring-slate-700',
                accent: 'border-l-slate-600',
                label: ev.event_type,
              };
              return (
                <div
                  key={`${ev.pc_monotonic_s}-${idx}`}
                  className={`rounded-xl border border-slate-800/80 border-l-2 ${st.accent} bg-slate-900/50 p-2.5`}
                >
                  <div className="mb-1 flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium tabular-nums text-slate-500">
                      {formatTime(ev.pc_wall_ts)}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ring-1 ${st.badge}`}
                    >
                      {st.label}
                    </span>
                  </div>
                  <div className="text-xs font-normal leading-relaxed text-slate-200">
                    {ev.message}
                  </div>
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>
        )}
      </div>
    </aside>
  );
};
