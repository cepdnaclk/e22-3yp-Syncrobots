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
    const angle = (2 * Math.PI * i) / Math.max(1, n) - Math.PI / 2;
    pos[r.assigned_id] = {
      x: initRadius * Math.cos(angle),
      z: initRadius * Math.sin(angle),
    };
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
    maxR = Math.max(maxR, Math.hypot(p.x, p.z) + 0.6);
    return { robot: r, x: p.x, z: p.z };
  });

  const edges: MetricEdge[] = rawEdges.map((e) => ({
    a: e.a,
    b: e.b,
    distanceM: e.d,
    ax: pos[e.a].x,
    az: pos[e.a].z,
    bx: pos[e.b].x,
    bz: pos[e.b].z,
  }));

  return { nodes, edges, matrix, boundingRadiusM: maxR };
}
