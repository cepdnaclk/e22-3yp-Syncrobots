#pragma once

#include <Arduino.h>
#include <Wire.h>
#include <Adafruit_MPU6050.h>
#include <Adafruit_Sensor.h>
#include "config.h"

struct ImuReading {
    float ax, ay, az;
    float gx, gy, gz;
};

struct EncoderReading {
    int32_t left_ticks;
    int32_t right_ticks;
    float left_rpm;
    float right_rpm;
};

struct UwbRange {
    String target_id;
    float distance_m;
};

static volatile int32_t g_leftTicks = 0;
static volatile int32_t g_rightTicks = 0;

void IRAM_ATTR isrLeftEncoder() {
    if (digitalRead(ENC_LEFT_B_PIN) == HIGH) {
        g_leftTicks++;
    } else {
        g_leftTicks--;
    }
}

void IRAM_ATTR isrRightEncoder() {
    if (digitalRead(ENC_RIGHT_B_PIN) == HIGH) {
        g_rightTicks++;
    } else {
        g_rightTicks--;
    }
}

namespace {
    float randFloat(float minVal, float maxVal) {
        float r = static_cast<float>(random(0, 10001)) / 10000.0f;
        return minVal + r * (maxVal - minVal);
    }
}

class RobotSensors {
public:
    bool init() {
#if defined(USE_FAKE_SENSORS) && (USE_FAKE_SENSORS == 1)
        randomSeed(esp_random());
        Serial.println("[SENSORS] FAKE mode active (jittered mock payloads, hardware skipped)");
        return true;
#else
        // --- Real Wheel Encoders (comment out if not wired yet) ---
        pinMode(ENC_LEFT_A_PIN, INPUT_PULLUP);
        pinMode(ENC_LEFT_B_PIN, INPUT_PULLUP);
        pinMode(ENC_RIGHT_A_PIN, INPUT_PULLUP);
        pinMode(ENC_RIGHT_B_PIN, INPUT_PULLUP);
        attachInterrupt(digitalPinToInterrupt(ENC_LEFT_A_PIN), isrLeftEncoder, RISING);
        attachInterrupt(digitalPinToInterrupt(ENC_RIGHT_A_PIN), isrRightEncoder, RISING);

        // --- Real MPU6050 (comment out if not wired yet) ---
        Wire.begin(I2C_SDA_PIN, I2C_SCL_PIN);
        _mpuReady = _mpu.begin();
        if (_mpuReady) {
            _mpu.setAccelerometerRange(MPU6050_RANGE_4_G);
            _mpu.setGyroRange(MPU6050_RANGE_500_DEG);
            _mpu.setFilterBandwidth(MPU6050_BAND_21_HZ);
            Serial.println("[SENSORS] MPU6050 initialized");
        } else {
            Serial.println("[SENSORS] WARNING: MPU6050 not found");
        }

        _lastRpmCalcMs = millis();
        return _mpuReady;
#endif
    }

    ImuReading readImu() {
#if defined(USE_FAKE_SENSORS) && (USE_FAKE_SENSORS == 1)
        float t = millis() * 0.002f;
        return {
            randFloat(-0.15f, 0.15f) + 0.05f * sinf(t),
            randFloat(-0.15f, 0.15f) + 0.05f * cosf(t),
            9.81f + randFloat(-0.25f, 0.25f),
            randFloat(-1.5f, 1.5f),
            randFloat(-1.5f, 1.5f),
            randFloat(-4.0f, 4.0f) + 2.0f * sinf(t)
        };
#else
        ImuReading out = {0, 0, 0, 0, 0, 0};
        if (!_mpuReady) return out;

        sensors_event_t a, g, temp;
        _mpu.getEvent(&a, &g, &temp);
        out.ax = a.acceleration.x;
        out.ay = a.acceleration.y;
        out.az = a.acceleration.z;
        out.gx = g.gyro.x * 57.2957795f;
        out.gy = g.gyro.y * 57.2957795f;
        out.gz = g.gyro.z * 57.2957795f;
        return out;
#endif
    }

