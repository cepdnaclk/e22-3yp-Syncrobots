import React from 'react';
import { Activity, AlertTriangle, Gauge, Radio } from 'lucide-react';
import type { SystemStatus } from '../types';

interface FleetKpiStripProps {
  system: SystemStatus;
}

export const FleetKpiStrip: React.FC<FleetKpiStripProps> = ({ system }) => {
  const obs = system.observability;

  return (
    <section className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
      {/* 1. Fleet Availability */}
      <div className="rounded-2xl border border-slate-800/80 bg-[#0C121E]/90 p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-400">Active Fleet Nodes</span>
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-400">
            <Radio className="h-3.5 w-3.5" />
          </span>
        </div>
        <div className="mt-2 flex items-baseline gap-2.5">
          <span className="text-2xl font-bold tracking-tight tabular-nums text-slate-50">
            {system.counts.online}
          </span>
          <span className="text-xs font-normal text-slate-400">
            of {system.counts.total} registered
          </span>
        </div>
        <div className="mt-2.5 flex items-center gap-3 text-xs tabular-nums">
          <span className="inline-flex items-center gap-1.5 text-amber-300">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
            {system.counts.stale} stale
          </span>
          <span className="inline-flex items-center gap-1.5 text-rose-300">
            <span className="h-1.5 w-1.5 rounded-full bg-rose-400" />
            {system.counts.disconnected} offline
          </span>
        </div>
      </div>

      {/* 2. End-to-End Pipeline Latency */}
      <div className="rounded-2xl border border-slate-800/80 bg-[#0C121E]/90 p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-400">Pipeline E2E Latency</span>
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-500/10 text-sky-400">
            <Gauge className="h-3.5 w-3.5" />
          </span>
        </div>
        <div className="mt-2 flex items-baseline gap-1.5">
          <span className="text-2xl font-bold tracking-tight tabular-nums text-slate-50">
            {obs.p50_ms.toFixed(2)}
          </span>
          <span className="text-xs font-medium text-slate-400">ms median (p50)</span>
        </div>
        <div className="mt-2.5 flex items-center gap-3 text-xs tabular-nums text-slate-400">
          <span>
            p95 <strong className="font-semibold text-amber-300">{obs.p95_ms.toFixed(2)}</strong> ms
          </span>
          <span>
            p99 <strong className="font-semibold text-rose-300">{obs.p99_ms.toFixed(2)}</strong> ms
          </span>
        </div>
      </div>

      {/* 3. Stream Throughput & Packet Loss */}
      <div className="rounded-2xl border border-slate-800/80 bg-[#0C121E]/90 p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-400">Telemetry Throughput</span>
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-500/10 text-indigo-400">
            <Activity className="h-3.5 w-3.5" />
          </span>
        </div>
        <div className="mt-2 flex items-baseline gap-1.5">
          <span className="text-2xl font-bold tracking-tight tabular-nums text-slate-50">
            {obs.throughput_pkt_s.toFixed(1)}
          </span>
          <span className="text-xs font-medium text-slate-400">pkt/s</span>
        </div>
        <div className="mt-2.5 flex items-center gap-1.5 text-xs tabular-nums">
          <AlertTriangle
            className={`h-3.5 w-3.5 ${
              obs.dropped_seq_total > 0 ? 'text-rose-400' : 'text-slate-500'
            }`}
          />
          <span className="text-slate-400">
            Dropped sequences:{' '}
            <strong
              className={`font-semibold ${
                obs.dropped_seq_total > 0 ? 'text-rose-300' : 'text-slate-200'
              }`}
            >
              {obs.dropped_seq_total}
            </strong>
          </span>
        </div>
      </div>

      {/* 4. LAN Discovery Beacon */}
      <div className="rounded-2xl border border-slate-800/80 bg-[#0C121E]/90 p-4 shadow-sm">
        <div className="flex items-center justify-between">
          <span className="text-xs font-medium text-slate-400">UDP Discovery Beacon</span>
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
              system.udp_beacon_active
                ? 'bg-sky-500/15 text-sky-300'
                : 'bg-slate-800 text-slate-400'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                system.udp_beacon_active ? 'animate-pulse bg-sky-400' : 'bg-slate-500'
              }`}
            />
            {system.udp_beacon_active ? 'Broadcasting' : 'Standby'}
          </span>
        </div>
        <div className="mt-2 truncate text-lg font-bold tracking-tight tabular-nums text-slate-50">
          {system.host_ip}:{system.ws_port}
        </div>
        <div className="mt-2.5 text-xs font-normal text-slate-400 tabular-nums">
          Beacon port UDP :{system.udp_beacon_port} · WebSocket ingress
        </div>
      </div>
    </section>
  );
};
