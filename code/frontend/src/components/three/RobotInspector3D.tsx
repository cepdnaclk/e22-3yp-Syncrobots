import React, { useEffect } from 'react';
import { Canvas } from '@react-three/fiber';
import { ContactShadows, Grid, OrbitControls } from '@react-three/drei';
import { motion } from 'motion/react';
import { Box, Compass, Gauge, RadioTower, X } from 'lucide-react';
import type { ThemeMode } from '../../hooks/useTheme';
import type { RobotSnapshot } from '../../types';
import { RobotMesh3D } from './RobotMesh3D';
import { WebGLErrorBoundary } from './WebGLErrorBoundary';

interface RobotInspector3DProps {
  robot: RobotSnapshot;
  theme: ThemeMode;
  onClose: () => void;
}

const AttitudeBar: React.FC<{ label: string; deg: number }> = ({ label, deg }) => {
  const pct = Math.max(-50, Math.min(50, (deg / 45) * 50));
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between font-mono text-[10.5px]">
        <span className="text-[var(--text-muted)]">{label}</span>
        <span className="font-semibold text-[var(--accent-primary)] tabular-nums">
          {deg >= 0 ? '+' : ''}
          {deg.toFixed(1)}°
        </span>
      </div>
      <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]">
        <div className="absolute left-1/2 top-0 h-full w-px bg-[var(--text-muted)]" />
        <div
          className="absolute top-0 h-full rounded-full bg-[var(--accent-primary)] transition-all duration-150"
          style={{
            left: pct >= 0 ? '50%' : `${50 + pct}%`,
            width: `${Math.max(2, Math.abs(pct))}%`,
          }}
        />
      </div>
    </div>
  );
};

