import React, { useEffect } from 'react';
import { Canvas } from '@react-three/fiber';
import { Grid, OrbitControls } from '@react-three/drei';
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

  const bgHex = isDark ? '#060911' : '#eef3f9';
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
      transition={{ duration: 0.18 }}
      className="fixed inset-0 z-40 flex justify-end bg-slate-950/55 backdrop-blur-xs"
      onClick={onClose}
    >
      <motion.aside
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ type: 'spring', stiffness: 360, damping: 34 }}
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={`3D Digital Twin Inspector for ${robot.assigned_id}`}
        className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#090E17]"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200/80 px-5 py-4 dark:border-slate-800/80">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-50 text-sky-600 ring-1 ring-sky-200 dark:bg-sky-500/15 dark:text-sky-400 dark:ring-sky-500/30">
              <Box className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
                {robot.assigned_id} — 3D Digital Twin
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {robot.mac} · Seq #{robot.seq} · {robot.packet_rate_hz.toFixed(1)} Hz
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close 3D Inspector"
            className="cursor-pointer rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 3D Viewport */}
        <div className="relative h-72 w-full shrink-0 border-b border-slate-200/80 bg-[#eef3f9] dark:border-slate-800/80 dark:bg-[#060911]">
          <WebGLErrorBoundary>
            <Canvas
              shadows
              dpr={[1, 1.5]}
              camera={{ position: [1.35, 1.05, 1.45], fov: 42 }}
              gl={{ antialias: true, powerPreference: 'high-performance' }}
              fallback={
                <div className="flex h-full items-center justify-center p-4 text-xs text-slate-500">
                  WebGL unavailable on this device.
                </div>
              }
            >
              <color attach="background" args={[bgHex]} />
              <ambientLight intensity={isDark ? 0.7 : 0.95} />
              <directionalLight position={[4, 6, 4]} intensity={isDark ? 1.2 : 1.4} castShadow />
              <hemisphereLight
                args={[isDark ? '#38bdf8' : '#e0f2fe', isDark ? '#0f172a' : '#cbd5e1', 0.45]}
              />
              <Grid
                args={[6, 6]}
                cellSize={0.25}
                sectionSize={1}
                cellColor={isDark ? '#1e293b' : '#cbd5e1'}
                sectionColor={isDark ? '#334155' : '#94a3b8'}
                fadeDistance={6}
              />
              <RobotMesh3D
                robot={robot}
                position={[0, 0, 0]}
                selected
                isDark={isDark}
                scale={2.05}
                showLabel={false}
                showVectors
              />
              <OrbitControls
                makeDefault
                enableDamping
                dampingFactor={0.08}
                minDistance={0.9}
                maxDistance={4.0}
                maxPolarAngle={Math.PI / 2 - 0.05}
              />
            </Canvas>
          </WebGLErrorBoundary>

          {/* XYZ Vector Legend */}
          <div className="pointer-events-none absolute bottom-2.5 left-3 flex items-center gap-3 rounded-lg border border-slate-200/80 bg-white/85 px-2.5 py-1 text-[10px] font-semibold backdrop-blur-sm dark:border-slate-800 dark:bg-slate-950/80">
            <span className="text-rose-600 dark:text-rose-400">ax (X)</span>
            <span className="text-emerald-600 dark:text-emerald-400">ay (Z)</span>
            <span className="text-sky-600 dark:text-sky-400">az (Y)</span>
          </div>
        </div>

        {/* Live Kinematics & Attitude Breakdown */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs tabular-nums">
          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800/80 dark:bg-slate-900/50">
            <div className="mb-2.5 flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
              <Compass className="h-3.5 w-3.5 text-sky-500" />
              Attitude & IMU Vectors
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="rounded-lg border border-slate-200/80 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="text-[10px] text-slate-500">Pitch</div>
                <div className="mt-0.5 text-sm font-bold text-sky-700 dark:text-sky-300">
                  {pitchDeg.toFixed(1)}°
                </div>
              </div>
              <div className="rounded-lg border border-slate-200/80 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="text-[10px] text-slate-500">Roll</div>
                <div className="mt-0.5 text-sm font-bold text-sky-700 dark:text-sky-300">
                  {rollDeg.toFixed(1)}°
                </div>
              </div>
              <div className="rounded-lg border border-slate-200/80 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="text-[10px] text-slate-500">Yaw rate (gz)</div>
                <div className="mt-0.5 text-sm font-bold text-violet-700 dark:text-violet-300">
                  {gyro ? `${gyro.gz.toFixed(1)} °/s` : '—'}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800/80 dark:bg-slate-900/50">
            <div className="mb-2.5 flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
              <Gauge className="h-3.5 w-3.5 text-emerald-500" />
              Differential Drive Wheels
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-lg border border-slate-200/80 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="text-[10px] text-slate-500">Left Wheel</div>
                <div className="mt-0.5 text-sm font-bold text-emerald-700 dark:text-emerald-300">
                  {enc?.left_rpm != null ? `${enc.left_rpm.toFixed(1)} RPM` : '—'}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  {enc ? `${enc.left_ticks.toLocaleString()} ticks` : '—'}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200/80 bg-white p-2.5 dark:border-slate-800 dark:bg-slate-950/60">
                <div className="text-[10px] text-slate-500">Right Wheel</div>
                <div className="mt-0.5 text-sm font-bold text-emerald-700 dark:text-emerald-300">
                  {enc?.right_rpm != null ? `${enc.right_rpm.toFixed(1)} RPM` : '—'}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  {enc ? `${enc.right_ticks.toLocaleString()} ticks` : '—'}
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3.5 dark:border-slate-800/80 dark:bg-slate-900/50">
            <div className="mb-2 flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-200">
              <RadioTower className="h-3.5 w-3.5 text-amber-500" />
              Active UWB Peer Links
            </div>
            {robot.uwb_ranges.length === 0 ? (
              <p className="text-slate-500">No UWB peer ranges reported.</p>
            ) : (
              <div className="space-y-1.5">
                {robot.uwb_ranges.map((u) => (
                  <div
                    key={u.target_id}
                    className="flex items-center justify-between rounded-lg border border-slate-200/80 bg-white px-3 py-1.5 dark:border-slate-800 dark:bg-slate-950/60"
                  >
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      → {u.target_id}
                    </span>
                    <span className="font-semibold text-amber-700 dark:text-amber-300">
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
