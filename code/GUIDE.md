# Syncrobots Swarm CPS Platform — Complete Computer Engineering Guide

This guide explains the entire **Syncrobots / Multi-Robot Swarm Cyber-Physical System (CPS)** project from first principles. It is written for someone with foundational Computer Engineering knowledge (basic programming, networking fundamentals like IP/TCP/UDP, microcontrollers, and databases) so you can understand **not only what exists in the codebase right now, how it works internally, and how to operate it, but *why* every architectural and technology decision was made**.

---

## 1. The Big Picture: Ultimate Goal vs. What Is Built Right Now

To understand this codebase without getting confused, first separate **the final robotics research goal** from **the engineering platform currently implemented in code**.

### 1.1 The Final Research Goal (Why the Project Exists)
In multi-robot ("swarm") research, getting 3–10 robots to drive together in a geometric shape (formation control) usually requires either **GPS** (which fails indoors) or **motion-capture cameras** like Vicon/OptiTrack (which cost tens of thousands of dollars and lock you into one lab room).

The goal of this project ([README.md](../README.md), [docs/README.md](../docs/README.md)) is **infrastructure-free indoor formation control** using cheap, identical **ESP32 differential-drive robots** (~65 mm two-wheel chassis). Instead of cameras or GPS:
1. Each robot carries an **Ultra-Wideband (UWB)** radio module (**AiThinker BU-03 UWB sensor**) that measures the physical distance to neighbor robots using radio time-of-flight (**SDS-TWR**, Symmetric Double-Sided Two-Way Ranging).
2. Each robot carries an **MPU6050 6-DoF IMU** (3-axis accelerometer + 3-axis gyroscope) and **magnetic quadrature wheel encoders** on its left and right N20 motors to estimate wheel speed and heading changes.
3. Each follower robot tracks distances to **both** the global leader (`R_0`) and its immediate predecessor (`R_{i-1}`) to prevent *string instability* (where small speed errors amplify down a line of following robots, like traffic waves on a highway).

### 1.2 Why Build a "CPS Telemetry & Replay Platform" First?
If you jump straight into writing Kalman filters and motor controllers on four moving ESP32 robots, debugging is a nightmare:
- You cannot `printf`-debug four moving robots over USB cables at the same time.
- Wi-Fi packets drop, robots reboot, and you have no idea whether your robot swerved because of **noisy IMU data**, **a 300 ms Wi-Fi stall**, or **a bug in your control equation**.
- Every time you tweak a filter gain, you cannot test it against the *exact same* sensor noise twice because every physical robot run is slightly different.

Therefore, what is built right now in `code/` and `infra/` is the **Cyber-Physical System (CPS) Telemetry, Recording, Deterministic Replay, and Observability Backbone**:

| Capability | Status Today | Where It Lives |
| --- | --- | --- |
| **Zero-config Wi-Fi auto-discovery** (robots find the PC automatically) | **Implemented** | [robot-firmware/src/main.cpp](robot-firmware/src/main.cpp), [backend/gateway/service.py](backend/gateway/service.py) |
| **Dynamic MAC → `ROBOT_XX` ID assignment & reconnect retention** | **Implemented** | [backend/gateway/registry.py](backend/gateway/registry.py) |
| **Real MPU6050 IMU + Wheel Encoder drivers (plus fake-sensor test mode)** | **Implemented** (`USE_FAKE_SENSORS=1` enabled by default) | [robot-firmware/include/sensors.h](robot-firmware/include/sensors.h), [robot-firmware/include/config.h](robot-firmware/include/config.h) |
| **100 ms Link Watchdog (`ONLINE` / `STALE` / `DISCONNECTED`)** | **Implemented** | [backend/gateway/service.py](backend/gateway/service.py) |
| **3-Process isolated backend over NATS JetStream + Binary Protobuf** | **Implemented** | [backend/common/nats_bus.py](backend/common/nats_bus.py), [backend/common/proto/swarm.proto](backend/common/proto/swarm.proto) |
| **Nanosecond hop-by-hop latency & sequence-drop tracking** | **Implemented** | [backend/gateway/service.py](backend/gateway/service.py), [backend/brain/service.py](backend/brain/service.py), [backend/app_service/service.py](backend/app_service/service.py) |
| **High-speed ClickHouse recording, 1s rollups, and A/B run comparison** | **Implemented** | [backend/app_service/clickhouse_store.py](backend/app_service/clickhouse_store.py), [infra/clickhouse/init.sql](../infra/clickhouse/init.sql) |
| **Deterministic Offline Replay (0.5x / 1x / 2x) into `swarm_brain`** | **Implemented** | [backend/app_service/replay.py](backend/app_service/replay.py), [backend/brain/service.py](backend/brain/service.py) |
| **Interactive Virtual Swarm Simulator (no hardware needed)** | **Implemented** | [scripts/mock_robots.py](scripts/mock_robots.py) |
| **React Operator Dashboard + Prometheus + Grafana Dashboards** | **Implemented** | [frontend/package.json](frontend/package.json), [docker-compose.yml](../docker-compose.yml) |
| **Real AiThinker BU-03 UWB ranging driver & TDMA slot scheduling** | **Not implemented yet** (placeholder `0.0f` in firmware) | [robot-firmware/include/sensors.h](robot-firmware/include/sensors.h) |
| **Kalman Filter, Formation Control Law, Safety Gating, Motor PWM** | **Not implemented yet** (clean abstract classes/stubs ready) | [backend/brain/stubs.py](backend/brain/stubs.py) |