export const RobotInspector3D: React.FC<RobotInspector3DProps> = ({
  robot,
  theme,
  onClose,
}) => {
  const isDark = theme === 'dark';

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const bgHex = isDark ? '#06080d' : '#eaedf2';
  const accel = robot.imu?.accel;
  const gyro = robot.imu?.gyro;
  const enc = robot.encoders;

  const gMag = accel ? Math.max(1, Math.hypot(accel.ax, accel.ay, accel.az)) : 9.81;
  const pitchDeg = accel ? (Math.atan2(accel.ax, gMag) * 180) / Math.PI : 0;
  const rollDeg = accel ? (Math.atan2(-accel.ay, gMag) * 180) / Math.PI : 0;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      className="fixed inset-0 z-40 flex justify-end bg-slate-950/55 backdrop-blur-xs"
      onClick={onClose}
    >
      <motion.aside
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ type: 'spring', stiffness: 380, damping: 36 }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={`3D Digital Twin Inspector for ${robot.assigned_id}`}
        className="flex h-full w-full max-w-md flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-shell)] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border-strong)] bg-[var(--accent-soft)] text-[var(--accent-primary)]">
              <Box className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-mono text-sm font-bold tracking-tight text-[var(--text-primary)]">
                {robot.assigned_id} · TWIN
              </h2>
              <p className="font-mono text-[10.5px] text-[var(--text-muted)] tabular-nums">
                {robot.mac} · SEQ {robot.seq} · {robot.packet_rate_hz.toFixed(1)} Hz
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close 3D Inspector"
            className="cursor-pointer rounded-md p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Studio 3D Viewport */}
        <div
          className="relative h-72 w-full shrink-0 border-b border-[var(--border-subtle)]"
          style={{ backgroundColor: bgHex }}
        >
          <WebGLErrorBoundary>
            <Canvas
              shadows
              dpr={[1, 1.5]}
              camera={{ position: [1.35, 1.0, 1.45], fov: 42 }}
              gl={{ antialias: true, powerPreference: 'high-performance' }}
              fallback={
                <div className="flex h-full items-center justify-center p-4 text-xs text-[var(--text-muted)]">
                  WebGL unavailable on this device.
                </div>
              }
            >
              <color attach="background" args={[bgHex]} />
              <ambientLight intensity={isDark ? 0.65 : 0.95} />
              <directionalLight position={[4, 6, 4]} intensity={isDark ? 1.2 : 1.4} castShadow />
              <hemisphereLight
                args={[isDark ? '#22d3ee' : '#e0f2fe', isDark ? '#0f172a' : '#cbd5e1', 0.45]}
              />
              <Grid
                args={[6, 6]}
                cellSize={0.25}
                sectionSize={1}
                cellColor={isDark ? '#182235' : '#cbd5e1'}
                sectionColor={isDark ? '#2a3952' : '#94a3b8'}
                fadeDistance={6}
              />
              <ContactShadows position={[0, 0.001, 0]} opacity={isDark ? 0.5 : 0.28} scale={4} blur={1.8} />
              <RobotMesh3D
                robot={robot}
                position={[0, 0, 0]}
                selected
                isDark={isDark}
                scale={2.0}
                labelMode="off"
                showVectors
              />
              <OrbitControls
                makeDefault
                enableDamping
                dampingFactor={0.08}
                minDistance={0.85}
                maxDistance={4.0}
                maxPolarAngle={Math.PI / 2 - 0.04}
              />
            </Canvas>
          </WebGLErrorBoundary>

          {/* XYZ Vector Legend */}
          <div className="pointer-events-none absolute bottom-2.5 left-3 flex items-center gap-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-shell)]/85 px-2.5 py-1 font-mono text-[10px] font-semibold backdrop-blur-sm tabular-nums">
            <span className="text-rose-500">X {accel?.ax.toFixed(2) ?? '0.00'}</span>
            <span className="text-emerald-500">Y {accel?.ay.toFixed(2) ?? '0.00'}</span>
            <span className="text-cyan-500">Z {accel?.az.toFixed(2) ?? '0.00'}</span>
          </div>
        </div>

        {/* Telemetry Readouts */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs tabular-nums">
          <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
            <div className="mb-3 flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
              <Compass className="h-3.5 w-3.5 text-[var(--accent-primary)]" />
              Attitude horizon
            </div>
            <div className="space-y-3">
              <AttitudeBar label="PITCH" deg={pitchDeg} />
              <AttitudeBar label="ROLL" deg={rollDeg} />
              <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-2 font-mono text-[11px]">
                <span className="text-[var(--text-muted)]">YAW RATE (gz)</span>
                <span className="font-semibold text-[var(--signal-gyro)]">
                  {gyro ? `${gyro.gz.toFixed(2)} °/s` : '—'}
                </span>
              </div>
            </div>
          </div>

          <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
            <div className="mb-2.5 flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
              <Gauge className="h-3.5 w-3.5 text-[var(--status-online)]" />
              Differential drive encoders
            </div>
            <div className="grid grid-cols-2 gap-2.5 font-mono">
              <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5">
                <div className="text-[9.5px] text-[var(--text-muted)]">LEFT WHEEL</div>
                <div className="mt-1 text-sm font-bold text-[var(--status-online)]">
                  {enc?.left_rpm != null ? `${enc.left_rpm.toFixed(1)} RPM` : '—'}
                </div>
                <div className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                  {enc ? `${enc.left_ticks.toLocaleString()} ticks` : '—'}
                </div>
              </div>
              <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-2.5">
                <div className="text-[9.5px] text-[var(--text-muted)]">RIGHT WHEEL</div>
                <div className="mt-1 text-sm font-bold text-[var(--status-online)]">
                  {enc?.right_rpm != null ? `${enc.right_rpm.toFixed(1)} RPM` : '—'}
                </div>
                <div className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                  {enc ? `${enc.right_ticks.toLocaleString()} ticks` : '—'}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
            <div className="mb-2 flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
              <RadioTower className="h-3.5 w-3.5 text-[var(--status-stale)]" />
              Active UWB peer links (BU-03)
            </div>
            {robot.uwb_ranges.length === 0 ? (
              <p className="font-mono text-[11px] text-[var(--text-muted)]">No peer ranges reported.</p>
            ) : (
              <div className="space-y-1.5 font-mono">
                {robot.uwb_ranges.map((u) => (
                  <div
                    key={u.target_id}
                    className="flex items-center justify-between rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1.5"
                  >
                    <span className="text-[var(--text-secondary)]">→ {u.target_id}</span>
                    <span className="font-semibold text-[var(--status-stale)]">
                      {u.distance_m.toFixed(3)} m
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </motion.aside>
    </motion.div>
  );
};

export default RobotInspector3D;
