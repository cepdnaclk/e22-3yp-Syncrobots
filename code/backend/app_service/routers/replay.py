"""Interactive Synchronized Replay Scrubber REST API Router.

Endpoints:
  POST /api/sessions/{session_id}/replay/start
  GET  /api/sessions/{session_id}/timeline
  GET  /api/replay/status
  POST /api/replay/pause
  POST /api/replay/resume
  POST /api/replay/seek
  POST /api/replay/speed
  POST /api/replay/stop
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel


class ReplayStartBody(BaseModel):
    speed: float = 1.0
    offset_ms: int = 0


class ReplaySeekBody(BaseModel):
    offset_ms: int = 0


class ReplaySpeedBody(BaseModel):
    speed: float = 1.0


def create_replay_router(bridge: Any) -> APIRouter:
    router = APIRouter(tags=["synchronized-replay"])

    @router.post("/api/sessions/{session_id}/replay/start")
    async def start_replay(
        session_id: str,
        speed: float = Query(1.0, ge=0.25, le=4.0),
        offset_ms: int = Query(0, ge=0),
        body: ReplayStartBody | None = None,
    ) -> dict[str, Any]:
        if bridge.nc is None:
            raise HTTPException(status_code=503, detail="NATS not connected")
        eff_speed = body.speed if body is not None else speed
        eff_offset = body.offset_ms if body is not None else offset_ms
        try:
            return await bridge.replay.start(
                bridge.nc,
                session_id=session_id,
                speed=eff_speed,
                offset_ms=eff_offset,
            )
        except ValueError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc)) from exc

    @router.get("/api/sessions/{session_id}/timeline")
    async def get_session_timeline(session_id: str) -> dict[str, Any]:
        try:
            return await bridge.store.get_session_timeline(session_id)
        except KeyError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=503, detail=f"ClickHouse error: {exc}") from exc

    @router.get("/api/replay/status")
    async def get_replay_status() -> dict[str, Any]:
        return bridge.replay.get_state()

    @router.post("/api/replay/pause")
    async def pause_replay() -> dict[str, Any]:
        try:
            return await bridge.replay.pause()
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/api/replay/resume")
    async def resume_replay() -> dict[str, Any]:
        try:
            return await bridge.replay.resume()
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/api/replay/seek")
    async def seek_replay(
        offset_ms: int | None = Query(None, ge=0),
        body: ReplaySeekBody | None = None,
    ) -> dict[str, Any]:
        target = body.offset_ms if body is not None else (offset_ms or 0)
        try:
            return await bridge.replay.seek(target)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/api/replay/speed")
    async def speed_replay(
        speed: float | None = Query(None, ge=0.25, le=4.0),
        body: ReplaySpeedBody | None = None,
    ) -> dict[str, Any]:
        target = body.speed if body is not None else (speed if speed is not None else 1.0)
        try:
            return await bridge.replay.set_speed(target)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/api/replay/stop")
    async def stop_replay() -> dict[str, Any]:
        return await bridge.replay.stop()

    return router
