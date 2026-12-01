
export type SensorValidationResult =
    | {
        ok: true;
        fieldId: number;
        moisture: number;
        temperature: number;
        humidity: number | null;
        soilPh: number | null;
    }
    | {
        ok: false;
        error: string;
    };

function parseNumber(value: unknown): number | null {
    if (typeof value === "number") {
        return Number.isFinite(value) ? value : null;
    }

    if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
    }

    return null;
}

export function validateSensorReading(
    payload: Record<string, unknown>,
): SensorValidationResult {
    const fieldId = parseNumber(payload.field_id);
    const moisture = parseNumber(payload.moisture);
    const temperature = parseNumber(payload.temperature);

    // Validate required sensor values.
    if (
        fieldId === null ||
        !Number.isSafeInteger(fieldId) ||
        fieldId < 1 ||
        moisture === null ||
        temperature === null
    ) {
        return {
            ok: false,
            error: "Invalid sensor data.",
        };
    }

    // Validate moisture and temperature ranges.
    if (
        moisture < 0 ||
        moisture > 100 ||
        temperature < 0 ||
        temperature > 60
    ) {
        return {
            ok: false,
            error: "Reading out of range.",
        };
    }

    // Humidity is optional.
    let humidity: number | null = null;
    const rawHumidity = payload.humidity;

    if (
        rawHumidity !== undefined &&
        rawHumidity !== null &&
        !(typeof rawHumidity === "string" && rawHumidity.trim() === "")
    ) {
        const parsedHumidity = parseNumber(rawHumidity);

        if (
            parsedHumidity === null ||
            parsedHumidity < 0 ||
            parsedHumidity > 100
        ) {
            return {
                ok: false,
                error: "Invalid humidity reading.",
            };
        }

        humidity = parsedHumidity;
    }

    // Soil pH is optional.
    let soilPh: number | null = null;
    const rawSoilPh = payload.soil_ph;

    if (
        rawSoilPh !== undefined &&
        rawSoilPh !== null &&
        !(typeof rawSoilPh === "string" && rawSoilPh.trim() === "")
    ) {
        const parsedSoilPh = parseNumber(rawSoilPh);

        if (
            parsedSoilPh === null ||
            parsedSoilPh < 0 ||
            parsedSoilPh > 14
        ) {
            return {
                ok: false,
                error: "Invalid soil pH reading.",
            };
        }

        soilPh = parsedSoilPh;
    }

    return {
        ok: true,
        fieldId,
        moisture,
        temperature,
        humidity,
        soilPh,
    };
}
