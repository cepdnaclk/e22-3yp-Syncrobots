import React, { useMemo } from 'react';
import type { ThemeMode } from '../hooks/useTheme';
import type { MetricEdge, MetricNode } from '../utils/uwbLayout';
import type { LabelMode } from './three/RobotMesh3D';

interface SwarmMesh2DProps {
  nodes: MetricNode[];
  edges: MetricEdge[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  labelMode: LabelMode;
  theme: ThemeMode;
}

const STATUS_COLORS: Record<string, { fill: string; ring: string }> = {
  ONLINE: { fill: '#34d399', ring: 'rgba(52, 211, 153, 0.22)' },
  STALE: { fill: '#fbbf24', ring: 'rgba(251, 191, 36, 0.22)' },
  DISCONNECTED: { fill: '#fb7185', ring: 'rgba(251, 113, 133, 0.22)' },
};

export const SwarmMesh2D: React.FC<SwarmMesh2DProps> = ({
  nodes,
  edges,
  selectedId,
  onSelect,
  labelMode,
  theme,
}) => {
  const isDark = theme === 'dark';

  const svg = useMemo(() => {
    const W = 1200;
    const H = 760;
    const padX = 220;
    const padY = 140;

    if (nodes.length === 0) return { W, H, nodes: [], edges: [] };

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const n of nodes) {
      minX = Math.min(minX, n.x);
      maxX = Math.max(maxX, n.x);
      minZ = Math.min(minZ, n.z);
      maxZ = Math.max(maxZ, n.z);
    }

    const spanX = Math.max(1.2, maxX - minX);
    const spanZ = Math.max(1.2, maxZ - minZ);
    const scale = Math.min((W - padX * 2) / spanX, (H - padY * 2) / spanZ);
    const midX = (minX + maxX) / 2;
    const midZ = (minZ + maxZ) / 2;

    const toSvg = (x: number, z: number) => ({
      x: W / 2 + (x - midX) * scale,
      y: H / 2 + (z - midZ) * scale,
    });

    const nodeMap: Record<string, { x: number; y: number }> = {};
    const mappedNodes = nodes.map((n) => {
      const p = toSvg(n.x, n.z);
      nodeMap[n.robot.assigned_id] = p;
      return { robot: n.robot, ...p };
    });

    const mappedEdges = edges.map((e) => ({
      a: e.a,
      b: e.b,
      d: e.distanceM,
      pa: nodeMap[e.a],
      pb: nodeMap[e.b],
    }));

    return { W, H, nodes: mappedNodes, edges: mappedEdges };
  }, [nodes, edges]);

  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{ backgroundColor: isDark ? '#04070e' : '#e9eff7' }}
    >
      <svg
        viewBox={`0 0 ${svg.W} ${svg.H}`}
        preserveAspectRatio="xMidYMid meet"
        className="block h-full w-full select-none"
      >
        <defs>
          <pattern id="kgMeshGrid" width="40" height="40" patternUnits="userSpaceOnUse">
            <path
              d="M 40 0 L 0 0 0 40"
              fill="none"
              stroke={isDark ? 'rgba(56, 189, 248, 0.08)' : 'rgba(2, 132, 199, 0.09)'}
              strokeWidth="1"
            />
          </pattern>
        </defs>
        <rect width={svg.W} height={svg.H} fill="url(#kgMeshGrid)" />

        {svg.edges.map((e) => {
          const mx = (e.pa.x + e.pb.x) / 2;
          const my = (e.pa.y + e.pb.y) / 2;
          const highlighted =
            selectedId != null && (e.a === selectedId || e.b === selectedId);
          return (
            <g key={`${e.a}-${e.b}`}>
              <line
                x1={e.pa.x}
                y1={e.pa.y}
                x2={e.pb.x}
                y2={e.pb.y}
                stroke={
                  highlighted
                    ? isDark
                      ? '#38bdf8'
                      : '#0284c7'
                    : isDark
                    ? 'rgba(129, 140, 248, 0.4)'
                    : 'rgba(99, 102, 241, 0.35)'
                }
                strokeWidth={highlighted ? 2.4 : 1.4}
                strokeDasharray={highlighted ? '8 6' : '5 5'}
                className={highlighted ? 'animate-dash-flow' : ''}
              />
              {(labelMode === 'detail' || (labelMode === 'compact' && highlighted)) && (
                <>
                  <rect
                    x={mx - 24}
                    y={my - 10}
                    width={48}
                    height={20}
                    rx={4}
                    fill={isDark ? '#0b1222' : '#ffffff'}
                    stroke={
                      highlighted
                        ? isDark
                          ? '#38bdf8'
                          : '#0284c7'
                        : isDark
                        ? '#334155'
                        : '#cbd5e1'
                    }
                    strokeWidth={1}
                  />
                  <text
                    x={mx}
                    y={my + 4}
                    textAnchor="middle"
                    fill={
                      highlighted
                        ? isDark
                          ? '#bae6fd'
                          : '#0369a1'
                        : isDark
                        ? '#94a3b8'
                        : '#334155'
                    }
                    fontSize={10.5}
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

        {svg.nodes.map(({ robot, x, y }) => {
          const st = STATUS_COLORS[robot.status] ?? STATUS_COLORS.DISCONNECTED;
          const isSelected = selectedId === robot.assigned_id;
          return (
            <g
              key={robot.assigned_id}
              onClick={() => onSelect(robot.assigned_id)}
              className="cursor-pointer"
            >
              <circle cx={x} cy={y} r={isSelected ? 30 : 23} fill={st.ring} />
              <circle
                cx={x}
                cy={y}
                r={17}
                fill={isDark ? '#0b1222' : '#ffffff'}
                stroke={isSelected ? (isDark ? '#38bdf8' : '#0284c7') : st.fill}
                strokeWidth={isSelected ? 2.5 : 1.8}
              />
              <circle cx={x} cy={y} r={4.5} fill={st.fill} />
              {labelMode !== 'off' && (
                <text
                  x={x}
                  y={y + 36}
                  textAnchor="middle"
                  fill={isDark ? '#f8fafc' : '#0f172a'}
                  fontSize={11}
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
  );
};
