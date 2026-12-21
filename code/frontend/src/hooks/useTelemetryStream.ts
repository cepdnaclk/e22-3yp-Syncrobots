import { useEffect, useRef, useState } from 'react';
import type {
  FleetEvent,
  RobotDerivedMetrics,
  RobotSnapshot,
  SystemStatus,
  TelemetrySnapshotFrame,
} from '../types';

const DEFAULT_WS_URL =
  import.meta.env.VITE_WS_URL ||
  `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.hostname || 'localhost'}:8000/ws/telemetry`;

const MAX_HISTORY = 32;
const MAX_EVENTS = 200;

/**
 * Calm anti-jitter smoothing helpers.
 * Apply EMA low-pass filtering + deadband clamping outside React render cycles
 * so moving robots never cause high-frequency digit flicker or layout vibration.
 */
function ema(prev: number, next: number, alpha: number, deadband: number): number {
  const blended = prev + (next - prev) * alpha;
  if (Math.abs(blended - prev) < deadband) {
    return prev;
  }
  return blended;
}

function emaNullable(
  prev: number | null | undefined,
  next: number | null | undefined,
  alpha: number,
  deadband: number
): number | null {
  if (next === null || next === undefined || Number.isNaN(next)) return null;
  if (prev === null || prev === undefined || Number.isNaN(prev)) return next;
  return ema(prev, next, alpha, deadband);
}

const INITIAL_SYSTEM: SystemStatus = {
  services: {
    hardware_gateway: false,
    swarm_brain: false,
    app_service: false,
    nats: false,
    clickhouse: false,
  },
  host_ip: 'detecting...',
  ws_port: 8765,
  udp_beacon_port: 4210,
  udp_beacon_active: false,
  counts: { total: 0, online: 0, stale: 0, disconnected: 0 },
  observability: {
    ipc: 'NATS + Protobuf',
    mode: 'LIVE',
    replay_session_id: '',
    replay_progress_pct: 0,
    p50_ms: 0,
    p95_ms: 0,
    p99_ms: 0,
    throughput_pkt_s: 0,
    dropped_seq_total: 0,
    recording_active: false,
    recording_session_id: null,
    recording_session_name: '',
    clickhouse_connected: false,
    nats_connected: false,
  },
  uptime_s: 0,
};

export type DisplayHz = 1 | 2 | 4;

export interface TelemetryStreamState {
  wsConnected: boolean;
  system: SystemStatus;
  robots: RobotSnapshot[];
  metrics: Record<string, RobotDerivedMetrics>;
  events: FleetEvent[];
  clearEvents: () => void;
}

