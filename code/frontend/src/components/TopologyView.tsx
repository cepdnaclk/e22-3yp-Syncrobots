import React, { Suspense, lazy, useMemo, useState } from 'react';
import { Box, Grid2X2, Radio, RadioTower, Share2 } from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';
import type { RobotSnapshot } from '../types';
import { computeSwarmLayout } from '../utils/uwbLayout';
import type { LabelMode } from './three/RobotMesh3D';
import { WebGLErrorBoundary } from './three/WebGLErrorBoundary';

const SwarmArena3D = lazy(() => import('./three/SwarmArena3D'));

interface TopologyViewProps {
  robots: RobotSnapshot[];
  theme: ThemeMode;
  onInspectRobot3D?: (robotId: string) => void;
}

type TopologyMode = '3d' | '2d';

const STATUS_COLORS: Record<
  string,
  { fill: string; ring: string; textDark: string; textLight: string }
> = {
  ONLINE: {
    fill: '#10b981',
    ring: 'rgba(16, 185, 129, 0.25)',
    textDark: '#6ee7b7',
    textLight: '#047857',
  },
  STALE: {
    fill: '#f59e0b',
    ring: 'rgba(245, 158, 11, 0.25)',
    textDark: '#fcd34d',
    textLight: '#b45309',
  },
  DISCONNECTED: {
    fill: '#f43f5e',
    ring: 'rgba(244, 63, 94, 0.25)',
    textDark: '#fda4af',
    textLight: '#be123c',
  },
};

