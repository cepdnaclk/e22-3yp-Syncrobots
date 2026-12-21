import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { ContactShadows, Grid, Html, Line, OrbitControls } from '@react-three/drei';
import gsap from 'gsap';
import * as THREE from 'three';
import type { ComponentRef } from 'react';
import type { ThemeMode } from '../../hooks/useTheme';
import type { MetricEdge, MetricNode } from '../../utils/uwbLayout';
import { type LabelMode, RobotMesh3D } from './RobotMesh3D';

export type CameraPreset = 'isometric' | 'top' | 'side' | 'follow';

interface SwarmArena3DProps {
  nodes: MetricNode[];
  edges: MetricEdge[];
  boundingRadiusM: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
  labelMode: LabelMode;
  theme: ThemeMode;
  onWebGLFallback?: () => void;
}

const UwbBeam3D: React.FC<{
  edge: MetricEdge;
  highlighted: boolean;
  showLabel: boolean;
  isDark: boolean;
}> = ({ edge, highlighted, showLabel, isDark }) => {
  const pulseRef = useRef<THREE.Mesh>(null);
  const y = 0.34;

  useFrame((state) => {
    if (!pulseRef.current || !highlighted) return;
    const t = (state.clock.elapsedTime * 0.55) % 1;
    pulseRef.current.position.set(
      THREE.MathUtils.lerp(edge.ax, edge.bx, t),
      y,
      THREE.MathUtils.lerp(edge.az, edge.bz, t)
    );
  });

  const mx = (edge.ax + edge.bx) / 2;
  const mz = (edge.az + edge.bz) / 2;
  const beamColor = highlighted
    ? isDark
      ? '#22d3ee'
      : '#0284c7'
    : isDark
    ? '#334155'
    : '#94a3b8';

  return (
    <group>
      <Line
        points={[
          [edge.ax, y, edge.az],
          [edge.bx, y, edge.bz],
        ]}
        color={beamColor}
        lineWidth={highlighted ? 2.1 : 1.0}
        dashed={!highlighted}
        dashSize={0.1}
        gapSize={0.07}
      />

      {highlighted && (
        <mesh ref={pulseRef} position={[mx, y, mz]}>
          <sphereGeometry args={[0.024, 12, 12]} />
          <meshBasicMaterial color={isDark ? '#67e8f9' : '#0284c7'} />
        </mesh>
      )}

      {showLabel && (
        <Html position={[mx, y + 0.09, mz]} center zIndexRange={[5, 0]}>
          <div
            className={`pointer-events-none select-none rounded-sm border px-1 py-[0.5px] font-mono text-[9px] font-semibold tabular-nums backdrop-blur-sm ${
              highlighted
                ? isDark
                  ? 'border-cyan-500/50 bg-slate-950/90 text-cyan-200'
                  : 'border-sky-400 bg-white/95 text-sky-800'
                : isDark
                ? 'border-slate-800 bg-slate-950/70 text-slate-400'
                : 'border-slate-200 bg-white/85 text-slate-600'
            }`}
          >
            {edge.distanceM.toFixed(2)}m
          </div>
        </Html>
      )}
    </group>
  );
};

const CameraRig: React.FC<{
  preset: CameraPreset;
  presetTick: number;
  boundingRadiusM: number;
  selectedNode: MetricNode | null;
}> = ({ preset, presetTick, boundingRadiusM, selectedNode }) => {
  const { camera } = useThree();
  const controlsRef = useRef<ComponentRef<typeof OrbitControls>>(null);

  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;

    const r = Math.max(2.3, boundingRadiusM * 1.48);
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration = reducedMotion ? 0 : 0.72;

    let pos: [number, number, number] = [r * 0.92, r * 0.78, r * 1.12];
    let target: [number, number, number] = [0, 0.14, 0];

    if (preset === 'top') {
      pos = [0, r * 1.65, 0.01];
      target = [0, 0, 0];
    } else if (preset === 'side') {
      pos = [r * 1.32, r * 0.34, r * 0.42];
      target = [0, 0.18, 0];
    } else if (preset === 'follow' && selectedNode) {
      pos = [selectedNode.x + 1.25, 1.05, selectedNode.z + 1.35];
      target = [selectedNode.x, 0.2, selectedNode.z];
    }

    const posTween = gsap.to(camera.position, {
      x: pos[0],
      y: pos[1],
      z: pos[2],
      duration,
      ease: 'power3.out',
      overwrite: true,
    });
    const targetTween = gsap.to(controls.target, {
      x: target[0],
      y: target[1],
      z: target[2],
      duration,
      ease: 'power3.out',
      overwrite: true,
      onUpdate: () => controls.update(),
    });

    return () => {
      posTween.kill();
      targetTween.kill();
    };
  }, [preset, presetTick, boundingRadiusM, selectedNode?.robot.assigned_id, camera]);

  useFrame(() => {
    if (preset !== 'follow' || !selectedNode || !controlsRef.current) return;
    controlsRef.current.target.x = THREE.MathUtils.lerp(
      controlsRef.current.target.x,
      selectedNode.x,
      0.08
    );
    controlsRef.current.target.z = THREE.MathUtils.lerp(
      controlsRef.current.target.z,
      selectedNode.z,
      0.08
    );
    controlsRef.current.update();
  });

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.08}
      minDistance={0.95}
      maxDistance={16}
      maxPolarAngle={Math.PI / 2 - 0.05}
    />
  );
};