---

## 2. Core Architectural Decisions — *Why Is It Designed Like This?*

Before looking at individual libraries, look at the three big structural decisions in the system. Every file in the repository exists because of these three choices.

```mermaid
flowchart LR
    subgraph Edge["ESP32 Robots or Mock Simulator"]
        ESP["ESP32 Firmware / mock_robots.py"]
    end

    subgraph Host["Native Windows OS Processes (run_dev.py)"]
        GW["1. hardware_gateway (:4210 UDP, :8765 WS, :9101 Metrics)"]
        BR["2. swarm_brain (30 Hz State & Control Loop, :9102 Metrics)"]
        APP["3. app_service (:8000 REST + UI WS + Metrics)"]
    end

    subgraph Docker["Docker Containers (docker-compose.yml)"]
        NATS["NATS JetStream (:4222)"]
        CH["ClickHouse OLAP DB (:8123)"]
        PROM["Prometheus (:9090)"]
        GRAF["Grafana (:3000)"]
    end

    subgraph Browser["Operator UI"]
        UI["React + TypeScript Dashboard (:5173)"]
    end

    GW -. "UDP Broadcast Beacon" .-> ESP
    ESP == "WebSocket JSON" ==> GW
    GW == "Binary Protobuf" ==> NATS
    NATS == "Binary Protobuf" ==> BR
    BR == "Binary Protobuf (30 Hz)" ==> NATS
    NATS == "Binary Protobuf" ==> APP
    APP == "Async Batch Insert / SQL" ==> CH
    CH == "Historical Rows (Replay)" ==> APP
    APP == "Replay Protobuf" ==> NATS
    PROM -. "Scrapes /metrics every 2s" .-> GW & BR & APP
    PROM --> GRAF
    CH --> GRAF
    APP <== "REST + 25 Hz WebSocket JSON" ==> UI
```

### Decision 1: Why 3 Separate Python OS Processes Instead of 1 Python Program?
A beginner would write a single Python script that accepts ESP32 WebSockets, runs math, writes to a database, and serves a React web page. In a real-time robotics system, **a single Python process causes timing jitter** for two reasons:
1. **Python's GIL (Global Interpreter Lock):** Inside a single Python process, only one thread can execute Python bytecode at a time. Even with `asyncio` (cooperative multitasking), if one function spends 40 ms serializing a huge JSON response for the web UI or waiting on garbage collection, **everything else in that process pauses for 40 ms**.
2. **Real-Time Control Loop Stability:** A 30 Hz control/estimation loop must tick reliably every `33.3 ms`. If an operator clicks "Compare Sessions" in the UI, you never want database parsing or HTTP formatting to delay the robot control loop.

By splitting the backend into **three separate Operating System processes** launched by [run_dev.py](run_dev.py):
- **`hardware_gateway`** has its own Python interpreter and OS scheduling. Its *only* job is talking to robots over Wi-Fi and checking the 100 ms watchdog.
- **`swarm_brain`** has its own isolated Python interpreter. It does *zero* disk I/O, *zero* database queries, and *zero* HTTP serving. When heavy NumPy Extended Kalman Filters and potential-field math are added here, nothing in the UI or database can slow it down.
- **`app_service`** handles all "human-speed" and heavy I/O work: serving the React dashboard, batch-writing thousands of rows to ClickHouse, running analytics queries, and driving replay. If `app_service` restarts, `hardware_gateway` and `swarm_brain` keep running uninterrupted.