export const TopologyView: React.FC<TopologyViewProps> = ({
  robots,
  theme,
  onInspectRobot3D,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [labelMode, setLabelMode] = useState<LabelMode>('compact');
  const [viewMode, setViewMode] = useState<TopologyMode>('3d');
  const isDark = theme === 'dark';

  const layout = useMemo(() => computeSwarmLayout(robots), [robots]);

  const svg2d = useMemo(() => {
    const W = 680;
    const H = 460;
    const padX = 84;
    const padTop = 58;
    const padBottom = 72;

    if (layout.nodes.length === 0) {
      return { W, H, nodes: [], edges: [] };
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const n of layout.nodes) {
      minX = Math.min(minX, n.x);
      maxX = Math.max(maxX, n.x);
      minZ = Math.min(minZ, n.z);
      maxZ = Math.max(maxZ, n.z);
    }

    const spanX = Math.max(1.0, maxX - minX);
    const spanZ = Math.max(1.0, maxZ - minZ);
    const availW = W - padX * 2;
    const availH = H - padTop - padBottom;
    const scale = Math.min(availW / spanX, availH / spanZ);

    const midX = (minX + maxX) / 2;
    const midZ = (minZ + maxZ) / 2;
    const cx = W / 2;
    const cy = padTop + availH / 2;

    const toSvg = (x: number, z: number) => ({
      x: cx + (x - midX) * scale,
      y: cy + (z - midZ) * scale,
    });

    const nodeMap: Record<string, { x: number; y: number }> = {};
    const nodes = layout.nodes.map((n) => {
      const p = toSvg(n.x, n.z);
      nodeMap[n.robot.assigned_id] = p;
      return { robot: n.robot, ...p };
    });

    const edges = layout.edges.map((e) => ({
      a: e.a,
      b: e.b,
      d: e.distanceM,
      pa: nodeMap[e.a],
      pb: nodeMap[e.b],
    }));

    return { W, H, nodes, edges };
  }, [layout]);

  const activeRobot =
    robots.find((r) => r.assigned_id === selectedId) ?? robots[0] ?? null;

  if (robots.length === 0) {
    return (
      <div className="flex min-h-[460px] flex-col items-center justify-center rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--bg-shell)] p-10 text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--accent-primary)]">
          <Share2 className="h-5 w-5" />
        </div>
        <h3 className="text-sm font-semibold text-[var(--text-primary)]">
          No swarm nodes registered
        </h3>
        <p className="mt-1.5 max-w-md text-xs text-[var(--text-secondary)]">
          Connect physical ESP32 nodes or run the mock swarm simulator to visualize live 3D/2D AiThinker BU-03 ranging links.
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
      {/* Main Interactive Arena */}
      <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-3.5 xl:col-span-8">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            {/* 3D / 2D Segmented Toggle */}
            <div className="inline-flex rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5">
              <button
                onClick={() => setViewMode('3d')}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-[4px] px-2.5 py-1 font-mono text-[10.5px] font-semibold transition-colors ${
                  viewMode === '3d'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] ring-1 ring-[var(--border-strong)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Box className="h-3.5 w-3.5" />
                3D ARENA
              </button>
              <button
                onClick={() => setViewMode('2d')}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-[4px] px-2.5 py-1 font-mono text-[10.5px] font-semibold transition-colors ${
                  viewMode === '2d'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] ring-1 ring-[var(--border-strong)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Grid2X2 className="h-3.5 w-3.5" />
                2D MESH
              </button>
            </div>
            <span className="hidden font-mono text-[10px] text-[var(--text-muted)] sm:inline">
              {layout.nodes.length} nodes · {layout.edges.length} links
            </span>
          </div>

          {/* Label Density Control */}
          <div className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 font-mono text-[10px]">
            <span className="px-2 text-[var(--text-muted)]">TAGS</span>
            {(['compact', 'detail', 'off'] as const).map((m) => (
              <button
                key={m}
                onClick={() => setLabelMode(m)}
                className={`cursor-pointer rounded-[4px] px-2 py-1 font-semibold uppercase transition-colors ${
                  labelMode === m
                    ? 'bg-[var(--bg-elevated)] text-[var(--text-primary)] ring-1 ring-[var(--border-subtle)]'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {m}
              </button>
            ))}
          </div>
        </div>

        {viewMode === '3d' ? (
          <WebGLErrorBoundary
            onFallbackAction={() => setViewMode('2d')}
            fallbackActionLabel="Switch to 2D Mesh"
          >
            <Suspense
              fallback={
                <div className="flex h-[500px] flex-col items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs text-[var(--text-secondary)] lg:h-[calc(100dvh-225px)]">
                  <div className="mb-2 h-5 w-5 animate-spin rounded-full border-2 border-[var(--accent-primary)] border-t-transparent" />
                  Loading 3D Swarm Arena...
                </div>
              }
            >
              <SwarmArena3D
                nodes={layout.nodes}
                edges={layout.edges}
                boundingRadiusM={layout.boundingRadiusM}
                selectedId={activeRobot?.assigned_id ?? null}
                onSelect={setSelectedId}
                labelMode={labelMode}
                preset="isometric"
                presetTick={0}
                showArcs
                showRadar
                theme={theme}
                fullViewport={false}
                onWebGLFallback={() => setViewMode('2d')}
              />
            </Suspense>
          </WebGLErrorBoundary>
        ) : (
          <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
            <svg
              viewBox={`0 0 ${svg2d.W} ${svg2d.H}`}
              preserveAspectRatio="xMidYMid meet"
              className="block h-[500px] w-full select-none lg:h-[calc(100dvh-225px)] lg:min-h-[480px]"
            >
              <defs>
                <pattern id="meshGrid" width="32" height="32" patternUnits="userSpaceOnUse">
                  <path
                    d="M 32 0 L 0 0 0 32"
                    fill="none"
                    stroke={isDark ? 'rgba(148, 163, 184, 0.06)' : 'rgba(15, 23, 42, 0.05)'}
                    strokeWidth="1"
                  />
                </pattern>
              </defs>
              <rect width={svg2d.W} height={svg2d.H} fill="url(#meshGrid)" />

              {svg2d.edges.map((e) => {
                const mx = (e.pa.x + e.pb.x) / 2;
                const my = (e.pa.y + e.pb.y) / 2;
                const isHighlighted =
                  activeRobot &&
                  (e.a === activeRobot.assigned_id || e.b === activeRobot.assigned_id);
                return (
                  <g key={`${e.a}-${e.b}`}>
                    <line
                      x1={e.pa.x}
                      y1={e.pa.y}
                      x2={e.pb.x}
                      y2={e.pb.y}
                      stroke={
                        isHighlighted
                          ? isDark
                            ? '#22d3ee'
                            : '#0284c7'
                          : isDark
                          ? '#334155'
                          : '#cbd5e1'
                      }
                      strokeWidth={isHighlighted ? 2.1 : 1.3}
                      strokeDasharray={isHighlighted ? '6 6' : '4 4'}
                      className={isHighlighted ? 'animate-dash-flow' : ''}
                    />
                    {(labelMode === 'detail' || (labelMode === 'compact' && isHighlighted)) && (
                      <>
                        <rect
                          x={mx - 22}
                          y={my - 9}
                          width={44}
                          height={18}
                          rx={3}
                          fill={isDark ? '#0a0e16' : '#ffffff'}
                          stroke={
                            isHighlighted
                              ? isDark
                                ? '#22d3ee'
                                : '#0284c7'
                              : isDark
                              ? '#1e293b'
                              : '#cbd5e1'
                          }
                          strokeWidth={1}
                        />
                        <text
                          x={mx}
                          y={my + 3.5}
                          textAnchor="middle"
                          fill={
                            isHighlighted
                              ? isDark
                                ? '#a5f3fc'
                                : '#0369a1'
                              : isDark
                              ? '#94a3b8'
                              : '#334155'
                          }
                          fontSize={10}
                          fontFamily="JetBrains Mono, monospace"
                          fontWeight={600}
                        >
                          {e.d.toFixed(2)}m
                        </text>
                      </>
                    )}
                  </g>
                );
              })}

              {svg2d.nodes.map(({ robot, x, y }) => {
                const st = STATUS_COLORS[robot.status] ?? STATUS_COLORS.DISCONNECTED;
                const isSelected = activeRobot?.assigned_id === robot.assigned_id;
                return (
                  <g
                    key={robot.assigned_id}
                    onClick={() => setSelectedId(robot.assigned_id)}
                    className="cursor-pointer"
                  >
                    <circle cx={x} cy={y} r={isSelected ? 26 : 21} fill={st.ring} />
                    <circle
                      cx={x}
                      cy={y}
                      r={15}
                      fill={isDark ? '#0a0e16' : '#ffffff'}
                      stroke={isSelected ? (isDark ? '#22d3ee' : '#0284c7') : st.fill}
                      strokeWidth={isSelected ? 2.2 : 1.8}
                    />
                    <circle cx={x} cy={y} r={4} fill={st.fill} />
                    {labelMode !== 'off' && (
                      <text
                        x={x}
                        y={y + 30}
                        textAnchor="middle"
                        fill={isDark ? '#f1f5f9' : '#0f172a'}
                        fontSize={10.5}
                        fontFamily="JetBrains Mono, monospace"
                        fontWeight={600}
                      >
                        {labelMode === 'detail' || isSelected
                          ? robot.assigned_id
                          : robot.assigned_id.replace('ROBOT_', 'R')}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </div>

      {/* Right Column: Selected Node + Heat-Tinted Distance Matrix */}
      <div className="flex flex-col gap-4 xl:col-span-4">
        {activeRobot && (
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-4">
            <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
              <div className="flex items-center gap-2">
                <Radio className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
                <h3 className="font-mono text-sm font-bold text-[var(--text-primary)]">
                  {activeRobot.assigned_id}
                </h3>
              </div>
              {onInspectRobot3D && (
                <button
                  onClick={() => onInspectRobot3D(activeRobot.assigned_id)}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--accent-soft)] px-2.5 py-1 font-mono text-[10px] font-semibold text-[var(--accent-primary)] transition-colors hover:brightness-110"
                >
                  <Box className="h-3 w-3" />
                  INSPECT 3D
                </button>
              )}
            </div>
            <div className="mt-2 font-mono text-[10.5px] text-[var(--text-muted)] tabular-nums">
              {activeRobot.mac} · SEQ {activeRobot.seq} · {activeRobot.packet_rate_hz.toFixed(1)} Hz
            </div>
            <div className="mt-3 grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
                <div className="text-[9.5px] text-[var(--text-muted)]">YAW RATE (gz)</div>
                <div className="mt-1 text-sm font-bold text-[var(--signal-gyro)]">
                  {activeRobot.imu ? `${activeRobot.imu.gyro.gz.toFixed(1)} °/s` : '—'}
                </div>
              </div>
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
                <div className="text-[9.5px] text-[var(--text-muted)]">WHEEL RPM (L/R)</div>
                <div className="mt-1 text-sm font-bold text-[var(--status-online)]">
                  {activeRobot.encoders?.left_rpm != null
                    ? `${activeRobot.encoders.left_rpm.toFixed(0)} / ${activeRobot.encoders.right_rpm?.toFixed(0) ?? '—'}`
                    : '—'}
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-4">
          <div className="mb-3 flex items-center gap-2">
            <RadioTower className="h-3.5 w-3.5 text-[var(--status-stale)]" />
            <h3 className="text-xs font-semibold text-[var(--text-primary)]">
              Pairwise UWB distance matrix (m)
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left font-mono text-[11px] tabular-nums">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[10px] text-[var(--text-muted)]">
                  <th className="py-1.5 pr-2 font-medium">NODE</th>
                  {robots.map((r) => (
                    <th key={r.assigned_id} className="px-1.5 py-1.5 text-center font-medium">
                      {r.assigned_id.replace('ROBOT_', 'R')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {robots.map((row) => (
                  <tr key={row.assigned_id}>
                    <td className="py-2 pr-2 font-semibold text-[var(--text-primary)]">
                      {row.assigned_id.replace('ROBOT_', 'R')}
                    </td>
                    {robots.map((col) => {
                      if (row.assigned_id === col.assigned_id) {
                        return (
                          <td
                            key={col.assigned_id}
                            className="px-1.5 py-2 text-center text-[var(--text-muted)] opacity-40"
                          >
                            —
                          </td>
                        );
                      }
                      const d = layout.matrix[row.assigned_id]?.[col.assigned_id];
                      const heatOpacity = d != null ? Math.max(0.06, Math.min(0.28, (1 - d / 5) * 0.28)) : 0;
                      return (
                        <td
                          key={col.assigned_id}
                          style={
                            d != null
                              ? { backgroundColor: `rgba(34, 211, 238, ${heatOpacity.toFixed(2)})` }
                              : undefined
                          }
                          className={`rounded-sm px-1.5 py-2 text-center font-medium ${
                            d != null ? 'text-[var(--text-primary)]' : 'text-[var(--text-muted)] opacity-40'
                          }`}
                        >
                          {d != null ? d.toFixed(2) : '·'}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
