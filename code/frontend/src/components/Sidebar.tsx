import React from 'react';
import { motion } from 'motion/react';
import {
  Activity,
  BarChart3,
  BookOpen,
  Cpu,
  Database,
  ExternalLink,
  Network,
  Radio,
  Server,
  Share2,
} from 'lucide-react';
import type { SystemStatus } from '../types';

export type DashboardTab = 'live' | 'topology' | 'analytics';

interface SidebarProps {
  activeTab: DashboardTab;
  onChangeTab: (tab: DashboardTab) => void;
  wsConnected: boolean;
  system: SystemStatus;
}

const NAV_ITEMS: {
  id: DashboardTab;
  label: string;
  description: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  {
    id: 'live',
    label: 'Live Fleet',
    description: 'Real-time node telemetry',
    icon: Radio,
  },
  {
    id: 'topology',
    label: 'Swarm Topology',
    description: 'UWB ranging & mesh graph',
    icon: Share2,
  },
  {
    id: 'analytics',
    label: 'Analytics & Replay',
    description: 'ClickHouse A/B & playback',
    icon: BarChart3,
  },
];

const ServiceRow: React.FC<{
  label: string;
  ok: boolean;
  icon: React.ReactNode;
}> = ({ label, ok, icon }) => (
  <div className="flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs">
    <div className="flex items-center gap-2 text-slate-300">
      <span className="text-slate-500">{icon}</span>
      <span className="font-normal">{label}</span>
    </div>
    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium">
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          ok
            ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.75)]'
            : 'bg-rose-400/80'
        }`}
      />
      <span className={ok ? 'text-emerald-300' : 'text-rose-400'}>
        {ok ? 'Healthy' : 'Offline'}
      </span>
    </span>
  </div>
);

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onChangeTab,
  wsConnected,
  system,
}) => {
  const obs = system.observability;

  return (
    <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-800/80 bg-[#090E17] lg:flex">
      {/* Brand Identity */}
      <div className="flex h-16 items-center gap-3 border-b border-slate-800/80 px-5">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500/20 to-indigo-500/20 ring-1 ring-sky-400/30">
          <Activity className="h-4.5 w-4.5 text-sky-400" />
        </div>
        <div className="min-w-0">
          <div className="text-sm font-bold tracking-tight text-slate-100">
            Syncrobots CPS
          </div>
          <div className="text-[11px] font-normal text-slate-400">
            Swarm Telemetry Console
          </div>
        </div>
      </div>

      {/* Primary Navigation */}
      <div className="flex-1 space-y-6 overflow-y-auto px-3 py-5">
        <div>
          <div className="mb-2 px-2.5 text-[11px] font-semibold tracking-tight text-slate-500">
            Workspace
          </div>
          <nav className="space-y-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => onChangeTab(item.id)}
                  className={`group relative flex w-full cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors duration-150 ${
                    active
                      ? 'text-slate-50'
                      : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="sidebar-active-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                      className="pointer-events-none absolute inset-0 rounded-xl bg-sky-500/12 ring-1 ring-sky-500/30 shadow-sm"
                    />
                  )}
                  <div
                    className={`relative z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg transition-colors ${
                      active
                        ? 'bg-sky-500/20 text-sky-300'
                        : 'bg-slate-800/70 text-slate-400 group-hover:text-slate-200'
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <div className="relative z-10 min-w-0">
                    <div className="text-xs font-semibold tracking-tight">
                      {item.label}
                    </div>
                    <div className="truncate text-[11px] font-normal text-slate-500">
                      {item.description}
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Pipeline Health */}
        <div>
          <div className="mb-2 px-2.5 text-[11px] font-semibold tracking-tight text-slate-500">
            Pipeline Services
          </div>
          <div className="space-y-0.5 rounded-xl border border-slate-800/80 bg-slate-900/40 p-1.5">
            <ServiceRow
              label="Hardware Gateway"
              ok={wsConnected && system.services.hardware_gateway}
              icon={<Network className="h-3.5 w-3.5" />}
            />
            <ServiceRow
              label="Swarm Brain"
              ok={wsConnected && system.services.swarm_brain}
              icon={<Cpu className="h-3.5 w-3.5" />}
            />
            <ServiceRow
              label="App Service"
              ok={wsConnected && system.services.app_service}
              icon={<Server className="h-3.5 w-3.5" />}
            />
            <ServiceRow
              label="ClickHouse DB"
              ok={wsConnected && obs.clickhouse_connected}
              icon={<Database className="h-3.5 w-3.5" />}
            />
          </div>
        </div>

        {/* External Observability Tools */}
        <div>
          <div className="mb-2 px-2.5 text-[11px] font-semibold tracking-tight text-slate-500">
            Observability & API
          </div>
          <div className="space-y-1">
            <a
              href="http://localhost:3000"
              target="_blank"
              rel="noreferrer"
              className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800/50 hover:text-slate-100"
            >
              <span>Grafana Dashboards</span>
              <ExternalLink className="h-3.5 w-3.5 text-slate-500" />
            </a>
            <a
              href="http://localhost:9090"
              target="_blank"
              rel="noreferrer"
              className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800/50 hover:text-slate-100"
            >
              <span>Prometheus Metrics</span>
              <ExternalLink className="h-3.5 w-3.5 text-slate-500" />
            </a>
            <a
              href="http://localhost:8000/docs"
              target="_blank"
              rel="noreferrer"
              className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800/50 hover:text-slate-100"
            >
              <span className="flex items-center gap-1.5">
                <BookOpen className="h-3.5 w-3.5 text-slate-500" />
                FastAPI OpenAPI
              </span>
              <ExternalLink className="h-3.5 w-3.5 text-slate-500" />
            </a>
          </div>
        </div>
      </div>

      {/* Footer IPC Metadata */}
      <div className="border-t border-slate-800/80 px-4 py-3 text-[11px] text-slate-400">
        <div className="flex items-center justify-between">
          <span>IPC Transport</span>
          <span className="font-medium text-slate-200">{obs.ipc}</span>
        </div>
        <div className="mt-1 flex items-center justify-between tabular-nums">
          <span>Gateway Uptime</span>
          <span className="font-medium text-slate-300">
            {Math.floor(system.uptime_s)} s
          </span>
        </div>
      </div>
    </aside>
  );
};