### Decision 2: Why a "Hybrid" Setup (Docker for Infra + Native Windows for Python)?
Why not put *everything* in Docker, or install *everything* natively on Windows?
- **Why databases/brokers belong in Docker ([docker-compose.yml](../docker-compose.yml)):** Installing and configuring ClickHouse, NATS JetStream, Prometheus, and Grafana manually on Windows 11 laptops for a 4-person student team is error-prone. With Docker Compose, `docker compose up -d` starts all four identically on every teammate's laptop with pre-created tables and dashboards.
- **Why the 3 Python services run natively on Windows:** On Windows 11, Docker Desktop runs containers inside a hidden **Linux Virtual Machine (WSL2)** behind a **NAT (Network Address Translation) virtual switch**.
  - **UDP Broadcast problem:** `hardware_gateway` broadcasts a UDP "I am here!" packet to `255.255.255.255` and the Wi-Fi `/24` subnet (e.g., `192.168.1.255`) on port `4210`. Inside a Docker container on Windows, `detect_local_ip()` sees Docker's internal virtual IP (`172.18.0.x`), and UDP broadcasts get trapped inside the Docker bridge network—physical ESP32 robots on the Wi-Fi hotspot never hear them.
  - Running Python natively on Windows gives `hardware_gateway` direct access to the laptop's real Wi-Fi network card, while connecting to NATS (`127.0.0.1:4222`) and ClickHouse (`127.0.0.1:8123`) over localhost TCP.
  - Conversely, Prometheus (inside Docker) scrapes metrics back from the native Windows Python processes using Docker's special DNS name `host.docker.internal` ([infra/prometheus/prometheus.yml](../infra/prometheus/prometheus.yml)).

### Decision 3: Why JSON at the Edges, but Binary Protobuf in the Middle?
Notice how data changes format as it travels:
- **ESP32 ↔ `hardware_gateway`:** **JSON over WebSockets**. Microcontrollers are hard to debug. When an ESP32 sends `{"type":"telemetry","seq":42,...}`, any teammate can print it on the Arduino Serial Monitor or test it with a Python script ([scripts/mock_robots.py](scripts/mock_robots.py)) without compiling C++ Protobuf code onto the ESP32.
- **`hardware_gateway` ↔ NATS ↔ `swarm_brain` ↔ `app_service`:** **Binary Protocol Buffers (`swarm.proto`)**. Once data enters the PC backend, messages fan out between processes at high rates (e.g., 4–10 robots × 20–50 Hz + 30 Hz full-fleet snapshots). Binary Protobuf shrinks payloads ~3–5×, enforces strict compile-time field types across processes, and serializes in microseconds in C-backed Python extensions.
- **`app_service` ↔ React Browser UI:** **JSON over WebSockets**. Web browsers natively parse JSON in C++ (`JSON.parse`) and TypeScript interfaces map to it directly without browser-side binary decoders.

---

## 3. Complete Technology Stack Explained (From First Principles)

### 3.1 Embedded & Edge Layer (ESP32 Firmware)

#### PlatformIO + Arduino Framework ([robot-firmware/platformio.ini](robot-firmware/platformio.ini))
- **What it is:** A professional C/C++ embedded build system (runs in VS Code or CLI) that pins library dependencies (`ArduinoJson`, `WebSockets`, `Adafruit MPU6050`) and compiles for multiple boards (`esp32dev` and `esp32-s3-devkitc-1`) from one codebase.
- **Why Arduino framework on ESP32:** Gives instant access to mature Wi-Fi (`WiFi.h`), UDP (`WiFiUdp.h`), I2C (`Wire.h`), and hardware interrupt APIs while running on top of Espressif's FreeRTOS under the hood.

#### Hardware Interrupts (`IRAM_ATTR`) & Quadrature Wheel Encoders ([robot-firmware/include/sensors.h](robot-firmware/include/sensors.h))
- **How encoders work:** Each N20 motor shaft has a magnetic disc and two Hall-effect sensors (**Channel A** and **Channel B**) placed 90° out of phase ("quadrature"). Every time the shaft rotates slightly, Channel A pulses `LOW → HIGH` (`RISING` edge). By checking whether Channel B is `HIGH` or `LOW` at that exact microsecond, the firmware knows whether the wheel spun **forward (`ticks++`)** or **backward (`ticks--`)**.
- **Why Interrupt Service Routines (`ISR`) in `IRAM`:** If `loop()` is busy sending a Wi-Fi packet (which can take several milliseconds), polling `digitalRead()` in `loop()` would miss hundreds of wheel pulses. `attachInterrupt(..., isrLeftEncoder, RISING)` tells the ESP32 hardware CPU to immediately pause `loop()`, execute `isrLeftEncoder()`, increment `volatile int32_t g_leftTicks`, and resume.
  - `IRAM_ATTR` places the ISR machine code in **Internal RAM** rather than external SPI Flash so it executes in nanoseconds and never crashes if Flash cache is busy.
  - `volatile` tells the C++ compiler *"this variable changes unexpectedly outside normal code flow—never cache it in a CPU register."*
  - When `readEncoders()` reads `g_leftTicks` in the main loop, it wraps the copy in `noInterrupts() ... interrupts()` (a critical section) so an interrupt cannot fire halfway through reading a 32-bit integer.

