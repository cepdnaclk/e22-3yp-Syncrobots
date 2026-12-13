import React, { useMemo, useState } from 'react';
import { Radio, RadioTower, Share2 } from 'lucide-react';
import type { RobotSnapshot } from '../types';

interface TopologyViewProps {
  robots: RobotSnapshot[];
}

const STATUS_COLORS: Record<string, { fill: string; ring: string; text: string }> = {
  ONLINE: { fill: '#10b981', ring: 'rgba(16, 185, 129, 0.35)', text: '#6ee7b7' },
  STALE: { fill: '#f59e0b', ring: 'rgba(245, 158, 11, 0.35)', text: '#fcd34d' },
  DISCONNECTED: { fill: '#f43f5e', ring: 'rgba(244, 63, 94, 0.35)', text: '#fda4af' },
};

export const TopologyView: React.FC<TopologyViewProps> = ({ robots }) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { nodes, edges, matrix } = useMemo(() => {
    const W = 680;
    const H = 420;
    const cx = W / 2;
    const cy = H / 2;
    const n = robots.length;

    // Initial circular placement
    const pos: Record<string, { x: number; y: number }> = {};
    robots.forEach((r, i) => {
      const angle = (2 * Math.PI * i) / Math.max(1, n) - Math.PI / 2;
      const radius = n <= 1 ? 0 : 145;
      pos[r.assigned_id] = {
        x: cx + radius * Math.cos(angle),
        y: cy + radius * Math.sin(angle),
      };
    });

    // Collect undirected edges with averaged UWB distances
    const edgeMap = new Map<string, { a: string; b: string; d: number }>();
    for (const r of robots) {
      for (const u of r.uwb_ranges) {
        if (!pos[u.target_id]) continue;
        const [a, b] = [r.assigned_id, u.target_id].sort();
        const key = `${a}__${b}`;
        const prev = edgeMap.get(key);
        if (prev) {
          prev.d = (prev.d + u.distance_m) / 2;
        } else {
          edgeMap.set(key, { a, b, d: u.distance_m });
        }
      }
    }

    const edgeList = Array.from(edgeMap.values());

    // Gentle spring relaxation based on UWB distances (scale: 1m = 95px)
    if (n > 2 && edgeList.length > 0) {
      const scale = 95;
      for (let iter = 0; iter < 40; iter++) {
        for (const e of edgeList) {
          const pa = pos[e.a];
          const pb = pos[e.b];
          const dx = pb.x - pa.x;
          const dy = pb.y - pa.y;
          const dist = Math.hypot(dx, dy) || 1;
          const target = Math.max(70, Math.min(260, e.d * scale));
          const force = ((dist - target) / dist) * 0.12;
          pa.x += dx * force;
          pa.y += dy * force;
          pb.x -= dx * force;
          pb.y -= dy * force;
        }
        // Keep centered
        let mx = 0;
        let my = 0;
        for (const r of robots) {
          mx += pos[r.assigned_id].x;
          my += pos[r.assigned_id].y;
        }
        mx /= n;
        my /= n;
        for (const r of robots) {
          pos[r.assigned_id].x = Math.max(60, Math.min(W - 60, pos[r.assigned_id].x + (cx - mx)));
          pos[r.assigned_id].y = Math.max(55, Math.min(H - 55, pos[r.assigned_id].y + (cy - my)));
        }
      }
    }

    // Build lookup matrix
    const mat: Record<string, Record<string, number>> = {};
    for (const r of robots) {
      mat[r.assigned_id] = {};
      for (const u of r.uwb_ranges) {
        mat[r.assigned_id][u.target_id] = u.distance_m;
      }
    }

    return {
      nodes: robots.map((r) => ({ robot: r, ...pos[r.assigned_id] })),
      edges: edgeList.map((e) => ({ ...e, pa: pos[e.a], pb: pos[e.b] })),
      matrix: mat,
    };
  }, [robots]);

  const activeRobot =
    robots.find((r) => r.assigned_id === selectedId) ?? robots[0] ?? null;

  if (robots.length === 0) {
    return (
      <div className="flex min-h-[420px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-800 bg-[#0C121E]/60 p-10 text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-sky-500/10 text-sky-400 ring-1 ring-sky-500/30">
          <Share2 className="h-6 w-6" />
        </div>
        <h3 className="text-sm font-semibold tracking-tight text-slate-100">
          No Swarm Nodes Registered
        </h3>
        <p className="mt-1.5 max-w-md text-xs font-normal leading-relaxed text-slate-400">
          Connect physical ESP32 nodes or run the mock swarm simulator to visualize live UWB peer-to-peer ranging links and the pairwise distance matrix.
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
      {/* Interactive SVG Mesh Graph */}
      <div className="rounded-2xl border border-slate-800/80 bg-[#0C121E]/90 p-5 xl:col-span-8">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold tracking-tight text-slate-100">
              Live UWB Ranging Mesh
            </h2>
            <p className="text-xs font-normal text-slate-400">
              Spring-relaxed relative positions derived from real-time AiThinker BU-03 peer ranges. Click any node to inspect.
            </p>
          </div>
          <div className="flex items-center gap-3 text-[11px] font-medium text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-emerald-400" /> Online
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-amber-400" /> Stale
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-rose-400" /> Offline
            </span>
          </div>
        </div>

        <div className="overflow-hidden rounded-xl border border-slate-800/80 bg-[#070B12]">
          <svg viewBox="0 0 680 420" className="h-[380px] w-full select-none">
            <defs>
              <pattern id="meshGrid" width="32" height="32" patternUnits="userSpaceOnUse">
                <path
                  d="M 32 0 L 0 0 0 32"
                  fill="none"
                  stroke="rgba(148, 163, 184, 0.06)"
                  strokeWidth="1"
                />
              </pattern>
            </defs>
            <rect width="680" height="420" fill="url(#meshGrid)" />

            {/* Edges */}
            {edges.map((e) => {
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
                    stroke={isHighlighted ? '#38bdf8' : '#334155'}
                    strokeWidth={isHighlighted ? 2.2 : 1.4}
                    strokeDasharray={isHighlighted ? undefined : '4 4'}
                  />
                  <rect
                    x={mx - 24}
                    y={my - 10}
                    width={48}
                    height={20}
                    rx={6}
                    fill="#0f172a"
                    stroke={isHighlighted ? '#0284c7' : '#1e293b'}
                    strokeWidth={1}
                  />
                  <text
                    x={mx}
                    y={my + 4}
                    textAnchor="middle"
                    fill={isHighlighted ? '#bae6fd' : '#cbd5e1'}
                    fontSize={11}
                    fontWeight={600}
                    className="tabular-nums"
                  >
                    {e.d.toFixed(2)}m
                  </text>
                </g>
              );
            })}

            {/* Robot Nodes */}
            {nodes.map(({ robot, x, y }) => {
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
                    fill="#0f172a"
                    stroke={isSelected ? '#38bdf8' : st.fill}
                    strokeWidth={isSelected ? 2.5 : 2}
                  />
                  <circle cx={x} cy={y} r={5} fill={st.fill} />
                  <text
                    x={x}
                    y={y + 34}
                    textAnchor="middle"
                    fill="#f8fafc"
                    fontSize={11.5}
                    fontWeight={700}
                  >
                    {robot.assigned_id}
                  </text>
                  <text
                    x={x}
                    y={y + 47}
                    textAnchor="middle"
                    fill={st.text}
                    fontSize={10}
                    fontWeight={500}
                    className="tabular-nums"
                  >
                    {robot.packet_rate_hz.toFixed(0)} Hz
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {/* Right Column: Selected Node Details + Distance Matrix */}
      <div className="flex flex-col gap-5 xl:col-span-4">
        {activeRobot && (
          <div className="rounded-2xl border border-slate-800/80 bg-[#0C121E]/90 p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Radio className="h-4 w-4 text-sky-400" />
                <h3 className="text-sm font-bold tracking-tight text-slate-100">
                  {activeRobot.assigned_id}
                </h3>
              </div>
              <span className="text-xs font-medium text-slate-400 tabular-nums">
                {activeRobot.mac}
              </span>
            </div>
            <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs tabular-nums">
              <div className="rounded-xl border border-slate-800/80 bg-slate-950/60 p-3">
                <div className="text-[11px] text-slate-400">Yaw rate (gz)</div>
                <div className="mt-1 text-base font-bold text-violet-200">
                  {activeRobot.imu ? `${activeRobot.imu.gyro.gz.toFixed(1)} °/s` : '—'}
                </div>
              </div>
              <div className="rounded-xl border border-slate-800/80 bg-slate-950/60 p-3">
                <div className="text-[11px] text-slate-400">Wheel RPM (L/R)</div>
                <div className="mt-1 text-base font-bold text-emerald-200">
                  {activeRobot.encoders?.left_rpm != null
                    ? `${activeRobot.encoders.left_rpm.toFixed(0)} / ${activeRobot.encoders.right_rpm?.toFixed(0) ?? '—'}`
                    : '—'}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Pairwise UWB Matrix */}
        <div className="flex-1 rounded-2xl border border-slate-800/80 bg-[#0C121E]/90 p-5">
          <div className="mb-3 flex items-center gap-2">
            <RadioTower className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-bold tracking-tight text-slate-100">
              Pairwise Distance Matrix (m)
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] font-semibold text-slate-400">
                  <th className="py-2 pr-2">From \ To</th>
                  {robots.map((r) => (
                    <th key={r.assigned_id} className="px-2 py-2 text-center">
                      {r.assigned_id.replace('ROBOT_', 'R')}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {robots.map((row) => (
                  <tr key={row.assigned_id}>
                    <td className="py-2 pr-2 font-semibold text-slate-200">
                      {row.assigned_id.replace('ROBOT_', 'R')}
                    </td>
                    {robots.map((col) => {
                      if (row.assigned_id === col.assigned_id) {
                        return (
                          <td key={col.assigned_id} className="px-2 py-2 text-center text-slate-600">
                            —
                          </td>
                        );
                      }
                      const d = matrix[row.assigned_id]?.[col.assigned_id];
                      return (
                        <td
                          key={col.assigned_id}
                          className={`px-2 py-2 text-center font-medium ${
                            d != null ? 'text-amber-200' : 'text-slate-600'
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
