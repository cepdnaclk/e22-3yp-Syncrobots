import React from 'react';
import { motion } from 'motion/react';
import { Play, Square } from 'lucide-react';

interface ReplayBarProps {
  sessionId: string;
  progressPct: number;
  onStop: () => Promise<void>;
}

export const ReplayBar: React.FC<ReplayBarProps> = ({
  sessionId,
  progressPct,
  onStop,
}) => {
  const clamped = Math.min(100, Math.max(0, progressPct));

  return (
    <motion.div
      initial={{ y: -12, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ y: -12, opacity: 0 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}
      className="border-b border-amber-500/30 bg-amber-500/10 px-4 py-2 sm:px-5"
    >
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-6 w-6 items-center justify-center rounded-sm bg-amber-500/20 text-amber-600 dark:text-amber-300">
            <Play className="h-3 w-3 fill-current" />
          </span>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-amber-800 dark:text-amber-200">
              Deterministic Replay Active
            </span>
            <span className="font-mono text-[11px] text-amber-700/90 dark:text-amber-300/80">
              {sessionId}
            </span>
          </div>
        </div>

        <div className="flex flex-1 items-center gap-3 min-w-[200px] max-w-md">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-amber-500/20">
            <div
              className="h-full rounded-full bg-amber-500 transition-[width] duration-150"
              style={{ width: `${Math.max(1.5, clamped)}%` }}
            />
          </div>
          <span className="w-12 text-right font-mono text-[11px] font-semibold tabular-nums text-amber-800 dark:text-amber-200">
            {clamped.toFixed(1)}%
          </span>
          <button
            onClick={() => void onStop()}
            className="flex cursor-pointer items-center gap-1.5 rounded-md border border-amber-500/40 bg-[var(--bg-elevated)] px-2.5 py-1 font-mono text-[10.5px] font-semibold text-amber-700 transition-colors hover:bg-amber-500/20 dark:text-amber-200"
          >
            <Square className="h-2.5 w-2.5 fill-current" />
            STOP
          </button>
        </div>
      </div>
    </motion.div>
  );
};
