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
  last_seen_monotonic_s: number;
  last_seen_wall_ts: number;
  last_seen_age_ms: number;
  packet_rate_hz: number;
  seq: number;
  imu: ImuReading | null;
  encoders: EncoderReading | null;
  uwb_ranges: UwbRangeReading[];
}

export interface SystemStatus {
  services: {
    hardware_gateway: boolean;
    swarm_brain: boolean;
    app_service: boolean;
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
