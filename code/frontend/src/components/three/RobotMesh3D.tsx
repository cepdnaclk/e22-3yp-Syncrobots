import React, { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html, Line } from '@react-three/drei';
import * as THREE from 'three';
import type { RobotSnapshot } from '../../types';

export type LabelMode = 'compact' | 'detail' | 'off';

interface RobotMesh3DProps {
  robot: RobotSnapshot;
  position: [number, number, number];
  selected?: boolean;
  isDark?: boolean;
  scale?: number;
  labelMode?: LabelMode;
  showVectors?: boolean;
  onSelect?: (id: string) => void;
}

const STATUS_HEX: Record<string, string> = {
  ONLINE: '#10b981',
  STALE: '#f59e0b',
  DISCONNECTED: '#f43f5e',
};

const STANDOFFS: [number, number][] = [
  [0.125, 0.125],
  [-0.125, 0.125],
  [0.125, -0.125],
  [-0.125, -0.125],
];

/**
 * Engineering-grade procedural digital twin of the SyncRobots double-deck
 * differential-drive ESP32 + AiThinker BU-03 robot.
 * - Rubber tire tread + machined aluminum hub & spokes (rotates with wheel RPM)
 * - N20 motor gearbox housings + rear caster grounding 3-point stance
 * - Double-deck composite/anodized plates + 4 brass standoffs + LiPo bay + ESP32 PCB
 * - Compact monospaced leader-line HUD callout (never oversized badges)
 */
