# Multi-Robot Swarm CPS Platform — Foundation & Telemetry Guide

This guide covers setup, local development, mock swarm testing, and Tauri desktop bundling for the Foundation & Telemetry phase.

## Architecture Overview

Three isolated Python OS processes communicate strictly over local **ZeroMQ (`pyzmq`)** sockets:

1. **`hardware_gateway`** (`backend/gateway/`):
   - Auto-detects the PC's local LAN IPv4 address.
   - Broadcasts a UDP JSON discovery beacon every `1.5 s` on UDP `:4210`.
   - Hosts the ESP32 robot WebSocket server on `ws://0.0.0.0:8765`.
   - Performs dynamic MAC → sequential `ROBOT_XX` ID assignment (re-assigning the same ID if a MAC reconnects in the same session).
   - Runs a `100 ms` link-health watchdog marking silent robots `STALE` after `> 500 ms`.
   - Publishes `gateway.telemetry` and `gateway.fleet_events` on ZeroMQ `PUB` (`tcp://127.0.0.1:5555`) and serves health/status over `REP` (`tcp://127.0.0.1:5557`).

2. **`swarm_brain`** (`backend/brain/`):
   - Subscribes to `gateway.telemetry` and `gateway.fleet_events`.
   - Maintains the authoritative in-memory fleet state and publishes consolidated `brain.state` snapshots at `30 Hz` on ZeroMQ `PUB` (`tcp://127.0.0.1:5556`) with admin `REP` (`tcp://127.0.0.1:5558`).
   - Contains clean pass-through placeholder interfaces (`StateEstimator`, `FormationController`, `SafetySupervisor`) with **no control math yet**.

3. **`app_service`** (`backend/app_service/`):
   - FastAPI server on `http://localhost:8000`.
   - Subscribes to `brain.state` and `gateway.fleet_events`, pushes throttled UI frames (`25 Hz`) + instant fleet events over `ws://localhost:8000/ws/telemetry`.
   - Exposes `GET /api/health` and `GET /api/fleet`.

---

## Prerequisites

- **Python 3.11+** (a virtual environment is already located at `code/.venv`)
- **Node.js 20+** and **npm 10+**
- *(Optional, for desktop packaging)* **Rust + Cargo** and the Tauri CLI (`@tauri-apps/cli`)

---

## 1. Backend Setup & Launch

From the `code/` directory:

```powershell
# Activate the virtual environment (Windows PowerShell)
.\.venv\Scripts\Activate.ps1

# Install Python dependencies (if not already installed)
pip install -r backend/requirements.txt

# Start all three backend services with one command
python run_dev.py
```

Press `Ctrl+C` at any time to shut down all three processes cleanly without leaving orphaned sockets.

---

## 2. Running the Mock Swarm Simulator

In a second terminal (from `code/` with `.venv` activated):

```powershell
python scripts/mock_robots.py --count 4 --rate 20
```

The simulator listens on UDP `:4210` for the live gateway discovery beacon, connects over WebSocket, receives dynamic `ROBOT_01`..`ROBOT_04` IDs, and streams realistic MPU6050 IMU, dual wheel encoder, and DW3000 (BU03) UWB peer ranging telemetry.

### Interactive Simulator Commands

While `mock_robots.py` is running, type any of the following:
- `list` — display virtual robots, assigned IDs, MACs, and states
- `add` — spawn an additional robot (tests dynamic card creation)
- `off 2` — disconnect robot #2 (tests `DISCONNECTED` event)
- `on 2` — reconnect robot #2 (verifies MAC retains `ROBOT_02`)
- `freeze 3` — stop sending packets while keeping the socket open (tests `> 500 ms` `STALE` watchdog)
- `resume 3` — resume packets (verifies recovery back to `ONLINE`)
- `quit` — exit cleanly

---

## 3. Frontend Operator Dashboard

In a third terminal (from `code/frontend/`):

```powershell
npm install
npm run dev
```

Open `http://localhost:5173` in your browser. The dashboard connects automatically to `ws://localhost:8000/ws/telemetry` (configurable via `VITE_API_URL` and `VITE_WS_URL`).

---

## 4. ESP32 Firmware Wire Protocol

1. **Discover Gateway**: Listen on UDP port `4210` for:
   ```json
   {
     "service": "swarm-cps-gateway",
     "ip": "192.168.1.50",
     "ws_port": 8765,
     "protocol_version": 1
   }
   ```
2. **Connect & Register**: Open WebSocket to `ws://<ip>:<ws_port>` and send:
   ```json
   {"type": "register", "mac": "AA:BB:CC:DD:EE:FF"}
   ```
3. **Receive Assigned ID**:
   ```json
   {
     "type": "registered",
     "assigned_id": "ROBOT_01",
     "heartbeat_interval_ms": 100,
     "watchdog_timeout_ms": 300
   }
   ```
4. **Stream Telemetry**:
   ```json
   {
     "type": "telemetry",
     "seq": 42,
     "imu": {
       "accel": {"ax": 0.12, "ay": -0.05, "az": 9.81},
       "gyro": {"gx": 0.5, "gy": -0.3, "gz": 1.2}
     },
     "encoders": {
       "left_ticks": 1240,
       "right_ticks": 1248,
       "left_rpm": 45.2,
       "right_rpm": 45.8
     },
     "uwb_ranges": [
       {"target_id": "ROBOT_02", "distance_m": 1.42},
       {"target_id": "ROBOT_03", "distance_m": 2.15}
     ]
   }
   ```

---

## 5. Tauri Desktop Packaging

`code/src-tauri/tauri.conf.json` is pre-configured to wrap `code/frontend/dist` and declare the three backend services as external sidecar binaries (`hardware-gateway`, `swarm-brain`, `app-service`) when bundled with PyInstaller/Nuitka in a future release milestone.