    EncoderReading readEncoders() {
#if defined(USE_FAKE_SENSORS) && (USE_FAKE_SENSORS == 1)
        uint32_t now = millis();
        uint32_t dtMs = now - _lastRpmCalcMs;
        if (dtMs >= 50) {
            float dtSec = dtMs / 1000.0f;
            float baseRpm = 45.0f + 10.0f * sinf(now * 0.001f);
            _leftRpm  = baseRpm + randFloat(-3.5f, 3.5f);
            _rightRpm = baseRpm + randFloat(-3.5f, 3.5f);

            int32_t dLeft  = static_cast<int32_t>((_leftRpm  / 60.0f) * ENCODER_TICKS_PER_REV * dtSec);
            int32_t dRight = static_cast<int32_t>((_rightRpm / 60.0f) * ENCODER_TICKS_PER_REV * dtSec);
            _fakeLeftTicks  += dLeft;
            _fakeRightTicks += dRight;
            _lastRpmCalcMs = now;
        }
        return {_fakeLeftTicks, _fakeRightTicks, _leftRpm, _rightRpm};
#else
        noInterrupts();
        int32_t lTicks = g_leftTicks;
        int32_t rTicks = g_rightTicks;
        interrupts();

        uint32_t now = millis();
        uint32_t dtMs = now - _lastRpmCalcMs;
        if (dtMs >= 50) {
            float dtMin = dtMs / 60000.0f;
            _leftRpm  = ((lTicks - _prevLeftTicks) / ENCODER_TICKS_PER_REV) / dtMin;
            _rightRpm = ((rTicks - _prevRightTicks) / ENCODER_TICKS_PER_REV) / dtMin;
            _prevLeftTicks = lTicks;
            _prevRightTicks = rTicks;
            _lastRpmCalcMs = now;
        }
        return {lTicks, rTicks, _leftRpm, _rightRpm};
#endif
    }

    void readUwbRanges(const String& myId, UwbRange outRanges[2]) {
#if defined(USE_FAKE_SENSORS) && (USE_FAKE_SENSORS == 1)
        float jitterA = randFloat(-0.04f, 0.04f); // ±4 cm UWB jitter
        float jitterB = randFloat(-0.04f, 0.04f);
        if (myId == "ROBOT_01") {
            outRanges[0] = {"ROBOT_02", 1.25f + jitterA};
            outRanges[1] = {"ROBOT_03", 1.80f + jitterB};
        } else if (myId == "ROBOT_02") {
            outRanges[0] = {"ROBOT_01", 1.25f + jitterA};
            outRanges[1] = {"ROBOT_03", 1.50f + jitterB};
        } else {
            outRanges[0] = {"ROBOT_01", 1.80f + jitterA};
            outRanges[1] = {"ROBOT_02", 1.50f + jitterB};
        }
#else
        // Replace with live AiThinker BU-03 ranging reads when wired
        if (myId == "ROBOT_01") {
            outRanges[0] = {"ROBOT_02", 0.0f};
            outRanges[1] = {"ROBOT_03", 0.0f};
        } else if (myId == "ROBOT_02") {
            outRanges[0] = {"ROBOT_01", 0.0f};
            outRanges[1] = {"ROBOT_03", 0.0f};
        } else {
            outRanges[0] = {"ROBOT_01", 0.0f};
            outRanges[1] = {"ROBOT_02", 0.0f};
        }
#endif
    }

private:
    Adafruit_MPU6050 _mpu;
    bool _mpuReady = false;
    int32_t _prevLeftTicks = 0;
    int32_t _prevRightTicks = 0;
    int32_t _fakeLeftTicks = 0;
    int32_t _fakeRightTicks = 0;
    float _leftRpm = 0.0f;
    float _rightRpm = 0.0f;
    uint32_t _lastRpmCalcMs = 0;
};