import React, { Suspense, lazy, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { Radio, Search } from 'lucide-react';
import { AnalyticsPanel } from './components/AnalyticsPanel';
import { EventLogDrawer } from './components/EventLogDrawer';
import { FleetKpiStrip } from './components/FleetKpiStrip';
import { HeaderBar } from './components/HeaderBar';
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
  const { theme } = useTheme();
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
      setActiveTab('live');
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

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex min-h-screen bg-[#070B12] text-slate-100">
        <Sidebar
          activeTab={activeTab}
          onChangeTab={setActiveTab}
          wsConnected={wsConnected}
          system={system}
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
            onStopReplay={handleStopReplay}
          />

          <div className="flex flex-1 flex-col lg:flex-row">
            <main className="cps-grid-bg flex-1 p-4 sm:p-6">
              <div className="mx-auto max-w-[1600px] space-y-5">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={activeTab}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16, ease: 'easeOut' }}
                    className="space-y-5"
                  >
                    {activeTab === 'analytics' ? (
                      <AnalyticsPanel
                        isReplaying={system.observability.mode === 'REPLAY'}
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

                        {/* Fleet Filter & Search Bar */}
                        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-800/80 bg-[#0C121E]/85 px-4 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {(
                              [
                                { id: 'ALL', label: `All (${robots.length})` },
                                { id: 'ONLINE', label: `Online (${system.counts.online})` },
                                { id: 'STALE', label: `Stale (${system.counts.stale})` },
                                { id: 'DISCONNECTED', label: `Offline (${system.counts.disconnected})` },
                              ] as const
                            ).map((f) => (
                              <button
                                key={f.id}
                                onClick={() => setStatusFilter(f.id)}
                                className={`cursor-pointer rounded-lg px-2.5 py-1 text-xs font-medium tabular-nums transition-colors ${
                                  statusFilter === f.id
                                    ? 'bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/30'
                                    : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
                                }`}
                              >
                                {f.label}
                              </button>
                            ))}
                          </div>

                          <div className="relative w-full sm:w-64">
                            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                            <input
                              type="text"
                              value={nodeSearch}
                              onChange={(e) => setNodeSearch(e.target.value)}
                              placeholder="Search node ID or MAC..."
                              aria-label="Search fleet nodes"
                              className="w-full rounded-xl border border-slate-800 bg-slate-950/70 py-1.5 pl-9 pr-3 text-xs text-slate-200 placeholder-slate-500 focus:border-sky-500/50 focus:outline-none"
                            />
                          </div>
                        </div>

                        {robots.length === 0 ? (
                          <div className="flex min-h-[360px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-800 bg-[#0C121E]/60 p-8 text-center">
                            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-500/10 text-sky-400 ring-1 ring-sky-500/30">
                              <Radio className="h-7 w-7 animate-pulse" />
                            </div>
                            <h3 className="text-base font-bold tracking-tight text-slate-100">
                              Listening for Swarm Nodes
                            </h3>
                            <p className="mt-1.5 max-w-lg text-xs font-normal leading-relaxed text-slate-400">
                              {wsConnected
                                ? `Hardware Gateway is broadcasting UDP discovery beacons on port ${system.udp_beacon_port} (ws://${system.host_ip}:${system.ws_port}). Power on ESP32 robots or launch the mock swarm simulator to begin streaming.`
                                : 'Connecting to App Service at ws://localhost:8000/ws/telemetry. Ensure Docker infrastructure and python run_dev.py are running.'}
                            </p>
                            {wsConnected && (
                              <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/80 px-4 py-2 text-xs font-medium text-sky-300">
                                python scripts/mock_robots.py --count 4 --rate 20
                              </div>
                            )}
                          </div>
                        ) : filteredRobots.length === 0 ? (
                          <div className="rounded-2xl border border-slate-800/80 bg-[#0C121E]/60 p-10 text-center text-xs text-slate-400">
                            No robot nodes match the selected filter or search query.
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 2xl:grid-cols-3">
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

            <EventLogDrawer
              open={eventLogOpen}
              events={events}
              onClose={() => setEventLogOpen(false)}
              onClear={clearEvents}
            />
          </div>
        </div>

        {/* Single-Robot 3D Digital Twin Slide-Over Inspector */}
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
