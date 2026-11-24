"""Placeholder interfaces for future Swarm Brain estimation, control, and safety modules.

NOTE (Foundation & Telemetry Phase):
No control math, Kalman filtering, or motor command generation is implemented yet.
These clean interfaces establish the extension points for future milestones.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any

import numpy as np

from backend.common.schemas import GatewayTelemetryMessage, RobotSnapshot


class StateEstimator(ABC):
    """Future hook for IMU + Encoder + UWB sensor fusion / EKF state estimation."""

    @abstractmethod
    def update(self, telemetry: GatewayTelemetryMessage) -> np.ndarray | None:
        """Ingest a raw telemetry packet and return an estimated state vector (stub)."""


class FormationController(ABC):
    """Future hook for multi-robot formation control law computation."""

    @abstractmethod
    def compute_commands(
        self, fleet_state: dict[str, RobotSnapshot]
    ) -> dict[str, dict[str, float]]:
        """Compute velocity/motor commands from active fleet state (stub)."""


class SafetySupervisor(ABC):
    """Future hook for watchdog, geofence, and collision-avoidance command gating."""

    @abstractmethod
    def check_constraints(
        self,
        fleet_state: dict[str, RobotSnapshot],
        commands: dict[str, dict[str, float]],
    ) -> dict[str, dict[str, float]]:
        """Validate or clamp outgoing commands against safety invariants (stub)."""


class PassThroughStateEstimator(StateEstimator):
    """No-op pass-through stub for the Foundation & Telemetry phase."""

    def update(self, telemetry: GatewayTelemetryMessage) -> np.ndarray | None:
        _ = telemetry
        return None


class PassThroughFormationController(FormationController):
    """No-op pass-through stub for the Foundation & Telemetry phase."""

    def compute_commands(
        self, fleet_state: dict[str, RobotSnapshot]
    ) -> dict[str, dict[str, float]]:
        _ = fleet_state
        return {}


class PassThroughSafetySupervisor(SafetySupervisor):
    """No-op pass-through stub for the Foundation & Telemetry phase."""

    def check_constraints(
        self,
        fleet_state: dict[str, RobotSnapshot],
        commands: dict[str, dict[str, float]],
    ) -> dict[str, dict[str, float]]:
        _ = fleet_state
        return commands


def create_default_pipeline() -> (
    tuple[StateEstimator, FormationController, SafetySupervisor]
):
    """Instantiate the default pass-through stubs."""
    return (
        PassThroughStateEstimator(),
        PassThroughFormationController(),
        PassThroughSafetySupervisor(),
    )
