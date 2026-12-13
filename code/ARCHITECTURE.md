# Multi-Robot Swarm CPS Platform — Architecture & Developer Onboarding Guide

> **Purpose of this document:** A complete, visually clear technical reference for the **Multi-Robot Swarm Cyber-Physical System (CPS) Platform** as currently implemented. By reading this guide, a new engineer can understand the tech stack, hybrid deployment model, internal data flows, database & observability architecture, design rationale, and jump directly into feature development.

---

## 1. System Vision & Core Design Philosophy

This platform is a local-first **Cyber-Physical System (CPS)** desktop application built to discover, monitor, record, replay, and analyze a swarm of low-cost ESP32-based mobile robots equipped with **MPU6050 6-DoF IMUs**, **dual magnetic wheel encoders**, and **AiThinker BU-03 Ultra-Wideband (UWB)** peer-to-peer ranging radios.

### Two Core Architectural Decisions

#### 1. Strict Process Isolation (3 Native Python OS Processes)
Instead of putting hardware sockets, real-time state estimation/control, database ingestion, and UI serving into one monolithic Python script, the backend is split into **three independent OS processes**:
- **`hardware_gateway`**: Sole boundary to physical ESP32 robots (UDP discovery + WebSockets + link watchdog). Zero control math, zero DB writes.
- **`swarm_brain`**: Dedicated real-time state aggregation & future control/safety loop (`30 Hz`). Completely isolated from disk I/O, HTTP requests, and database queries so future Kalman filters and formation controllers never suffer jitter from Python's GIL.
- **`app_service`**: Bridges the real-time core to the operator UI, batch-writes telemetry to ClickHouse, runs post-run analytics, and drives deterministic offline replay.

#### 2. Hybrid Execution Model (Docker Infra + Native Windows Services)
- **Containerized Infrastructure (`docker-compose.yml`):** Stateful and observability infrastructure (**NATS JetStream**, **ClickHouse**, **Prometheus**, **Grafana**) runs cleanly in Docker with persistent volumes and zero manual Windows installation.
- **Native Host Processes (`code/run_dev.py`):** The three Python CPS services run natively on Windows so **LAN UDP broadcast discovery (`:4210`)** and **incoming ESP32 WebSocket connections (`:8765`)** work directly on the host Wi-Fi adapter without Docker NAT/bridge networking friction.

---

## 2. Full System Architecture Diagram

```mermaid
flowchart LR
    subgraph Swarm["Physical ESP32 / Mock Swarm"]
        R1["ESP32 / Mock Node 01"]
        R2["ESP32 / Mock Node 02"]
        RN["ESP32 / Mock Node N"]
    end

    subgraph Native["Native Windows Host Processes (code/run_dev.py)"]
        subgraph GW["1. hardware_gateway"]
            UDP["UDP Beacon :4210 (1.5s)"]
            WSR["ESP32 WS Server :8765"]
            REG["MAC->ROBOT_XX & 100ms Watchdog"]
            GWM["Prometheus :9101/metrics"]
        end

        subgraph BR["2. swarm_brain"]
            EST["StateEstimator Stub"]
            CTL["FormationController Stub"]
            SAF["SafetySupervisor Stub"]
            LOOP["30 Hz State Loop"]
            BRM["Prometheus :9102/metrics"]
        end

        subgraph APP["3. app_service (:8000)"]
            FAST["FastAPI REST + WS (25 Hz)"]
            CHW["ClickHouse Batch Writer (1s/500 rows)"]
            REP["Replay Controller (0.5x/1x/2x)"]
            APPM["Prometheus :8000/metrics"]
        end
    end

    subgraph Docker["Docker Compose Infrastructure"]
        NATS[("NATS JetStream :4222\nStream: SWARM_TELEMETRY")]
        CH[("ClickHouse :8123\nsessions / telemetry_raw / 1s MV")]
        PROM["Prometheus :9090\n(scrapes host.docker.internal)"]
        GRAF["Grafana :3000\nPipeline Observability Dashboard"]
    end

    subgraph UI["React + TypeScript + Vite UI (:5173 / Tauri)"]
        BUF["useRef + rAF Frame Buffer"]
        LIVE["Live Fleet Grid & Event Log"]
        ANA["Analytics, Replay & A/B Compare"]
    end

    UDP -. "UDP Broadcast" .-> R1
    R1 & R2 & RN <== "WebSocket JSON" ==> WSR --> REG

    REG == "Protobuf: swarm.telemetry.<id>\n& swarm.events.<id>" ==> NATS
    NATS == "Protobuf: swarm.telemetry.>\nor swarm.replay.telemetry.>" ==> LOOP
    LOOP --> EST --> CTL --> SAF
    SAF == "Protobuf: swarm.brain.state (30 Hz)" ==> NATS
    NATS == "Protobuf: swarm.brain.state\n& swarm.events.>" ==> FAST

    FAST --> CHW == "HTTP Batch Insert" ==> CH
    CH == "Historical Rows" ==> REP == "Protobuf: swarm.replay.telemetry.<id>" ==> NATS

    GWM & BRM & APPM -. "Scrape every 2s" .-> PROM --> GRAF
    CH -. "Datasource" .-> GRAF

    FAST <== "WS /ws/telemetry & REST /api/*" ==> BUF --> LIVE
    FAST <== "REST /api/sessions/*" ==> ANA
```

