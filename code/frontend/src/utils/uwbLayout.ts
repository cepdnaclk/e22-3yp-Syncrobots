import type { RobotSnapshot } from '../types';

export interface MetricNode {
  robot: RobotSnapshot;
  /** X position in meters (centered around 0) */
  x: number;
  /** Z position in meters (centered around 0, maps to Y in 2D) */
  z: number;
}

export interface MetricEdge {
  a: string;
  b: string;
  distanceM: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
}

export interface SwarmLayoutResult {
  nodes: MetricNode[];
  edges: MetricEdge[];
  matrix: Record<string, Record<string, number>>;
  /** Bounding radius in meters for camera/2D auto-fit */
  boundingRadiusM: number;
}

// Warm-start cache keeps previous node positions between frames so the spring solver
// converges smoothly without jumping or vibrating when UWB ranges fluctuate.
const prevPosCache: Record<string, { x: number; z: number }> = {};

/**
 * Computes a deterministic, spring-relaxed 2D metric layout (in meters, centered at origin)
 * from live DW3000 UWB peer ranges. Shared by both the 2D SVG mesh and the 3D Swarm Arena
 * so both views stay geometrically consistent.
 */
export function computeSwarmLayout(robots: RobotSnapshot[]): SwarmLayoutResult {
  const n = robots.length;
  const pos: Record<string, { x: number; z: number }> = {};

  // Initial symmetric circle in meters (radius scales gently with fleet size)
  const initRadius = n <= 1 ? 0 : Math.max(1.2, Math.min(2.8, 0.9 + n * 0.25));
  robots.forEach((r, i) => {
    const cached = prevPosCache[r.assigned_id];
    if (cached) {
      pos[r.assigned_id] = { x: cached.x, z: cached.z };
    } else {
      const angle = (2 * Math.PI * i) / Math.max(1, n) - Math.PI / 2;
      pos[r.assigned_id] = {
        x: initRadius * Math.cos(angle),
        z: initRadius * Math.sin(angle),
      };
    }
  });

  // Collect undirected edges with averaged bidirectional UWB distances
  const edgeMap = new Map<string, { a: string; b: string; d: number }>();
  for (const r of robots) {
    for (const u of r.uwb_ranges) {
      if (!pos[u.target_id] || u.target_id === r.assigned_id) continue;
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

  const rawEdges = Array.from(edgeMap.values());

  // Gentle spring relaxation toward measured UWB distances (meters) + minimum node separation
  if (n >= 2 && rawEdges.length > 0) {
    for (let iter = 0; iter < 50; iter++) {
      // UWB spring constraints
      for (const e of rawEdges) {
        const pa = pos[e.a];
        const pb = pos[e.b];
        const dx = pb.x - pa.x;
        const dz = pb.z - pa.z;
        const dist = Math.hypot(dx, dz) || 0.001;
        const target = Math.max(0.55, Math.min(6.0, e.d));
        const force = ((dist - target) / dist) * 0.14;
        pa.x += dx * force;
        pa.z += dz * force;
        pb.x -= dx * force;
        pb.z -= dz * force;
      }

      // Soft repulsion so nodes without direct UWB links never stack on top of each other
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          const pa = pos[robots[i].assigned_id];
          const pb = pos[robots[j].assigned_id];
          const dx = pb.x - pa.x;
          const dz = pb.z - pa.z;
          const dist = Math.hypot(dx, dz) || 0.001;
          const minSep = 0.75;
          if (dist < minSep) {
            const push = ((minSep - dist) / dist) * 0.15;
            pa.x -= dx * push;
            pa.z -= dz * push;
            pb.x += dx * push;
            pb.z += dz * push;
          }
        }
      }

      // Re-center around (0, 0)
      let mx = 0;
      let mz = 0;
      for (const r of robots) {
        mx += pos[r.assigned_id].x;
        mz += pos[r.assigned_id].z;
      }
      mx /= n;
      mz /= n;
      for (const r of robots) {
        pos[r.assigned_id].x -= mx;
        pos[r.assigned_id].z -= mz;
      }
    }
  }

  // Pairwise lookup matrix
  const matrix: Record<string, Record<string, number>> = {};
  for (const r of robots) {
    matrix[r.assigned_id] = {};
    for (const u of r.uwb_ranges) {
      matrix[r.assigned_id][u.target_id] = u.distance_m;
    }
  }

  let maxR = 1.2;
  const nodes: MetricNode[] = robots.map((r) => {
    const p = pos[r.assigned_id];
    const prev = prevPosCache[r.assigned_id];
    // Gentle EMA + 1.5 cm deadband prevents micro-jitter in 3D/2D labels and robots
    const sx = prev ? prev.x + (p.x - prev.x) * 0.25 : p.x;
    const sz = prev ? prev.z + (p.z - prev.z) * 0.25 : p.z;
    const fx = prev && Math.abs(sx - prev.x) < 0.015 ? prev.x : sx;
    const fz = prev && Math.abs(sz - prev.z) < 0.015 ? prev.z : sz;
    prevPosCache[r.assigned_id] = { x: fx, z: fz };
    maxR = Math.max(maxR, Math.hypot(fx, fz) + 0.6);
    return { robot: r, x: fx, z: fz };
  });

  const nodePosMap = new Map(nodes.map((nd) => [nd.robot.assigned_id, nd]));
  const edges: MetricEdge[] = rawEdges.map((e) => {
    const na = nodePosMap.get(e.a);
    const nb = nodePosMap.get(e.b);
    return {
      a: e.a,
      b: e.b,
      distanceM: e.d,
      ax: na ? na.x : pos[e.a].x,
      az: na ? na.z : pos[e.a].z,
      bx: nb ? nb.x : pos[e.b].x,
      bz: nb ? nb.z : pos[e.b].z,
    };
  });

  return { nodes, edges, matrix, boundingRadiusM: maxR };
}