#### I2C Bus & MPU6050 6-DoF IMU ([robot-firmware/include/sensors.h](robot-firmware/include/sensors.h))
- **What it is:** **I2C** is a 2-wire synchronous serial bus (`SDA` data on GPIO 21, `SCL` clock on GPIO 22) connecting the ESP32 to the MPU6050 sensor chip.
- **What 6-DoF means:** 6 Degrees of Freedom = 3 linear accelerations (`ax, ay, az` in m/s²; at rest on a flat table, `az ≈ 9.81` due to gravity) + 3 angular velocities (`gx, gy, gz` converted from rad/s to deg/s by multiplying by `57.2957795`). For a flat-floor robot, **`gz` (yaw rate)** tells you how fast the robot is turning left or right.
- **Hardware filtering:** Configured to `±4G`, `±500 deg/s`, and an on-chip **21 Hz Digital Low-Pass Filter** (`MPU6050_BAND_21_HZ`) so high-frequency motor vibration doesn't alias into the readings.

#### UDP Broadcast vs. WebSockets ([robot-firmware/src/main.cpp](robot-firmware/src/main.cpp))
- **Why UDP for Discovery (`:4210`):** When you turn on 4 robots connected to a laptop/phone hotspot, the laptop's IP address changes from day to day. Hardcoding the PC's IP into C++ firmware and reflashing 4 robots every time Wi-Fi changes is painful. **UDP** supports **subnet broadcast**: the PC shouts one small packet to "everyone on this Wi-Fi network" every 1.5 seconds (`{"service":"swarm-cps-gateway","ip":"...","ws_port":8765}`). Every ESP32 listening on UDP port `4210` hears it and learns the PC's IP automatically.
- **Why WebSockets for Telemetry (`:8765`):** Raw HTTP has huge header overhead per packet, raw TCP forces you to invent your own packet framing, and raw UDP gives no instant notification when a robot powers off. **WebSockets** upgrade a single persistent TCP connection into a framed, bidirectional, low-overhead message pipe with clean message boundaries and disconnect detection.

---

### 3.2 Inter-Process Communication (IPC) & Serialization Layer

#### NATS & NATS JetStream ([backend/common/nats_bus.py](backend/common/nats_bus.py))
- **What a Message Broker is:** Instead of Process A opening direct sockets to Process B and Process C (which gets fragile when processes start in different orders or crash), every process connects to one central post office (**NATS Server** on TCP port `4222`).
- **Subject-Based Pub/Sub:** Publishers send bytes to a hierarchical string address called a **subject**, like `swarm.telemetry.ROBOT_01`. Subscribers listen to exact subjects (`swarm.brain.state`) or wildcards (`swarm.telemetry.>` meaning *"give me telemetry from ALL robots"*). Publishers and subscribers don't need to know each other's IP or PID.
- **Request-Reply RPC:** `app_service` sends a `status` or `set_mode` request to `swarm.admin.brain` and waits up to `600 ms` for `swarm_brain` to reply on a temporary inbox subject.
- **What JetStream adds:** Core NATS is fire-and-forget in RAM. **JetStream** adds built-in disk persistence. On startup, `ensure_jetstream_stream()` creates a file-backed stream `SWARM_TELEMETRY` (retaining up to 24 hours / 512 MiB on disk) capturing `swarm.telemetry.>`, `swarm.events.>`, `swarm.brain.state`, and `swarm.replay.telemetry.>`.
- **Why NATS instead of ZeroMQ or Kafka?**
  - **ZeroMQ** (used in the earlier prototype) is brokerless point-to-point sockets with rigid port wiring (`5555..5558`), no persistence, and slow-joiner issues.
  - **Apache Kafka** requires gigabytes of JVM RAM—far too heavy for a local student laptop.
  - **NATS** is a lightweight ~20 MB Go binary in Docker handling millions of messages/sec with sub-millisecond latency, wildcard routing, request-reply, and JetStream persistence built in.

#### Protocol Buffers v3 (`Protobuf`) ([backend/common/proto/swarm.proto](backend/common/proto/swarm.proto), [scripts/compile_protos.py](scripts/compile_protos.py))
- **What it is:** Google's binary data serialization format. You write a strict contract once in `swarm.proto` defining field names, types (`double`, `int64`, `uint64`, `string`, `repeated`), and numeric field tags (`= 1`, `= 2`, ...). Running `python scripts/compile_protos.py` invokes `grpc_tools.protoc` to generate `backend/common/proto_gen/swarm_pb2.py`.
- **Why it is faster and safer than JSON:** In JSON, field names are repeated as ASCII text on every packet and floats are converted to base-10 strings. In Protobuf, field names are never sent over the wire—only a 1-byte tag followed by raw IEEE-754 binary bytes. A full robot telemetry packet shrinks to ~160 bytes, parses in microseconds, and enforces compile-time schema agreement across processes.

