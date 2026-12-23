"""Lightweight optional process resource telemetry (CPU % and RSS MB).

Uses psutil if installed; otherwise honestly reports metrics as Unavailable
without inventing or estimating numbers.
"""

from __future__ import annotations

import os
from typing import Any

try:
    import psutil  # type: ignore[import-not-found]

    _PROC = psutil.Process(os.getpid())
    # Prime cpu_percent so subsequent non-blocking calls return meaningful deltas
    _PROC.cpu_percent(interval=None)
    _HAS_PSUTIL = True
except Exception:
    _PROC = None
    _HAS_PSUTIL = False


def get_process_stats() -> dict[str, Any]:
    """Return measured process CPU/RSS if psutil is available, else Unavailable."""
    if not _HAS_PSUTIL or _PROC is None:
        return {
            "available": False,
            "measurement": "Unavailable",
            "reason": "psutil not installed in Python environment",
            "pid": os.getpid(),
            "cpu_pct": None,
            "rss_mb": None,
        }

    try:
        mem = _PROC.memory_info()
        cpu = _PROC.cpu_percent(interval=None)
        return {
            "available": True,
            "measurement": "Measured",
            "pid": os.getpid(),
            "cpu_pct": round(float(cpu), 1),
            "rss_mb": round(float(mem.rss) / (1024.0 * 1024.0), 1),
        }
    except Exception as exc:
        return {
            "available": False,
            "measurement": "Unavailable",
            "reason": str(exc),
            "pid": os.getpid(),
            "cpu_pct": None,
            "rss_mb": None,
        }
