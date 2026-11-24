import React from 'react';
import {
  Activity,
  Cpu,
  Network,
  Radio,
  Server,
  Terminal,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { SystemStatus } from '../types';

interface HeaderBarProps {
  wsConnected: boolean;
  system: SystemStatus;
  eventLogOpen: boolean;
  eventCount: number;
  onToggleEventLog: () => void;
}

const ServicePill: React.FC<{ label: string; ok: boolean; icon: React.ReactNode }> = ({
  label,
  ok,
  icon,
}) => (
  <div
    className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
      ok
        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
        : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
    }`}
  >
    <span
      className={`h-2 w-2 rounded-full ${
        ok ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]' : 'bg-rose-400'
      }`}
    />
    {icon}
    <span>{label}</span>
  </div>
);

export const HeaderBar: React.FC<HeaderBarProps> = ({
  wsConnected,
  system,
  eventLogOpen,
  eventCount,
  onToggleEventLog,
}) => {
  return (
    <header className="sticky top-0 z-20 border-b border-slate-800 bg-slate-950/95 backdrop-blur">
      <div className="mx-auto flex max-w-[1920px] flex-wrap items-center justify-between gap-3 px-4 py-3">
        {/* Title & Brand */}
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-cyan-500/40 bg-cyan-500/10 text-cyan-400">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-mono text-sm font-bold tracking-wider text-slate-100">
              SWARM CPS <span className="text-cyan-400">//</span> TELEMETRY CONSOLE
            </h1>
            <p className="text-[11px] text-slate-400">
              Foundation &amp; Live Telemetry Pipeline · ZeroMQ Multi-Process IPC
            </p>
          </div>
        </div>

        {/* Backend Service Health */}
        <div className="flex flex-wrap items-center gap-2">
          <ServicePill
            label="Hardware Gateway"
            ok={wsConnected && system.services.hardware_gateway}
            icon={<Network className="h-3.5 w-3.5" />}
          />
          <ServicePill
            label="Swarm Brain"
            ok={wsConnected && system.services.swarm_brain}
            icon={<Cpu className="h-3.5 w-3.5" />}
          />
          <ServicePill
            label="App Service"
            ok={wsConnected && system.services.app_service}
            icon={<Server className="h-3.5 w-3.5" />}
          />
        </div>

        {/* Network Discovery & Fleet Counts */}
        <div className="flex flex-wrap items-center gap-2.5 text-xs">
          {/* Host LAN IP */}
          <div className="flex items-center gap-1.5 rounded-md border border-slate-800 bg-slate-900 px-2.5 py-1.5 font-mono text-slate-300">
            {wsConnected ? (
              <Wifi className="h-3.5 w-3.5 text-cyan-400" />
            ) : (
              <WifiOff className="h-3.5 w-3.5 text-rose-400" />
            )}
            <span className="text-slate-500">HOST</span>
            <span className="font-semibold text-slate-100">
              {system.host_ip}:{system.ws_port}
            </span>
          </div>

          {/* UDP Discovery Beacon */}
          <div
            className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-mono ${
              system.udp_beacon_active
                ? 'border-cyan-500/30 bg-cyan-500/10 text-cyan-300'
                : 'border-slate-800 bg-slate-900 text-slate-500'
            }`}
          >
            <Radio
              className={`h-3.5 w-3.5 ${
                system.udp_beacon_active ? 'animate-pulse text-cyan-400' : 'text-slate-600'
              }`}
            />
            <span>
              {system.udp_beacon_active
                ? `Broadcasting on :${system.udp_beacon_port}`
                : `Beacon Offline (:${system.udp_beacon_port})`}
            </span>
          </div>

          {/* Fleet Counters */}
          <div className="flex items-center divide-x divide-slate-800 rounded-md border border-slate-800 bg-slate-900 font-mono">
            <div className="flex items-center gap-1.5 px-2.5 py-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-400" />
              <span className="text-slate-400">ONLINE</span>
              <span className="font-bold text-emerald-300 tabular-nums">
                {system.counts.online}
              </span>
            </div>
            <div className="flex items-center gap-1.5 px-2.5 py-1.5">
              <span className="h-2 w-2 rounded-full bg-amber-400" />
              <span className="text-slate-400">STALE</span>
              <span className="font-bold text-amber-300 tabular-nums">
                {system.counts.stale}
              </span>
            </div>
          </div>

          {/* Event Log Toggle */}
          <button
            onClick={onToggleEventLog}
            className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 font-mono text-xs font-medium transition-colors ${
              eventLogOpen
                ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-slate-600'
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
            <span>Events</span>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 tabular-nums">
              {eventCount}
            </span>
          </button>
        </div>
      </div>
    </header>
  );
};
