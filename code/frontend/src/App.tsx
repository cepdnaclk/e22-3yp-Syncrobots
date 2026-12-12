import React, { useState } from 'react';
import { Radio } from 'lucide-react';
import { AnalyticsPanel } from './components/AnalyticsPanel';
import { EventLogDrawer } from './components/EventLogDrawer';
import { DashboardTab, HeaderBar } from './components/HeaderBar';
import { RobotCard } from './components/RobotCard';
import { useTelemetryStream } from './hooks/useTelemetryStream';

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000';

export const App: React.FC = () => {
  const { wsConnected, system, robots, metrics, events, clearEvents } =
    useTelemetryStream();
  const [eventLogOpen, setEventLogOpen] = useState(true);
  const [activeTab, setActiveTab] = useState<DashboardTab>('live');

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

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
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

      <div className="mx-auto flex w-full max-w-[1920px] flex-1 flex-col lg:flex-row">
        <main className="flex-1 p-4 md:p-6">
          {activeTab === 'analytics' ? (
            <AnalyticsPanel
              isReplaying={system.observability.mode === 'REPLAY'}
              replaySessionId={system.observability.replay_session_id}
              onStartReplay={handleStartReplay}
              onStopReplay={handleStopReplay}
            />
          ) : (
            <>
              <div className="mb-4 flex items-center justify-between">
                <div>
                  <h2 className="font-mono text-xs font-semibold uppercase tracking-widest text-slate-400">
                    {system.observability.mode === 'REPLAY'
                      ? `Deterministic Replay Fleet (${system.observability.replay_session_id})`
                      : 'Active Fleet Telemetry'}
                  </h2>
                  <p className="text-xs text-slate-500">
                    Cards appear automatically as ESP32 nodes discover the UDP beacon and register over WebSockets.
                  </p>
                </div>
                <div className="font-mono text-xs text-slate-500 tabular-nums">
                  {robots.length} registered {robots.length === 1 ? 'node' : 'nodes'}
                </div>
              </div>

              {robots.length === 0 ? (
                <div className="flex min-h-[360px] flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-900/30 p-8 text-center">
                  <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
                    <Radio className="h-6 w-6 animate-pulse" />
                  </div>
                  <h3 className="font-mono text-sm font-semibold text-slate-200">
                    Listening for Swarm Nodes...
                  </h3>
                  <p className="mt-1.5 max-w-md text-xs text-slate-400">
                    {wsConnected
                      ? `Hardware Gateway is broadcasting UDP beacons on :${system.udp_beacon_port} (ws://${system.host_ip}:${system.ws_port}). Power on ESP32 robots or run scripts/mock_robots.py to populate live telemetry.`
                      : 'Connecting to App Service at ws://localhost:8000/ws/telemetry. Make sure `docker compose up -d` and `python run_dev.py` are running.'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 2xl:grid-cols-3">
                  {robots.map((robot) => (
                    <RobotCard
                      key={robot.assigned_id}
                      robot={robot}
                      derived={metrics[robot.assigned_id]}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </main>

        <EventLogDrawer
          open={eventLogOpen}
          events={events}
          onClose={() => setEventLogOpen(false)}
          onClear={clearEvents}
        />
      </div>
    </div>
  );
};

export default App;