---

### 3.3 Time-Series Storage & Analytics Layer

#### ClickHouse OLAP Database ([infra/clickhouse/init.sql](../infra/clickhouse/init.sql), [backend/app_service/clickhouse_store.py](backend/app_service/clickhouse_store.py))
- **Row-Oriented (OLTP) vs. Column-Oriented (OLAP) Databases:**
  - Traditional databases (PostgreSQL, MySQL, SQLite) store data **row-by-row** on disk. Computing percentiles or standard deviations over 200,000 recorded robot packets forces the disk to read all 20 columns of every row.
  - **ClickHouse** stores each column in its own contiguous, compressed file on disk (`ts.bin`, `ax.bin`, `e2e_latency_ms.bin`, `uwb_distances.bin`). Scanning `e2e_latency_ms` across 500,000 packets reads only a few hundred kilobytes sequentially and computes exact quantiles and standard deviations in milliseconds.
- **Three Special ClickHouse Table Engines Used Here:**
  1. **`MergeTree` (`telemetry_raw`):** Append-only high-speed table sorted physically on disk by `ORDER BY (session_id, assigned_id, ts)`. Variable-number UWB neighbors are stored in parallel array columns: `uwb_targets Array(String)` and `uwb_distances Array(Float32)`.
  2. **`ReplacingMergeTree(updated_at)` (`sessions`):** Columnar databases avoid in-place `UPDATE` mutations. When recording starts, `app_service` inserts `(sess_123, 'RECORDING', updated_at=T1)`. When recording stops, it inserts a second row `(sess_123, 'COMPLETED', ended_at=T2, updated_at=T2)`. Queries use `FROM swarm_cps.sessions FINAL` so ClickHouse deduplicates by `session_id` and returns only the latest row.
  3. **`AggregatingMergeTree` + `MATERIALIZED VIEW` (`telemetry_1s_agg` + `telemetry_1s_mv`):** On every batch insert into `telemetry_raw`, ClickHouse automatically buckets rows by second (`toStartOfSecond(ts)`) and stores partial aggregate states (`countState`, `avgState`, `quantileState(0.95)`, `stddevPopState`, `minState`) in `telemetry_1s_agg`. Reading 1-second rollups uses `*Merge` functions instead of rescanning raw packets.

---

### 3.4 Observability Layer (Monitoring the Pipeline Itself)

#### Prometheus + Grafana ([infra/prometheus/prometheus.yml](../infra/prometheus/prometheus.yml), [infra/grafana/dashboards/swarm_cps_observability.json](../infra/grafana/dashboards/swarm_cps_observability.json))
- **Why Observability is separate from ClickHouse:** ClickHouse only records robot sensor data *when the operator clicks "Start Recording"*. **Prometheus** monitors the health of the software pipeline *24/7, even when idle*.
- **Pull / Scraping Model:** Each Python process exposes `/metrics` (`:9101` Gateway, `:9102` Brain, `:8000` App Service). Every **2 seconds**, Prometheus scrapes all three endpoints.
- **Three Metric Types Used:**
  - **Counter** (monotonically increasing, e.g., `gateway_packets_in_total`, `swarm_dropped_seq_total`): Prometheus computes live rates via `rate(...[15s])`.
  - **Gauge** (instantaneous value, e.g., `gateway_ws_connections`, `brain_active_robots{status="ONLINE"}`, `swarm_recording_active`).
  - **Histogram** (latency buckets, e.g., `swarm_e2e_latency_ms`, `brain_loop_duration_ms`, `brain_gateway_hop_latency_ms`): Lets Grafana compute **p50 (median), p95, and p99 tail latencies** via `histogram_quantile(...)`. Tail latency (p99) catches dangerous control stalls that averages hide.
- **Grafana (`:3000`):** Auto-provisioned with both Prometheus and ClickHouse datasources and a 10-panel **Swarm CPS Pipeline Observability** dashboard refreshing every 2 s.

---

### 3.5 Application Bridge & Operator UI Layer

#### FastAPI + Uvicorn + `asyncio.to_thread` ([backend/app_service/service.py](backend/app_service/service.py))
- `app_service` runs a single-threaded `asyncio` event loop handling 30 Hz NATS ingestion and 25 Hz browser WebSockets. Because `clickhouse_connect` uses synchronous HTTP I/O, every ClickHouse insert and query in `clickhouse_store.py` is wrapped in `await asyncio.to_thread(...)` so database calls never freeze the live WebSocket stream.

