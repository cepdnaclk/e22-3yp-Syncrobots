import React, { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html, Line } from '@react-three/drei';
import * as THREE from 'three';
import type { RobotSnapshot } from '../../types';

interface RobotMesh3DProps {
  robot: RobotSnapshot;
  position: [number, number, number];
  selected?: boolean;
  isDark?: boolean;
  scale?: number;
  showLabel?: boolean;
  showVectors?: boolean;
  onSelect?: (id: string) => void;
}

const STATUS_HEX: Record<string, string> = {
  ONLINE: '#10b981',
  STALE: '#f59e0b',
  DISCONNECTED: '#f43f5e',
};

const STANDOFF_POSITIONS: [number, number][] = [
  [0.12, 0.12],
  [-0.12, 0.12],
  [0.12, -0.12],
  [-0.12, -0.12],
];

/**
 * Procedural 3D digital twin of the Syncrobots 2-wheel double-deck ESP32 + DW3000 robot.
 * Animates wheel RPMs, IMU pitch/roll tilt, and yaw rate inside useFrame with zero React re-renders.
 */
export const RobotMesh3D: React.FC<RobotMesh3DProps> = ({
  robot,
  position,
  selected = false,
  isDark = true,
  scale = 1,
  showLabel = true,
  showVectors = false,
  onSelect,
}) => {
  const rootRef = useRef<THREE.Group>(null);
  const bodyRef = useRef<THREE.Group>(null);
  const leftWheelRef = useRef<THREE.Group>(null);
  const rightWheelRef = useRef<THREE.Group>(null);
  const haloRef = useRef<THREE.Mesh>(null);
  const yawAccRef = useRef<number>(0);

  const statusColor = STATUS_HEX[robot.status] ?? STATUS_HEX.DISCONNECTED;
  const chassisColor = isDark ? '#1e293b' : '#334155';
  const deckAccent = isDark ? '#0f172a' : '#1e293b';
  const tireColor = '#0f172a';
  const rimColor = selected ? '#38bdf8' : '#94a3b8';

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);

    // Smoothly interpolate arena world position
    if (rootRef.current) {
      rootRef.current.position.x = THREE.MathUtils.lerp(
        rootRef.current.position.x,
        position[0],
        0.14
      );
      rootRef.current.position.y = THREE.MathUtils.lerp(
        rootRef.current.position.y,
        position[1],
        0.14
      );
      rootRef.current.position.z = THREE.MathUtils.lerp(
        rootRef.current.position.z,
        position[2],
        0.14
      );
    }

    // Live IMU pitch/roll tilt + yaw rate integration
    if (bodyRef.current) {
      let targetPitch = 0;
      let targetRoll = 0;

      if (robot.status === 'ONLINE' && robot.imu) {
        const { ax, ay, az } = robot.imu.accel;
        const gMag = Math.max(1, Math.hypot(ax, ay, az));
        // Amplify subtle lab table tilt gently (clamped to ±28 deg) so IMU changes are readable
        targetPitch = THREE.MathUtils.clamp(Math.atan2(ax, gMag) * 2.2, -0.5, 0.5);
        targetRoll = THREE.MathUtils.clamp(Math.atan2(-ay, gMag) * 2.2, -0.5, 0.5);

        // Integrate yaw rate (deg/s -> rad/s) slowly for live heading feedback
        const gzRad = (robot.imu.gyro.gz * Math.PI) / 180;
        yawAccRef.current += gzRad * dt * 0.35;
      }

      bodyRef.current.rotation.x = THREE.MathUtils.lerp(
        bodyRef.current.rotation.x,
        targetPitch,
        0.18
      );
      bodyRef.current.rotation.z = THREE.MathUtils.lerp(
        bodyRef.current.rotation.z,
        targetRoll,
        0.18
      );
      bodyRef.current.rotation.y = THREE.MathUtils.lerp(
        bodyRef.current.rotation.y,
        yawAccRef.current,
        0.15
      );
    }

    // Spin left & right N20 wheels proportionally to live RPM
    if (robot.status === 'ONLINE' && robot.encoders) {
      const lRadPerSec = ((robot.encoders.left_rpm ?? 0) * Math.PI * 2) / 60;
      const rRadPerSec = ((robot.encoders.right_rpm ?? 0) * Math.PI * 2) / 60;
      if (leftWheelRef.current) {
        leftWheelRef.current.rotation.x += lRadPerSec * dt;
      }
      if (rightWheelRef.current) {
        rightWheelRef.current.rotation.x += rRadPerSec * dt;
      }
    }

    // Subtle status halo pulse for STALE or selected nodes
    if (haloRef.current) {
      const t = state.clock.elapsedTime;
      const pulse =
        robot.status === 'STALE'
          ? 1 + Math.sin(t * 6) * 0.12
          : selected
          ? 1 + Math.sin(t * 3) * 0.06
          : 1;
      haloRef.current.scale.set(pulse, pulse, 1);
    }
  });

  // Compute live 3-axis acceleration vectors for the single-robot Digital Twin Inspector
  const axVec = THREE.MathUtils.clamp((robot.imu?.accel.ax ?? 0) * 0.25, -0.9, 0.9);
  const ayVec = THREE.MathUtils.clamp((robot.imu?.accel.ay ?? 0) * 0.25, -0.9, 0.9);
  const azVec = THREE.MathUtils.clamp(((robot.imu?.accel.az ?? 9.81) / 9.81) * 0.55, -0.9, 0.9);

  return (
    <group
      ref={rootRef}
      position={position}
      scale={scale}
      onClick={(e) => {
        if (!onSelect) return;
        e.stopPropagation();
        onSelect(robot.assigned_id);
      }}
    >
      {/* Glowing Ground Status Ring */}
      <mesh ref={haloRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.008, 0]}>
        <ringGeometry args={[0.29, selected ? 0.37 : 0.34, 40]} />
        <meshBasicMaterial
          color={selected ? '#38bdf8' : statusColor}
          transparent
          opacity={robot.status === 'DISCONNECTED' ? 0.35 : selected ? 0.9 : 0.65}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Tilting & Yawing Chassis Group */}
      <group ref={bodyRef} position={[0, 0.09, 0]}>
        {/* Lower Circular Deck */}
        <mesh castShadow receiveShadow position={[0, 0, 0]}>
          <cylinderGeometry args={[0.21, 0.21, 0.022, 32]} />
          <meshStandardMaterial color={deckAccent} roughness={0.45} metalness={0.35} />
        </mesh>

        {/* Upper Circular Deck */}
        <mesh castShadow receiveShadow position={[0, 0.1, 0]}>
          <cylinderGeometry args={[0.21, 0.21, 0.022, 32]} />
          <meshStandardMaterial color={chassisColor} roughness={0.35} metalness={0.45} />
        </mesh>

        {/* 4 Brass/Aluminum Deck Standoffs */}
        {STANDOFF_POSITIONS.map(([sx, sz], i) => (
          <mesh key={i} position={[sx, 0.05, sz]}>
            <cylinderGeometry args={[0.01, 0.01, 0.1, 8]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.3} metalness={0.8} />
          </mesh>
        ))}

        {/* ESP32 PCB & Battery Core */}
        <mesh position={[0, 0.048, -0.02]}>
          <boxGeometry args={[0.14, 0.045, 0.18]} />
          <meshStandardMaterial color="#0f766e" roughness={0.5} metalness={0.2} />
        </mesh>

        {/* Directional Front Heading Indicator (points along +Z) */}
        <mesh position={[0, 0.118, 0.145]}>
          <boxGeometry args={[0.09, 0.014, 0.032]} />
          <meshStandardMaterial
            color={statusColor}
            emissive={statusColor}
            emissiveIntensity={robot.status === 'DISCONNECTED' ? 0.15 : 0.85}
          />
        </mesh>

        {/* DW3000 UWB Module + Vertical Antenna Mast */}
        <mesh position={[0, 0.135, -0.04]}>
          <boxGeometry args={[0.065, 0.035, 0.065]} />
          <meshStandardMaterial color="#1d4ed8" roughness={0.4} metalness={0.3} />
        </mesh>
        <mesh position={[0, 0.23, -0.04]}>
          <cylinderGeometry args={[0.008, 0.01, 0.17, 10]} />
          <meshStandardMaterial color="#94a3b8" roughness={0.25} metalness={0.85} />
        </mesh>
        <mesh position={[0, 0.325, -0.04]}>
          <sphereGeometry args={[0.02, 16, 16]} />
          <meshStandardMaterial
            color={selected ? '#38bdf8' : statusColor}
            emissive={selected ? '#38bdf8' : statusColor}
            emissiveIntensity={robot.status === 'ONLINE' ? 1.1 : 0.25}
          />
        </mesh>

        {/* Left Wheel (spins with left_rpm) */}
        <group ref={leftWheelRef} position={[-0.225, -0.015, 0]}>
          <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.075, 0.075, 0.038, 24]} />
            <meshStandardMaterial color={tireColor} roughness={0.85} metalness={0.1} />
          </mesh>
          {/* Spoke bar so wheel spin is clearly visible */}
          <mesh position={[-0.02, 0, 0]}>
            <boxGeometry args={[0.006, 0.11, 0.022]} />
            <meshStandardMaterial color={rimColor} roughness={0.3} metalness={0.6} />
          </mesh>
        </group>

        {/* Right Wheel (spins with right_rpm) */}
        <group ref={rightWheelRef} position={[0.225, -0.015, 0]}>
          <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.075, 0.075, 0.038, 24]} />
            <meshStandardMaterial color={tireColor} roughness={0.85} metalness={0.1} />
          </mesh>
          <mesh position={[0.02, 0, 0]}>
            <boxGeometry args={[0.006, 0.11, 0.022]} />
            <meshStandardMaterial color={rimColor} roughness={0.3} metalness={0.6} />
          </mesh>
        </group>

        {/* Optional 3-Axis XYZ Acceleration Vectors (for 3D Digital Twin Inspector) */}
        {showVectors && (
          <group position={[0, 0.13, 0]}>
            <Line
              points={[
                [0, 0, 0],
                [axVec, 0, 0],
              ]}
              color="#f43f5e"
              lineWidth={3}
            />
            <Line
              points={[
                [0, 0, 0],
                [0, 0, ayVec],
              ]}
              color="#10b981"
              lineWidth={3}
            />
            <Line
              points={[
                [0, 0, 0],
                [0, azVec, 0],
              ]}
              color="#38bdf8"
              lineWidth={3}
            />
          </group>
        )}
      </group>

      {/* Floating HUD Label */}
      {showLabel && (
        <Html position={[0, 0.56, 0]} center distanceFactor={8} zIndexRange={[10, 0]}>
          <div
            className={`pointer-events-none select-none whitespace-nowrap rounded-lg px-2 py-0.5 text-[11px] font-semibold shadow-sm backdrop-blur-sm tabular-nums ${
              selected
                ? 'bg-sky-600 text-white ring-1 ring-sky-300'
                : isDark
                ? 'bg-slate-900/90 text-slate-100 ring-1 ring-slate-700/80'
                : 'bg-white/95 text-slate-900 ring-1 ring-slate-300'
            }`}
          >
            <span>{robot.assigned_id}</span>
            <span className="ml-1.5 opacity-75">{robot.packet_rate_hz.toFixed(0)} Hz</span>
          </div>
        </Html>
      )}
    </group>
  );
};