---

## 3. Tech Stack & Why Each Technology Was Chosen

| Component | Technology | What It Does | Why This Choice? |
| --- | --- | --- | --- |
| **Message Bus** | **NATS JetStream (`nats-py`)** | Carries all inter-process telemetry, fleet events, replay streams, and admin request-reply calls. | Sub-millisecond binary pub/sub **plus** built-in durable streaming (`SWARM_TELEMETRY`) and native `request/reply` without the operational overhead of Kafka or ZooKeeper. |
| **Binary Serialization** | **Protocol Buffers v3 (`protobuf`, `grpcio-tools`)** | Encodes `TelemetryEnvelope`, `FleetEvent`, and `BrainStateSnapshot` over NATS. | Strongly typed schema (`swarm.proto`), ~3–5× smaller payloads than JSON (162 bytes per full robot packet), and microsecond parse times across processes. |
| **ESP32 Edge Protocol** | **UDP Broadcast + WebSocket JSON** | LAN auto-discovery (`:4210`) + telemetry ingestion (`:8765`). | Kept 100% human-readable JSON on the ESP32 side so microcontroller firmware stays simple, debuggable, and backward compatible while the PC backend upgrades to binary Protobuf internally. |
| **Time-Series / OLAP DB** | **ClickHouse (`clickhouse-connect`)** | Stores recording sessions, raw high-frequency telemetry, and real-time 1-second materialized rollups. | Columnar storage compresses sensor arrays (`uwb_targets`, `uwb_distances`) heavily and computes exact `quantile(0.50/0.95/0.99)`, `stddevPop`, and A/B session comparisons in milliseconds—far faster than SQLite or Postgres for analytical scans. |
| **Metrics & Dashboards** | **Prometheus + Grafana** | Scrapes live counters/histograms from all 3 Python services every `2 s` and visualizes pipeline health. | Industry-standard observability: lets you immediately spot Wi-Fi packet loss (`swarm_dropped_seq_total`), NATS hop spikes (`brain_gateway_hop_latency_ms`), or brain loop overruns (`brain_loop_duration_ms`). |
| **API & UI Bridge** | **FastAPI + Uvicorn** | Serves REST (`/api/*`), Prometheus (`/metrics`), and throttled `25 Hz` WebSockets (`/ws/telemetry`). | Native `asyncio` integration with `nats-py`, automatic OpenAPI docs, and clean separation of non-real-time I/O via `asyncio.to_thread` for ClickHouse calls. |
| **Operator Frontend** | **React 18 + TypeScript + Vite + Tailwind CSS** | Live telemetry cards, SVG sparklines, Event Log, Session Recording, Replay, and A/B Analytics. | High-contrast dark engineering UI; incoming WebSocket frames are buffered in `useRef` and committed via `requestAnimationFrame` (`~20 FPS` cap) to prevent React render thrashing. |
| **Desktop Shell** | **Tauri v2** (`code/src-tauri/`) | Wraps the Vite build into a lightweight native Windows/macOS/Linux executable. | Uses the OS WebView instead of bundling Chromium (huge RAM savings) and declares sidecar binaries for future one-click packaging. |

---

## 4. Complete Port, Endpoint & NATS Subject Map

### Network & Infrastructure Ports

