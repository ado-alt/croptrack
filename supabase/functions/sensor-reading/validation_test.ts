
import { validateSensorReading } from "./validation.ts";

function assert(
  condition: unknown,
  message: string,
): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

function assertEquals(
  actual: unknown,
  expected: unknown,
  message: string,
): void {
  if (!Object.is(actual, expected)) {
    throw new Error(
      `${message}: expected ${String(expected)}, got ${String(actual)}`,
    );
  }
}

const validPayload = {
  field_id: 1,
  moisture: 45.5,
  temperature: 28.5,
};

// 1. Normal sensor readings
Deno.test("accepts valid sensor readings", () => {
  const result = validateSensorReading(validPayload);

  assert(result.ok, "Expected valid reading to pass");

  assertEquals(result.fieldId, 1, "Field ID");
  assertEquals(result.moisture, 45.5, "Moisture");
  assertEquals(result.temperature, 28.5, "Temperature");
});

// 2. ESP32 may send numbers as strings
Deno.test("accepts numeric strings from ESP32", () => {
  const result = validateSensorReading({
    field_id: "12",
    moisture: "65.5",
    temperature: "30.2",
  });

  assert(result.ok, "Expected numeric strings to pass");

  assertEquals(result.fieldId, 12, "Field ID");
  assertEquals(result.moisture, 65.5, "Moisture");
  assertEquals(result.temperature, 30.2, "Temperature");
});

// 3. Invalid field IDs
Deno.test("rejects invalid field IDs", () => {
  const invalidIds: unknown[] = [
    undefined,
    null,
    "",
    "abc",
    0,
    -1,
    1.5,
    Number.MAX_SAFE_INTEGER + 1,
  ];

  for (const fieldId of invalidIds) {
    const result = validateSensorReading({
      ...validPayload,
      field_id: fieldId,
    });

    assert(!result.ok, `Field ID ${String(fieldId)} should be rejected`);
  }
});

// 4. Moisture boundaries
Deno.test("accepts moisture between 0 and 100", () => {
  for (const moisture of [0, 50, 100]) {
    const result = validateSensorReading({
      ...validPayload,
      moisture,
    });

    assert(result.ok, `Moisture ${moisture} should be accepted`);
  }
});

Deno.test("rejects moisture outside 0 to 100", () => {
  for (const moisture of [-1, 100.01, "invalid"]) {
    const result = validateSensorReading({
      ...validPayload,
      moisture,
    });

    assert(!result.ok, `Moisture ${String(moisture)} should be rejected`);
  }
});

// 5. Temperature boundaries
Deno.test("accepts temperature between 0 and 60", () => {
  for (const temperature of [0, 25, 60]) {
    const result = validateSensorReading({
      ...validPayload,
      temperature,
    });

    assert(result.ok, `Temperature ${temperature} should be accepted`);
  }
});

Deno.test("rejects temperature outside 0 to 60", () => {
  for (const temperature of [-1, 60.01, "invalid"]) {
    const result = validateSensorReading({
      ...validPayload,
      temperature,
    });

    assert(
      !result.ok,
      `Temperature ${String(temperature)} should be rejected`,
    );
  }
});

// 6. Optional humidity
Deno.test("accepts a reading without humidity", () => {
  const result = validateSensorReading(validPayload);

  assert(result.ok, "Reading without humidity should be accepted");
  assert(
    "humidity" in result,
    "Successful result should include the humidity property",
  );

  assertEquals(result.humidity, null, "Missing humidity");
});

Deno.test("accepts valid numeric humidity", () => {
  const result = validateSensorReading({
    ...validPayload,
    humidity: 55.5,
  });

  assert(result.ok, "Valid humidity should be accepted");
  assert("humidity" in result, "Humidity property should be returned");

  assertEquals(result.humidity, 55.5, "Humidity");
});

Deno.test("accepts humidity sent as a numeric string", () => {
  const result = validateSensorReading({
    ...validPayload,
    humidity: "72.5",
  });

  assert(result.ok, "Numeric humidity string should be accepted");
  assert("humidity" in result, "Humidity property should be returned");

  assertEquals(result.humidity, 72.5, "Humidity");
});

Deno.test("accepts humidity boundaries of 0 and 100", () => {
  for (const humidity of [0, 100]) {
    const result = validateSensorReading({
      ...validPayload,
      humidity,
    });

    assert(result.ok, `Humidity ${humidity} should be accepted`);
    assert("humidity" in result, "Humidity property should be returned");

    assertEquals(result.humidity, humidity, "Humidity boundary");
  }
});

Deno.test("treats missing, null, and blank humidity as optional", () => {
  const values: unknown[] = [undefined, null, ""];

  for (const humidity of values) {
    const result = validateSensorReading({
      ...validPayload,
      humidity,
    });

    assert(result.ok, "Optional humidity should not invalidate reading");
    assert("humidity" in result, "Humidity property should be returned");

    assertEquals(result.humidity, null, "Optional humidity");
  }
});

Deno.test("rejects invalid humidity readings", () => {
  const invalidValues = [
    -1,
    100.01,
    "invalid",
    "NaN",
  ];

  for (const humidity of invalidValues) {
    const result = validateSensorReading({
      ...validPayload,
      humidity,
    });

    assert(
      !result.ok,
      `Humidity ${String(humidity)} should be rejected`,
    );
  }
});

Deno.test("accepts valid soil pH readings", () => {
    for (const soilPh of [0, 6.5, 7, 7.5, 14]) {
        const result = validateSensorReading({
            ...validPayload,
            soil_ph: soilPh,
        });

        assert(result.ok, `Soil pH ${soilPh} should be accepted`);
        assertEquals(result.soilPh, soilPh, "Soil pH");
    }
});

Deno.test("accepts soil pH sent as a numeric string", () => {
    const result = validateSensorReading({
        ...validPayload,
        soil_ph: "6.75",
    });

    assert(result.ok, "Numeric soil pH string should be accepted");
    assertEquals(result.soilPh, 6.75, "Soil pH");
});

Deno.test("treats missing, null, and blank soil pH as optional", () => {
    for (const soilPh of [undefined, null, ""]) {
        const result = validateSensorReading({
            ...validPayload,
            soil_ph: soilPh,
        });

        assert(result.ok, "Optional soil pH should be accepted");
        assertEquals(result.soilPh, null, "Optional soil pH");
    }
});

Deno.test("rejects invalid soil pH readings", () => {
    for (const soilPh of [-0.01, 14.01, "invalid", "NaN"]) {
        const result = validateSensorReading({
            ...validPayload,
            soil_ph: soilPh,
        });

        assert(
            !result.ok,
            `Soil pH ${String(soilPh)} should be rejected`,
        );
    }
});

Deno.test("accepts older ESP32 payloads without soil pH", () => {
    const result = validateSensorReading({
        field_id: 1,
        moisture: 45.5,
        temperature: 28.5,
        humidity: 55,
    });

    assert(result.ok, "Older ESP32 payload should remain valid");
    assertEquals(result.soilPh, null, "Missing soil pH");
});
