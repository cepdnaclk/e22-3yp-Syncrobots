import React from 'react';
import { Box, Compass, Gauge, RadioTower, Signal } from 'lucide-react';
import type { RobotDerivedMetrics, RobotSnapshot } from '../types';
import { Sparkline } from './Sparkline';

interface RobotCardProps {
  robot: RobotSnapshot;
  derived?: RobotDerivedMetrics;
  onInspect3D?: (robotId: string) => void;
}

const STATUS_STYLES = {
  ONLINE: {
    card: 'border-slate-800/90 hover:border-sky-500/40',
    accent: 'from-emerald-500/60 via-sky-500/40 to-transparent',
    pill: 'bg-emerald-500/12 text-emerald-300 ring-emerald-500/30',
    dot: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]',
    label: 'Online',
  },
  STALE: {
    card: 'border-amber-500/40 hover:border-amber-400/60',
    accent: 'from-amber-500/70 via-amber-400/30 to-transparent',
    pill: 'bg-amber-500/12 text-amber-300 ring-amber-500/30',
    dot: 'bg-amber-400 animate-pulse',
    label: 'Stale',
  },
  DISCONNECTED: {
    card: 'border-rose-500/30 opacity-80',
    accent: 'from-rose-500/60 via-rose-500/20 to-transparent',
    pill: 'bg-rose-500/12 text-rose-300 ring-rose-500/30',
    dot: 'bg-rose-400',
    label: 'Offline',
  },
} as const;

const fmt = (n: number | undefined | null, digits = 2): string => {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  return n.toFixed(digits);
};