export const SwarmArena3D: React.FC<SwarmArena3DProps> = ({
  nodes,
  edges,
  boundingRadiusM,
  selectedId,
  onSelect,
  labelMode,
  theme,
  onWebGLFallback,
}) => {
  const [preset, setPreset] = useState<CameraPreset>('isometric');
  const [presetTick, setPresetTick] = useState(0);
  const isDark = theme === 'dark';

  const selectedNode = useMemo(
    () => nodes.find((n) => n.robot.assigned_id === selectedId) ?? nodes[0] ?? null,
    [nodes, selectedId]
  );

  const bgHex = isDark ? '#06080d' : '#eaedf2';
  const cellColor = isDark ? '#182235' : '#cbd5e1';
  const sectionColor = isDark ? '#2a3952' : '#94a3b8';

  const applyPreset = (p: CameraPreset) => {
    setPreset(p);
    setPresetTick((t) => t + 1);
  };

  return (
    <div
      className="relative h-[500px] w-full overflow-hidden rounded-md border border-[var(--border-subtle)] lg:h-[calc(100dvh-225px)] lg:min-h-[480px]"
      style={{ backgroundColor: bgHex }}
    >
      {/* Compact Camera Preset Strip */}
      <div className="absolute left-3 top-3 z-10 flex flex-wrap items-center gap-0.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-shell)]/85 p-0.5 backdrop-blur-md">
        {(
          [
            { id: 'isometric', label: 'ISO' },
            { id: 'top', label: 'TOP' },
            { id: 'side', label: 'SIDE' },
            { id: 'follow', label: 'FOLLOW' },
          ] as const
        ).map((cam) => (
          <button
            key={cam.id}
            onClick={() => applyPreset(cam.id)}
            className={`cursor-pointer rounded-[4px] px-2.5 py-1 font-mono text-[10px] font-semibold tracking-wider transition-colors ${
              preset === cam.id
                ? 'bg-[var(--accent-soft)] text-[var(--accent-primary)] ring-1 ring-[var(--border-strong)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {cam.label}
          </button>
        ))}
      </div>

      {/* Arena Scale Legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-10 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-shell)]/80 px-2.5 py-1 font-mono text-[9.5px] text-[var(--text-muted)] backdrop-blur-sm">
        GRID 1.0 m · RINGS 1 / 2 / 3 m · ORBIT / ZOOM
      </div>

      <Canvas
        shadows
        dpr={[1, 1.5]}
        camera={{ position: [3.2, 2.6, 3.6], fov: 44, near: 0.1, far: 60 }}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        fallback={
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <p className="text-sm font-semibold text-[var(--text-primary)]">
              WebGL is unavailable on this device.
            </p>
            {onWebGLFallback && (
              <button
                onClick={onWebGLFallback}
                className="mt-3 cursor-pointer rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white"
              >
                Switch to 2D Mesh
              </button>
            )}
          </div>
        }
      >
        <color attach="background" args={[bgHex]} />
        <fog attach="fog" args={[bgHex, 10, 26]} />

        <ambientLight intensity={isDark ? 0.55 : 0.9} />
        <directionalLight
          position={[5, 10, 6]}
          intensity={isDark ? 1.15 : 1.35}
          castShadow
          shadow-mapSize-width={1024}
          shadow-mapSize-height={1024}
        />
        <hemisphereLight
          args={[isDark ? '#22d3ee' : '#e0f2fe', isDark ? '#0f172a' : '#cbd5e1', 0.45]}
        />

        {/* Calibrated 1 m x 1 m Lab Arena Grid */}
        <Grid
          args={[16, 16]}
          cellSize={0.5}
          cellThickness={0.45}
          cellColor={cellColor}
          sectionSize={1}
          sectionThickness={0.95}
          sectionColor={sectionColor}
          fadeDistance={16}
          fadeStrength={1.25}
          position={[0, 0, 0]}
        />

        {/* Range Reference Rings (1m, 2m, 3m) */}
        {[1, 2, 3].map((radius) => (
          <mesh key={radius} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.002, 0]}>
            <ringGeometry args={[radius - 0.008, radius + 0.008, 96]} />
            <meshBasicMaterial
              color={isDark ? '#22d3ee' : '#0284c7'}
              transparent
              opacity={isDark ? 0.14 : 0.16}
              side={THREE.DoubleSide}
            />
          </mesh>
        ))}

        <ContactShadows
          position={[0, 0.001, 0]}
          opacity={isDark ? 0.45 : 0.25}
          scale={12}
          blur={1.8}
          far={2}
        />

        {/* Live 3D UWB Peer Ranging Beams */}
        {edges.map((edge) => {
          const highlighted =
            selectedNode != null &&
            (edge.a === selectedNode.robot.assigned_id ||
              edge.b === selectedNode.robot.assigned_id);
          return (
            <UwbBeam3D
              key={`${edge.a}-${edge.b}`}
              edge={edge}
              highlighted={highlighted}
              showLabel={labelMode === 'detail' || (labelMode === 'compact' && highlighted)}
              isDark={isDark}
            />
          );
        })}

        {/* Engineering-Grade Procedural 3D Robot Twins */}
        {nodes.map((node) => (
          <RobotMesh3D
            key={node.robot.assigned_id}
            robot={node.robot}
            position={[node.x, 0, node.z]}
            selected={selectedNode?.robot.assigned_id === node.robot.assigned_id}
            isDark={isDark}
            labelMode={labelMode}
            onSelect={onSelect}
          />
        ))}

        <CameraRig
          preset={preset}
          presetTick={presetTick}
          boundingRadiusM={boundingRadiusM}
          selectedNode={selectedNode}
        />
      </Canvas>
    </div>
  );
};

export default SwarmArena3D;