| Service | Port / URL | Protocol | Runs In | Purpose |
| --- | --- | --- | --- | --- |
| **UDP Discovery Beacon** | `UDP :4210` | UDP Broadcast | Native (`hardware_gateway`) | Broadcasts gateway IP & WS port every `1.5 s` |
| **ESP32 WebSocket Server** | `ws://0.0.0.0:8765` | WebSocket (JSON) | Native (`hardware_gateway`) | Robot registration & live sensor telemetry |
| **Gateway Metrics** | `http://localhost:9101/metrics` | HTTP (Prometheus) | Native (`hardware_gateway`) | Ingress packet & WS connection metrics |
| **Brain Metrics** | `http://localhost:9102/metrics` | HTTP (Prometheus) | Native (`swarm_brain`) | Loop duration, hop latency, active robot gauges |
| **App Service API / WS / Metrics** | `http://localhost:8000` | HTTP / WS / Prometheus | Native (`app_service`) | `/api/*`, `/ws/telemetry`, `/metrics` |
| **React Dev UI** | `http://localhost:5173` | HTTP (Vite) | Native (`frontend`) | Operator dashboard (proxies `/api` & `/ws` to `:8000`) |
| **NATS JetStream** | `nats://127.0.0.1:4222` (`:8222` monitor) | TCP / HTTP | Docker (`nats`) | Binary Protobuf message bus + JetStream persistence |
| **ClickHouse** | `http://127.0.0.1:8123` (`:9000` native) | HTTP / Native | Docker (`clickhouse`) | `swarm_cps` columnar database |
| **Prometheus** | `http://localhost:9090` | HTTP | Docker (`prometheus`) | Metrics scraper & TSDB |
| **Grafana** | `http://localhost:3000` | HTTP | Docker (`grafana`) | Pre-provisioned Observability Dashboard |

### NATS JetStream Subjects (`Stream: SWARM_TELEMETRY`)

| Subject | Payload Format | Publisher | Subscribers | Role |
| --- | --- | --- | --- | --- |
| `swarm.telemetry.<assigned_id>` | `TelemetryEnvelope` (Protobuf) | `hardware_gateway` | `swarm_brain` | Live robot sensor packets (`t_gateway_ns` stamped) |
| `swarm.replay.telemetry.<assigned_id>` | `TelemetryEnvelope` (Protobuf, `is_replay=true`) | `app_service` (`ReplayController`) | `swarm_brain` | Historical packets replayed from ClickHouse |
| `swarm.events.<assigned_id>` | `FleetEvent` (Protobuf) | `hardware_gateway` | `swarm_brain`, `app_service` | `REGISTERED`, `RECONNECTED`, `ONLINE`, `STALE`, `DISCONNECTED` |
| `swarm.brain.state` | `BrainStateSnapshot` (Protobuf) | `swarm_brain` | `app_service` | Consolidated 30 Hz fleet state (`t_brain_ns` stamped) |
| `swarm.admin.gateway` | `AdminRequest` / `AdminResponse` (JSON) | `app_service` (`REQ`) | `hardware_gateway` (`REP`) | Health probe, detected LAN IP, UDP beacon status |
| `swarm.admin.brain` | `AdminRequest` / `AdminResponse` (JSON) | `app_service` (`REQ`) | `swarm_brain` (`REP`) | Health probe & `set_mode` (`LIVE` ↔ `REPLAY`) |

---

## 5. Internal Workflows & Operational Logic

### Workflow A: Live Discovery, Registration & Hop-by-Hop Latency Pipeline

Every packet is stamped with epoch nanoseconds (`time.time_ns()`) at all three process boundaries so end-to-end and per-hop latencies are measured deterministically:
- `gateway_to_brain_ms = (t_brain_ns - t_gateway_ns) / 1e6`
- `brain_to_app_ms = (t_app_ns - t_brain_ns) / 1e6`
- `e2e_latency_ms = (t_app_ns - t_gateway_ns) / 1e6`

