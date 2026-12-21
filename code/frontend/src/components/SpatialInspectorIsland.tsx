import React from 'react';
import { motion } from 'motion/react';
import { Box, Compass, RadioTower } from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';
import type { RobotSnapshot } from '../types';
import { AttitudeGyro } from './AttitudeGyro';

interface SpatialInspectorIslandProps {
  robot: RobotSnapshot;
  theme: ThemeMode;
  onOpen3DTwin: (id: string) => void;
}

const STATUS_BADGE: Record<string, string> = {
  ONLINE: 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300',
  STALE: 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300',
  DISCONNECTED: 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300',
};

export const SpatialInspectorIsland: React.FC<SpatialInspectorIslandProps> = ({
  robot,
  theme,
  onOpen3DTwin,
}) => {
  const ax = robot.imu?.accel.ax ?? 0;
  const ay = robot.imu?.accel.ay ?? 0;
  const az = robot.imu?.accel.az ?? 9.81;
  const gz = robot.imu?.gyro.gz ?? 0;

  const pitchDeg = Math.atan2(ax, Math.sqrt(ay * ay + az * az)) * (180 / Math.PI);
  const rollDeg = Math.atan2(ay, az) * (180 / Math.PI);

  const leftRpm = robot.encoders?.left_rpm ?? 0;
  const rightRpm = robot.encoders?.right_rpm ?? 0;
  const maxAbsRpm = Math.max(60, Math.abs(leftRpm), Math.abs(rightRpm));
  const leftPct = Math.min(100, (Math.abs(leftRpm) / maxAbsRpm) * 100);
  const rightPct = Math.min(100, (Math.abs(rightRpm) / maxAbsRpm) * 100);

  // Lock peer row order alphabetically so rows never swap positions while robots move
  const sortedRanges = [...robot.uwb_ranges]
    .sort((a, b) => a.target_id.localeCompare(b.target_id))
    .slice(0, 4);

  return (
    <motion.aside
      initial={{ opacity: 0, x: 18 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 18 }}
      transition={{ type: 'spring', stiffness: 360, damping: 32 }}
      className="kg-shell pointer-events-auto hidden w-[290px] shrink-0 lg:block"
    >
      <div className="kg-core flex max-h-[calc(100dvh-190px)] flex-col overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-2 border-b border-[var(--kg-border)] px-3.5 py-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate font-mono text-[13px] font-bold text-[var(--kg-text)]">
                {robot.assigned_id}
              </span>
              <span
                className={`rounded-full border px-1.5 py-[1px] font-mono text-[9px] font-semibold ${
                  STATUS_BADGE[robot.status] ?? STATUS_BADGE.DISCONNECTED
                }`}
              >
                {robot.status}
              </span>
            </div>
            <div className="mt-0.5 truncate font-mono text-[10px] tabular-nums text-[var(--kg-muted)]">
              {robot.mac} · SEQ {robot.seq}
            </div>
          </div>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-3.5">
          {/* Attitude Gyro + IMU */}
          <div className="kg-well flex items-center gap-3 rounded-xl p-2.5">
            <AttitudeGyro
              pitchDeg={pitchDeg}
              rollDeg={rollDeg}
              yawRateDegS={gz}
              theme={theme}
            />
            <div className="min-w-0 flex-1 space-y-1 font-mono text-[10.5px] tabular-nums">
              <div className="flex items-center gap-1 text-[9.5px] font-semibold text-[var(--kg-muted)]">
                <Compass className="h-3 w-3 text-[var(--kg-sky)]" />
                <span>ATTITUDE / IMU</span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--kg-muted)]">Pitch</span>
                <span className="font-semibold text-[var(--kg-text)]">
                  {pitchDeg.toFixed(1)}°
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--kg-muted)]">Roll</span>
                <span className="font-semibold text-[var(--kg-text)]">
                  {rollDeg.toFixed(1)}°
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[var(--kg-muted)]">Yaw gz</span>
                <span className="font-semibold text-[var(--kg-indigo)]">
                  {gz.toFixed(1)}°/s
                </span>
              </div>
            </div>
          </div>

          {/* Differential Drive RPM */}
          <div className="kg-well space-y-2 rounded-xl p-2.5 font-mono tabular-nums">
            <div className="flex items-center justify-between text-[9.5px] font-semibold text-[var(--kg-muted)]">
              <span>DIFFERENTIAL DRIVE</span>
              <span className="text-[var(--kg-ok)]">
                {robot.packet_rate_hz.toFixed(1)} Hz
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <div className="text-[9.5px] text-[var(--kg-muted)]">LEFT</div>
                <div className="font-bold text-[var(--kg-text)]">
                  {robot.encoders?.left_rpm != null ? `${leftRpm.toFixed(0)} RPM` : '—'}
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--kg-glass-outer)]">
                    <div
                      className="h-full rounded-full bg-sky-400 transition-[width] duration-500 ease-out"
                      style={{ width: `${leftPct}%` }}
                    />
                </div>
              </div>
              <div>
                <div className="text-[9.5px] text-[var(--kg-muted)]">RIGHT</div>
                <div className="font-bold text-[var(--kg-text)]">
                  {robot.encoders?.right_rpm != null ? `${rightRpm.toFixed(0)} RPM` : '—'}
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--kg-glass-outer)]">
                    <div
                      className="h-full rounded-full bg-indigo-400 transition-[width] duration-500 ease-out"
                      style={{ width: `${rightPct}%` }}
                    />
                </div>
              </div>
            </div>
          </div>

          {/* BU-03 UWB Ranging */}
          <div className="kg-well space-y-1.5 rounded-xl p-2.5">
            <div className="flex items-center gap-1.5 font-mono text-[9.5px] font-semibold text-[var(--kg-muted)]">
              <RadioTower className="h-3 w-3 text-[var(--kg-sky)]" />
              <span>BU-03 UWB RANGES</span>
            </div>
            {sortedRanges.length === 0 ? (
              <div className="py-1 font-mono text-[10px] text-[var(--kg-muted)]">
                No active peer ranging links
              </div>
            ) : (
              sortedRanges.map((u) => {
                const barPct = Math.max(8, Math.min(100, (1 - u.distance_m / 6) * 100));
                return (
                  <div
                    key={u.target_id}
                    className="flex items-center gap-2 font-mono text-[10.5px] tabular-nums"
                  >
                    <span className="w-16 truncate text-[var(--kg-sub)]">
                      {u.target_id.replace('ROBOT_', 'R')}
                    </span>
                    <div className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--kg-glass-outer)]">
                      <div
                        className="h-full rounded-full bg-[var(--kg-sky)] transition-[width] duration-500 ease-out"
                        style={{ width: `${barPct}%` }}
                      />
                    </div>
                    <span className="w-12 text-right font-semibold text-[var(--kg-text)]">
                      {u.distance_m.toFixed(2)}m
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Footer CTA */}
        <div className="border-t border-[var(--kg-border)] p-2.5">
          <button
            onClick={() => onOpen3DTwin(robot.assigned_id)}
            className="kg-btn flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[var(--kg-sky-rim)] bg-[var(--kg-sky-soft)] py-2 text-[11.5px] font-semibold text-[var(--kg-sky)] hover:brightness-110"
          >
            <Box className="h-3.5 w-3.5" />
            Open 3D Twin Inspector
          </button>
        </div>
      </div>
    </motion.aside>
  );
};