export function useTelemetryStream(
  wsUrl: string = DEFAULT_WS_URL,
  displayHz: DisplayHz = 2
): TelemetryStreamState {
  const [wsConnected, setWsConnected] = useState(false);
  const [system, setSystem] = useState<SystemStatus>(INITIAL_SYSTEM);
  const [robots, setRobots] = useState<RobotSnapshot[]>([]);
  const [metrics, setMetrics] = useState<Record<string, RobotDerivedMetrics>>({});
  const [events, setEvents] = useState<FleetEvent[]>([]);

  // High-frequency WebSocket buffers & EMA state held outside React render cycles
  const pendingFrameRef = useRef<TelemetrySnapshotFrame | null>(null);
  const dirtyFrameRef = useRef(false);
  const pendingEventsRef = useRef<FleetEvent[] | null>(null);
  const derivedRef = useRef<Record<string, RobotDerivedMetrics>>({});
  const prevTicksRef = useRef<Record<string, { left: number; right: number; seq: number }>>({});
  const smoothRobotsRef = useRef<Record<string, RobotSnapshot>>({});
  const smoothObsRef = useRef<SystemStatus['observability'] | null>(null);
  const commitIntervalRef = useRef<number>(Math.round(1000 / displayHz));

  useEffect(() => {
    commitIntervalRef.current = Math.round(1000 / displayHz);
  }, [displayHz]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let closedByCleanup = false;
    let rafId = 0;
    let lastCommitTs = 0;

    const smoothRobot = (snap: RobotSnapshot): RobotSnapshot => {
      const prev = smoothRobotsRef.current[snap.assigned_id];
      // First sample or status change updates immediately
      if (!prev || prev.status !== snap.status) {
        smoothRobotsRef.current[snap.assigned_id] = snap;
        return snap;
      }

      const alpha = 0.28;
      const imu = snap.imu
        ? {
            accel: prev.imu
              ? {
                  ax: ema(prev.imu.accel.ax, snap.imu.accel.ax, alpha, 0.02),
                  ay: ema(prev.imu.accel.ay, snap.imu.accel.ay, alpha, 0.02),
                  az: ema(prev.imu.accel.az, snap.imu.accel.az, alpha, 0.03),
                }
              : snap.imu.accel,
            gyro: prev.imu
              ? {
                  gx: ema(prev.imu.gyro.gx, snap.imu.gyro.gx, alpha, 0.15),
                  gy: ema(prev.imu.gyro.gy, snap.imu.gyro.gy, alpha, 0.15),
                  gz: ema(prev.imu.gyro.gz, snap.imu.gyro.gz, alpha, 0.15),
                }
              : snap.imu.gyro,
          }
        : null;

      const encoders = snap.encoders
        ? {
            left_ticks: snap.encoders.left_ticks,
            right_ticks: snap.encoders.right_ticks,
            left_rpm: emaNullable(
              prev.encoders?.left_rpm,
              snap.encoders.left_rpm,
              0.3,
              0.4
            ),
            right_rpm: emaNullable(
              prev.encoders?.right_rpm,
              snap.encoders.right_rpm,
              0.3,
              0.4
            ),
          }
        : null;

      const prevRangeMap = new Map(prev.uwb_ranges.map((r) => [r.target_id, r.distance_m]));
      const uwb_ranges = snap.uwb_ranges
        .map((r) => ({
          target_id: r.target_id,
          distance_m: ema(prevRangeMap.get(r.target_id) ?? r.distance_m, r.distance_m, 0.24, 0.015),
        }))
        // Deterministic alphabetical order prevents rows from jumping positions
        .sort((a, b) => a.target_id.localeCompare(b.target_id));

      const smoothed: RobotSnapshot = {
        ...snap,
        packet_rate_hz: ema(prev.packet_rate_hz, snap.packet_rate_hz, 0.22, 0.15),
        last_seen_age_ms: ema(prev.last_seen_age_ms, snap.last_seen_age_ms, 0.25, 2),
        imu,
        encoders,
        uwb_ranges,
      };
      smoothRobotsRef.current[snap.assigned_id] = smoothed;
      return smoothed;
    };

    const smoothSystem = (sys: SystemStatus): SystemStatus => {
      const prev = smoothObsRef.current;
      const obs = sys.observability;
      if (!prev || prev.mode !== obs.mode) {
        smoothObsRef.current = obs;
        return sys;
      }
      const nextObs: SystemStatus['observability'] = {
        ...obs,
        p50_ms: ema(prev.p50_ms, obs.p50_ms, 0.2, 0.1),
        p95_ms: ema(prev.p95_ms, obs.p95_ms, 0.2, 0.1),
        p99_ms: ema(prev.p99_ms, obs.p99_ms, 0.2, 0.15),
        throughput_pkt_s: ema(prev.throughput_pkt_s, obs.throughput_pkt_s, 0.22, 0.5),
      };
      smoothObsRef.current = nextObs;
      return { ...sys, observability: nextObs };
    };

    const updateDerived = (robotMap: Record<string, RobotSnapshot>) => {
      for (const [id, snap] of Object.entries(robotMap)) {
        let entry = derivedRef.current[id];
        if (!entry) {
          entry = {
            accelMagHistory: [],
            gyroZHistory: [],
            leftDeltaTicks: 0,
            rightDeltaTicks: 0,
          };
          derivedRef.current[id] = entry;
        }

        const prev = prevTicksRef.current[id];
        const isNewPacket = !prev || prev.seq !== snap.seq;

        if (isNewPacket && snap.imu) {
          const { ax, ay, az } = snap.imu.accel;
          const mag = Math.sqrt(ax * ax + ay * ay + az * az);
          entry.accelMagHistory.push(Number(mag.toFixed(2)));
          if (entry.accelMagHistory.length > MAX_HISTORY) {
            entry.accelMagHistory.shift();
          }

          entry.gyroZHistory.push(Number(snap.imu.gyro.gz.toFixed(2)));
          if (entry.gyroZHistory.length > MAX_HISTORY) {
            entry.gyroZHistory.shift();
          }
        }

        if (snap.encoders) {
          if (prev && isNewPacket) {
            entry.leftDeltaTicks = snap.encoders.left_ticks - prev.left;
            entry.rightDeltaTicks = snap.encoders.right_ticks - prev.right;
          } else if (snap.status !== 'ONLINE') {
            entry.leftDeltaTicks = 0;
            entry.rightDeltaTicks = 0;
          }
          prevTicksRef.current[id] = {
            left: snap.encoders.left_ticks,
            right: snap.encoders.right_ticks,
            seq: snap.seq,
          };
        }
      }
    };

    const commitLoop = (now: number) => {
      if (now - lastCommitTs >= commitIntervalRef.current) {
        if (dirtyFrameRef.current && pendingFrameRef.current) {
          const frame = pendingFrameRef.current;
          dirtyFrameRef.current = false;

          setSystem(smoothSystem(frame.system));

          const sorted = Object.values(frame.robots)
            .sort((a, b) => a.assigned_id.localeCompare(b.assigned_id))
            .map(smoothRobot);
          setRobots(sorted);

          const clonedMetrics: Record<string, RobotDerivedMetrics> = {};
          for (const [k, v] of Object.entries(derivedRef.current)) {
            clonedMetrics[k] = {
              accelMagHistory: [...v.accelMagHistory],
              gyroZHistory: [...v.gyroZHistory],
              leftDeltaTicks: v.leftDeltaTicks,
              rightDeltaTicks: v.rightDeltaTicks,
            };
          }
          setMetrics(clonedMetrics);
          lastCommitTs = now;
        }

        if (pendingEventsRef.current && pendingEventsRef.current.length > 0) {
          const incoming = pendingEventsRef.current;
          pendingEventsRef.current = [];
          setEvents((prev) => [...prev, ...incoming].slice(-MAX_EVENTS));
          lastCommitTs = now;
        }
      }
      rafId = window.requestAnimationFrame(commitLoop);
    };

    rafId = window.requestAnimationFrame(commitLoop);

    const connect = () => {
      if (closedByCleanup) return;
      try {
        ws = new WebSocket(wsUrl);
      } catch {
        reconnectTimer = window.setTimeout(connect, 1500);
        return;
      }

      ws.onopen = () => {
        setWsConnected(true);
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(ev.data);
          if (msg.type === 'init') {
            if (msg.snapshot) {
              updateDerived(msg.snapshot.robots || {});
              pendingFrameRef.current = msg.snapshot;
              dirtyFrameRef.current = true;
            }
            if (Array.isArray(msg.recent_events)) {
              setEvents(msg.recent_events.slice(-MAX_EVENTS));
            }
          } else if (msg.type === 'telemetry_snapshot') {
            updateDerived(msg.robots || {});
            pendingFrameRef.current = msg as TelemetrySnapshotFrame;
            dirtyFrameRef.current = true;
          } else if (msg.type === 'fleet_event' && msg.event) {
            if (!pendingEventsRef.current) {
              pendingEventsRef.current = [];
            }
            pendingEventsRef.current.push(msg.event as FleetEvent);
          }
        } catch {
          // Ignore malformed frames
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        setSystem((prev) => ({
          ...prev,
          services: {
            hardware_gateway: false,
            swarm_brain: false,
            app_service: false,
          },
          udp_beacon_active: false,
        }));
        if (!closedByCleanup) {
          reconnectTimer = window.setTimeout(connect, 1500);
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();

    return () => {
      closedByCleanup = true;
      window.cancelAnimationFrame(rafId);
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
      ws?.close();
    };
  }, [wsUrl]);

  const clearEvents = () => setEvents([]);

  return { wsConnected, system, robots, metrics, events, clearEvents };
}
