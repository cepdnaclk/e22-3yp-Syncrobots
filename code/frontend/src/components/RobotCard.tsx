import React from 'react';
import { Compass, Gauge, RadioTower, Signal } from 'lucide-react';
import type { RobotDerivedMetrics, RobotSnapshot } from '../types';
import { Sparkline } from './Sparkline';

interface RobotCardProps {
  robot: RobotSnapshot;
  derived?: RobotDerivedMetrics;
}

const STATUS_STYLES = {
  ONLINE: {
    border: 'border-slate-800 hover:border-cyan-500/40',
    pill: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    dot: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]',
  },
  STALE: {
    border: 'border-amber-500/50',
    pill: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    dot: 'bg-amber-400 animate-pulse',
  },
  DISCONNECTED: {
    border: 'border-rose-500/40 opacity-75',
    pill: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
    dot: 'bg-rose-400',
  },
} as const;

const fmt = (n: number | undefined | null, digits = 2): string => {
  if (n === undefined || n === null || Number.isNaN(n)) return '—';
  return n >= 0 ? ` ${n.toFixed(digits)}` : n.toFixed(digits);
};

export const RobotCard: React.FC<RobotCardProps> = ({ robot, derived }) => {
  const style = STATUS_STYLES[robot.status] ?? STATUS_STYLES.DISCONNECTED;
  const accel = robot.imu?.accel;
  const gyro = robot.imu?.gyro;
  const enc = robot.encoders;

  return (
    <article
      className={`flex flex-col gap-3 rounded-xl border bg-slate-900/90 p-4 shadow-lg transition-colors ${style.border}`}
    >
      {/* Identity & Link Header */}
      <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-2">
            <span className="rounded-md border border-cyan-500/40 bg-cyan-500/10 px-2 py-0.5 font-mono text-sm font-bold tracking-wide text-cyan-300">
              {robot.assigned_id}
            </span>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${style.pill}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
              {robot.status}
            </span>
          </div>
          <div className="font-mono text-[11px] text-slate-400">
            MAC <span className="text-slate-300">{robot.mac}</span> · SEQ{' '}
            <span className="text-slate-300 tabular-nums">#{robot.seq}</span>
          </div>
        </div>

        <div className="flex items-center gap-3 text-right font-mono text-xs">
          <div>
            <div className="flex items-center justify-end gap-1 text-[10px] uppercase tracking-wider text-slate-500">
              <Signal className="h-3 w-3 text-cyan-400" />
              Rate
            </div>
            <div className="font-semibold text-slate-100 tabular-nums">
              {robot.packet_rate_hz.toFixed(1)} <span className="text-slate-400">Hz</span>
            </div>
          </div>
          <div className="h-7 w-px bg-slate-800" />
          <div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">Age</div>
            <div
              className={`font-semibold tabular-nums ${
                robot.last_seen_age_ms > 500
                  ? 'text-amber-300'
                  : 'text-emerald-300'
              }`}
            >
              {Math.round(robot.last_seen_age_ms)}{' '}
              <span className="text-slate-400">ms</span>
            </div>
          </div>
        </div>
      </div>

      {/* MPU6050 IMU Panel */}
      <section className="rounded-lg border border-slate-800/90 bg-slate-950/70 p-3">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <Compass className="h-3.5 w-3.5 text-cyan-400" />
            MPU6050 6-DoF IMU
          </div>
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-[10px] text-cyan-400">|a|</span>
              <Sparkline values={derived?.accelMagHistory ?? []} stroke="#22d3ee" />
            </div>
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-[10px] text-violet-400">gz</span>
              <Sparkline values={derived?.gyroZHistory ?? []} stroke="#a78bfa" />
            </div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 font-mono text-xs">
          {/* Accelerometer */}
          <div className="rounded-md border border-slate-800/80 bg-slate-900/60 p-2">
            <div className="mb-1 text-[10px] uppercase text-slate-500">
              Accel <span className="text-slate-600">(m/s²)</span>
            </div>
            <div className="grid grid-cols-3 gap-1 tabular-nums">
              <div>
                <span className="text-[10px] text-slate-500">ax</span>
                <div className="text-cyan-200">{fmt(accel?.ax, 2)}</div>
              </div>
              <div>
                <span className="text-[10px] text-slate-500">ay</span>
                <div className="text-cyan-200">{fmt(accel?.ay, 2)}</div>
              </div>
              <div>
                <span className="text-[10px] text-slate-500">az</span>
                <div className="text-cyan-200">{fmt(accel?.az, 2)}</div>
              </div>
            </div>
          </div>

          {/* Gyroscope */}
          <div className="rounded-md border border-slate-800/80 bg-slate-900/60 p-2">
            <div className="mb-1 text-[10px] uppercase text-slate-500">
              Gyro <span className="text-slate-600">(°/s)</span>
            </div>
            <div className="grid grid-cols-3 gap-1 tabular-nums">
              <div>
                <span className="text-[10px] text-slate-500">gx</span>
                <div className="text-violet-200">{fmt(gyro?.gx, 1)}</div>
              </div>
              <div>
                <span className="text-[10px] text-slate-500">gy</span>
                <div className="text-violet-200">{fmt(gyro?.gy, 1)}</div>
              </div>
              <div>
                <span className="text-[10px] text-slate-500">gz</span>
                <div className="text-violet-200">{fmt(gyro?.gz, 1)}</div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Wheel Encoders Panel */}
      <section className="rounded-lg border border-slate-800/90 bg-slate-950/70 p-3">
        <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          <Gauge className="h-3.5 w-3.5 text-emerald-400" />
          Wheel Encoders
        </div>
        <div className="grid grid-cols-2 gap-2.5 font-mono text-xs">
          <div className="rounded-md border border-slate-800/80 bg-slate-900/60 p-2">
            <div className="flex items-center justify-between text-[10px] uppercase text-slate-500">
              <span>Left Wheel</span>
              <span className="text-emerald-400 tabular-nums">
                {enc?.left_rpm != null ? `${enc.left_rpm.toFixed(1)} RPM` : `Δ${derived?.leftDeltaTicks ?? 0}`}
              </span>
            </div>
            <div className="mt-0.5 flex items-baseline justify-between">
              <span className="text-sm font-semibold text-slate-100 tabular-nums">
                {enc ? enc.left_ticks.toLocaleString() : '—'}
              </span>
              <span className="text-[10px] text-slate-500 tabular-nums">
                ticks (Δ{derived?.leftDeltaTicks ?? 0})
              </span>
            </div>
          </div>

          <div className="rounded-md border border-slate-800/80 bg-slate-900/60 p-2">
            <div className="flex items-center justify-between text-[10px] uppercase text-slate-500">
              <span>Right Wheel</span>
              <span className="text-emerald-400 tabular-nums">
                {enc?.right_rpm != null ? `${enc.right_rpm.toFixed(1)} RPM` : `Δ${derived?.rightDeltaTicks ?? 0}`}
              </span>
            </div>
            <div className="mt-0.5 flex items-baseline justify-between">
              <span className="text-sm font-semibold text-slate-100 tabular-nums">
                {enc ? enc.right_ticks.toLocaleString() : '—'}
              </span>
              <span className="text-[10px] text-slate-500 tabular-nums">
                ticks (Δ{derived?.rightDeltaTicks ?? 0})
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* DW3000 (BU03) UWB Peer Ranging Panel */}
      <section className="rounded-lg border border-slate-800/90 bg-slate-950/70 p-3">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <RadioTower className="h-3.5 w-3.5 text-amber-400" />
            DW3000 (BU03) UWB Peer Ranging
          </div>
          <span className="font-mono text-[10px] text-slate-500">scale 0–5.0 m</span>
        </div>

        {robot.uwb_ranges.length === 0 ? (
          <div className="rounded-md border border-dashed border-slate-800 py-2 text-center font-mono text-[11px] text-slate-500">
            Awaiting peer ranging measurements...
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {robot.uwb_ranges.map((r) => {
              const pct = Math.min(100, Math.max(3, (r.distance_m / 5.0) * 100));
              return (
                <div key={r.target_id} className="space-y-1 font-mono text-xs">
                  <div className="flex items-center justify-between">
                    <span className="text-slate-300">
                      <span className="text-amber-400">→</span> {r.target_id}
                    </span>
                    <span className="font-semibold text-amber-200 tabular-nums">
                      {r.distance_m.toFixed(2)} m
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-amber-400 transition-all duration-100"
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
