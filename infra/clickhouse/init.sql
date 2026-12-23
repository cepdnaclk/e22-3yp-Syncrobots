CREATE DATABASE IF NOT EXISTS swarm_cps;

CREATE TABLE IF NOT EXISTS swarm_cps.sessions
(
    session_id       String,
    name             String,
    started_at       DateTime64(3, 'UTC'),
    ended_at         Nullable(DateTime64(3, 'UTC')),
    status           LowCardinality(String),
    notes            String DEFAULT '',
    swarm_size       UInt16 DEFAULT 0,
    environment      String DEFAULT '',
    wifi_channel     String DEFAULT '',
    firmware_version String DEFAULT '',
    software_version String DEFAULT '',
    tags             Array(String) DEFAULT [],
    updated_at       DateTime64(3, 'UTC') DEFAULT now64(3)
)
ENGINE = ReplacingMergeTree(updated_at)
ORDER BY (session_id);

CREATE TABLE IF NOT EXISTS swarm_cps.telemetry_raw
(
    session_id          String,
    ts                  DateTime64(6, 'UTC'),
    assigned_id         LowCardinality(String),
    mac                 String,
    seq                 UInt64,
    ax                  Float32,
    ay                  Float32,
    az                  Float32,
    gx                  Float32,
    gy                  Float32,
    gz                  Float32,
    left_ticks          Int64,
    right_ticks         Int64,
    left_rpm            Float32,
    right_rpm           Float32,
    uwb_targets         Array(String),
    uwb_distances       Array(Float32),
    gateway_to_brain_ms Float32,
    brain_to_app_ms     Float32,
    e2e_latency_ms      Float32
)
ENGINE = MergeTree
ORDER BY (session_id, assigned_id, ts);

CREATE TABLE IF NOT EXISTS swarm_cps.telemetry_1s_agg
(
    session_id         String,
    assigned_id        LowCardinality(String),
    bucket_sec         DateTime('UTC'),
    packet_count       AggregateFunction(count, UInt64),
    avg_e2e_latency_ms AggregateFunction(avg, Float32),
    p95_e2e_latency_ms AggregateFunction(quantile(0.95), Float32),
    p99_e2e_latency_ms AggregateFunction(quantile(0.99), Float32),
    accel_ax_std       AggregateFunction(stddevPop, Float32),
    accel_ay_std       AggregateFunction(stddevPop, Float32),
    accel_az_std       AggregateFunction(stddevPop, Float32),
    gyro_gz_std        AggregateFunction(stddevPop, Float32),
    min_uwb_distance_m AggregateFunction(min, Nullable(Float32)),
    avg_uwb_distance_m AggregateFunction(avg, Nullable(Float32))
)
ENGINE = AggregatingMergeTree
ORDER BY (session_id, assigned_id, bucket_sec);

CREATE MATERIALIZED VIEW IF NOT EXISTS swarm_cps.telemetry_1s_mv
TO swarm_cps.telemetry_1s_agg
AS
SELECT
    session_id,
    assigned_id,
    toStartOfSecond(ts) AS bucket_sec,
    countState(seq) AS packet_count,
    avgState(e2e_latency_ms) AS avg_e2e_latency_ms,
    quantileState(0.95)(e2e_latency_ms) AS p95_e2e_latency_ms,
    quantileState(0.99)(e2e_latency_ms) AS p99_e2e_latency_ms,
    stddevPopState(ax) AS accel_ax_std,
    stddevPopState(ay) AS accel_ay_std,
    stddevPopState(az) AS accel_az_std,
    stddevPopState(gz) AS gyro_gz_std,
    minState(if(notEmpty(uwb_distances), toNullable(arrayMin(uwb_distances)), CAST(NULL, 'Nullable(Float32)'))) AS min_uwb_distance_m,
    avgState(if(notEmpty(uwb_distances), toNullable(toFloat32(arrayAvg(uwb_distances))), CAST(NULL, 'Nullable(Float32)'))) AS avg_uwb_distance_m
FROM swarm_cps.telemetry_raw
GROUP BY session_id, assigned_id, bucket_sec;

CREATE TABLE IF NOT EXISTS swarm_cps.system_events
(
    event_id   String,
    ts         DateTime64(3, 'UTC'),
    component  LowCardinality(String),
    robot_id   LowCardinality(String),
    severity   LowCardinality(String),
    category   LowCardinality(String),
    event_type LowCardinality(String),
    message    String,
    details    String DEFAULT '{}'
)
ENGINE = MergeTree
ORDER BY (ts, component, severity);
