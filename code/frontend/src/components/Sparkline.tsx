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
  height = 28,
  width = 116,
}) => {
  const gradId = useId().replace(/:/g, '');

  if (values.length < 2) {
    return (
      <svg width={width} height={height} className="overflow-visible opacity-35">
        <line
          x1={0}
          y1={height / 2}
          x2={width}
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

  const coords = values.map((v, i) => {
    const x = (i / (values.length - 1)) * width;
    const y = height - ((v - min) / (max - min)) * (height - 6) - 3;
    return { x, y };
  });

  const linePoints = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const areaPoints = `0,${height} ${linePoints} ${width.toFixed(1)},${height}`;
  const last = coords[coords.length - 1];

  return (
    <svg width={width} height={height} className="overflow-visible">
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
        strokeWidth={1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={linePoints}
      />
      <circle cx={last.x} cy={last.y} r={2.2} fill={stroke} />
    </svg>
  );
};
