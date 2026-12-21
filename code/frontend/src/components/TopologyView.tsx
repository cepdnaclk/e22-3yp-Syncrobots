import React, { Suspense, lazy, useMemo, useState } from 'react';
import { Box, Eye, EyeOff, Grid2X2, Radio, RadioTower, Share2 } from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';
import type { RobotSnapshot } from '../types';
import { computeSwarmLayout } from '../utils/uwbLayout';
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
    ring: 'rgba(16, 185, 129, 0.28)',
    textDark: '#6ee7b7',
    textLight: '#047857',
  },
  STALE: {
    fill: '#f59e0b',
    ring: 'rgba(245, 158, 11, 0.28)',
    textDark: '#fcd34d',
    textLight: '#b45309',
  },
  DISCONNECTED: {
    fill: '#f43f5e',
    ring: 'rgba(244, 63, 94, 0.28)',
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
  const [showLabels, setShowLabels] = useState(true);
  const [viewMode, setViewMode] = useState<TopologyMode>('3d');
  const isDark = theme === 'dark';

  const layout = useMemo(() => computeSwarmLayout(robots), [robots]);

  // Auto-fit 2D SVG coordinates so every node, halo, label, and edge pill stays 100% inside the box
  const svg2d = useMemo(() => {
    const W = 680;
    const H = 420;
    const padX = 84;
    const padTop = 54;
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
      <div className="flex min-h-[420px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white/70 p-10 text-center dark:border-slate-800 dark:bg-[#0C121E]/60">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-50 text-sky-600 ring-1 ring-sky-200 dark:bg-sky-500/10 dark:text-sky-400 dark:ring-sky-500/30">
          <Share2 className="h-6 w-6" />
        </div>
        <h3 className="text-sm font-semibold tracking-tight text-slate-900 dark:text-slate-100">
          No Swarm Nodes Registered
        </h3>
        <p className="mt-1.5 max-w-md text-xs font-normal leading-relaxed text-slate-500 dark:text-slate-400">
          Connect physical ESP32 nodes or run the mock swarm simulator to visualize live 2D/3D UWB peer-to-peer ranging links and the pairwise distance matrix.
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
      {/* Main Interactive Arena (3D Arena or 2D SVG Mesh) */}
      <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-[#0C121E]/90 xl:col-span-8">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
              {viewMode === '3d' ? '3D Swarm Arena (Live Digital Twin)' : '2D UWB Ranging Mesh'}
            </h2>
            <p className="text-xs font-normal text-slate-500 dark:text-slate-400">
              {viewMode === '3d'
                ? 'Live IMU tilt, wheel RPM rotation, and DW3000 peer ranging beams on a 1 m calibrated grid.'
                : 'Auto-fitted 2D spring-relaxed relative positions derived from live DW3000 peer ranges.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 2D / 3D Mode Switcher */}
            <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-800 dark:bg-slate-950/70">
              <button
                onClick={() => setViewMode('3d')}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  viewMode === '3d'
                    ? 'bg-sky-600 text-white shadow-sm dark:bg-sky-500/20 dark:text-sky-200 dark:ring-1 dark:ring-sky-500/40'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Box className="h-3.5 w-3.5" />
                3D Arena
              </button>
              <button
                onClick={() => setViewMode('2d')}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  viewMode === '2d'
                    ? 'bg-sky-600 text-white shadow-sm dark:bg-sky-500/20 dark:text-sky-200 dark:ring-1 dark:ring-sky-500/40'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                <Grid2X2 className="h-3.5 w-3.5" />
                2D Mesh
              </button>
            </div>

            <button
              onClick={() => setShowLabels((v) => !v)}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {showLabels ? <Eye className="h-3 w-3" /> : <EyeOff className="h-3 w-3" />}
              {showLabels ? 'Hide labels' : 'Show labels'}
            </button>
          </div>
        </div>

        {viewMode === '3d' ? (
          <WebGLErrorBoundary
            onFallbackAction={() => setViewMode('2d')}
            fallbackActionLabel="Switch to 2D Mesh"
          >
            <Suspense
              fallback={
                <div className="flex h-[420px] flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-500 dark:border-slate-800 dark:bg-[#060911] dark:text-slate-400">
                  <div className="mb-2 h-6 w-6 animate-spin rounded-full border-2 border-sky-500 border-t-transparent" />
                  Initializing 3D Swarm Arena...
                </div>
              }
            >
              <SwarmArena3D
                nodes={layout.nodes}
                edges={layout.edges}
                boundingRadiusM={layout.boundingRadiusM}
                selectedId={activeRobot?.assigned_id ?? null}
                onSelect={setSelectedId}
                showLabels={showLabels}
                theme={theme}
                onWebGLFallback={() => setViewMode('2d')}
              />
            </Suspense>
          </WebGLErrorBoundary>
        ) : (
          <div className="overflow-hidden rounded-xl border border-slate-200/90 bg-[#F8FAFC] dark:border-slate-800/80 dark:bg-[#060911]">
            <svg
              viewBox={`0 0 ${svg2d.W} ${svg2d.H}`}
              preserveAspectRatio="xMidYMid meet"
              className="block h-[420px] w-full select-none"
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

              {/* Edges */}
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
                            ? '#38bdf8'
                            : '#0284c7'
                          : isDark
                          ? '#334155'
                          : '#cbd5e1'
                      }
                      strokeWidth={isHighlighted ? 2.2 : 1.5}
                      strokeDasharray={isHighlighted ? '6 6' : '4 4'}
                      className={isHighlighted ? 'animate-dash-flow' : ''}
                    />
                    {showLabels && (
                      <>
                        <rect
                          x={mx - 24}
                          y={my - 10}
                          width={48}
                          height={20}
                          rx={6}
                          fill={isDark ? '#0f172a' : '#ffffff'}
                          stroke={
                            isHighlighted
                              ? isDark
                                ? '#0284c7'
                                : '#38bdf8'
                              : isDark
                              ? '#1e293b'
                              : '#e2e8f0'
                          }
                          strokeWidth={1}
                        />
                        <text
                          x={mx}
                          y={my + 4}
                          textAnchor="middle"
                          fill={
                            isHighlighted
                              ? isDark
                                ? '#bae6fd'
                                : '#0369a1'
                              : isDark
                              ? '#cbd5e1'
                              : '#334155'
                          }
                          fontSize={11}
                          fontWeight={600}
                          className="tabular-nums"
                        >
                          {e.d.toFixed(2)}m
                        </text>
                      </>
                    )}
                  </g>
                );
              })}

              {/* Robot Nodes */}
              {svg2d.nodes.map(({ robot, x, y }) => {
                const st = STATUS_COLORS[robot.status] ?? STATUS_COLORS.DISCONNECTED;
                const isSelected = activeRobot?.assigned_id === robot.assigned_id;
                return (
                  <g
                    key={robot.assigned_id}
                    onClick={() => setSelectedId(robot.assigned_id)}
                    className="cursor-pointer"
                  >
                    <circle
                      cx={x}
                      cy={y}
                      r={isSelected ? 30 : 24}
                      fill={st.ring}
                      className="transition-all duration-150"
                    />
                    <circle
                      cx={x}
                      cy={y}
                      r={18}
                      fill={isDark ? '#0f172a' : '#ffffff'}
                      stroke={isSelected ? (isDark ? '#38bdf8' : '#0284c7') : st.fill}
                      strokeWidth={isSelected ? 2.5 : 2}
                    />
                    <circle cx={x} cy={y} r={5} fill={st.fill} />
                    <text
                      x={x}
                      y={y + 34}
                      textAnchor="middle"
                      fill={isDark ? '#f8fafc' : '#0f172a'}
                      fontSize={11.5}
                      fontWeight={700}
                    >
                      {robot.assigned_id}
                    </text>
                    <text
                      x={x}
                      y={y + 47}
                      textAnchor="middle"
                      fill={isDark ? st.textDark : st.textLight}
                      fontSize={10}
                      fontWeight={600}
                      className="tabular-nums"
                    >
                      {robot.packet_rate_hz.toFixed(0)} Hz
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        )}
      </div>

      {/* Right Column: Selected Node Details + Distance Matrix */}
      <div className="flex flex-col gap-5 xl:col-span-4">
        {activeRobot && (
          <div className="rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-[#0C121E]/90">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-sky-600 dark:text-sky-400" />
                <h3 className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
                  {activeRobot.assigned_id}
                </h3>
              </div>
              {onInspectRobot3D && (
                <button
                  onClick={() => onInspectRobot3D(activeRobot.assigned_id)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-sky-50 px-2.5 py-1 text-[11px] font-semibold text-sky-700 ring-1 ring-sky-200 transition-colors hover:bg-sky-100 dark:bg-sky-500/15 dark:text-sky-300 dark:ring-sky-500/30 dark:hover:bg-sky-500/25"
                >
                  <Box className="h-3 w-3" />
                  3D Twin
                </button>
              )}
            </div>
            <div className="mt-1 text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
              {activeRobot.mac}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs tabular-nums">
              <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-3 dark:border-slate-800/80 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Yaw rate (gz)</div>
                <div className="mt-1 text-base font-bold text-violet-700 dark:text-violet-200">
                  {activeRobot.imu ? `${activeRobot.imu.gyro.gz.toFixed(1)} °/s` : '—'}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50 p-3 dark:border-slate-800/80 dark:bg-slate-950/60">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Wheel RPM (L/R)</div>
                <div className="mt-1 text-base font-bold text-emerald-700 dark:text-emerald-200">
                  {activeRobot.encoders?.left_rpm != null
                    ? `${activeRobot.encoders.left_rpm.toFixed(0)} / ${activeRobot.encoders.right_rpm?.toFixed(0) ?? '—'}`
                    : '—'}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Pairwise UWB Matrix */}
        <div className="flex-1 rounded-2xl border border-slate-200/90 bg-white p-5 shadow-sm dark:border-slate-800/80 dark:bg-[#0C121E]/90">
          <div className="mb-3 flex items-center gap-2">
            <RadioTower className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            <h3 className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
              Pairwise Distance Matrix (m)
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400">
                  <th className="py-2 pr-2">From \ To</th>
                  {robots.map((r) => (
                    <th key={r.assigned_id} className="px-2 py-2 text-center">
                      {r.assigned_id.replace('ROBOT_', 'R')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {robots.map((row) => (
                  <tr key={row.assigned_id}>
                    <td className="py-2 pr-2 font-semibold text-slate-800 dark:text-slate-200">
                      {row.assigned_id.replace('ROBOT_', 'R')}
                    </td>
                    {robots.map((col) => {
                      if (row.assigned_id === col.assigned_id) {
                        return (
                          <td
                            key={col.assigned_id}
                            className="px-2 py-2 text-center text-slate-300 dark:text-slate-600"
                          >
                            —
                          </td>
                        );
                      }
                      const d = layout.matrix[row.assigned_id]?.[col.assigned_id];
                      return (
                        <td
                          key={col.assigned_id}
                          className={`px-2 py-2 text-center font-medium ${
                            d != null ? 'text-amber-700 dark:text-amber-200' : 'text-slate-300 dark:text-slate-600'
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
