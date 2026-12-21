import React from 'react';
import { Box, Compass, Gauge, RadioTower } from 'lucide-react';
import type { RobotDerivedMetrics, RobotSnapshot } from '../types';
import { Sparkline } from './Sparkline';

interface RobotCardProps {
  robot: RobotSnapshot;
  derived?: RobotDerivedMetrics;
  onInspect3D?: (robotId: string) => void;
}

const STATUS_META = {
  ONLINE: {
    color: 'var(--status-online)',
    label: 'ONLINE',
    topBar: 'bg-emerald-500',
  },
  STALE: {
    color: 'var(--status-stale)',
    label: 'STALE',
    topBar: 'bg-amber-500',
  },
  DISCONNECTED: {
    color: 'var(--status-offline)',
    label: 'OFFLINE',
    topBar: 'bg-rose-500',
  },
} as const;

const fmt = (n: number | undefined | null, digits = 2): string => {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  return n.toFixed(digits);
};

function getMotionLabel(robot: RobotSnapshot): string {
  if (robot.status !== 'ONLINE' || !robot.encoders) return 'IDLE';
  const l = robot.encoders.left_rpm ?? 0;
  const r = robot.encoders.right_rpm ?? 0;
  if ((Math.abs(l) + Math.abs(r)) / 2 < 2) return 'HOLD';
  const diff = l - r;
  if (Math.abs(diff) > 4) return diff > 0 ? 'TURN R' : 'TURN L';
  return 'DRIVE';
}

