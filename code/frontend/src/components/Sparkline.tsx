import React from 'react';

interface SparklineProps {
  values: number[];
  stroke: string;
  height?: number;
  width?: number;
}

export const Sparkline: React.FC<SparklineProps> = ({
  values,
  stroke,
  height = 24,
  width = 110,
}) => {
  if (values.length < 2) {
    return (
      <svg width={width} height={height} className="overflow-visible opacity-40">
        <line
          x1={0}
          y1={height / 2}
          x2={width}
          y2={height / 2}
          stroke={stroke}
          strokeWidth={1.2}
          strokeDasharray="2 3"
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

  const points = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * width;
      const y = height - ((v - min) / (max - min)) * (height - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg width={width} height={height} className="overflow-visible">
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
};