```mermaid
sequenceDiagram
    participant R as ESP32 / Mock Robot
    participant GW as hardware_gateway
    participant NATS as NATS JetStream
    participant BR as swarm_brain
    participant APP as app_service
    participant CH as ClickHouse
    participant UI as React UI

    loop Every 1.5s
        GW-->>R: UDP :4210 {"service":"swarm-cps-gateway", "ip":"<LAN_IP>", "ws_port":8765}
    end

    R->>GW: WS Connect + {"type":"register", "mac":"AA:BB:CC:DD:EE:01"}
    GW-->>R: {"type":"registered", "assigned_id":"ROBOT_01", "heartbeat_interval_ms":100, "watchdog_timeout_ms":300}
    GW-)NATS: FleetEvent (REGISTERED) -> swarm.events.ROBOT_01

    loop Live Sensor Stream (e.g., 20 Hz)
        R->>GW: JSON {seq, imu, encoders, uwb_ranges}
        GW->>GW: Validate Pydantic, stamp t_gateway_ns, inc Prometheus
        GW-)NATS: Protobuf TelemetryEnvelope -> swarm.telemetry.ROBOT_01
        NATS-)BR: Deliver TelemetryEnvelope
        BR->>BR: Stamp t_brain_ns, observe hop latency, call StateEstimator stub
    end

    loop Steady 30 Hz
        BR->>BR: Call FormationController & SafetySupervisor stubs
        BR-)NATS: Protobuf BrainStateSnapshot -> swarm.brain.state
        NATS-)APP: Deliver BrainStateSnapshot
        APP->>APP: Stamp t_app_ns, detect seq drops, update p50/p95/p99
        opt Recording Active
            APP->>CH: Batch insert every 1s or 500 rows
        end
    end

    loop Throttled 25 Hz
        APP-->>UI: WS JSON telemetry_snapshot (robots + live observability)
        UI->>UI: Buffer in useRef -> commit via rAF (~20 FPS)
    end
```

### Workflow B: Link Health Watchdog & Dynamic ID Retention

```mermaid
stateDiagram-v2
    [*] --> ONLINE : register handshake (assigns ROBOT_01..N)
    ONLINE --> STALE : 100ms watchdog sees > 500ms silence (STALE event)
    STALE --> ONLINE : Next telemetry packet arrives (ONLINE event)
    ONLINE --> DISCONNECTED : WebSocket closed (DISCONNECTED event)
    STALE --> DISCONNECTED : WebSocket closed (DISCONNECTED event)
    DISCONNECTED --> ONLINE : Same MAC reconnects -> retains same ROBOT_XX (RECONNECTED event)
```

- **Why MAC-to-ID retention matters:** If `ROBOT_02` temporarily loses Wi-Fi and reconnects, keeping its ID `ROBOT_02` preserves UWB peer-ranging references (`target_id: "ROBOT_02"`), ClickHouse per-robot time series, and future formation slot assignments.

### Workflow C: Session Recording, ClickHouse Materialized Views & Deterministic Replay

1. **Recording (`POST /api/sessions/start`):**
   - `ClickHouseStore` creates a `session_id` (`sess_YYYYMMDD_HHMMSS_<hex>`), inserts a `RECORDING` row into `swarm_cps.sessions`, and flips `swarm_recording_active` to `1`.
   - As `app_service` receives new `seq` packets from `swarm.brain.state`, it appends rows to an in-memory buffer and batch-inserts them into `swarm_cps.telemetry_raw` every **`1 second`** or **`500 rows`** (whichever comes first) via `asyncio.to_thread` so the event loop never stalls.
   - **Automatic Pre-Aggregation:** On every batch insert into `telemetry_raw`, ClickHouse's `telemetry_1s_mv` materialized view automatically aggregates per-second packet counts, `avg/p95/p99` E2E latency, IMU accel/gyro standard deviations, and UWB min/avg distances into `telemetry_1s_agg`.
   - **Clean Stop (`POST /api/sessions/stop` or `SIGINT`/`SIGTERM`):** Immediately flushes any remaining buffered rows and writes a `COMPLETED` version of the session row (`ReplacingMergeTree(updated_at)` automatically supersedes the `RECORDING` row).

2. **Deterministic Offline Replay (`POST /api/sessions/{id}/replay/start?speed=1.0`):**
   - `ReplayController` queries `telemetry_raw` ordered by `ts ASC` from ClickHouse.
   - Sends a NATS request `set_mode(mode="replay", session_id=...)` to `swarm.admin.brain`. `swarm_brain` isolates its replay fleet from live robots and listens to `swarm.replay.telemetry.>`.
   - Re-publishes the exact historical `TelemetryEnvelope` protobuf stream (with `is_replay=True`) preserving original inter-packet timing scaled by `speed` (`0.5x`, `1x`, `2x`).
   - `swarm_brain` processes the replayed stream identically to physical robots, and the React UI displays the `REPLAY <progress>%` badge while animating the historical fleet live—without needing any ESP32 hardware powered on!
   - When the replay finishes (or `POST /api/replay/stop` is called), `swarm_brain` automatically returns to `LIVE` mode.

