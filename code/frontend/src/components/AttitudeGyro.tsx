import React, { useEffect, useRef } from 'react';
import type { ThemeMode } from '../hooks/useTheme';

interface AttitudeGyroProps {
  pitchDeg: number;
  rollDeg: number;
  yawRateDegS: number;
  theme: ThemeMode;
}

/**
 * Compact 2D-canvas 3D-illusion attitude gyroscope & artificial horizon sphere
 * rendered cleanly inside the floating Kinetic Glass inspector without consuming an extra WebGL context.
 */
export const AttitudeGyro: React.FC<AttitudeGyroProps> = ({
  pitchDeg,
  rollDeg,
  yawRateDegS,
  theme,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stateRef = useRef({
    pitchDeg,
    rollDeg,
    yawRateDegS,
    smoothPitch: pitchDeg,
    smoothRoll: rollDeg,
    smoothYawRate: yawRateDegS,
    theme,
    yawAcc: 0,
  });
  stateRef.current.pitchDeg = pitchDeg;
  stateRef.current.rollDeg = rollDeg;
  stateRef.current.yawRateDegS = yawRateDegS;
  stateRef.current.theme = theme;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = 84;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let rafId = 0;
    let lastTs = performance.now();

    const render = (now: number) => {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;

      const s = stateRef.current;
      const isDark = s.theme === 'dark';
      // Frame-independent exponential smoothing for calm aviation-grade motion
      const k = 1 - Math.exp(-dt * 4.5);
      s.smoothPitch += (s.pitchDeg - s.smoothPitch) * k;
      s.smoothRoll += (s.rollDeg - s.smoothRoll) * k;
      s.smoothYawRate += (s.yawRateDegS - s.smoothYawRate) * k;
      s.yawAcc += ((s.smoothYawRate * Math.PI) / 180) * dt * 0.35;

      const cx = size / 2;
      const cy = size / 2;
      const rad = 34;

      ctx.clearRect(0, 0, size, size);

      // Sphere background gradient
      const g = ctx.createRadialGradient(cx - 8, cy - 10, 4, cx, cy, rad);
      g.addColorStop(0, isDark ? 'rgba(56,189,248,0.22)' : 'rgba(2,132,199,0.16)');
      g.addColorStop(1, isDark ? 'rgba(15,23,42,0.88)' : 'rgba(226,232,240,0.68)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = isDark ? 'rgba(148,163,184,0.28)' : 'rgba(15,23,42,0.2)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // Tilting horizon plane
      const pitchShift = Math.max(-18, Math.min(18, s.smoothPitch * 0.9));
      const rollRad = (s.smoothRoll * Math.PI) / 180;
      ctx.save();
      ctx.beginPath();
      ctx.arc(cx, cy, rad - 2, 0, Math.PI * 2);
      ctx.clip();
      ctx.translate(cx, cy + pitchShift);
      ctx.rotate(rollRad);
      ctx.fillStyle = isDark ? 'rgba(56,189,248,0.18)' : 'rgba(2,132,199,0.16)';
      ctx.fillRect(-50, 0, 100, 50);
      ctx.strokeStyle = isDark ? '#38bdf8' : '#0284c7';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-45, 0);
      ctx.lineTo(45, 0);
      ctx.stroke();
      ctx.restore();

      // Rotating yaw meridian ring
      ctx.strokeStyle = isDark ? 'rgba(129,140,248,0.48)' : 'rgba(79,70,229,0.4)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rad * Math.max(0.08, Math.abs(Math.cos(s.yawAcc))), rad, 0, 0, Math.PI * 2);
      ctx.stroke();

      // Center reticle
      ctx.fillStyle = isDark ? '#f8fafc' : '#0f172a';
      ctx.beginPath();
      ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
      ctx.fill();

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, []);

  return (
    <canvas
      ref={canvasRef}
      style={{ width: 84, height: 84 }}
      className="block shrink-0"
      aria-label="Live 3D attitude gyroscope indicator"
    />
  );
};