#### React 18 + TypeScript + Vite + Tailwind CSS ([frontend/src/hooks/useTelemetryStream.ts](frontend/src/hooks/useTelemetryStream.ts))
- Calling React `setState()` inside `ws.onmessage` on every incoming frame causes UI lag ("render thrashing").
- Instead, `ws.onmessage` writes incoming frames silently into **mutable refs (`pendingFrameRef`, `derivedRef`)** and updates rolling 32-sample IMU sparklines and encoder tick deltas (`Δticks`).
- A `window.requestAnimationFrame(commitLoop)` loop synchronized with the monitor refresh cycle commits buffered state into React at most once every `50 ms` (**20 FPS cap**).

#### Tauri v2 Desktop Shell ([src-tauri/tauri.conf.json](src-tauri/tauri.conf.json))
- Packages the Vite frontend (`frontend/dist`) into a native desktop app using the OS's built-in WebView2 instead of bundling Chromium. Currently configured as a minimal shell declaring future PyInstaller/Nuitka sidecar binaries (`hardware-gateway`, `swarm-brain`, `app-service`).

---

## 4. How Every Functionality Works Internally (End-to-End Lifecycles)

### 4.1 Zero-Config Discovery & Dynamic `ROBOT_XX` Registration
1. **Gateway Beacon:** `detect_local_ip()` ([backend/gateway/network.py](backend/gateway/network.py)) queries the OS routing table for the active LAN IPv4 address without sending network traffic, computes `255.255.255.255` + the `/24` subnet broadcast, and `_udp_beacon_loop()` broadcasts every `1.5 s` on UDP `:4210`:
   ```json
   {
     "service": "swarm-cps-gateway",
     "ip": "192.168.137.1",
     "ws_port": 8765,
     "protocol_version": 1
   }
   ```
2. **Connect & Register:** The ESP32 or `mock_robots.py` opens `ws://<ip>:<ws_port>/` and must send within `5.0 s`:
   ```json
   {"type": "register", "mac": "AA:BB:CC:DD:EE:01"}
   ```
3. **Receive Assigned ID (with MAC Retention):** `FleetRegistry.register()` ([backend/gateway/registry.py](backend/gateway/registry.py)) normalizes the MAC. First-time MACs receive sequential `ROBOT_01`, `ROBOT_02`, ... and emit `REGISTERED`. Reconnecting MACs **retain their exact previous `ROBOT_XX` ID** (preserving UWB neighbor references and ClickHouse time-series continuity) and emit `RECONNECTED`. Gateway replies:
   ```json
   {
     "type": "registered",
     "assigned_id": "ROBOT_01",
     "heartbeat_interval_ms": 100,
     "watchdog_timeout_ms": 300
   }
   ```
4. **Stream Telemetry:** The robot streams JSON packets (both nested `payload` wrapper from ESP32 and flat format from `mock_robots.py` are accepted by `hardware_gateway`):
   ```json
   {
     "type": "telemetry",
     "payload": {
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
   }
   ```

### 4.2 Live Sensor Pipeline & Nanosecond Latency Stamping
All 3 processes share the host PC's epoch nanosecond clock (`time.time_ns()`), allowing exact hop-by-hop measurement with zero clock skew:

```mermaid
sequenceDiagram
    participant R as ESP32 / Mock Robot
    participant GW as 1. hardware_gateway
    participant NATS as NATS (:4222)
    participant BR as 2. swarm_brain
    participant APP as 3. app_service
    participant UI as React UI (:5173)

    R->>GW: WS JSON telemetry (seq, imu, encoders, uwb_ranges)
    Note over GW: Stamp t_gateway_ns, validate Pydantic, compute 1s Hz
    GW-)NATS: Protobuf TelemetryEnvelope -> swarm.telemetry.ROBOT_01
    NATS-)BR: Deliver TelemetryEnvelope
    Note over BR: Stamp t_brain_ns, observe gw->brain hop ms, estimator.update()
    loop Steady 30 Hz (every 33.3 ms)
        Note over BR: controller.compute_commands(), safety.check_constraints()
        BR-)NATS: Protobuf BrainStateSnapshot -> swarm.brain.state
    end
    NATS-)APP: Deliver BrainStateSnapshot
    Note over APP: Stamp t_app_ns, compute e2e_ms, detect seq drops, enqueue to ClickHouse
    loop Steady 25 Hz (every 40 ms)
        APP-->>UI: WS JSON telemetry_snapshot
    end
    Note over UI: Buffer in useRef -> commit via rAF every 50 ms (20 FPS)
```