---

## 6. Database Schema & Observability Reference

### ClickHouse Tables (`infra/clickhouse/init.sql`)
- **`swarm_cps.sessions` (`ReplacingMergeTree(updated_at)`):** Stores `session_id`, `name`, `started_at`, `ended_at`, `status` (`RECORDING`/`COMPLETED`), `notes`. `ReplacingMergeTree` allows append-only status updates without expensive SQL `UPDATE` mutations; queries use `FROM sessions FINAL`.
- **`swarm_cps.telemetry_raw` (`MergeTree`, `ORDER BY (session_id, assigned_id, ts)`):** Stores every sensor packet (`ax..gz`, `left/right_ticks`, `left/right_rpm`, `uwb_targets Array(String)`, `uwb_distances Array(Float32)`) plus hop latencies (`gateway_to_brain_ms`, `brain_to_app_ms`, `e2e_latency_ms`). Ordering by `(session_id, assigned_id, ts)` makes per-session analytics and replay scans nearly instantaneous.
- **`swarm_cps.telemetry_1s_agg` + `telemetry_1s_mv` (`AggregatingMergeTree`):** Real-time 1-second rollup storing ClickHouse aggregate states (`countState`, `avgState`, `quantileState(0.95/0.99)`, `stddevPopState`, `minState`) queried with `*Merge` functions.

### Prometheus Metrics Reference

| Process & Endpoint | Metric Name | Type | Labels | Meaning |
| --- | --- | --- | --- | --- |
| `hardware_gateway` (`:9101/metrics`) | `gateway_packets_in_total` | Counter | `assigned_id` | Valid telemetry packets received per robot |
| `hardware_gateway` (`:9101/metrics`) | `gateway_ws_connections` | Gauge | — | Currently open robot WebSocket connections |
| `hardware_gateway` (`:9101/metrics`) | `gateway_udp_beacons_total` | Counter | — | UDP discovery beacon broadcast rounds sent |
| `swarm_brain` (`:9102/metrics`) | `brain_loop_duration_ms` | Histogram | — | Execution time of the 30 Hz aggregation loop |
| `swarm_brain` (`:9102/metrics`) | `brain_gateway_hop_latency_ms` | Histogram | — | Hop latency from Gateway to Brain (`ms`) |
| `swarm_brain` (`:9102/metrics`) | `brain_active_robots` | Gauge | `status` | Robot count by `ONLINE` / `STALE` / `DISCONNECTED` |
| `app_service` (`:8000/metrics`) | `swarm_e2e_latency_ms` | Histogram | — | End-to-end latency Gateway → Brain → App (`ms`) |
| `app_service` (`:8000/metrics`) | `swarm_dropped_seq_total` | Counter | `assigned_id` | Detected missing sequence numbers per robot |
| `app_service` (`:8000/metrics`) | `swarm_clickhouse_rows_written_total` | Counter | — | Total telemetry rows batch-inserted to ClickHouse |
| `app_service` (`:8000/metrics`) | `swarm_recording_active` | Gauge | — | `1` when recording to ClickHouse, `0` when idle |

---

## 7. Repository Structure

