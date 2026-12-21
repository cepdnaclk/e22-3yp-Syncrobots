import React from 'react';
import { motion } from 'motion/react';
import {
  BarChart3,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  ExternalLink,
  Moon,
  Radio,
  Share2,
  Sun,
} from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';
import type { SystemStatus } from '../types';

export type DashboardTab = 'live' | 'topology' | 'analytics';

interface SidebarProps {
  activeTab: DashboardTab;
  onChangeTab: (tab: DashboardTab) => void;
  wsConnected: boolean;
  system: SystemStatus;
  theme: ThemeMode;
  onToggleTheme: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
}

const NAV_ITEMS: {
  id: DashboardTab;
  label: string;
  shortLabel: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'live', label: 'Live Fleet', shortLabel: 'Fleet', icon: Radio },
  { id: 'topology', label: 'Swarm Arena', shortLabel: 'Arena', icon: Share2 },
  { id: 'analytics', label: 'Analytics & Replay', shortLabel: 'Data', icon: BarChart3 },
];

const EXTERNAL_LINKS = [
  { label: 'Grafana', href: 'http://localhost:3000', icon: ExternalLink },
  { label: 'Prometheus', href: 'http://localhost:9090', icon: ExternalLink },
  { label: 'OpenAPI Docs', href: 'http://localhost:8000/docs', icon: BookOpen },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onChangeTab,
  wsConnected,
  system,
  theme,
  onToggleTheme,
  collapsed,
  onToggleCollapse,
}) => {
  const obs = system.observability;
  const services = [
    { key: 'GW', label: 'Gateway', ok: wsConnected && system.services.hardware_gateway },
    { key: 'BR', label: 'Brain', ok: wsConnected && system.services.swarm_brain },
    { key: 'AP', label: 'App', ok: wsConnected && system.services.app_service },
    { key: 'CH', label: 'ClickHouse', ok: wsConnected && obs.clickhouse_connected },
  ];

  return (
    <aside
      style={{ width: collapsed ? 68 : 228 }}
      className="hidden shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-shell)] transition-[width] duration-200 ease-out lg:flex"
    >
      {/* Brand Header */}
      <div className="flex h-[52px] items-center justify-between border-b border-[var(--border-subtle)] px-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--accent-primary)]">
            <Crosshair className="h-4 w-4" />
          </div>
          {!collapsed && (
            <div className="min-w-0">
              <div className="truncate text-[13px] font-bold tracking-tight text-[var(--text-primary)]">
                SyncRobots
              </div>
              <div className="truncate font-mono text-[9.5px] uppercase tracking-[0.12em] text-[var(--text-muted)]">
                CPS Control
              </div>
            </div>
          )}
        </div>
        {!collapsed && (
          <button
            onClick={onToggleCollapse}
            title="Collapse navigation"
            aria-label="Collapse navigation"
            className="cursor-pointer rounded-md p-1 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      {/* Primary Nav */}
      <div className="flex-1 space-y-5 overflow-y-auto px-2.5 py-4">
        <nav className="space-y-1" aria-label="Primary navigation">
          {!collapsed && (
            <div className="mb-1.5 px-2 font-mono text-[9.5px] font-medium uppercase tracking-[0.14em] text-[var(--text-muted)]">
              Workspace
            </div>
          )}
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onChangeTab(item.id)}
                title={collapsed ? item.label : undefined}
                className={`group relative flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-left transition-colors ${
                  collapsed ? 'justify-center px-0' : ''
                } ${
                  active
                    ? 'text-[var(--text-primary)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="rail-active-indicator"
                    transition={{ type: 'spring', stiffness: 460, damping: 38 }}
                    className="pointer-events-none absolute inset-0 rounded-md border border-[var(--border-strong)] bg-[var(--accent-soft)]"
                  />
                )}
                {active && (
                  <span className="pointer-events-none absolute inset-y-1.5 left-0 w-[2px] rounded-full bg-[var(--accent-primary)]" />
                )}
                <Icon
                  className={`relative z-10 h-4 w-4 shrink-0 ${
                    active ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                  }`}
                />
                {!collapsed && (
                  <span className="relative z-10 truncate text-xs font-medium">
                    {item.label}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* System Status */}
        <div className="border-t border-[var(--border-subtle)] pt-4">
          {!collapsed && (
            <div className="mb-2 px-2 font-mono text-[9.5px] font-medium uppercase tracking-[0.14em] text-[var(--text-muted)]">
              Subsystems
            </div>
          )}
          <div className="space-y-1">
            {services.map((svc) => (
              <div
                key={svc.key}
                title={`${svc.label}: ${svc.ok ? 'Healthy' : 'Offline'}`}
                className={`flex items-center rounded-md px-2 py-1 text-[11px] ${
                  collapsed ? 'justify-center' : 'justify-between'
                }`}
              >
                <span className="flex items-center gap-2 text-[var(--text-secondary)]">
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{
                      backgroundColor: svc.ok
                        ? 'var(--status-online)'
                        : 'var(--status-offline)',
                    }}
                  />
                  {!collapsed && <span>{svc.label}</span>}
                </span>
                {!collapsed && (
                  <span
                    className="font-mono text-[10px] font-medium"
                    style={{
                      color: svc.ok ? 'var(--status-online)' : 'var(--status-offline)',
                    }}
                  >
                    {svc.ok ? 'OK' : 'DOWN'}
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* External Observability Links */}
        {!collapsed && (
          <div className="border-t border-[var(--border-subtle)] pt-4">
            <div className="mb-1.5 px-2 font-mono text-[9.5px] font-medium uppercase tracking-[0.14em] text-[var(--text-muted)]">
              External Tools
            </div>
            <div className="space-y-0.5">
              {EXTERNAL_LINKS.map((link) => {
                const Icon = link.icon;
                return (
                  <a
                    key={link.label}
                    href={link.href}
                    target="_blank"
                    rel="noreferrer"
                    className="flex cursor-pointer items-center justify-between rounded-md px-2 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                  >
                    <span>{link.label}</span>
                    <Icon className="h-3 w-3 text-[var(--text-muted)]" />
                  </a>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Footer: Theme Toggle, Expand, Uptime */}
      <div className="space-y-1.5 border-t border-[var(--border-subtle)] p-2.5">
        <button
          onClick={onToggleTheme}
          title={theme === 'dark' ? 'Switch to Precision Light' : 'Switch to Obsidian Dark'}
          aria-label="Toggle color theme"
          className={`flex w-full cursor-pointer items-center gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] ${
            collapsed ? 'justify-center px-0' : 'justify-between'
          }`}
        >
          <span className="flex items-center gap-2">
            {theme === 'dark' ? (
              <Moon className="h-3.5 w-3.5 text-cyan-400" />
            ) : (
              <Sun className="h-3.5 w-3.5 text-amber-500" />
            )}
            {!collapsed && (
              <span>{theme === 'dark' ? 'Obsidian Dark' : 'Precision Light'}</span>
            )}
          </span>
        </button>

        {collapsed ? (
          <button
            onClick={onToggleCollapse}
            title="Expand navigation"
            aria-label="Expand navigation"
            className="flex w-full cursor-pointer items-center justify-center rounded-md border border-[var(--border-subtle)] py-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        ) : (
          <div className="flex items-center justify-between px-1 pt-0.5 font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
            <span>{obs.ipc}</span>
            <span>UP {Math.floor(system.uptime_s)}s</span>
          </div>
        )}
      </div>
    </aside>
  );
};