### 4.3 Link-Health Watchdog & Fleet Event Log
Because TCP sockets over Wi-Fi can hang silently for 10–30 seconds when a robot loses power or range, `_watchdog_loop()` in [backend/gateway/service.py](backend/gateway/service.py) checks all robots every **`100 ms`**:
- Silent `> 500 ms` while `ONLINE` → flips to **`STALE`** and publishes `STALE` to `swarm.events.<id>`.
- Next packet arrives → flips back to **`ONLINE`** and publishes `ONLINE`.
- WebSocket closes → flips to **`DISCONNECTED`** and publishes `DISCONNECTED`.
- `app_service` pushes `FleetEvent` messages immediately (unthrottled) to the React [EventLogDrawer.tsx](frontend/src/components/EventLogDrawer.tsx).

### 4.4 Session Recording, Analytics & A/B Comparison
- **Recording (`POST /api/sessions/start` → `POST /api/sessions/stop`):** `ClickHouseStore` buffers telemetry rows in memory and batch-inserts every **1.0 second** or **500 rows** (whichever comes first) into `swarm_cps.telemetry_raw`, automatically populating the `telemetry_1s_mv` materialized view. Stopping recording (or pressing `Ctrl+C`) flushes all remaining rows and writes the `COMPLETED` session record.
- **Single-Session Analytics (`GET /api/sessions/{id}/analytics`):** Computes per-robot and fleet-wide packet counts, rates, dropped sequences (`(max(seq) - min(seq) + 1) - uniqExact(seq)`), `p50/p95/p99` latency, hop averages, IMU noise floor (`stddevPop(ax/ay/az/gz)`), and UWB `min/avg/max`.
- **A/B Comparison (`GET /api/sessions/compare?a=&b=`):** Queries Run A and Run B concurrently and computes color-coded deltas (`Run B - Run A`).

### 4.5 Deterministic Offline Replay
1. Clicking **Replay** (`POST /api/sessions/{id}/replay/start?speed=1.0`) loads ordered `telemetry_raw` rows from ClickHouse.
2. `ReplayController` sends a NATS admin RPC (`set_mode: replay`) to `swarm.admin.brain`. `swarm_brain` switches from `live_fleet` to an isolated `replay_fleet` dictionary.
3. Historical `TelemetryEnvelope(is_replay=True)` protobufs are published onto `swarm.replay.telemetry.<id>` preserving original inter-packet gaps scaled by `speed` (`0.5x`, `1.0x`, `2.0x`; gaps capped at `0.5 s`).
4. `swarm_brain` runs the replayed stream through its estimation/control/safety hooks identically to physical hardware while the React UI displays `REPLAY <pct>%`.
5. On completion or `POST /api/replay/stop`, `swarm_brain` returns to `LIVE` mode.

---

## 5. Ports & NATS Subjects Reference

| Port | Protocol | Owner | Purpose |
| --- | --- | --- | --- |
| `UDP :4210` | UDP Broadcast | `hardware_gateway` | Discovery beacon (`1.5 s` interval) |
| `TCP :8765` | WebSocket (JSON) | `hardware_gateway` | Robot registration & live sensor stream |
| `TCP :4222` (`:8222` HTTP) | NATS / JetStream | Docker `nats` | Protobuf IPC bus (`SWARM_TELEMETRY` stream) |
| `TCP :8123` (`:9000` native) | HTTP / ClickHouse | Docker `clickhouse` | `swarm_cps` database |
| `TCP :8000` | HTTP + WS | `app_service` | REST `/api/*`, UI `/ws/telemetry`, Prometheus `/metrics` |
| `TCP :9101` | HTTP | `hardware_gateway` | Prometheus `/metrics` |
| `TCP :9102` | HTTP | `swarm_brain` | Prometheus `/metrics` |
| `TCP :9090` | HTTP | Docker `prometheus` | Metrics TSDB & target status |
| `TCP :3000` | HTTP | Docker `grafana` | Auto-provisioned Pipeline Observability Dashboard |
| `TCP :5173` | HTTP | Vite (`frontend`) | React Operator Dashboard |

---

## 6. How to Operate the System Step-by-Step

### Prerequisites
- **Docker Desktop** (for NATS, ClickHouse, Prometheus, Grafana)
- **Python 3.11+** (virtual environment at `code/.venv`)
- **Node.js 20+** and **npm 10+**
- *(Optional, for firmware)* **PlatformIO** (VS Code extension or CLI)
- *(Optional, for desktop packaging)* **Rust + Cargo** and `@tauri-apps/cli`

### 1. Start Docker Infrastructure (from repo root)
```powershell
docker compose up -d
docker compose ps
```

### 2. Start the 3 Native Python Services (from `code/`)
```powershell
.\.venv\Scripts\Activate.ps1
pip install -r backend/requirements.txt

# (Only needed after editing backend/common/proto/swarm.proto)
python scripts/compile_protos.py

# Launch hardware_gateway, swarm_brain, and app_service
python run_dev.py
```
Press `Ctrl+C` at any time to stop all three processes cleanly and flush any active ClickHouse recording.

