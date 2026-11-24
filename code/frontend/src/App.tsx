import React, { useState } from 'react';
import { Radio } from 'lucide-react';
import { EventLogDrawer } from './components/EventLogDrawer';
import { HeaderBar } from './components/HeaderBar';
import { RobotCard } from './components/RobotCard';
import { useTelemetryStream } from './hooks/useTelemetryStream';

export const App: React.FC = () => {
  const { wsConnected, system, robots, metrics, events, clearEvents } =
    useTelemetryStream();
  const [eventLogOpen, setEventLogOpen] = useState(true);

  return (
    <div className="flex min-h-screen flex-col bg-slate-950 text-slate-100">
      <HeaderBar
        wsConnected={wsConnected}
        system={system}
        eventLogOpen={eventLogOpen}
        eventCount={events.length}
        onToggleEventLog={() => setEventLogOpen((v) => !v)}
      />

      <div className="mx-auto flex w-full max-w-[1920px] flex-1 flex-col lg:flex-row">
        {/* Primary Dynamic Connected Fleet Grid */}
        <main className="flex-1 p-4 md:p-6">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="font-mono text-xs font-semibold uppercase tracking-widest text-slate-400">
                Active Fleet Telemetry
              </h2>
              <p className="text-xs text-slate-500">
                Cards appear automatically as ESP32 nodes discover the UDP beacon and register.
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
                  : 'Connecting to App Service at ws://localhost:8000/ws/telemetry. Make sure `python run_dev.py` is running.'}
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
        </main>

        {/* Live Event Log Sidebar */}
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
