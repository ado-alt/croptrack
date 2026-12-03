
#include <WiFi.h>
#include <HTTPClient.h>
#include <DHT.h>

// Wi-Fi configuration
const char* WIFI_SSID = "PLDTHOMEFIBRbgP4N";
const char* WIFI_PASSWORD = "Czyra_25";

// Local CropTrack API
const char* API_URL =
  "http://192.168.1.127:54321/functions/v1/sensor-reading";

// Local Supabase publishable/anon key.
// Never use the service-role or secret key here.
const char* SUPABASE_API_KEY = "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";

// Sensor authentication key from your local function configuration
const char* SENSOR_KEY = "CT_Local_2026_a9F7kP2mX8vQ4nR6wB3zT5hL";

// Selected CropTrack field
const int FIELD_ID = 10;

// Sensor pins
#define SOIL_PIN 34
#define DHT_PIN 19
#define DHT_TYPE DHT22

DHT dht(DHT_PIN, DHT_TYPE);

// Temporary soil calibration values
// These are not final soil moisture calibration values.
const int DRY_VALUE = 3200;
const int WET_VALUE = 1300;

unsigned long lastRead = 0;
unsigned long lastPost = 0;

const unsigned long READ_INTERVAL = 2000;
const unsigned long POST_INTERVAL = 60000;

float latestMoisture = 0;
float latestTemperature = 0;
float latestHumidity = 0;

void connectWiFi() {
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  Serial.print("Connecting to Wi-Fi");

  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }

  Serial.println();
  Serial.println("Wi-Fi connected!");
  Serial.print("ESP32 IP: ");
  Serial.println(WiFi.localIP());
}

void readSensors() {
  int soilRaw = analogRead(SOIL_PIN);

  latestMoisture = map(
    soilRaw,
    DRY_VALUE,
    WET_VALUE,
    0,
    100
  );

  latestMoisture = constrain(latestMoisture, 0, 100);

  float temperature = dht.readTemperature();
  float humidity = dht.readHumidity();

  Serial.println("-----------------------");
  Serial.print("Soil raw: ");
  Serial.println(soilRaw);

  Serial.print("Soil moisture estimate: ");
  Serial.print(latestMoisture);
  Serial.println("%");

  if (isnan(temperature) || isnan(humidity)) {
    Serial.println("DHT22 reading failed.");
    return;
  }

  latestTemperature = temperature;
  latestHumidity = humidity;

  Serial.print("Temperature: ");
  Serial.print(latestTemperature);
  Serial.println(" C");

  Serial.print("Humidity: ");
  Serial.print(latestHumidity);
  Serial.println("% RH");
}

void sendSensorReading() {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("Wi-Fi disconnected. Skipping upload.");
    return;
  }

  Serial.println("Testing API connection...");
  Serial.print("API URL: ");
  Serial.println(API_URL);

  WiFiClient testClient;

  if (testClient.connect("192.168.1.127", 54321)) {
    Serial.println("TCP connection successful!");
    testClient.stop();
  } else {
    Serial.println("TCP connection failed!");
  }

  HTTPClient http;
  WiFiClient client;

  if (!http.begin(client, API_URL)) {
    Serial.println("Unable to initialize HTTP connection.");
    return;
  }

  http.addHeader("Content-Type", "application/json");
  http.addHeader("apikey", SUPABASE_API_KEY);

  String payload = "{";
  payload += "\"key\":\"" + String(SENSOR_KEY) + "\",";
  payload += "\"field_id\":" + String(FIELD_ID) + ",";
  payload += "\"moisture\":" + String(latestMoisture, 1) + ",";
  payload += "\"temperature\":" + String(latestTemperature, 1) + ",";
  payload += "\"humidity\":" + String(latestHumidity, 1);
  payload += "}";

  Serial.println("Sending sensor reading...");

  int httpCode = http.POST(payload);

  Serial.print("HTTP Status: ");
  Serial.println(httpCode);

  if (httpCode > 0) {
    Serial.println("Server response:");
    Serial.println(http.getString());
  } else {
    Serial.print("HTTP error: ");
    Serial.println(http.errorToString(httpCode));
  }

  http.end();
}

void setup() {
  Serial.begin(115200);

  analogReadResolution(12);
  dht.begin();
  
  connectWiFi();

  Serial.println("\n--- NETWORK DIAGNOSTICS ---");

  Serial.print("Wi-Fi status: ");
  Serial.println(WiFi.status());

  Serial.print("ESP32 IP: ");
  Serial.println(WiFi.localIP());

  Serial.print("Gateway: ");
  Serial.println(WiFi.gatewayIP());

  Serial.print("Subnet mask: ");
  Serial.println(WiFi.subnetMask());

  Serial.print("Signal strength: ");
  Serial.print(WiFi.RSSI());
  Serial.println(" dBm");

  Serial.println("---------------------------");

  lastPost = millis() - POST_INTERVAL;
}

void loop() {
  unsigned long now = millis();

  if (now - lastRead >= READ_INTERVAL) {
    lastRead = now;
    readSensors();
  }

  if (
    now - lastPost >= POST_INTERVAL &&
    !isnan(latestTemperature) &&
    !isnan(latestHumidity)
  ) {
    lastPost = now;
    sendSensorReading();
  }

  delay(10);
}