### 3. Start the React Operator Dashboard (in Terminal 2, from `code/frontend/`)
```powershell
npm install
npm run dev
```
Open **`http://localhost:5173`**. Confirm `Gateway`, `Brain`, `App`, and `ClickHouse` pills are green.

### 4. Connect Robots (Simulator or Physical ESP32s)
- **Virtual Swarm Simulator (in Terminal 3, from `code/`):**
  ```powershell
  .\.venv\Scripts\Activate.ps1
  python scripts/mock_robots.py --count 4 --rate 20
  ```
  Interactive simulator commands:
  - `list` — display virtual robots, assigned IDs, MACs, and states
  - `add` — spawn an additional robot dynamically
  - `off <n>` — disconnect robot `#n` (tests `DISCONNECTED`)
  - `on <n>` — reconnect robot `#n` (verifies MAC retains `ROBOT_XX`)
  - `freeze <n>` — pause packets while keeping WS open (tests `> 500 ms` `STALE` watchdog)
  - `resume <n>` — resume packets (tests recovery back to `ONLINE`)
  - `quit` — exit cleanly

- **Physical ESP32 Firmware (`code/robot-firmware/`):**
  1. Set `WIFI_SSID` and `WIFI_PASS` in `include/config.h` to match the hotspot/LAN your PC is connected to.
  2. Keep `#define USE_FAKE_SENSORS 1` for bare-board networking tests, or set `0` when MPU6050 (SDA=21, SCL=22) and encoders (32/33, 25/26) are wired.
  3. Flash with PlatformIO (`pio run -t upload -e esp32dev` or `-e esp32-s3-devkitc-1`).

### 5. Record, Compare, Replay & Monitor
1. Enter a session name in the header bar and click **Start Recording** → **Stop Recording**.
2. Open the **Analytics & A/B** tab to inspect per-robot metrics, compare two sessions side by side, or **Replay** a recorded session at `0.5x` / `1.0x` / `2.0x` with no hardware connected.
3. Click **Grafana** (`http://localhost:3000`) to inspect live Prometheus latency histograms and packet rates.

---

## 7. Known Implementation Quirks & Developer Extension Guide

### Current Quirks to Be Aware Of
1. **30 Hz Snapshot Bottleneck for Recording & Drop Detection ([backend/app_service/service.py](backend/app_service/service.py)):** `app_service` currently records rows and detects missing `seq` numbers from `swarm.brain.state` (30 Hz) rather than directly from `swarm.telemetry.>`. If robots ever stream faster than 30 Hz (or Wi-Fi jitter delivers two packets within 33 ms), `swarm_brain` overwrites the older packet in `live_fleet` before publishing, causing missed ClickHouse rows and false dropped-sequence counts. For higher-rate sensors, subscribe a dedicated recorder directly to `swarm.telemetry.>`.
2. **One-Way Data Flow:** No `MotorCommand` / E-Stop reverse path (`swarm_brain → hardware_gateway → ESP32`) exists yet.
3. **ClickHouse Writer Pooling ([backend/app_service/clickhouse_store.py](backend/app_service/clickhouse_store.py)):** Opens a fresh HTTP client per flush/query and drops a batch on transient insert failure rather than retrying.
4. **Watchdog Timeout Mismatch:** `RobotRegisterAck` advertises `watchdog_timeout_ms=300` while `hardware_gateway` enforces `STALE_TIMEOUT_S = 0.500` (500 ms).
5. **Submodules:** `software/Swarm-Mapper` and `software/Simulation (4 Robots)` require `git submodule update --init --recursive` to populate.

### Next Milestones (Where to Plug In New Features)
1. **UWB Ranging & Motor Control (Firmware):** Integrate AiThinker BU-03 SPI driver + SDS-TWR + TDMA slot scheduling inside `RobotSensors::readUwbRanges()`, add MX1508 PWM motor control, and parse incoming velocity/E-Stop JSON commands in `onWebSocketEvent()` with an on-robot timeout fail-safe.
2. **Estimation, Formation Control & Safety (`backend/brain/`):** Implement concrete subclasses of `StateEstimator`, `FormationController`, and `SafetySupervisor` (replacing the pass-through stubs in `backend/brain/stubs.py`), add a `MotorCommand` message to `swarm.proto`, and validate them deterministically against recorded ClickHouse runs using Replay before driving physical robots.
3. **2D Formation Canvas (`frontend/`):** Add an HTML5 `<canvas>` view driven by the existing `useRef` + `requestAnimationFrame` pattern to render estimated $(x, y, \theta)$ poses, UWB links, and formation tracking errors at 60 FPS.
