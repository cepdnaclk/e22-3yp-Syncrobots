import React from 'react';
import { motion } from 'motion/react';
import { Radio } from 'lucide-react';
import type { RobotSnapshot, SystemStatus } from '../types';

interface SwarmRosterIslandProps {
  robots: RobotSnapshot[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  system: SystemStatus;
}

const STATUS_DOT: Record<string, string> = {
  ONLINE: 'bg-emerald-400',
  STALE: 'bg-amber-400',
  DISCONNECTED: 'bg-rose-400',
};

export const SwarmRosterIsland: React.FC<SwarmRosterIslandProps> = ({
  robots,
  selectedId,
  onSelect,
  system,
}) => {
  const svc = system.services;
  const healthItems = [
    { label: 'GW', ok: svc.hardware_gateway },
    { label: 'BRAIN', ok: svc.swarm_brain },
    { label: 'NATS', ok: system.observability.nats_connected },
    { label: 'CH', ok: system.observability.clickhouse_connected },
  ];

  return (
    <motion.aside
      initial={{ opacity: 0, x: -18 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -18 }}
      transition={{ type: 'spring', stiffness: 360, damping: 32 }}
      className="kg-shell pointer-events-auto hidden w-[232px] shrink-0 lg:block"
    >
      <div className="kg-core flex max-h-[calc(100dvh-190px)] flex-col overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--kg-border)] px-3.5 py-2.5">
          <span className="text-[11px] font-semibold tracking-tight text-[var(--kg-text)]">
            Swarm Roster
          </span>
          <span className="font-mono text-[10px] font-semibold tabular-nums text-[var(--kg-sky)]">
            {system.counts.online}/{robots.length}
          </span>
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto p-2">
          {robots.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-3 py-6 text-center">
              <Radio className="mb-2 h-4 w-4 text-[var(--kg-sky)] opacity-75" />
              <div className="text-[11px] font-medium text-[var(--kg-sub)]">
                Awaiting nodes
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-[var(--kg-muted)]">
                UDP :{system.udp_beacon_port}
              </div>
            </div>
          ) : (
            robots.map((r) => {
              const active = selectedId === r.assigned_id;
              return (
                <button
                  key={r.assigned_id}
                  onClick={() => onSelect(r.assigned_id)}
                  className={`kg-btn flex w-full cursor-pointer items-center justify-between rounded-lg border px-2.5 py-2 text-left ${
                    active
                      ? 'border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] text-[var(--kg-text)]'
                      : 'border-transparent hover:border-[var(--kg-border)] hover:bg-[var(--kg-glass-outer)]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        STATUS_DOT[r.status] ?? 'bg-slate-400'
                      }`}
                    />
                    <span className="truncate font-mono text-[11px] font-semibold text-[var(--kg-text)]">
                      {r.assigned_id}
                    </span>
                  </div>
                  <span className="font-mono text-[10px] tabular-nums text-[var(--kg-muted)]">
                    {r.packet_rate_hz.toFixed(0)}Hz
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="grid grid-cols-4 gap-1 border-t border-[var(--kg-border)] p-2">
          {healthItems.map((h) => (
            <div
              key={h.label}
              className="kg-well flex flex-col items-center justify-center rounded-md py-1.5 font-mono text-[9px]"
            >
              <span
                className={`mb-0.5 h-1.5 w-1.5 rounded-full ${
                  h.ok ? 'bg-emerald-400' : 'bg-rose-400'
                }`}
              />
              <span className="font-semibold text-[var(--kg-muted)]">{h.label}</span>
            </div>
          ))}
        </div>
      </div>
    </motion.aside>
  );
};
