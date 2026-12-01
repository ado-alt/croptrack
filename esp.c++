
#include <OneWire.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>

#define SOIL_PIN 34
#define TEMP_PIN 4
#define BUZZER_PIN 18

OneWire oneWire(TEMP_PIN);
LiquidCrystal_I2C lcd(0x27, 16, 2);    // try 0x3F if the screen stays blank

// Calibrate: raw reading in dry air vs. in water
const int DRY = 3200;
const int WET = 1300;

// Alert limits
const int DRY_ALERT = 50;              // percent: alarm starts below this
const float HOT_ALERT = 35.0;          // degrees C: alert above this
const unsigned long ALERT_GAP = 5000;  // ms between hot alerts
const bool SIREN = true;               // true = fast siren pulses, false = continuous

unsigned long lastAlert = 0;
bool dryAlarm = false;

void beep(int times, int ms) {
  for (int i = 0; i < times; i++) {
    digitalWrite(BUZZER_PIN, LOW);     // LOW = buzzer ON
    delay(ms);
    digitalWrite(BUZZER_PIN, HIGH);    // HIGH = buzzer OFF
    delay(ms);
  }
}

// Writes one 16-character line to the LCD
void lcdLine(int row, const char* text) {
  char buf[17];
  snprintf(buf, sizeof(buf), "%-16s", text);
  lcd.setCursor(0, row);
  lcd.print(buf);
}

// Returns soil temperature in C, or -999 if no reading is available
float readTemp() {
  byte data[9];

  if (!oneWire.reset()) return -999;

  oneWire.write(0xCC);                 // skip ROM
  oneWire.write(0x44, 0);              // start conversion
  delay(750);

  if (!oneWire.reset()) return -999;

  oneWire.write(0xCC);
  oneWire.write(0xBE);                 // read scratchpad

  for (int i = 0; i < 9; i++) {
    data[i] = oneWire.read();
  }

  if (OneWire::crc8(data, 8) != data[8]) {
    return -999;
  }

  int16_t raw = (int16_t)((data[1] << 8) | data[0]);

  return raw / 16.0;
}

int readMoisture() {
  long sum = 0;

  for (int i = 0; i < 10; i++) {
    sum += analogRead(SOIL_PIN);
    delay(10);
  }

  int raw = sum / 10;

  return constrain(map(raw, DRY, WET, 0, 100), 0, 100);
}

void setup() {
  Serial.begin(115200);
  delay(1000);

  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, HIGH);      // start silent

  Wire.begin(21, 22);                  // SDA = D21, SCL = D22

  lcd.init();
  lcd.backlight();

  lcdLine(0, "Soil Monitor");
  lcdLine(1, "Starting...");

  beep(1, 300);                        // startup test beep
}

void loop() {
  int moisture = readMoisture();

  // Dry alarm: on below DRY_ALERT, off again 5% above it
  if (moisture < DRY_ALERT) dryAlarm = true;
  else if (moisture > DRY_ALERT + 5) dryAlarm = false;

  if (dryAlarm) {
    Serial.printf("ALERT: soil is dry (%d%%)\n", moisture);

    char l2[20];
    snprintf(l2, sizeof(l2), "Moisture: %d%%", moisture);

    lcdLine(0, "SOIL DRY!");
    lcdLine(1, l2);

    unsigned long t = millis();

    while (millis() - t < 1000) {      // sound for 1 second, then re-check
      if (SIREN) {
        digitalWrite(BUZZER_PIN, LOW);
        delay(80);
        digitalWrite(BUZZER_PIN, HIGH);
        delay(80);
      } else {
        digitalWrite(BUZZER_PIN, LOW); // continuous
      }
    }

    return;                            // skip the temperature reads while dry
  }

  digitalWrite(BUZZER_PIN, HIGH);      // silent when soil is fine

  float soilTemp = readTemp();

  // Serial Monitor
  Serial.printf("Moisture: %d%%", moisture);

  if (soilTemp == -999) {
    Serial.print("  Soil temp: --");
  } else {
    Serial.printf("  Soil temp: %.1f C", soilTemp);
  }

  Serial.println();

  // LCD
  char l1[20];

  if (soilTemp == -999) {
    snprintf(l1, sizeof(l1), "M:%d%% ST:--", moisture);
  } else {
    snprintf(l1, sizeof(l1), "M:%d%% ST:%.1fC", moisture, soilTemp);
  }

  lcdLine(0, l1);
  lcdLine(1, "Soil monitoring");

  bool tooHot = (soilTemp != -999) && (soilTemp > HOT_ALERT);

  if (tooHot && millis() - lastAlert > ALERT_GAP) {
    Serial.println("ALERT: soil too hot");
    beep(1, 800);
    lastAlert = millis();
  }

  delay(500);
}
