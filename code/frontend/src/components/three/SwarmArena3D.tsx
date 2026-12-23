import React, { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { ContactShadows, Grid, Html, Line, OrbitControls, QuadraticBezierLine } from '@react-three/drei';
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
  preset: CameraPreset;
  presetTick: number;
  showArcs: boolean;
  showRadar: boolean;
  theme: ThemeMode;
  fullViewport?: boolean;
  onWebGLFallback?: () => void;
}

const RadarSweep: React.FC<{ isDark: boolean }> = ({ isDark }) => {
  const sweepRef = useRef<THREE.Group>(null);
  useFrame((_, delta) => {
    if (sweepRef.current) {
      sweepRef.current.rotation.y -= Math.min(delta, 0.05) * 0.6;
    }
  });
  const col = isDark ? '#38bdf8' : '#0284c7';
  return (
    <group ref={sweepRef} position={[0, 0.008, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[4.2, 32, 0, 0.42]} />
        <meshBasicMaterial
          color={col}
          transparent
          opacity={isDark ? 0.07 : 0.06}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <Line
        points={[
          [0, 0, 0],
          [4.2, 0, 0],
        ]}
        color={col}
        lineWidth={1.1}
        transparent
        opacity={isDark ? 0.4 : 0.3}
      />
    </group>
  );
};

const UwbArc3D: React.FC<{
  edge: MetricEdge;
  highlighted: boolean;
  showLabel: boolean;
  showArcs: boolean;
  isDark: boolean;
}> = ({ edge, highlighted, showLabel, showArcs, isDark }) => {
  const pulseARef = useRef<THREE.Mesh>(null);
  const pulseBRef = useRef<THREE.Mesh>(null);
  const yBase = 0.34;

  const mx = (edge.ax + edge.bx) / 2;
  const mz = (edge.az + edge.bz) / 2;
  const arcY = showArcs ? Math.min(1.15, 0.46 + edge.distanceM * 0.22) : yBase;

  const curve = useMemo(() => {
    return new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(edge.ax, yBase, edge.az),
      new THREE.Vector3(mx, arcY, mz),
      new THREE.Vector3(edge.bx, yBase, edge.bz)
    );
  }, [edge.ax, edge.az, edge.bx, edge.bz, mx, mz, arcY]);

  useFrame((state) => {
    if (!highlighted) return;
    const t1 = (state.clock.elapsedTime * 0.45) % 1;
    const t2 = (t1 + 0.5) % 1;
    if (pulseARef.current) pulseARef.current.position.copy(curve.getPoint(t1));
    if (pulseBRef.current) pulseBRef.current.position.copy(curve.getPoint(1 - t2));
  });

  const beamColor = highlighted
    ? isDark
      ? '#38bdf8'
      : '#0284c7'
    : isDark
    ? '#818cf8'
    : '#6366f1';

  const midPoint = curve.getPoint(0.5);

  return (
    <group>
      <QuadraticBezierLine
        start={[edge.ax, yBase, edge.az]}
        mid={[mx, arcY, mz]}
        end={[edge.bx, yBase, edge.bz]}
        color={beamColor}
        lineWidth={highlighted ? 2.1 : 1.0}
        transparent
        opacity={highlighted ? 0.95 : isDark ? 0.35 : 0.28}
        dashed={!highlighted}
        dashScale={6}
        dashSize={0.5}
        gapSize={0.35}
      />

      {highlighted && (
        <>
          <mesh ref={pulseARef} position={[mx, arcY, mz]}>
            <sphereGeometry args={[0.026, 12, 12]} />
            <meshBasicMaterial color={isDark ? '#7dd3fc' : '#0284c7'} />
          </mesh>
          <mesh ref={pulseBRef} position={[mx, arcY, mz]}>
            <sphereGeometry args={[0.02, 10, 10]} />
            <meshBasicMaterial color={isDark ? '#a5b4fc' : '#4f46e5'} />
          </mesh>
        </>
      )}

      {showLabel && (
        <Html position={[midPoint.x, midPoint.y + 0.08, midPoint.z]} center zIndexRange={[5, 0]}>
          <div
            className={`pointer-events-none select-none rounded border px-1.5 py-[1px] font-mono text-[9.5px] font-semibold tabular-nums backdrop-blur-md ${
              highlighted
                ? isDark
                  ? 'border-sky-400/50 bg-slate-950/85 text-sky-200'
                  : 'border-sky-400 bg-white/95 text-sky-800'
                : isDark
                ? 'border-slate-700/70 bg-slate-950/70 text-slate-300'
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

    const r = Math.max(2.6, boundingRadiusM * 1.55);
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration = reducedMotion ? 0 : 0.78;

    let pos: [number, number, number] = [r * 0.95, r * 0.8, r * 1.15];
    let target: [number, number, number] = [0, 0.12, 0];

    if (preset === 'top') {
      pos = [0, r * 1.7, 0.01];
      target = [0, 0, 0];
    } else if (preset === 'side') {
      pos = [r * 1.38, r * 0.3, r * 0.4];
      target = [0, 0.18, 0];
    } else if (preset === 'follow' && selectedNode) {
      pos = [selectedNode.x + 1.35, 1.05, selectedNode.z + 1.45];
      target = [selectedNode.x, 0.2, selectedNode.z];
    }

    const pTween = gsap.to(camera.position, {
      x: pos[0],
      y: pos[1],
      z: pos[2],
      duration,
      ease: 'power3.out',
      overwrite: true,
    });
    const tTween = gsap.to(controls.target, {
      x: target[0],
      y: target[1],
      z: target[2],
      duration,
      ease: 'power3.out',
      overwrite: true,
      onUpdate: () => controls.update(),
    });

    return () => {
      pTween.kill();
      tTween.kill();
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
      dampingFactor={0.075}
      minDistance={1.0}
      maxDistance={18}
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
  preset,
  presetTick,
  showArcs,
  showRadar,
  theme,
  fullViewport = true,
  onWebGLFallback,
}) => {
  const isDark = theme === 'dark';

  const selectedNode = useMemo(
    () => nodes.find((n) => n.robot.assigned_id === selectedId) ?? nodes[0] ?? null,
    [nodes, selectedId]
  );

  const bgHex = isDark ? '#04070e' : '#e9eff7';
  const cellColor = isDark ? '#17233b' : '#cbd5e1';
  const sectionColor = isDark ? '#263858' : '#94a3b8';

  return (
    <div
      className={
        fullViewport
          ? 'relative h-full w-full overflow-hidden'
          : 'relative h-[460px] w-full overflow-hidden rounded-xl border border-[var(--kg-border)]'
      }
      style={{ backgroundColor: bgHex }}
    >
      <Canvas
        shadows
        dpr={[1, 1.5]}
        camera={{ position: [3.6, 2.9, 4.1], fov: 44, near: 0.1, far: 65 }}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        fallback={
          <div className="flex h-full flex-col items-center justify-center p-6 text-center">
            <p className="text-sm font-semibold text-[var(--kg-text)]">
              WebGL is unavailable on this device.
            </p>
            {onWebGLFallback && (
              <button
                onClick={onWebGLFallback}
                className="mt-3 cursor-pointer rounded-lg bg-sky-600 px-3.5 py-1.5 text-xs font-semibold text-white"
              >
                Switch to 2D Mesh
              </button>
            )}
          </div>
        }
      >
        <color attach="background" args={[bgHex]} />
        <fog attach="fog" args={[bgHex, 11, 28]} />

        <ambientLight intensity={isDark ? 0.85 : 0.95} />
        <directionalLight
          position={[5, 11, 6]}
          intensity={isDark ? 1.55 : 1.35}
          castShadow
          shadow-mapSize-width={1024}
          shadow-mapSize-height={1024}
        />
        <directionalLight
          position={[-6, 6, -5]}
          intensity={isDark ? 0.75 : 0.3}
          color={isDark ? '#bae6fd' : '#ffffff'}
        />
        <pointLight
          position={[-4, 4, -3]}
          intensity={isDark ? 0.85 : 0.25}
          color={isDark ? '#93c5fd' : '#dbeafe'}
        />
        <hemisphereLight
          args={[isDark ? '#7dd3fc' : '#e0f2fe', isDark ? '#1e293b' : '#cbd5e1', isDark ? 0.7 : 0.48]}
        />

        {/* Calibrated 1 m Grid */}
        <Grid
          args={[18, 18]}
          cellSize={0.5}
          cellThickness={0.45}
          cellColor={cellColor}
          sectionSize={1}
          sectionThickness={0.95}
          sectionColor={sectionColor}
          fadeDistance={18}
          fadeStrength={1.25}
          position={[0, 0, 0]}
        />

        {/* Concentric Polar Range Rings */}
        {[1, 2, 3, 4].map((radius) => (
          <mesh key={radius} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.002, 0]}>
            <ringGeometry args={[radius - 0.008, radius + 0.008, 96]} />
            <meshBasicMaterial
              color={isDark ? '#38bdf8' : '#0284c7'}
              transparent
              opacity={isDark ? 0.14 : 0.15}
              side={THREE.DoubleSide}
            />
          </mesh>
        ))}

        {/* Live 3D Radar Sweep */}
        {showRadar && <RadarSweep isDark={isDark} />}

        <ContactShadows
          position={[0, 0.001, 0]}
          opacity={isDark ? 0.45 : 0.25}
          scale={13}
          blur={1.9}
          far={2.2}
        />

        {/* Parabolic 3D UWB Signal Arcs */}
        {edges.map((edge) => {
          const highlighted =
            selectedNode != null &&
            (edge.a === selectedNode.robot.assigned_id ||
              edge.b === selectedNode.robot.assigned_id);
          return (
            <UwbArc3D
              key={`${edge.a}-${edge.b}`}
              edge={edge}
              highlighted={highlighted}
              showLabel={labelMode === 'detail' || (labelMode === 'compact' && highlighted)}
              showArcs={showArcs}
              isDark={isDark}
            />
          );
        })}

        {/* Procedural Double-Deck Robot Twins */}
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
