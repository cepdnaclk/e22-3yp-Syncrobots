import React, { useId } from 'react';

interface SparklineProps {
  values: number[];
  stroke: string;
  height?: number;
  width?: number;
}

export const Sparkline: React.FC<SparklineProps> = ({
  values,
  stroke,
  height = 26,
  width = 88,
}) => {
  const gradId = useId().replace(/:/g, '');
  const padX = 4;
  const padY = 4;

  if (values.length < 2) {
    return (
      <svg
        viewBox={`0 0 ${width} ${height}`}
        width={width}
        height={height}
        className="block max-w-full shrink-0 overflow-hidden opacity-35"
      >
        <line
          x1={padX}
          y1={height / 2}
          x2={width - padX}
          y2={height / 2}
          stroke={stroke}
          strokeWidth={1.25}
          strokeDasharray="3 3"
        />
      </svg>
    );
  }

  let min = Math.min(...values);
  let max = Math.max(...values);
  if (max - min < 0.05) {
    min -= 0.5;
    max += 0.5;
  }

  const innerW = width - padX * 2;
  const innerH = height - padY * 2;

  const coords = values.map((v, i) => {
    const x = padX + (i / (values.length - 1)) * innerW;
    const y = padY + (1 - (v - min) / (max - min)) * innerH;
    return { x, y };
  });

  const linePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaPoints = `${padX},${height - padY} ${linePoints} ${(width - padX).toFixed(1)},${height - padY}`;
  const last = coords[coords.length - 1];

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className="block max-w-full shrink-0 overflow-hidden"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0.0" />
        </linearGradient>
      </defs>
      <polygon fill={`url(#${gradId})`} points={areaPoints} />
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth={1.65}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={linePoints}
      />
      <circle cx={last.x} cy={last.y} r={2.2} fill={stroke} />
    </svg>
  );
};
