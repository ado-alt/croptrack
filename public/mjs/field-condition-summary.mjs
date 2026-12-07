function toFiniteNumber(value) {
    if (value === null || value === undefined || value === '') {
        return null;
    }

    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function clamp(value, minimum, maximum) {
    return Math.min(maximum, Math.max(minimum, value));
}

function getFieldStatus({
    moisture,
    temperature,
    moistureMinimum,
    temperatureMaximum
}) {
    const isDry =
        moisture !== null &&
        moistureMinimum !== null &&
        moisture < moistureMinimum;

    const isHot =
        temperature !== null &&
        temperatureMaximum !== null &&
        temperature > temperatureMaximum;

    if (isDry && isHot) return 'dry-hot';
    if (isDry) return 'dry';
    if (isHot) return 'hot';

    if (moisture === null && temperature === null) {
        return 'no-data';
    }

    return 'good';
}

function getStatusLabel(status) {
    switch (status) {
        case 'dry-hot':
            return 'Low moisture · High temperature';

        case 'dry':
            return 'Needs water';

        case 'hot':
            return 'High temperature';

        case 'no-data':
            return 'No sensor data';

        default:
            return 'Within limits';
    }
}

function getDescription(status, hasMoisture, hasTemperature) {
    switch (status) {
        case 'dry-hot':
            return 'Soil moisture is below the field minimum and temperature is above the configured maximum.';

        case 'dry':
            return 'Soil moisture is below the configured minimum. Check the field irrigation needs.';

        case 'hot':
            return 'Temperature is above the configured maximum. Monitor the field conditions.';

        case 'no-data':
            return 'No valid sensor readings are currently available for this field.';

        default:
            if (!hasMoisture || !hasTemperature) {
                return 'Available sensor readings are within limits; some measurements are unavailable.';
            }

            return 'Latest soil-moisture and temperature readings are within the configured limits.';
    }
}

function getTiedExtremes(fields, key, direction) {
    const available = fields.filter(
        (field) => field[key] !== null
    );

    if (!available.length) return [];

    const extremeValue = available.reduce((extreme, field) => {
        if (extreme === null) return field[key];

        return direction === 'min'
            ? Math.min(extreme, field[key])
            : Math.max(extreme, field[key]);
    }, null);

    return available
        .filter((field) => field[key] === extremeValue)
        .map((field) => ({ ...field }));
}

export function buildFieldConditionSummary(
    fields = [],
    fieldReadings = []
) {
    const safeFields = Array.isArray(fields) ? fields : [];

    const safeReadings = Array.isArray(fieldReadings)
        ? fieldReadings
        : [];

    const readingByFieldId = new Map(
        safeReadings
            .filter((entry) =>
                entry?.field?.id !== undefined &&
                entry?.field?.id !== null
            )
            .map((entry) => [
                String(entry.field.id),
                entry.reading ?? null
            ])
    );

    const fieldCards = safeFields.map((field) => {
        const reading =
            readingByFieldId.get(String(field.id)) ?? null;

        const moisture = toFiniteNumber(reading?.moisture);
        const temperature = toFiniteNumber(reading?.temperature);

        const moistureMinimum =
            toFiniteNumber(field.moisture_min);

        const temperatureMaximum =
            toFiniteNumber(field.temp_max);

        const status = getFieldStatus({
            moisture,
            temperature,
            moistureMinimum,
            temperatureMaximum
        });

        return {
            id: field.id,
            name: field.name || 'Unnamed field',

            moisture,
            temperature,

            moistureMinimum,
            temperatureMaximum,

            status,
            statusLabel: getStatusLabel(status),

            gaugeValue: moisture === null
                ? 0
                : clamp(moisture, 0, 100),

            description: getDescription(
                status,
                moisture !== null,
                temperature !== null
            )
        };
    });

    const temperatures = fieldCards
        .map((field) => field.temperature)
        .filter((value) => value !== null);

    const averageTemperature = temperatures.length
        ? temperatures.reduce(
            (total, value) => total + value,
            0
        ) / temperatures.length
        : null;

    const reportingFields = fieldCards.filter(
        (field) =>
            field.moisture !== null ||
            field.temperature !== null
    );

    const driestFields = getTiedExtremes(
        fieldCards,
        'moisture',
        'min'
    );

    const hottestFields = getTiedExtremes(
        fieldCards,
        'temperature',
        'max'
    );

    const hasHighTemperature = fieldCards.some(
        (field) =>
            field.temperature !== null &&
            field.temperatureMaximum !== null &&
            field.temperature > field.temperatureMaximum
    );

    return {
        averageTemperature,
        hasHighTemperature,

        driestField: driestFields[0] ?? null,
        hottestField: hottestFields[0] ?? null,

        driestFields,
        hottestFields,

        reportingCount: reportingFields.length,
        fieldCount: safeFields.length,

        reportingFieldNames: reportingFields.map(
            (field) => field.name
        ),

        fieldCards
    };
}
