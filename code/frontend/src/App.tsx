import React, { Suspense, lazy, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { Radio, Search } from 'lucide-react';
import { AnalyticsPanel } from './components/AnalyticsPanel';
import { EventLogDrawer } from './components/EventLogDrawer';
import { FleetKpiStrip } from './components/FleetKpiStrip';
import { HeaderBar } from './components/HeaderBar';
import { ReplayBar } from './components/ReplayBar';
import { RobotCard } from './components/RobotCard';
import { type DashboardTab, Sidebar } from './components/Sidebar';
import { TopologyView } from './components/TopologyView';
import { useTelemetryStream } from './hooks/useTelemetryStream';
import { useTheme } from './hooks/useTheme';
import type { RobotStatus } from './types';

const RobotInspector3D = lazy(() => import('./components/three/RobotInspector3D'));

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000';

type StatusFilter = 'ALL' | RobotStatus;

export const App: React.FC = () => {
  const { wsConnected, system, robots, metrics, events, clearEvents } =
    useTelemetryStream();
  const { theme, toggleTheme } = useTheme();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [eventLogOpen, setEventLogOpen] = useState(true);
  const [activeTab, setActiveTab] = useState<DashboardTab>('live');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [nodeSearch, setNodeSearch] = useState('');
  const [inspectedRobotId, setInspectedRobotId] = useState<string | null>(null);

  const handleStartRecording = async (name: string) => {
    await fetch(`${API_BASE}/api/sessions/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name || undefined }),
    });
  };

  const handleStopRecording = async () => {
    await fetch(`${API_BASE}/api/sessions/stop`, { method: 'POST' });
  };

  const handleStartReplay = async (sessionId: string, speed: number) => {
    const res = await fetch(
      `${API_BASE}/api/sessions/${encodeURIComponent(sessionId)}/replay/start?speed=${speed}`,
      { method: 'POST' }
    );
    if (res.ok) {
      setActiveTab('topology');
    }
  };

  const handleStopReplay = async () => {
    await fetch(`${API_BASE}/api/replay/stop`, { method: 'POST' });
  };

  const filteredRobots = robots.filter((r) => {
    if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
    if (nodeSearch.trim()) {
      const q = nodeSearch.trim().toLowerCase();
      return (
        r.assigned_id.toLowerCase().includes(q) ||
        r.mac.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const inspectedRobot = inspectedRobotId
    ? robots.find((r) => r.assigned_id === inspectedRobotId) ?? null
    : null;

  const isReplay = system.observability.mode === 'REPLAY';

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex min-h-[100dvh] bg-[var(--bg-canvas)] text-[var(--text-primary)] transition-colors duration-200">
        <Sidebar
          activeTab={activeTab}
          onChangeTab={setActiveTab}
          wsConnected={wsConnected}
          system={system}
          theme={theme}
          onToggleTheme={toggleTheme}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          <HeaderBar
            wsConnected={wsConnected}
            system={system}
            activeTab={activeTab}
            onChangeTab={setActiveTab}
            eventLogOpen={eventLogOpen}
            eventCount={events.length}
            onToggleEventLog={() => setEventLogOpen((v) => !v)}
            onStartRecording={handleStartRecording}
            onStopRecording={handleStopRecording}
            theme={theme}
            onToggleTheme={toggleTheme}
          />

          <AnimatePresence>
            {isReplay && (
              <ReplayBar
                sessionId={system.observability.replay_session_id}
                progressPct={system.observability.replay_progress_pct}
                onStop={handleStopReplay}
              />
            )}
          </AnimatePresence>

          <div className="flex flex-1 flex-col lg:flex-row">
            <main className="cps-grid-bg flex-1 p-4 sm:p-5">
              <div className="mx-auto max-w-[1680px] space-y-4">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={activeTab}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16, ease: 'easeOut' }}
                    className="space-y-4"
                  >
                    {activeTab === 'analytics' ? (
                      <AnalyticsPanel
                        isReplaying={isReplay}
                        replaySessionId={system.observability.replay_session_id}
                        onStartReplay={handleStartReplay}
                        onStopReplay={handleStopReplay}
                      />
                    ) : activeTab === 'topology' ? (
                      <TopologyView
                        robots={robots}
                        theme={theme}
                        onInspectRobot3D={setInspectedRobotId}
                      />
                    ) : (
                      <>
                        <FleetKpiStrip system={system} />

                        {/* Filter & Search Bar */}
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-shell)] px-3.5 py-2">
                          <div className="flex flex-wrap items-center gap-1">
                            {(
                              [
                                { id: 'ALL', label: `All ${robots.length}` },
                                { id: 'ONLINE', label: `Online ${system.counts.online}` },
                                { id: 'STALE', label: `Stale ${system.counts.stale}` },
                                { id: 'DISCONNECTED', label: `Offline ${system.counts.disconnected}` },
                              ] as const
                            ).map((f) => (
                              <button
                                key={f.id}
                                onClick={() => setStatusFilter(f.id)}
                                className={`cursor-pointer rounded-md px-2.5 py-1 font-mono text-[10.5px] font-semibold tabular-nums transition-colors ${
                                  statusFilter === f.id
                                    ? 'border border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--accent-primary)]'
                                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                                }`}
                              >
                                {f.label}
                              </button>
                            ))}
                          </div>

                          <div className="relative w-full sm:w-60">
                            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                            <input
                              type="text"
                              value={nodeSearch}
                              onChange={(e) => setNodeSearch(e.target.value)}
                              placeholder="Search ID or MAC..."
                              aria-label="Search fleet nodes"
                              className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-1 pl-8 pr-3 font-mono text-[11px] text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
                            />
                          </div>
                        </div>

                        {robots.length === 0 ? (
                          <div className="flex min-h-[380px] flex-col items-center justify-center rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-shell)] p-8 text-center">
                            <div className="relative mb-4 flex h-12 w-12 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--accent-primary)]">
                              <span className="absolute inset-0 animate-pulse-ring rounded-md border border-[var(--accent-primary)]/40" />
                              <Radio className="h-6 w-6" />
                            </div>
                            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                              Listening for swarm nodes
                            </h3>
                            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-[var(--text-secondary)]">
                              {wsConnected
                                ? `Hardware Gateway is broadcasting UDP beacons on :${system.udp_beacon_port} (ws://${system.host_ip}:${system.ws_port}). Power on ESP32 nodes or launch the simulator.`
                                : 'Connecting to App Service at ws://localhost:8000/ws/telemetry. Ensure Docker and python run_dev.py are running.'}
                            </p>
                            {wsConnected && (
                              <div className="mt-4 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-1.5 font-mono text-[11px] text-[var(--accent-primary)]">
                                python scripts/mock_robots.py --count 4 --rate 20
                              </div>
                            )}
                          </div>
                        ) : filteredRobots.length === 0 ? (
                          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-10 text-center text-xs text-[var(--text-muted)]">
                            No robot nodes match the selected filter.
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 gap-3.5 xl:grid-cols-2 2xl:grid-cols-3">
                            {filteredRobots.map((robot) => (
                              <RobotCard
                                key={robot.assigned_id}
                                robot={robot}
                                derived={metrics[robot.assigned_id]}
                                onInspect3D={setInspectedRobotId}
                              />
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </motion.div>
                </AnimatePresence>
              </div>
            </main>

            <AnimatePresence>
              {eventLogOpen && (
                <EventLogDrawer
                  events={events}
                  onClose={() => setEventLogOpen(false)}
                  onClear={clearEvents}
                />
              )}
            </AnimatePresence>
          </div>
        </div>

        {/* Single-Robot 3D Digital Twin Inspector */}
        <AnimatePresence>
          {inspectedRobot && (
            <Suspense fallback={null}>
              <RobotInspector3D
                robot={inspectedRobot}
                theme={theme}
                onClose={() => setInspectedRobotId(null)}
              />
            </Suspense>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
};

export default App;