export const RobotMesh3D: React.FC<RobotMesh3DProps> = ({
  robot,
  position,
  selected = false,
  isDark = true,
  scale = 1,
  labelMode = 'compact',
  showVectors = false,
  onSelect,
}) => {
  const rootRef = useRef<THREE.Group>(null);
  const bodyRef = useRef<THREE.Group>(null);
  const leftWheelRef = useRef<THREE.Group>(null);
  const rightWheelRef = useRef<THREE.Group>(null);
  const haloRef = useRef<THREE.Mesh>(null);
  const yawAccRef = useRef(0);

  const statusColor = STATUS_HEX[robot.status] ?? STATUS_HEX.DISCONNECTED;
  const accentColor = selected ? (isDark ? '#38bdf8' : '#0284c7') : statusColor;
  // High-contrast aerospace titanium/silver decks in Obsidian Dark mode so robots pop against #04070e
  const plateTop = isDark ? '#94a3b8' : '#334155';
  const plateBottom = isDark ? '#475569' : '#1e293b';
  const trimAluminum = isDark ? '#f1f5f9' : '#cbd5e1';
  const tireMat = isDark ? '#1e293b' : '#090d16';
  const brassHex = '#eab308';

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);

    if (rootRef.current) {
      rootRef.current.position.x = THREE.MathUtils.lerp(rootRef.current.position.x, position[0], 0.14);
      rootRef.current.position.y = THREE.MathUtils.lerp(rootRef.current.position.y, position[1], 0.14);
      rootRef.current.position.z = THREE.MathUtils.lerp(rootRef.current.position.z, position[2], 0.14);
    }

    if (bodyRef.current) {
      let targetPitch = 0;
      let targetRoll = 0;

      if (robot.status === 'ONLINE' && robot.imu) {
        const { ax, ay, az } = robot.imu.accel;
        const gMag = Math.max(1, Math.hypot(ax, ay, az));
        targetPitch = THREE.MathUtils.clamp(Math.atan2(ax, gMag) * 2.0, -0.45, 0.45);
        targetRoll = THREE.MathUtils.clamp(Math.atan2(-ay, gMag) * 2.0, -0.45, 0.45);
        yawAccRef.current += ((robot.imu.gyro.gz * Math.PI) / 180) * dt * 0.35;
      }

      bodyRef.current.rotation.x = THREE.MathUtils.lerp(bodyRef.current.rotation.x, targetPitch, 0.18);
      bodyRef.current.rotation.z = THREE.MathUtils.lerp(bodyRef.current.rotation.z, targetRoll, 0.18);
      bodyRef.current.rotation.y = THREE.MathUtils.lerp(bodyRef.current.rotation.y, yawAccRef.current, 0.14);
    }

    if (robot.status === 'ONLINE' && robot.encoders) {
      const lRad = ((robot.encoders.left_rpm ?? 0) * Math.PI * 2) / 60;
      const rRad = ((robot.encoders.right_rpm ?? 0) * Math.PI * 2) / 60;
      if (leftWheelRef.current) leftWheelRef.current.rotation.x += lRad * dt;
      if (rightWheelRef.current) rightWheelRef.current.rotation.x += rRad * dt;
    }

    if (haloRef.current) {
      const t = state.clock.elapsedTime;
      const pulse =
        robot.status === 'STALE'
          ? 1 + Math.sin(t * 6) * 0.1
          : selected
          ? 1 + Math.sin(t * 2.5) * 0.04
          : 1;
      haloRef.current.scale.set(pulse, pulse, 1);
    }
  });

  const axVec = THREE.MathUtils.clamp((robot.imu?.accel.ax ?? 0) * 0.28, -0.85, 0.85);
  const ayVec = THREE.MathUtils.clamp((robot.imu?.accel.ay ?? 0) * 0.28, -0.85, 0.85);
  const azVec = THREE.MathUtils.clamp(((robot.imu?.accel.az ?? 9.81) / 9.81) * 0.52, -0.85, 0.85);

  const shortId = robot.assigned_id.replace('ROBOT_', 'R');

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
      {/* Subtle Ground Status Ring */}
      <mesh ref={haloRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, 0]}>
        <ringGeometry args={[0.285, selected ? 0.345 : 0.32, 48]} />
        <meshBasicMaterial
          color={accentColor}
          transparent
          opacity={robot.status === 'DISCONNECTED' ? 0.32 : selected ? 0.96 : 0.68}
          side={THREE.DoubleSide}
        />
      </mesh>

      {/* Main Chassis Assembly */}
      <group ref={bodyRef} position={[0, 0.088, 0]}>
        {/* Projected Forward Heading Cone on Floor (+Z) */}
        {robot.status === 'ONLINE' && (
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.08, 0.46]}>
            <circleGeometry args={[0.38, 20, Math.PI * 0.32, Math.PI * 0.36]} />
            <meshBasicMaterial
              color={selected ? (isDark ? '#38bdf8' : '#0284c7') : '#34d399'}
              transparent
              opacity={selected ? 0.2 : 0.11}
              side={THREE.DoubleSide}
              depthWrite={false}
            />
          </mesh>
        )}
        {/* Lower Composite Deck + Aluminum Edge Trim */}
        <mesh castShadow receiveShadow position={[0, 0, 0]}>
          <cylinderGeometry args={[0.215, 0.215, 0.018, 40]} />
          <meshStandardMaterial color={plateBottom} roughness={0.55} metalness={0.3} />
        </mesh>
        <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0, 0]}>
          <torusGeometry args={[0.215, 0.004, 8, 48]} />
          <meshStandardMaterial color={trimAluminum} roughness={0.28} metalness={0.85} />
        </mesh>

        {/* Upper Matte Composite Deck + Aluminum Edge Trim */}
        <mesh castShadow receiveShadow position={[0, 0.098, 0]}>
          <cylinderGeometry args={[0.215, 0.215, 0.018, 40]} />
          <meshStandardMaterial color={plateTop} roughness={0.42} metalness={0.38} />
        </mesh>
        <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0.098, 0]}>
          <torusGeometry args={[0.215, 0.0045, 8, 48]} />
          <meshStandardMaterial color={selected ? accentColor : trimAluminum} roughness={0.25} metalness={0.88} />
        </mesh>

        {/* 4 Hex Brass Standoffs */}
        {STANDOFFS.map(([sx, sz], i) => (
          <mesh key={i} position={[sx, 0.049, sz]} castShadow>
            <cylinderGeometry args={[0.009, 0.009, 0.098, 6]} />
            <meshStandardMaterial color={brassHex} roughness={0.3} metalness={0.85} />
          </mesh>
        ))}

        {/* 3S 18650 Battery Pack Bay (lower deck) */}
        <mesh position={[0, 0.036, -0.055]} castShadow>
          <boxGeometry args={[0.145, 0.042, 0.115]} />
          <meshStandardMaterial color="#1d4ed8" roughness={0.55} metalness={0.15} />
        </mesh>

        {/* ESP32 NodeMCU Mainboard (middle deck) */}
        <mesh position={[0, 0.042, 0.068]}>
          <boxGeometry args={[0.125, 0.016, 0.088]} />
          <meshStandardMaterial color="#0f172a" roughness={0.5} metalness={0.35} />
        </mesh>
        {/* ESP32 RF Shield Can */}
        <mesh position={[0, 0.053, 0.072]}>
          <boxGeometry args={[0.052, 0.008, 0.048]} />
          <meshStandardMaterial color="#cbd5e1" roughness={0.22} metalness={0.92} />
        </mesh>

        {/* MPU6050 IMU Sensor Chip (center) */}
        <mesh position={[0, 0.111, 0.042]}>
          <boxGeometry args={[0.036, 0.009, 0.036]} />
          <meshStandardMaterial color="#0284c7" roughness={0.4} metalness={0.35} />
        </mesh>

        {/* Rear Omni / Ball Caster (grounding 3-point stance) */}
        <mesh position={[0, -0.036, -0.15]}>
          <cylinderGeometry args={[0.022, 0.022, 0.052, 16]} />
          <meshStandardMaterial color={trimAluminum} roughness={0.35} metalness={0.8} />
        </mesh>
        <mesh position={[0, -0.066, -0.15]} castShadow>
          <sphereGeometry args={[0.021, 16, 16]} />
          <meshStandardMaterial color="#e2e8f0" roughness={0.18} metalness={0.95} />
        </mesh>

        {/* N20 Motor Gearbox Housings + Axle Shafts */}
        <mesh position={[-0.172, -0.015, 0]} castShadow>
          <boxGeometry args={[0.072, 0.036, 0.036]} />
          <meshStandardMaterial color="#94a3b8" roughness={0.32} metalness={0.82} />
        </mesh>
        <mesh position={[0.172, -0.015, 0]} castShadow>
          <boxGeometry args={[0.072, 0.036, 0.036]} />
          <meshStandardMaterial color="#94a3b8" roughness={0.32} metalness={0.82} />
        </mesh>

        {/* Front Machined Heading Bezel (+Z) */}
        <mesh position={[0, 0.112, 0.158]}>
          <boxGeometry args={[0.1, 0.012, 0.024]} />
          <meshStandardMaterial color="#0f172a" roughness={0.4} metalness={0.5} />
        </mesh>
        <mesh position={[0, 0.114, 0.168]}>
          <boxGeometry args={[0.072, 0.007, 0.008]} />
          <meshStandardMaterial
            color={statusColor}
            emissive={statusColor}
            emissiveIntensity={robot.status === 'DISCONNECTED' ? 0.1 : 0.75}
          />
        </mesh>

        {/* AiThinker BU-03 UWB Module + Antenna Mast */}
        <mesh position={[0, 0.125, -0.055]} castShadow>
          <boxGeometry args={[0.072, 0.034, 0.068]} />
          <meshStandardMaterial color="#1e293b" roughness={0.42} metalness={0.45} />
        </mesh>
        <mesh position={[0, 0.144, -0.055]}>
          <boxGeometry args={[0.05, 0.006, 0.048]} />
          <meshStandardMaterial color={trimAluminum} roughness={0.22} metalness={0.9} />
        </mesh>
        <mesh position={[0, 0.225, -0.055]} castShadow>
          <cylinderGeometry args={[0.0065, 0.0085, 0.16, 12]} />
          <meshStandardMaterial color="#475569" roughness={0.35} metalness={0.82} />
        </mesh>
        <mesh position={[0, 0.312, -0.055]}>
          <cylinderGeometry args={[0.011, 0.011, 0.022, 12]} />
          <meshStandardMaterial
            color={accentColor}
            emissive={accentColor}
            emissiveIntensity={robot.status === 'ONLINE' ? 0.9 : 0.2}
          />
        </mesh>

        {/* Left Wheel Assembly (Rubber Tire + Machined Hub + Spokes) */}
        <group ref={leftWheelRef} position={[-0.228, -0.015, 0]}>
          <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.073, 0.073, 0.036, 28]} />
            <meshStandardMaterial color={tireMat} roughness={0.9} metalness={0.05} />
          </mesh>
          <mesh rotation={[0, 0, Math.PI / 2]} position={[-0.019, 0, 0]}>
            <cylinderGeometry args={[0.048, 0.048, 0.006, 20]} />
            <meshStandardMaterial color={trimAluminum} roughness={0.28} metalness={0.88} />
          </mesh>
          <mesh position={[-0.023, 0, 0]}>
            <boxGeometry args={[0.005, 0.088, 0.014]} />
            <meshStandardMaterial color={selected ? accentColor : '#0f172a'} roughness={0.3} metalness={0.7} />
          </mesh>
          <mesh position={[-0.023, 0, 0]}>
            <boxGeometry args={[0.005, 0.014, 0.088]} />
            <meshStandardMaterial color={selected ? accentColor : '#0f172a'} roughness={0.3} metalness={0.7} />
          </mesh>
        </group>

        {/* Right Wheel Assembly */}
        <group ref={rightWheelRef} position={[0.228, -0.015, 0]}>
          <mesh rotation={[0, 0, Math.PI / 2]} castShadow>
            <cylinderGeometry args={[0.073, 0.073, 0.036, 28]} />
            <meshStandardMaterial color={tireMat} roughness={0.9} metalness={0.05} />
          </mesh>
          <mesh rotation={[0, 0, Math.PI / 2]} position={[0.019, 0, 0]}>
            <cylinderGeometry args={[0.048, 0.048, 0.006, 20]} />
            <meshStandardMaterial color={trimAluminum} roughness={0.28} metalness={0.88} />
          </mesh>
          <mesh position={[0.023, 0, 0]}>
            <boxGeometry args={[0.005, 0.088, 0.014]} />
            <meshStandardMaterial color={selected ? accentColor : '#0f172a'} roughness={0.3} metalness={0.7} />
          </mesh>
          <mesh position={[0.023, 0, 0]}>
            <boxGeometry args={[0.005, 0.014, 0.088]} />
            <meshStandardMaterial color={selected ? accentColor : '#0f172a'} roughness={0.3} metalness={0.7} />
          </mesh>
        </group>

        {/* Optional 3-Axis XYZ Acceleration Vectors (Digital Twin Inspector) */}
        {showVectors && (
          <group position={[0, 0.135, 0]}>
            <Line points={[[0, 0, 0], [axVec, 0, 0]]} color="#f43f5e" lineWidth={2.6} />
            <Line points={[[0, 0, 0], [0, 0, ayVec]]} color="#10b981" lineWidth={2.6} />
            <Line points={[[0, 0, 0], [0, azVec, 0]]} color="#22d3ee" lineWidth={2.6} />
          </group>
        )}
      </group>

      {/* Restrained Technical Leader-Line Micro-Label */}
      {labelMode !== 'off' && (
        <>
          <Line
            points={[
              [0, 0.415, -0.055],
              [0, 0.545, -0.055],
            ]}
            color={selected ? accentColor : isDark ? '#475569' : '#94a3b8'}
            lineWidth={selected ? 1.4 : 0.9}
          />
          <Html position={[0, 0.585, -0.055]} center zIndexRange={[10, 0]}>
            <div
              className={`pointer-events-none select-none whitespace-nowrap rounded-sm border px-1.5 py-[1px] font-mono text-[9.5px] font-semibold tracking-wider backdrop-blur-sm tabular-nums ${
                selected
                  ? isDark
                    ? 'border-cyan-400/70 bg-slate-950/90 text-cyan-200'
                    : 'border-sky-500/70 bg-white/95 text-sky-800'
                  : isDark
                  ? 'border-slate-700/70 bg-slate-950/70 text-slate-300'
                  : 'border-slate-300/80 bg-white/85 text-slate-700'
              }`}
            >
              {labelMode === 'detail' || selected
                ? `${robot.assigned_id} · ${robot.packet_rate_hz.toFixed(0)}Hz`
                : shortId}
            </div>
          </Html>
        </>
      )}
    </group>
  );
};
