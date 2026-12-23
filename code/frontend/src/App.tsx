import React, { Suspense, lazy, useMemo, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { Radio, Search } from 'lucide-react';
import { CommsAnalyticsPanel } from './components/CommsAnalyticsPanel';
import { EventLogDrawer } from './components/EventLogDrawer';
import { FleetKpiStrip } from './components/FleetKpiStrip';
import { ReplayScrubberDock } from './components/ReplayScrubberDock';
import { RobotCard } from './components/RobotCard';
import { SpatialControlDock } from './components/SpatialControlDock';
import { SpatialInspectorIsland } from './components/SpatialInspectorIsland';
import { Stage3ExperimentStudio } from './components/Stage3ExperimentStudio';
import { SwarmMesh2D } from './components/SwarmMesh2D';
import { SwarmRosterIsland } from './components/SwarmRosterIsland';
import {
  type StartSessionMetadata,
  TopCommandIsland,
  type WorkspaceMode,
} from './components/TopCommandIsland';
import { TopologyExplorerPanel } from './components/TopologyExplorerPanel';
import type { LabelMode } from './components/three/RobotMesh3D';
import type { CameraPreset } from './components/three/SwarmArena3D';
import { WebGLErrorBoundary } from './components/three/WebGLErrorBoundary';
import { type DisplayHz, useTelemetryStream } from './hooks/useTelemetryStream';
import { useTheme } from './hooks/useTheme';
import type { RobotStatus } from './types';
import { computeSwarmLayout } from './utils/uwbLayout';

const SwarmArena3D = lazy(() => import('./components/three/SwarmArena3D'));
const RobotInspector3D = lazy(() => import('./components/three/RobotInspector3D'));

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000';

type StatusFilter = 'ALL' | RobotStatus;

export const App: React.FC = () => {
  const [displayHz, setDisplayHz] = useState<DisplayHz>(2);
  const { wsConnected, system, robots, metrics, events, clearEvents } =
    useTelemetryStream(undefined, displayHz);
  const { theme, toggleTheme } = useTheme();

  const handleCycleDisplayHz = () => {
    setDisplayHz((prev) => (prev === 2 ? 1 : prev === 1 ? 4 : 2));
  };

  const [mode, setMode] = useState<WorkspaceMode>('spatial');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectedRobotId, setInspectedRobotId] = useState<string | null>(null);
  const [eventLogOpen, setEventLogOpen] = useState(false);

  // Spatial arena controls
  const [arenaMode, setArenaMode] = useState<'3d' | '2d'>('3d');
  const [preset, setPreset] = useState<CameraPreset>('isometric');
  const [presetTick, setPresetTick] = useState(0);
  const [showArcs, setShowArcs] = useState(true);
  const [showRadar, setShowRadar] = useState(true);
  const [labelMode, setLabelMode] = useState<LabelMode>('compact');

  // Fleet matrix filters
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('ALL');
  const [nodeSearch, setNodeSearch] = useState('');

  const layout = useMemo(() => computeSwarmLayout(robots), [robots]);

  const activeRobot = useMemo(
    () => robots.find((r) => r.assigned_id === selectedId) ?? robots[0] ?? null,
    [robots, selectedId]
  );

  const inspectedRobot = useMemo(
    () =>
      inspectedRobotId
        ? robots.find((r) => r.assigned_id === inspectedRobotId) ?? null
        : null,
    [robots, inspectedRobotId]
  );

  const alertCount = useMemo(
    () =>
      events.filter(
        (e) => e.event_type === 'STALE' || e.event_type === 'DISCONNECTED'
      ).length,
    [events]
  );

  const filteredRobots = useMemo(
    () =>
      robots.filter((r) => {
        if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
        if (nodeSearch.trim()) {
          const q = nodeSearch.trim().toLowerCase();
          return (
            r.assigned_id.toLowerCase().includes(q) ||
            r.mac.toLowerCase().includes(q)
          );
        }
        return true;
      }),
    [robots, statusFilter, nodeSearch]
  );

  const isReplay = system.observability.mode === 'REPLAY';

  const handleStartRecording = async (meta: StartSessionMetadata) => {
    await fetch(`${API_BASE}/api/sessions/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(meta),
    });
  };

  const handleStopRecording = async () => {
    await fetch(`${API_BASE}/api/sessions/stop`, { method: 'POST' });
  };

  const handleStopReplay = async () => {
    await fetch(`${API_BASE}/api/replay/stop`, { method: 'POST' });
  };

  const handleSelectPreset = (next: CameraPreset) => {
    setPreset(next);
    setPresetTick((t) => t + 1);
  };

  const handleCycleLabelMode = () => {
    setLabelMode((prev) =>
      prev === 'compact' ? 'detail' : prev === 'detail' ? 'off' : 'compact'
    );
  };

  const handleSelectRobot = (id: string) => {
    setSelectedId(id);
  };

  // Keep at most 1 active WebGL context by rendering 2D mesh underneath when the 3D Twin drawer is open
  const render3DCanvas = arenaMode === '3d' && !inspectedRobot;

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative h-[100dvh] w-full overflow-hidden bg-[var(--kg-canvas)] text-[var(--kg-text)] transition-colors duration-200">
        {/* Layer 0: Persistent Full-Viewport Living Spatial Canvas */}
        <div className="absolute inset-0 z-0">
          {render3DCanvas ? (
            <WebGLErrorBoundary
              onFallbackAction={() => setArenaMode('2d')}
              fallbackActionLabel="Switch to 2D Mesh"
            >
              <Suspense
                fallback={
                  <div className="flex h-full w-full items-center justify-center bg-[var(--kg-canvas)]">
                    <div className="flex items-center gap-2.5 font-mono text-xs text-[var(--kg-sub)]">
                      <span className="h-4 w-4 animate-spin rounded-full border-2 border-[var(--kg-sky)] border-t-transparent" />
                      Initializing Spatial Arena...
                    </div>
                  </div>
                }
              >
                <SwarmArena3D
                  nodes={layout.nodes}
                  edges={layout.edges}
                  boundingRadiusM={layout.boundingRadiusM}
                  selectedId={activeRobot?.assigned_id ?? null}
                  onSelect={handleSelectRobot}
                  labelMode={labelMode}
                  preset={preset}
                  presetTick={presetTick}
                  showArcs={showArcs}
                  showRadar={showRadar}
                  theme={theme}
                  fullViewport
                  onWebGLFallback={() => setArenaMode('2d')}
                />
              </Suspense>
            </WebGLErrorBoundary>
          ) : (
            <SwarmMesh2D
              nodes={layout.nodes}
              edges={layout.edges}
              selectedId={activeRobot?.assigned_id ?? null}
              onSelect={handleSelectRobot}
              labelMode={labelMode}
              theme={theme}
            />
          )}
        </div>

        {/* Ambient refraction glows for richer frosted glass depth */}
        <div className="kg-ambient-vignette fixed inset-0 z-[1]" />

        {/* Layer 1: Floating Top Command Island */}
        <TopCommandIsland
          wsConnected={wsConnected}
          system={system}
          mode={mode}
          onChangeMode={setMode}
          eventLogOpen={eventLogOpen}
          eventCount={events.length}
          alertCount={alertCount}
          onToggleEventLog={() => setEventLogOpen((v) => !v)}
          onStartRecording={handleStartRecording}
          onStopRecording={handleStopRecording}
          theme={theme}
          onToggleTheme={toggleTheme}
        />

        {/* Layer 2: Spatial HUD Islands (only visible in Spatial Arena mode) */}
        <AnimatePresence>
          {mode === 'spatial' && (
            <div
              key="spatial-hud"
              className="pointer-events-none fixed inset-x-3 bottom-20 top-[104px] z-20 flex items-start justify-between gap-3 sm:inset-x-4 sm:top-[84px]"
            >
              <SwarmRosterIsland
                robots={robots}
                selectedId={activeRobot?.assigned_id ?? null}
                onSelect={handleSelectRobot}
                system={system}
              />

              {activeRobot && (
                <SpatialInspectorIsland
                  robot={activeRobot}
                  theme={theme}
                  onOpen3DTwin={setInspectedRobotId}
                />
              )}
            </div>
          )}
        </AnimatePresence>

        {/* Empty-State Floating Pill when no robots are streaming yet */}
        <AnimatePresence>
          {mode === 'spatial' && robots.length === 0 && (
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 8 }}
              className="pointer-events-none fixed inset-x-4 bottom-24 z-10 flex justify-center lg:bottom-24"
            >
              <div className="kg-shell pointer-events-auto max-w-md">
                <div className="kg-core flex flex-col items-center gap-2 px-5 py-4 text-center">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] text-[var(--kg-sky)]">
                    <Radio className="h-4 w-4" />
                  </div>
                  <div className="text-xs font-semibold text-[var(--kg-text)]">
                    {wsConnected
                      ? 'Listening for swarm nodes'
                      : 'Connecting to App Service...'}
                  </div>
                  <p className="text-[11px] leading-relaxed text-[var(--kg-sub)]">
                    {wsConnected
                      ? `Gateway broadcasting UDP beacons on :${system.udp_beacon_port}. Power on ESP32 robots or start the mock swarm:`
                      : 'Ensure Docker services and python run_dev.py are running on localhost:8000.'}
                  </p>
                  {wsConnected && (
                    <code className="kg-well rounded-lg px-3 py-1 font-mono text-[10.5px] text-[var(--kg-sky)]">
                      python scripts/mock_robots.py --count 4 --rate 20
                    </code>
                  )}
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Layer 2b: Floating Non-Blocking Replay Scrubber Dock (visible over 3D Arena & Live views) */}
        <AnimatePresence>
          {isReplay && mode !== 'analytics' && (
            <ReplayScrubberDock
              system={system}
              onSelectRobot={handleSelectRobot}
              onStopReplay={handleStopReplay}
              aboveSpatialDock={mode === 'spatial'}
            />
          )}
        </AnimatePresence>

        {/* Layer 2c: Floating Bottom Spatial Control Dock */}
        {mode === 'spatial' && (
          <SpatialControlDock
            preset={preset}
            onSelectPreset={handleSelectPreset}
            showArcs={showArcs}
            onToggleArcs={() => setShowArcs((v) => !v)}
            showRadar={showRadar}
            onToggleRadar={() => setShowRadar((v) => !v)}
            labelMode={labelMode}
            onCycleLabelMode={handleCycleLabelMode}
            arenaMode={arenaMode}
            onToggleArenaMode={() =>
              setArenaMode((m) => (m === '3d' ? '2d' : '3d'))
            }
            displayHz={displayHz}
            onCycleDisplayHz={handleCycleDisplayHz}
            p99Ms={system.observability.p99_ms}
            pktPerSec={system.observability.throughput_pkt_s}
            isReplay={false}
            replayPct={system.observability.replay_progress_pct}
            onStopReplay={handleStopReplay}
          />
        )}

        {/* Layer 3: Frosted Glass Overlay Workspaces (Fleet Matrix / Topology / Comms / Replay & Compare) */}
        <AnimatePresence mode="wait">
          {mode !== 'spatial' && (
            <motion.div
              key={mode}
              initial={{ opacity: 0, y: 14, scale: 0.99 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 10, scale: 0.99 }}
              transition={{ type: 'spring', stiffness: 360, damping: 32 }}
              className={`fixed inset-x-3 top-[104px] z-20 flex justify-center sm:inset-x-4 sm:top-[82px] ${
                isReplay && mode !== 'analytics' ? 'bottom-[104px] sm:bottom-[108px]' : 'bottom-3 sm:bottom-4'
              }`}
            >
              <div className="kg-shell flex h-full w-full max-w-[1460px] flex-col">
                <div className="kg-core flex h-full flex-col overflow-hidden">
                  <div className="flex-1 overflow-y-auto p-4 sm:p-5">
                    {mode === 'topology' ? (
                      <TopologyExplorerPanel />
                    ) : mode === 'comms' ? (
                      <CommsAnalyticsPanel />
                    ) : mode === 'analytics' ? (
                      <Stage3ExperimentStudio
                        system={system}
                        robots={robots}
                        onStopReplay={handleStopReplay}
                        onOpenArena={() => setMode('spatial')}
                      />
                    ) : (
                      <div className="space-y-4">
                        <FleetKpiStrip system={system} />

                        {/* Filter & Search Bar */}
                        <div className="kg-well flex flex-wrap items-center justify-between gap-3 rounded-xl px-3.5 py-2">
                          <div className="flex flex-wrap items-center gap-1">
                            {(
                              [
                                { id: 'ALL', label: `All ${robots.length}` },
                                {
                                  id: 'ONLINE',
                                  label: `Online ${system.counts.online}`,
                                },
                                {
                                  id: 'STALE',
                                  label: `Stale ${system.counts.stale}`,
                                },
                                {
                                  id: 'DISCONNECTED',
                                  label: `Offline ${system.counts.disconnected}`,
                                },
                              ] as const
                            ).map((f) => (
                              <button
                                key={f.id}
                                onClick={() => setStatusFilter(f.id)}
                                className={`kg-btn cursor-pointer rounded-lg px-2.5 py-1 font-mono text-[10.5px] font-semibold tabular-nums ${
                                  statusFilter === f.id
                                    ? 'border border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] text-[var(--kg-sky)]'
                                    : 'text-[var(--kg-sub)] hover:bg-[var(--kg-glass-outer)] hover:text-[var(--kg-text)]'
                                }`}
                              >
                                {f.label}
                              </button>
                            ))}
                          </div>

                          <div className="relative w-full sm:w-60">
                            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--kg-muted)]" />
                            <input
                              type="text"
                              value={nodeSearch}
                              onChange={(e) => setNodeSearch(e.target.value)}
                              placeholder="Search ID or MAC..."
                              aria-label="Search fleet nodes"
                              className="w-full rounded-lg border border-[var(--kg-border)] bg-[var(--kg-canvas)] py-1.5 pl-8 pr-3 font-mono text-[11px] text-[var(--kg-text)] placeholder-[var(--kg-muted)] focus:border-[var(--kg-sky)] focus:outline-none"
                            />
                          </div>
                        </div>

                        {robots.length === 0 ? (
                          <div className="flex min-h-[300px] flex-col items-center justify-center rounded-xl border border-dashed border-[var(--kg-border)] p-8 text-center">
                            <Radio className="mb-3 h-6 w-6 text-[var(--kg-sky)]" />
                            <h3 className="text-sm font-semibold text-[var(--kg-text)]">
                              Listening for swarm nodes
                            </h3>
                            <p className="mt-1 max-w-md text-xs text-[var(--kg-sub)]">
                              Power on ESP32 nodes or run{' '}
                              <code className="font-mono text-[var(--kg-sky)]">
                                python scripts/mock_robots.py --count 4 --rate 20
                              </code>
                            </p>
                          </div>
                        ) : filteredRobots.length === 0 ? (
                          <div className="rounded-xl border border-[var(--kg-border)] p-10 text-center text-xs text-[var(--kg-muted)]">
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
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Layer 4: Floating Event Timeline Popover */}
        <AnimatePresence>
          {eventLogOpen && (
            <EventLogDrawer
              events={events}
              onClose={() => setEventLogOpen(false)}
              onClear={clearEvents}
            />
          )}
        </AnimatePresence>

        {/* Layer 5: Single-Robot 3D Digital Twin Inspector Drawer */}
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