export const RobotCard: React.FC<RobotCardProps> = ({ robot, derived, onInspect3D }) => {
  const style = STATUS_STYLES[robot.status] ?? STATUS_STYLES.DISCONNECTED;
  const accel = robot.imu?.accel;
  const gyro = robot.imu?.gyro;
  const enc = robot.encoders;

  return (
    <article
      className={`relative flex flex-col gap-3.5 overflow-hidden rounded-2xl border bg-[#0C121E]/95 p-4 shadow-md transition-colors duration-200 ${style.card}`}
    >
      {/* Subtle top status hairline */}
      <div
        className={`pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r ${style.accent}`}
      />

      {/* Identity & Link Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-base font-bold tracking-tight text-slate-50">
              {robot.assigned_id}
            </h3>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ring-1 ${style.pill}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
              {style.label}
            </span>
            {onInspect3D && (
              <button
                onClick={() => onInspect3D(robot.assigned_id)}
                title={`Inspect ${robot.assigned_id} in 3D`}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full bg-sky-500/12 px-2 py-0.5 text-[10px] font-semibold text-sky-300 ring-1 ring-sky-500/30 transition-colors hover:bg-sky-500/25"
              >
                <Box className="h-2.5 w-2.5" />
                3D Twin
              </button>
            )}
          </div>
          <div className="mt-1 flex items-center gap-2 text-xs font-normal text-slate-400 tabular-nums">
            <span>{robot.mac}</span>
            <span className="text-slate-600">·</span>
            <span>Seq #{robot.seq}</span>
          </div>
        </div>

        <div className="flex items-center gap-3 rounded-xl border border-slate-800/80 bg-slate-950/60 px-3 py-1.5 text-right tabular-nums">
          <div>
            <div className="flex items-center justify-end gap-1 text-[10px] font-medium text-slate-500">
              <Signal className="h-3 w-3 text-sky-400" />
              Rate
            </div>
            <div className="text-xs font-semibold text-slate-100">
              {robot.packet_rate_hz.toFixed(1)}{' '}
              <span className="font-normal text-slate-400">Hz</span>
            </div>
          </div>
          <div className="h-6 w-px bg-slate-800" />
          <div>
            <div className="text-[10px] font-medium text-slate-500">Link age</div>
            <div
              className={`text-xs font-semibold ${
                robot.last_seen_age_ms > 500 ? 'text-amber-300' : 'text-emerald-300'
              }`}
            >
              {Math.round(robot.last_seen_age_ms)}{' '}
              <span className="font-normal text-slate-400">ms</span>
            </div>
          </div>
        </div>
      </div>

      {/* MPU6050 IMU Panel */}
      <section className="rounded-xl border border-slate-800/70 bg-slate-950/50 p-3">
        <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold tracking-tight text-slate-200">
            <Compass className="h-3.5 w-3.5 text-sky-400" />
            MPU6050 6-DoF IMU
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1.5" title="Acceleration magnitude |a|">
              <span className="text-[11px] font-medium text-sky-400">|a|</span>
              <Sparkline values={derived?.accelMagHistory ?? []} stroke="#38bdf8" width={76} height={24} />
            </div>
            <div className="flex items-center gap-1.5" title="Yaw angular rate gz">
              <span className="text-[11px] font-medium text-violet-400">gz</span>
              <Sparkline values={derived?.gyroZHistory ?? []} stroke="#a78bfa" width={76} height={24} />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          {/* Accelerometer */}
          <div className="rounded-lg border border-slate-800/70 bg-slate-900/50 p-2.5">
            <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-slate-400">
              <span>Acceleration</span>
              <span className="text-slate-500">m/s²</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5 tabular-nums">
              <div>
                <div className="text-[10px] text-slate-500">ax</div>
                <div className="text-xs font-semibold text-sky-200">{fmt(accel?.ax, 2)}</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">ay</div>
                <div className="text-xs font-semibold text-sky-200">{fmt(accel?.ay, 2)}</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">az</div>
                <div className="text-xs font-semibold text-sky-200">{fmt(accel?.az, 2)}</div>
              </div>
            </div>
          </div>

          {/* Gyroscope */}
          <div className="rounded-lg border border-slate-800/70 bg-slate-900/50 p-2.5">
            <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-slate-400">
              <span>Gyroscope</span>
              <span className="text-slate-500">°/s</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5 tabular-nums">
              <div>
                <div className="text-[10px] text-slate-500">gx</div>
                <div className="text-xs font-semibold text-violet-200">{fmt(gyro?.gx, 1)}</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">gy</div>
                <div className="text-xs font-semibold text-violet-200">{fmt(gyro?.gy, 1)}</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">gz</div>
                <div className="text-xs font-semibold text-violet-200">{fmt(gyro?.gz, 1)}</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Wheel Encoders Panel */}
      <section className="rounded-xl border border-slate-800/70 bg-slate-950/50 p-3">
        <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold tracking-tight text-slate-200">
          <Gauge className="h-3.5 w-3.5 text-emerald-400" />
          Wheel Encoders
        </div>
        <div className="grid grid-cols-2 gap-2.5 tabular-nums">
          <div className="rounded-lg border border-slate-800/70 bg-slate-900/50 p-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-slate-400">Left wheel</span>
              <span className="font-semibold text-emerald-300">
                {enc?.left_rpm != null ? `${enc.left_rpm.toFixed(1)} RPM` : `Δ${derived?.leftDeltaTicks ?? 0}`}
              </span>
            </div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-sm font-bold text-slate-100">
                {enc ? enc.left_ticks.toLocaleString() : '—'}
              </span>
              <span className="text-[11px] text-slate-500">
                Δ{derived?.leftDeltaTicks ?? 0} ticks
              </span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-800/70 bg-slate-900/50 p-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-slate-400">Right wheel</span>
              <span className="font-semibold text-emerald-300">
                {enc?.right_rpm != null ? `${enc.right_rpm.toFixed(1)} RPM` : `Δ${derived?.rightDeltaTicks ?? 0}`}
              </span>
            </div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-sm font-bold text-slate-100">
                {enc ? enc.right_ticks.toLocaleString() : '—'}
              </span>
              <span className="text-[11px] text-slate-500">
                Δ{derived?.rightDeltaTicks ?? 0} ticks
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* AiThinker BU-03 UWB Peer Ranging Panel */}
      <section className="rounded-xl border border-slate-800/70 bg-slate-950/50 p-3">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold tracking-tight text-slate-200">
            <RadioTower className="h-3.5 w-3.5 text-amber-400" />
            UWB Peer Ranging
          </div>
          <span className="text-[11px] font-normal text-slate-500">0–5.0 m scale</span>
        </div>

        {robot.uwb_ranges.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-800 py-2.5 text-center text-xs font-normal text-slate-500">
            Awaiting peer ranging measurements...
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {robot.uwb_ranges.map((r) => {
              const pct = Math.min(100, Math.max(4, (r.distance_m / 5.0) * 100));
              return (
                <div key={r.target_id} className="space-y-1 text-xs tabular-nums">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-300">
                      <span className="text-amber-400">→</span> {r.target_id}
                    </span>
                    <span className="font-semibold text-amber-200">
                      {r.distance_m.toFixed(2)} m
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800/90">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-sky-400 to-amber-400 transition-all duration-150"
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