```text
e22-3yp-Syncrobots/
├── docker-compose.yml                          # NATS JetStream, ClickHouse, Prometheus, Grafana
├── README.md                                   # Project overview & Windows 11 quick-start
├── .gitignore
├── infra/
│   ├── clickhouse/init.sql                     # swarm_cps DB, tables, and 1s materialized view
│   ├── prometheus/prometheus.yml               # Scrape targets via host.docker.internal
│   └── grafana/
│       ├── provisioning/datasources/           # Auto-wired Prometheus & ClickHouse datasources
│       ├── provisioning/dashboards/            # Auto-loaded dashboard provider
│       └── dashboards/swarm_cps_observability.json
└── code/
    ├── run_dev.py                              # Preflight infra check + launches 3 Python processes
    ├── ARCHITECTURE.md                         # This document
    ├── GUIDE.md                                # Wire protocol & simulator CLI guide
    ├── scripts/
    │   ├── compile_protos.py                   # Compiles swarm.proto -> backend/common/proto_gen/
    │   └── mock_robots.py                      # Interactive virtual ESP32 swarm (UDP + WS)
    ├── backend/
    │   ├── requirements.txt
    │   ├── common/
    │   │   ├── nats_bus.py                     # NATS JetStream connect, stream config, subjects, ports
    │   │   ├── schemas.py                      # ESP32 JSON & AdminRequest/Response Pydantic models
    │   │   ├── proto/swarm.proto               # Protobuf v3 IPC definitions
    │   │   └── proto_gen/swarm_pb2.py          # Generated Python Protobuf bindings
    │   ├── gateway/
    │   │   ├── network.py                      # Dynamic LAN IPv4 & subnet broadcast detection
    │   │   ├── registry.py                     # MAC -> ROBOT_XX allocator & rolling Hz tracker
    │   │   └── service.py                      # UDP beacon, WS server, watchdog, NATS pub, :9101 metrics
    │   ├── brain/
    │   │   ├── stubs.py                        # StateEstimator, FormationController, SafetySupervisor ABCs
    │   │   └── service.py                      # Live/Replay NATS sub, 30 Hz pub, :9102 metrics
    │   └── app_service/
    │       ├── clickhouse_store.py             # Batch writer, session CRUD, analytics & A/B compare
    │       ├── replay.py                       # Deterministic ClickHouse -> NATS replay controller
    │       └── service.py                      # FastAPI REST, WS (:8000), Prometheus (/metrics)
    ├── frontend/
    │   └── src/
    │       ├── types.ts                        # TypeScript interfaces matching backend payloads
    │       ├── hooks/useTelemetryStream.ts     # Auto-reconnecting WS with useRef + rAF throttling
    │       ├── App.tsx                         # Tab navigation (Live Fleet | Analytics & A/B)
    │       └── components/
    │           ├── HeaderBar.tsx               # Service pills, p50/p95/p99, throughput, recording controls
    │           ├── RobotCard.tsx               # Identity, IMU + sparklines, encoders, UWB bars
    │           ├── Sparkline.tsx               # Lightweight real-time SVG sparkline
    │           ├── EventLogDrawer.tsx          # Chronological fleet event sidebar
    │           └── AnalyticsPanel.tsx          # Session table, Replay, single report & A/B comparison
    └── src-tauri/                              # Tauri v2 desktop packaging & sidecar config
```

---

## 8. Developer Quick Start & How to Extend the Platform

### Running Locally on Windows 11
1. **Start Docker infrastructure (from repo root):**
   ```powershell
   docker compose up -d
   ```
2. **Start the 3 native Python services (from `code/`):**
   ```powershell
   .\.venv\Scripts\python.exe run_dev.py
   ```
3. **Simulate a 4-robot swarm (optional, from `code/`):**
   ```powershell
   .\.venv\Scripts\python.exe scripts\mock_robots.py --count 4 --rate 20
   ```
   Interactive commands: `list`, `add`, `off <n>`, `on <n>`, `freeze <n>` (tests `STALE` watchdog), `resume <n>`, `quit`.
4. **Start the React Operator Dashboard (from `code/frontend/`):**
   ```powershell
   npm install
   npm run dev
   ```
   - Operator UI: `http://localhost:5173`
   - Grafana Observability Dashboard: `http://localhost:3000`
   - Prometheus Targets: `http://localhost:9090/targets`
   - FastAPI Interactive Docs: `http://localhost:8000/docs`

### Common Development Workflows
- **Editing Protobuf Messages:** Modify `code/backend/common/proto/swarm.proto` and run `.\.venv\Scripts\python.exe scripts\compile_protos.py` from `code/`.
- **Adding Formation Control / State Estimation (Next Milestone):**
  1. Implement concrete subclasses of `StateEstimator`, `FormationController`, and `SafetySupervisor` in `code/backend/brain/` (replacing the pass-through stubs in `stubs.py`).
  2. Add a `MotorCommand` message to `swarm.proto`, publish commands from `swarm_brain` onto `swarm.commands.<assigned_id>`, and subscribe in `hardware_gateway` to forward JSON velocity/E-Stop packets over the robot's WebSocket.
  3. Test your control algorithm deterministically against real recorded ClickHouse runs using the built-in **Replay** button before deploying to physical ESP32 robots!
- **Adding a 2D Formation Canvas:** Reuse `useTelemetryStream.ts`'s `useRef` + `requestAnimationFrame` pattern to paint robot poses, target formation slots, and geofences at 60 FPS on an HTML5 Canvas without triggering React re-renders.
