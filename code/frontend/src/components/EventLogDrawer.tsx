import React, { useEffect, useRef } from 'react';
import { Terminal, Trash2, X } from 'lucide-react';
import type { FleetEvent, FleetEventType } from '../types';

interface EventLogDrawerProps {
  open: boolean;
  events: FleetEvent[];
  onClose: () => void;
  onClear: () => void;
}

const EVENT_BADGE: Record<FleetEventType, string> = {
  REGISTERED: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  RECONNECTED: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  ONLINE: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  STALE: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  DISCONNECTED: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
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

  useEffect(() => {
    if (open) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [events.length, open]);

  if (!open) return null;

  return (
    <aside className="flex w-full shrink-0 flex-col border-t border-slate-800 bg-slate-950 lg:w-96 lg:border-l lg:border-t-0">
      <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2 font-mono text-xs font-semibold uppercase tracking-wider text-slate-200">
          <Terminal className="h-4 w-4 text-cyan-400" />
          Live Fleet Event Log
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={onClear}
            title="Clear log"
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={onClose}
            title="Hide drawer"
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-3 font-mono text-xs">
        {events.length === 0 ? (
          <div className="py-10 text-center text-slate-500">
            Waiting for robot discovery &amp; link events...
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {events.map((ev, idx) => (
              <div
                key={`${ev.pc_monotonic_s}-${idx}`}
                className="rounded-md border border-slate-800/80 bg-slate-900/70 p-2"
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="text-[10px] text-slate-500 tabular-nums">
                    [{formatTime(ev.pc_wall_ts)}]
                  </span>
                  <span
                    className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                      EVENT_BADGE[ev.event_type] ?? 'border-slate-700 text-slate-300'
                    }`}
                  >
                    {ev.event_type}
                  </span>
                </div>
                <div className="leading-relaxed text-slate-200">{ev.message}</div>
              </div>
            ))}
            <div ref={bottomRef} />
          </div>
        )}
      </div>
    </aside>
  );
};
