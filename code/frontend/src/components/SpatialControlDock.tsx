import React from 'react';
import {
  Box,
  Gauge,
  Grid2X2,
  Radar,
  Square,
  Tag,
  Waves,
} from 'lucide-react';
import type { DisplayHz } from '../hooks/useTelemetryStream';
import type { LabelMode } from './three/RobotMesh3D';
import type { CameraPreset } from './three/SwarmArena3D';

interface SpatialControlDockProps {
  preset: CameraPreset;
  onSelectPreset: (preset: CameraPreset) => void;
  showArcs: boolean;
  onToggleArcs: () => void;
  showRadar: boolean;
  onToggleRadar: () => void;
  labelMode: LabelMode;
  onCycleLabelMode: () => void;
  arenaMode: '3d' | '2d';
  onToggleArenaMode: () => void;
  displayHz: DisplayHz;
  onCycleDisplayHz: () => void;
  p99Ms: number;
  pktPerSec: number;
  isReplay: boolean;
  replayPct: number;
  onStopReplay: () => Promise<void>;
}

const PRESETS: { id: CameraPreset; label: string }[] = [
  { id: 'isometric', label: 'ISO' },
  { id: 'top', label: 'TOP' },
  { id: 'side', label: 'LOW' },
  { id: 'follow', label: 'FOLLOW' },
];

export const SpatialControlDock: React.FC<SpatialControlDockProps> = ({
  preset,
  onSelectPreset,
  showArcs,
  onToggleArcs,
  showRadar,
  onToggleRadar,
  labelMode,
  onCycleLabelMode,
  arenaMode,
  onToggleArenaMode,
  displayHz,
  onCycleDisplayHz,
  p99Ms,
  pktPerSec,
  isReplay,
  replayPct,
  onStopReplay,
}) => {
  return (
    <div className="pointer-events-none fixed bottom-3 left-3 right-3 z-30 flex justify-center sm:bottom-4">
      <div className="kg-shell pointer-events-auto max-w-full overflow-x-auto">
        <div className="kg-core flex items-center gap-1.5 px-2 py-1.5">
          {/* Camera Presets */}
          {arenaMode === '3d' && (
            <>
              <div className="flex items-center gap-0.5 rounded-lg border border-[var(--kg-border)] bg-[var(--kg-glass-outer)] p-0.5">
                {PRESETS.map((p) => {
                  const active = preset === p.id;
                  return (
                    <button
                      key={p.id}
                      onClick={() => onSelectPreset(p.id)}
                      className={`kg-btn cursor-pointer rounded-md px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wider ${
                        active
                          ? 'bg-[var(--kg-sky-soft)] text-[var(--kg-sky)] ring-1 ring-[var(--kg-sky-rim)]'
                          : 'text-[var(--kg-sub)] hover:text-[var(--kg-text)]'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
              <div className="h-5 w-px bg-[var(--kg-border)]" />
            </>
          )}

          {/* Spatial Layer Toggles */}
          {arenaMode === '3d' && (
            <button
              onClick={onToggleArcs}
              title="Toggle parabolic UWB signal arcs"
              className={`kg-btn flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 font-mono text-[10px] font-semibold ${
                showArcs
                  ? 'border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] text-[var(--kg-sky)]'
                  : 'border-transparent text-[var(--kg-sub)] hover:text-[var(--kg-text)]'
              }`}
            >
              <Waves className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Arcs</span>
            </button>
          )}

          {arenaMode === '3d' && (
            <button
              onClick={onToggleRadar}
              title="Toggle 3D polar radar sweep"
              className={`kg-btn flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 font-mono text-[10px] font-semibold ${
                showRadar
                  ? 'border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] text-[var(--kg-sky)]'
                  : 'border-transparent text-[var(--kg-sub)] hover:text-[var(--kg-text)]'
              }`}
            >
              <Radar className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Radar</span>
            </button>
          )}

          <button
            onClick={onCycleLabelMode}
            title="Cycle robot tag density (compact / detail / off)"
            className="kg-btn flex cursor-pointer items-center gap-1 rounded-lg border border-transparent px-2 py-1 font-mono text-[10px] font-semibold uppercase text-[var(--kg-sub)] hover:border-[var(--kg-border)] hover:text-[var(--kg-text)]"
          >
            <Tag className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{labelMode}</span>
          </button>

          <button
            onClick={onToggleArenaMode}
            title={arenaMode === '3d' ? 'Switch to 2D SVG mesh' : 'Switch to 3D Swarm Arena'}
            className={`kg-btn flex cursor-pointer items-center gap-1 rounded-lg border px-2 py-1 font-mono text-[10px] font-semibold ${
              arenaMode === '2d'
                ? 'border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] text-[var(--kg-sky)]'
                : 'border-[var(--kg-border)] bg-[var(--kg-glass-solid)] text-[var(--kg-text)]'
            }`}
          >
            {arenaMode === '3d' ? (
              <>
                <Grid2X2 className="h-3.5 w-3.5" />
                <span>2D</span>
              </>
            ) : (
              <>
                <Box className="h-3.5 w-3.5" />
                <span>3D</span>
              </>
            )}
          </button>

          <button
            onClick={onCycleDisplayHz}
            title="Cycle HUD telemetry refresh rate (1 Hz calm / 2 Hz balanced / 4 Hz fast)"
            className="kg-btn flex cursor-pointer items-center gap-1 rounded-lg border border-transparent px-2 py-1 font-mono text-[10px] font-semibold tabular-nums text-[var(--kg-sub)] hover:border-[var(--kg-border)] hover:text-[var(--kg-text)]"
          >
            <Gauge className="h-3.5 w-3.5 text-[var(--kg-sky)]" />
            <span>{displayHz}Hz</span>
          </button>

          <div className="hidden items-center gap-2 border-l border-[var(--kg-border)] pl-2 font-mono text-[10px] tabular-nums text-[var(--kg-muted)] md:flex">
            <span>
              p99 <strong className="text-[var(--kg-sky)]">{p99Ms.toFixed(1)}ms</strong>
            </span>
            <span>
              <strong className="text-[var(--kg-ok)]">{pktPerSec.toFixed(0)}</strong>/s
            </span>
          </div>

          {isReplay && (
            <>
              <div className="h-5 w-px bg-[var(--kg-border)]" />
              <button
                onClick={() => void onStopReplay()}
                className="kg-btn flex cursor-pointer items-center gap-1.5 rounded-lg border border-amber-500/45 bg-amber-500/15 px-2.5 py-1 font-mono text-[10px] font-semibold tabular-nums text-amber-700 hover:bg-amber-500/25 dark:text-amber-300"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                <span>STOP {replayPct.toFixed(0)}%</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
