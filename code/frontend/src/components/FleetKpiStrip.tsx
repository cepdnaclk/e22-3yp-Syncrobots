import React from 'react';
import { Activity, AlertTriangle, Gauge, Radio } from 'lucide-react';
import type { SystemStatus } from '../types';

interface FleetKpiStripProps {
  system: SystemStatus;
}

export const FleetKpiStrip: React.FC<FleetKpiStripProps> = ({ system }) => {
  const obs = system.observability;

  return (
    <section className="overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-shell)]">
      <div className="grid grid-cols-1 divide-y divide-[var(--border-subtle)] sm:grid-cols-2 sm:divide-y-0 xl:grid-cols-4 xl:divide-x">
        {/* 1. Fleet Availability */}
        <div className="px-4 py-3.5 sm:border-r sm:border-b sm:border-[var(--border-subtle)] xl:border-r-0 xl:border-b-0">
          <div className="flex items-center justify-between text-[11px] font-medium text-[var(--text-secondary)]">
            <span>Fleet availability</span>
            <Radio className="h-3.5 w-3.5 text-[var(--status-online)]" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-2">
            <span className="font-mono text-2xl font-bold tracking-tight tabular-nums text-[var(--text-primary)]">
              {system.counts.online}
            </span>
            <span className="font-mono text-xs text-[var(--text-muted)] tabular-nums">
              / {system.counts.total} nodes
            </span>
          </div>
          <div className="mt-2 flex items-center gap-3 font-mono text-[10.5px] tabular-nums">
            <span className="text-[var(--status-stale)]">{system.counts.stale} stale</span>
            <span className="text-[var(--status-offline)]">{system.counts.disconnected} offline</span>
          </div>
        </div>

        {/* 2. Pipeline Latency */}
        <div className="px-4 py-3.5 sm:border-b sm:border-[var(--border-subtle)] xl:border-b-0">
          <div className="flex items-center justify-between text-[11px] font-medium text-[var(--text-secondary)]">
            <span>End-to-end latency</span>
            <Gauge className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="font-mono text-2xl font-bold tracking-tight tabular-nums text-[var(--text-primary)]">
              {obs.p50_ms.toFixed(2)}
            </span>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">ms p50</span>
          </div>
          <div className="mt-2 flex items-center gap-3 font-mono text-[10.5px] tabular-nums text-[var(--text-secondary)]">
            <span>
              p95 <strong className="text-[var(--status-stale)]">{obs.p95_ms.toFixed(2)}</strong>
            </span>
            <span>
              p99 <strong className="text-[var(--status-offline)]">{obs.p99_ms.toFixed(2)}</strong> ms
            </span>
          </div>
        </div>

        {/* 3. Throughput & Loss */}
        <div className="px-4 py-3.5 sm:border-r sm:border-[var(--border-subtle)] xl:border-r-0">
          <div className="flex items-center justify-between text-[11px] font-medium text-[var(--text-secondary)]">
            <span>Stream throughput</span>
            <Activity className="h-3.5 w-3.5 text-[var(--signal-gyro)]" />
          </div>
          <div className="mt-1.5 flex items-baseline gap-1.5">
            <span className="font-mono text-2xl font-bold tracking-tight tabular-nums text-[var(--text-primary)]">
              {obs.throughput_pkt_s.toFixed(1)}
            </span>
            <span className="font-mono text-[11px] text-[var(--text-muted)]">pkt/s</span>
          </div>
          <div className="mt-2 flex items-center gap-1.5 font-mono text-[10.5px] tabular-nums">
            <AlertTriangle
              className="h-3 w-3"
              style={{
                color: obs.dropped_seq_total > 0 ? 'var(--status-offline)' : 'var(--text-muted)',
              }}
            />
            <span className="text-[var(--text-secondary)]">
              drops{' '}
              <strong
                style={{
                  color: obs.dropped_seq_total > 0 ? 'var(--status-offline)' : 'var(--text-primary)',
                }}
              >
                {obs.dropped_seq_total}
              </strong>
            </span>
          </div>
        </div>

        {/* 4. Discovery Beacon */}
        <div className="px-4 py-3.5">
          <div className="flex items-center justify-between text-[11px] font-medium text-[var(--text-secondary)]">
            <span>Discovery beacon</span>
            <span
              className={`inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase ${
                system.udp_beacon_active
                  ? 'text-[var(--accent-primary)]'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  system.udp_beacon_active ? 'animate-pulse bg-[var(--accent-primary)]' : 'bg-[var(--text-muted)]'
                }`}
              />
              {system.udp_beacon_active ? 'TX' : 'IDLE'}
            </span>
          </div>
          <div className="mt-1.5 truncate font-mono text-lg font-semibold tracking-tight tabular-nums text-[var(--text-primary)]">
            {system.host_ip}:{system.ws_port}
          </div>
          <div className="mt-2 font-mono text-[10.5px] text-[var(--text-muted)] tabular-nums">
            UDP :{system.udp_beacon_port} · WebSocket ingress
          </div>
        </div>
      </div>
    </section>
  );
};
