export type RobotStatus = 'ONLINE' | 'STALE' | 'DISCONNECTED';

export type FleetEventType =
  | 'REGISTERED'
  | 'RECONNECTED'
  | 'ONLINE'
  | 'STALE'
  | 'DISCONNECTED';

export interface AccelReading {
  ax: number;
  ay: number;
  az: number;
}

export interface GyroReading {
  gx: number;
  gy: number;
  gz: number;
}

export interface ImuReading {
  accel: AccelReading;
  gyro: GyroReading;
}

export interface EncoderReading {
  left_ticks: number;
  right_ticks: number;
  left_rpm?: number | null;
  right_rpm?: number | null;
}

export interface UwbRangeReading {
  target_id: string;
  distance_m: number;
}

export interface RobotSnapshot {
  assigned_id: string;
  mac: string;
  status: RobotStatus;
  last_seen_monotonic_s?: number;
  last_seen_wall_ts: number;
  last_seen_age_ms: number;
  packet_rate_hz: number;
  seq: number;
  imu: ImuReading | null;
  encoders: EncoderReading | null;
  uwb_ranges: UwbRangeReading[];
  is_replay?: boolean;
}

export interface ObservabilityStats {
  ipc: string;
  mode: 'LIVE' | 'REPLAY';
  replay_session_id: string;
  replay_session_name?: string;
  replay_progress_pct: number;
  replay_paused?: boolean;
  replay_speed?: number;
  replay_offset_ms?: number;
  replay_duration_ms?: number;
  p50_ms: number;
  p95_ms: number;
  p99_ms: number;
  throughput_pkt_s: number;
  dropped_seq_total: number;
  recording_active: boolean;
  recording_session_id: string | null;
  recording_session_name: string;
  clickhouse_connected: boolean;
  nats_connected: boolean;
}

export interface SystemStatus {
  services: {
    hardware_gateway: boolean;
    swarm_brain: boolean;
    app_service: boolean;
    nats?: boolean;
    clickhouse?: boolean;
  };
  host_ip: string;
  ws_port: number;
  udp_beacon_port: number;
  udp_beacon_active: boolean;
  counts: {
    total: number;
    online: number;
    stale: number;
    disconnected: number;
  };
  observability: ObservabilityStats;
  uptime_s: number;
}

export interface FleetEvent {
  pc_monotonic_s: number;
  pc_wall_ts: number;
  event_type: FleetEventType;
  assigned_id: string;
  mac: string;
  status: RobotStatus;
  message: string;
  last_seen_age_ms?: number | null;
}

export interface TelemetrySnapshotFrame {
  type: 'telemetry_snapshot';
  pc_wall_ts: number;
  system: SystemStatus;
  robots: Record<string, RobotSnapshot>;
}

export interface RobotDerivedMetrics {
  accelMagHistory: number[];
  gyroZHistory: number[];
  leftDeltaTicks: number;
  rightDeltaTicks: number;
}

export interface SessionItem {
  session_id: string;
  name: string;
  started_at: string | null;
  ended_at: string | null;
  status: string;
  notes: string;
  row_count: number;
  robot_count: number;
}

export interface PerRobotAnalytics {
  assigned_id: string;
  packet_count: number;
  duration_s: number;
  avg_packet_rate_hz: number;
  dropped_seq_count: number;
  latency_p50_ms: number;
  latency_p95_ms: number;
  latency_p99_ms: number;
  avg_gw_to_brain_ms: number;
  avg_brain_to_app_ms: number;
  imu_noise: {
    ax_std: number;
    ay_std: number;
    az_std: number;
    gz_std: number;
  };
  uwb_stats: {
    min_m: number;
    avg_m: number;
    max_m: number;
  };
}

export interface SessionAnalytics {
  session: {
    session_id: string;
    name: string;
    started_at: string | null;
    ended_at: string | null;
    status: string;
    notes: string;
  };
  summary: {
    total_packets: number;
    total_dropped_seq: number;
    robot_count: number;
    p50_ms: number;
    p95_ms: number;
    p99_ms: number;
    accel_ax_std: number;
    gyro_gz_std: number;
    avg_uwb_distance_m: number;
  };
  per_robot: PerRobotAnalytics[];
  timeseries_1s: {
    bucket_sec: string | null;
    packet_count: number;
    avg_e2e_latency_ms: number;
    p95_e2e_latency_ms: number;
  }[];
}

export interface CompareAnalyticsResponse {
  session_a: SessionAnalytics;
  session_b: SessionAnalytics;
  deltas: {
    p50_ms: number;
    p95_ms: number;
    p99_ms: number;
    total_dropped_seq: number;
    accel_ax_std: number;
    gyro_gz_std: number;
    avg_uwb_distance_m: number;
  };
}
