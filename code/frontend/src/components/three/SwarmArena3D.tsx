import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Grid, Html, Line, OrbitControls } from '@react-three/drei';
import gsap from 'gsap';
import * as THREE from 'three';
import type { ComponentRef } from 'react';
import type { ThemeMode } from '../../hooks/useTheme';
import type { MetricEdge, MetricNode } from '../../utils/uwbLayout';
import { RobotMesh3D } from './RobotMesh3D';

export type CameraPreset = 'isometric' | 'top' | 'side' | 'follow';

interface SwarmArena3DProps {
  nodes: MetricNode[];
  edges: MetricEdge[];
  boundingRadiusM: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
  showLabels: boolean;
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
  const y = 0.36;

  useFrame((state) => {
    if (!pulseRef.current || !highlighted) return;
    const t = (state.clock.elapsedTime * 0.65) % 1;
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
      ? '#38bdf8'
      : '#0284c7'
    : isDark
    ? '#475569'
    : '#94a3b8';

  return (
    <group>
      <Line
        points={[
          [edge.ax, y, edge.az],
          [edge.bx, y, edge.bz],
        ]}
        color={beamColor}
        lineWidth={highlighted ? 2.4 : 1.3}
        dashed={!highlighted}
        dashSize={0.12}
        gapSize={0.08}
      />

      {highlighted && (
        <mesh ref={pulseRef} position={[mx, y, mz]}>
          <sphereGeometry args={[0.032, 12, 12]} />
          <meshBasicMaterial color={isDark ? '#7dd3fc' : '#0284c7'} />
        </mesh>
      )}

      {showLabel && (
        <Html position={[mx, y + 0.14, mz]} center distanceFactor={9} zIndexRange={[5, 0]}>
          <div
            className={`pointer-events-none select-none rounded-md px-1.5 py-0.5 text-[10px] font-semibold tabular-nums shadow-sm ${
              highlighted
                ? isDark
                  ? 'bg-sky-950/90 text-sky-200 ring-1 ring-sky-500/60'
                  : 'bg-sky-50/95 text-sky-800 ring-1 ring-sky-300'
                : isDark
                ? 'bg-slate-900/85 text-slate-300 ring-1 ring-slate-700/70'
                : 'bg-white/90 text-slate-700 ring-1 ring-slate-200'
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

    const r = Math.max(2.2, boundingRadiusM * 1.45);
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration = reducedMotion ? 0 : 0.75;

    let pos: [number, number, number] = [r * 0.95, r * 0.85, r * 1.1];
    let target: [number, number, number] = [0, 0.15, 0];

    if (preset === 'top') {
      pos = [0, r * 1.65, 0.01];
      target = [0, 0, 0];
    } else if (preset === 'side') {
      pos = [r * 1.35, r * 0.35, r * 0.45];
      target = [0, 0.2, 0];
    } else if (preset === 'follow' && selectedNode) {
      pos = [selectedNode.x + 1.35, 1.15, selectedNode.z + 1.45];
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

  // Gently track selected robot when in Follow mode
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
      minDistance={1.0}
      maxDistance={16}
      maxPolarAngle={Math.PI / 2 - 0.06}
    />
  );
};

export const SwarmArena3D: React.FC<SwarmArena3DProps> = ({
  nodes,
  edges,
  boundingRadiusM,
  selectedId,
  onSelect,
  showLabels,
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

  const bgHex = isDark ? '#060911' : '#eef3f9';
  const cellColor = isDark ? '#1e293b' : '#cbd5e1';
  const sectionColor = isDark ? '#334155' : '#94a3b8';

  const applyPreset = (p: CameraPreset) => {
    setPreset(p);
    setPresetTick((t) => t + 1);
  };

  return (
    <div className="relative h-[420px] w-full overflow-hidden rounded-xl border border-slate-200/90 bg-[#eef3f9] dark:border-slate-800/80 dark:bg-[#060911]">
      {/* Camera Preset Toolbar */}
      <div className="absolute left-3 top-3 z-10 flex flex-wrap items-center gap-1 rounded-xl border border-slate-200/80 bg-white/85 p-1 backdrop-blur-md dark:border-slate-800/90 dark:bg-slate-950/80">
        {(
          [
            { id: 'isometric', label: 'Isometric' },
            { id: 'top', label: 'Top-Down' },
            { id: 'side', label: 'Low Angle' },
            { id: 'follow', label: 'Follow Node' },
          ] as const
        ).map((cam) => (
          <button
            key={cam.id}
            onClick={() => applyPreset(cam.id)}
            className={`cursor-pointer rounded-lg px-2.5 py-1 text-[11px] font-semibold transition-colors ${
              preset === cam.id
                ? 'bg-sky-600 text-white shadow-sm dark:bg-sky-500/25 dark:text-sky-200 dark:ring-1 dark:ring-sky-500/40'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/80 dark:hover:text-slate-200'
            }`}
          >
            {cam.label}
          </button>
        ))}
      </div>

      {/* Arena Scale Legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 z-10 rounded-lg border border-slate-200/80 bg-white/80 px-2.5 py-1 text-[10px] font-medium text-slate-600 backdrop-blur-sm dark:border-slate-800/80 dark:bg-slate-950/75 dark:text-slate-400">
        Grid: 1.0 m sections · Drag to orbit · Scroll to zoom
      </div>

      <Canvas
        shadows
        dpr={[1, 1.5]}
        camera={{ position: [3.2, 2.8, 3.6], fov: 45, near: 0.1, far: 60 }}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        fallback={
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              WebGL is not available on this device.
            </p>
            {onWebGLFallback && (
              <button
                onClick={onWebGLFallback}
                className="mt-3 cursor-pointer rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white"
              >
                Switch to 2D Mesh
              </button>
            )}
          </div>
        }
      >
        <color attach="background" args={[bgHex]} />
        <fog attach="fog" args={[bgHex, 10, 26]} />

        <ambientLight intensity={isDark ? 0.65 : 0.95} />
        <directionalLight
          position={[5, 9, 6]}
          intensity={isDark ? 1.1 : 1.35}
          castShadow
          shadow-mapSize-width={1024}
          shadow-mapSize-height={1024}
        />
        <hemisphereLight
          args={[isDark ? '#38bdf8' : '#e0f2fe', isDark ? '#0f172a' : '#cbd5e1', 0.45]}
        />

        {/* Calibrated 1 m x 1 m Lab Arena Grid */}
        <Grid
          args={[16, 16]}
          cellSize={0.5}
          cellThickness={0.5}
          cellColor={cellColor}
          sectionSize={1}
          sectionThickness={1}
          sectionColor={sectionColor}
          fadeDistance={16}
          fadeStrength={1.2}
          position={[0, 0, 0]}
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
              showLabel={showLabels}
              isDark={isDark}
            />
          );
        })}

        {/* Procedural 3D ESP32 Robot Twins */}
        {nodes.map((node) => (
          <RobotMesh3D
            key={node.robot.assigned_id}
            robot={node.robot}
            position={[node.x, 0, node.z]}
            selected={selectedNode?.robot.assigned_id === node.robot.assigned_id}
            isDark={isDark}
            showLabel={showLabels}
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
