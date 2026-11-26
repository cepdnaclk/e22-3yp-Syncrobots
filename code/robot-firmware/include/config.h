#pragma once
#include <stdint.h>

// --- Test Mode: Comment out or set to 0 when using real sensors ---
#define USE_FAKE_SENSORS 1

// Optional jitter on telemetry send loop (ms) when testing without sensors
static const int32_t FAKE_LOOP_JITTER_MS = 15;

// --- Wi-Fi Credentials ---
static const char* WIFI_SSID = "ESP32_Hotspot";
static const char* WIFI_PASS = "12345678";

// --- Gateway Discovery (matches backend/gateway/service.py) ---
static const uint16_t UDP_BEACON_PORT = 4210;
static const char* EXPECTED_SERVICE_NAME = "swarm-cps-gateway";

// --- I2C Pins (MPU6050) ---
// Adjust for your specific board wiring
static const int I2C_SDA_PIN = 21;
static const int I2C_SCL_PIN = 22;

// --- Wheel Encoder Pins (Interrupt-capable GPIOs) ---
static const int ENC_LEFT_A_PIN  = 32;
static const int ENC_LEFT_B_PIN  = 33;
static const int ENC_RIGHT_A_PIN = 25;
static const int ENC_RIGHT_B_PIN = 26;
static const float ENCODER_TICKS_PER_REV = 210.0f;  // Adjust to your N20 gear ratio

// --- Default Timing ---
static const uint32_t DEFAULT_TELEMETRY_INTERVAL_MS = 100;  // Overridden by gateway ack