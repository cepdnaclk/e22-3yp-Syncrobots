#include <Arduino.h>
#include <WiFi.h>
#include <WiFiUdp.h>
#include <ArduinoJson.h>
#include <WebSocketsClient.h>

#include "config.h"
#include "sensors.h"

enum class NetState {
    WIFI_CONNECTING,
    UDP_DISCOVERING,
    WS_CONNECTING,
    WS_REGISTERING,
    WS_STREAMING
};

NetState g_state = NetState::WIFI_CONNECTING;

WiFiUDP g_udp;
WebSocketsClient g_ws;
RobotSensors g_sensors;

String g_gatewayIp = "";
uint16_t g_gatewayPort = 0;
String g_assignedId = "";
uint32_t g_telemetryIntervalMs = DEFAULT_TELEMETRY_INTERVAL_MS;
uint32_t g_seq = 0;
uint32_t g_lastTelemetryMs = 0;

void sendRegisterHandshake() {
    JsonDocument doc;
    doc["type"] = "register";
    doc["mac"] = WiFi.macAddress();

    String payload;
    serializeJson(doc, payload);
    g_ws.sendTXT(payload);
    Serial.printf("[WS] Sent register: %s\n", payload.c_str());
}

void sendTelemetryPacket() {
    ImuReading imu = g_sensors.readImu();
    EncoderReading enc = g_sensors.readEncoders();
    UwbRange uwb[2];
    g_sensors.readUwbRanges(g_assignedId, uwb);

    JsonDocument doc;
    doc["type"] = "telemetry";

    JsonObject p = doc["payload"].to<JsonObject>();
    p["seq"] = ++g_seq;

    JsonObject imuObj = p["imu"].to<JsonObject>();
    JsonObject accelObj = imuObj["accel"].to<JsonObject>();
    accelObj["ax"] = imu.ax;
    accelObj["ay"] = imu.ay;
    accelObj["az"] = imu.az;

    JsonObject gyroObj = imuObj["gyro"].to<JsonObject>();
    gyroObj["gx"] = imu.gx;
    gyroObj["gy"] = imu.gy;
    gyroObj["gz"] = imu.gz;

    JsonObject encObj = p["encoders"].to<JsonObject>();
    encObj["left_ticks"] = enc.left_ticks;
    encObj["right_ticks"] = enc.right_ticks;
    encObj["left_rpm"] = enc.left_rpm;
    encObj["right_rpm"] = enc.right_rpm;

    JsonArray uwbArr = p["uwb_ranges"].to<JsonArray>();
    for (int i = 0; i < 2; i++) {
        JsonObject r = uwbArr.add<JsonObject>();
        r["target_id"] = uwb[i].target_id;
        r["distance_m"] = uwb[i].distance_m;
    }

    String out;
    serializeJson(doc, out);
    g_ws.sendTXT(out);
}

void onWebSocketEvent(WStype_t type, uint8_t* payload, size_t length) {
    switch (type) {
        case WStype_CONNECTED:
            Serial.println("[WS] Connected to gateway");
            g_state = NetState::WS_REGISTERING;
            sendRegisterHandshake();
            break;

        case WStype_TEXT: {
            JsonDocument doc;
            DeserializationError err = deserializeJson(doc, payload, length);
            if (err) {
                Serial.printf("[WS] JSON parse error: %s\n", err.c_str());
                return;
            }

            if (doc["assigned_id"].is<const char*>()) {
                g_assignedId = doc["assigned_id"].as<String>();
                if (doc["heartbeat_interval_ms"].is<uint32_t>()) {
                    g_telemetryIntervalMs = doc["heartbeat_interval_ms"].as<uint32_t>();
                }
                g_seq = 0;
                g_lastTelemetryMs = millis();
                g_state = NetState::WS_STREAMING;
                Serial.printf("[WS] Registered as %s (interval=%u ms)\n",
                              g_assignedId.c_str(), g_telemetryIntervalMs);
            }
            break;
        }

        case WStype_DISCONNECTED:
            Serial.println("[WS] Disconnected from gateway -> returning to UDP discovery");
            g_assignedId = "";
            g_ws.disconnect();
            g_udp.begin(UDP_BEACON_PORT);
            g_state = NetState::UDP_DISCOVERING;
            break;

        default:
            break;
    }
}

void handleUdpDiscovery() {
    int packetSize = g_udp.parsePacket();
    if (packetSize <= 0) return;

    char buf[256];
    int len = g_udp.read(buf, sizeof(buf) - 1);
    if (len <= 0) return;
    buf[len] = '\0';

    JsonDocument doc;
    if (deserializeJson(doc, buf)) return;

    const char* svc = doc["service"] | "";
    if (strcmp(svc, EXPECTED_SERVICE_NAME) != 0) return;

    g_gatewayIp = doc["ip"].as<String>();
    g_gatewayPort = doc["ws_port"].as<uint16_t>();

    if (g_gatewayIp.length() > 0 && g_gatewayPort > 0) {
        Serial.printf("[UDP] Discovered gateway at ws://%s:%u\n",
                      g_gatewayIp.c_str(), g_gatewayPort);
        g_udp.stop();
        g_ws.begin(g_gatewayIp, g_gatewayPort, "/");
        g_ws.onEvent(onWebSocketEvent);
        g_ws.setReconnectInterval(2000);
        g_state = NetState::WS_CONNECTING;
    }
}

void setup() {
    Serial.begin(115200);
    delay(500);
    Serial.println("\n=== Swarm Robot Firmware Boot ===");

    g_sensors.init();

    WiFi.mode(WIFI_STA);
    WiFi.begin(WIFI_SSID, WIFI_PASS);
    Serial.printf("[WIFI] Connecting to %s", WIFI_SSID);
}

void loop() {
    // Monitor Wi-Fi link
    if (WiFi.status() != WL_CONNECTED) {
        if (g_state != NetState::WIFI_CONNECTING) {
            Serial.println("\n[WIFI] Connection lost, reconnecting...");
            g_ws.disconnect();
            g_udp.stop();
            g_state = NetState::WIFI_CONNECTING;
        }
        delay(250);
        Serial.print(".");
        return;
    }

    if (g_state == NetState::WIFI_CONNECTING) {
        Serial.printf("\n[WIFI] Connected! IP=%s, MAC=%s\n",
                      WiFi.localIP().toString().c_str(),
                      WiFi.macAddress().c_str());
        g_udp.begin(UDP_BEACON_PORT);
        Serial.printf("[UDP] Listening for gateway beacon on port %u...\n", UDP_BEACON_PORT);
        g_state = NetState::UDP_DISCOVERING;
    }

    switch (g_state) {
        case NetState::UDP_DISCOVERING:
            handleUdpDiscovery();
            break;

        case NetState::WS_CONNECTING:
        case NetState::WS_REGISTERING:
            g_ws.loop();
            break;

        case NetState::WS_STREAMING:
            g_ws.loop();
            if (millis() - g_lastTelemetryMs >= g_telemetryIntervalMs) {
                g_lastTelemetryMs = millis();
                sendTelemetryPacket();
            }
            break;

        default:
            break;
    }
}