export const RobotCard: React.FC<RobotCardProps> = ({ robot, derived, onInspect3D }) => {
  const st = STATUS_META[robot.status] ?? STATUS_META.DISCONNECTED;
  const accel = robot.imu?.accel;
  const gyro = robot.imu?.gyro;
  const enc = robot.encoders;
  const motion = getMotionLabel(robot);

  const lRpm = enc?.left_rpm ?? 0;
  const rRpm = enc?.right_rpm ?? 0;
  const maxRpm = Math.max(60, Math.abs(lRpm), Math.abs(rRpm));
  const diffPct = Math.max(-50, Math.min(50, ((lRpm - rRpm) / maxRpm) * 50));

  return (
    <article
      className={`relative flex flex-col gap-3 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-shell)] p-4 transition-colors duration-150 hover:border-[var(--border-strong)] ${
        robot.status === 'DISCONNECTED' ? 'opacity-75' : ''
      }`}
    >
      {/* Crisp 2px top status indicator */}
      <div className={`pointer-events-none absolute inset-x-0 top-0 h-[2px] ${st.topBar}`} />

      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-mono text-sm font-bold tracking-tight text-[var(--text-primary)]">
              {robot.assigned_id}
            </h3>
            <span
              className="inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold tracking-wider"
              style={{ color: st.color }}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${robot.status === 'STALE' ? 'animate-pulse' : ''}`}
                style={{ backgroundColor: st.color }}
              />
              {st.label}
            </span>
            <span className="rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[9.5px] font-medium text-[var(--text-secondary)]">
              {motion}
            </span>
          </div>
          <div className="mt-1 font-mono text-[10.5px] text-[var(--text-muted)] tabular-nums">
            {robot.mac} · SEQ {robot.seq}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <div className="text-right font-mono text-[11px] tabular-nums">
            <div className="font-semibold text-[var(--text-primary)]">
              {robot.packet_rate_hz.toFixed(1)} <span className="text-[10px] text-[var(--text-muted)]">Hz</span>
            </div>
            <div
              className="text-[10px]"
              style={{
                color: robot.last_seen_age_ms > 500 ? 'var(--status-stale)' : 'var(--status-online)',
              }}
            >
              {Math.round(robot.last_seen_age_ms)} ms
            </div>
          </div>
          {onInspect3D && (
            <button
              onClick={() => onInspect3D(robot.assigned_id)}
              title={`Open 3D Digital Twin for ${robot.assigned_id}`}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 font-mono text-[10px] font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-primary)] hover:text-[var(--accent-primary)]"
            >
              <Box className="h-3 w-3" />
              3D
            </button>
          )}
        </div>
      </div>

      {/* IMU Section */}
      <section className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-primary)]">
            <Compass className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
            MPU6050 IMU
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1" title="Acceleration magnitude |a|">
              <span className="font-mono text-[9.5px] text-[var(--accent-primary)]">|a|</span>
              <Sparkline values={derived?.accelMagHistory ?? []} stroke="#0ea5e9" width={68} height={22} />
            </div>
            <div className="flex items-center gap-1" title="Yaw angular rate gz">
              <span className="font-mono text-[9.5px] text-[var(--signal-gyro)]">gz</span>
              <Sparkline values={derived?.gyroZHistory ?? []} stroke="#8b5cf6" width={68} height={22} />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 font-mono text-[11px] tabular-nums">
          <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1.5">
            <div className="mb-1 flex items-center justify-between text-[9.5px] text-[var(--text-muted)]">
              <span>ACCEL</span>
              <span>m/s²</span>
            </div>
            <div className="grid grid-cols-3 gap-1">
              <div><span className="text-[9px] text-[var(--text-muted)]">X </span><span className="font-semibold text-[var(--text-primary)]">{fmt(accel?.ax, 2)}</span></div>
              <div><span className="text-[9px] text-[var(--text-muted)]">Y </span><span className="font-semibold text-[var(--text-primary)]">{fmt(accel?.ay, 2)}</span></div>
              <div><span className="text-[9px] text-[var(--text-muted)]">Z </span><span className="font-semibold text-[var(--text-primary)]">{fmt(accel?.az, 2)}</span></div>
            </div>
          </div>
          <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1.5">
            <div className="mb-1 flex items-center justify-between text-[9.5px] text-[var(--text-muted)]">
              <span>GYRO</span>
              <span>°/s</span>
            </div>
            <div className="grid grid-cols-3 gap-1">
              <div><span className="text-[9px] text-[var(--text-muted)]">X </span><span className="font-semibold text-[var(--signal-gyro)]">{fmt(gyro?.gx, 1)}</span></div>
              <div><span className="text-[9px] text-[var(--text-muted)]">Y </span><span className="font-semibold text-[var(--signal-gyro)]">{fmt(gyro?.gy, 1)}</span></div>
              <div><span className="text-[9px] text-[var(--text-muted)]">Z </span><span className="font-semibold text-[var(--signal-gyro)]">{fmt(gyro?.gz, 1)}</span></div>
            </div>
          </div>
        </div>
      </section>

      {/* Wheel Encoders + Differential Balance Bar */}
      <section className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-primary)]">
            <Gauge className="h-3.5 w-3.5 text-[var(--status-online)]" />
            Wheel encoders
          </div>
          <span className="font-mono text-[9.5px] text-[var(--text-muted)] tabular-nums">
            ΔL {derived?.leftDeltaTicks ?? 0} · ΔR {derived?.rightDeltaTicks ?? 0}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
          <div className="flex items-baseline justify-between rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5">
            <span className="text-[10px] text-[var(--text-muted)]">L</span>
            <span className="font-semibold text-[var(--status-online)]">
              {enc?.left_rpm != null ? `${enc.left_rpm.toFixed(1)} RPM` : `${enc?.left_ticks ?? '—'}`}
            </span>
          </div>
          <div className="flex items-baseline justify-between rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5">
            <span className="text-[10px] text-[var(--text-muted)]">R</span>
            <span className="font-semibold text-[var(--status-online)]">
              {enc?.right_rpm != null ? `${enc.right_rpm.toFixed(1)} RPM` : `${enc?.right_ticks ?? '—'}`}
            </span>
          </div>
        </div>

        {/* Center-zero differential balance indicator */}
        <div className="relative mt-2 h-1 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]">
          <div className="absolute left-1/2 top-0 h-full w-px bg-[var(--text-muted)]" />
          <div
            className="absolute top-0 h-full rounded-full bg-[var(--status-online)] transition-all duration-150"
            style={{
              left: diffPct >= 0 ? '50%' : `${50 + diffPct}%`,
              width: `${Math.max(2, Math.abs(diffPct))}%`,
            }}
          />
        </div>
      </section>

      {/* AiThinker BU-03 UWB Ranging */}
      <section className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
        <div className="mb-1.5 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[var(--text-primary)]">
            <RadioTower className="h-3.5 w-3.5 text-[var(--status-stale)]" />
            UWB ranging (BU-03)
          </div>
          <span className="font-mono text-[9.5px] text-[var(--text-muted)]">0–5.0 m</span>
        </div>

        {robot.uwb_ranges.length === 0 ? (
          <div className="rounded border border-dashed border-[var(--border-subtle)] py-2 text-center font-mono text-[10px] text-[var(--text-muted)]">
            No peer ranges reported
          </div>
        ) : (
          <div className="space-y-1.5">
            {robot.uwb_ranges.map((r) => {
              const pct = Math.min(100, Math.max(4, (r.distance_m / 5.0) * 100));
              return (
                <div key={r.target_id} className="space-y-1 font-mono text-[11px] tabular-nums">
                  <div className="flex items-center justify-between">
                    <span className="text-[var(--text-secondary)]">→ {r.target_id}</span>
                    <span className="font-semibold text-[var(--text-primary)]">
                      {r.distance_m.toFixed(2)} m
                    </span>
                  </div>
                  <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]">
                    <div
                      className="h-full rounded-full bg-[var(--accent-primary)] transition-[width] duration-150"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </article>
  );
};
