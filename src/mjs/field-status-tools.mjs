
const FIELD_STATUS_PRIORITY = Object.freeze({
    'Critical low moisture': 0,
    'Critical high temperature': 0,
    'Critical low humidity': 0,
    'Critical high humidity': 0,
    'Critical low soil pH': 0,
    'Critical high soil pH': 0,

    'Needs water': 1,
    'High temperature': 1,
    'Low humidity': 1,
    'High humidity': 1,
    'Low soil pH': 1,
    'High soil pH': 1,

    'Awaiting data': 2,
    'No sensor data': 2,
    'No valid reading': 2,
    'Partial reading': 2,

    'Within limits': 3
});

const REQUIRED_SENSOR_FIELDS = Object.freeze([
    'moisture',
    'temperature',
    'humidity',
    'soil_ph'
]);

function toFiniteNumber(value) {
    if (value === null || value === undefined || value === '') {
        return null;
    }

    const number = Number(value);

    return Number.isFinite(number) ? number : null;
}

function isValidDateKey(value) {
    if (
        typeof value !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value)
    ) {
        return false;
    }

    const [year, month, day] = value.split('-').map(Number);

    const date = new Date(
        Date.UTC(year, month - 1, day)
    );

    return (
        date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day
    );
}

function compareText(left, right) {
    return String(left ?? '').localeCompare(
        String(right ?? ''),
        undefined,
        {
            numeric: true,
            sensitivity: 'base'
        }
    );
}

function getStatusPriority(status) {
    if (!status) {
        return Number.MAX_SAFE_INTEGER;
    }

    const statuses = String(status)
        .split(' / ')
        .map((item) => item.trim());

    return Math.min(
        ...statuses.map(
            (item) =>
                FIELD_STATUS_PRIORITY[item] ??
                Number.MAX_SAFE_INTEGER
        )
    );
}

function getSensorMeasurements(reading) {
    return {
        moisture: toFiniteNumber(reading?.moisture),
        temperature: toFiniteNumber(reading?.temperature),
        humidity: toFiniteNumber(reading?.humidity),
        soilPh: toFiniteNumber(reading?.soil_ph)
    };
}

function getFieldThresholds(field) {
    return {
        moistureMin: toFiniteNumber(field?.moisture_min),
        moistureCriticalMin: toFiniteNumber(
            field?.moisture_critical_min
        ),

        temperatureMax: toFiniteNumber(field?.temp_max),
        temperatureCriticalMax: toFiniteNumber(
            field?.temp_critical_max ??
            field?.temperature_critical_max
        ),

        humidityMin: toFiniteNumber(field?.humidity_min),
        humidityCriticalMin: toFiniteNumber(
            field?.humidity_critical_min
        ),
        humidityMax: toFiniteNumber(field?.humidity_max),
        humidityCriticalMax: toFiniteNumber(
            field?.humidity_critical_max
        ),

        soilPhMin: toFiniteNumber(field?.soil_ph_min),
        soilPhCriticalMin: toFiniteNumber(
            field?.soil_ph_critical_min
        ),
        soilPhMax: toFiniteNumber(field?.soil_ph_max),
        soilPhCriticalMax: toFiniteNumber(
            field?.soil_ph_critical_max
        )
    };
}

function addLowCondition(
    issues,
    measurement,
    warningThreshold,
    criticalThreshold,
    warningLabel,
    criticalLabel
) {
    if (measurement === null) {
        return;
    }

    if (
        criticalThreshold !== null &&
        measurement < criticalThreshold
    ) {
        issues.push(criticalLabel);
        return;
    }

    if (
        warningThreshold !== null &&
        measurement < warningThreshold
    ) {
        issues.push(warningLabel);
    }
}

function addHighCondition(
    issues,
    measurement,
    warningThreshold,
    criticalThreshold,
    warningLabel,
    criticalLabel
) {
    if (measurement === null) {
        return;
    }

    if (
        criticalThreshold !== null &&
        measurement > criticalThreshold
    ) {
        issues.push(criticalLabel);
        return;
    }

    if (
        warningThreshold !== null &&
        measurement > warningThreshold
    ) {
        issues.push(warningLabel);
    }
}

function getMissingSensorFields(measurements) {
    return REQUIRED_SENSOR_FIELDS.filter(
        (field) => measurements[field] === null
    );
}

export function getFieldCondition(field, reading) {
    if (!reading) {
        return 'Awaiting data';
    }

    const measurements = getSensorMeasurements(reading);
    const thresholds = getFieldThresholds(field);

    const issues = [];

    // Soil moisture conditions.
    addLowCondition(
        issues,
        measurements.moisture,
        thresholds.moistureMin,
        thresholds.moistureCriticalMin,
        'Needs water',
        'Critical low moisture'
    );

    // Temperature conditions.
    addHighCondition(
        issues,
        measurements.temperature,
        thresholds.temperatureMax,
        thresholds.temperatureCriticalMax,
        'High temperature',
        'Critical high temperature'
    );

    // Humidity conditions.
    addLowCondition(
        issues,
        measurements.humidity,
        thresholds.humidityMin,
        thresholds.humidityCriticalMin,
        'Low humidity',
        'Critical low humidity'
    );

    addHighCondition(
        issues,
        measurements.humidity,
        thresholds.humidityMax,
        thresholds.humidityCriticalMax,
        'High humidity',
        'Critical high humidity'
    );

    // Soil pH conditions.
    addLowCondition(
        issues,
        measurements.soilPh,
        thresholds.soilPhMin,
        thresholds.soilPhCriticalMin,
        'Low soil pH',
        'Critical low soil pH'
    );

    addHighCondition(
        issues,
        measurements.soilPh,
        thresholds.soilPhMax,
        thresholds.soilPhCriticalMax,
        'High soil pH',
        'Critical high soil pH'
    );

    // Critical conditions appear before warning conditions.
    if (issues.length > 0) {
        const criticalIssues = issues.filter(
            (issue) => issue.startsWith('Critical')
        );

        const warningIssues = issues.filter(
            (issue) => !issue.startsWith('Critical')
        );

        return [
            ...criticalIssues,
            ...warningIssues
        ].join(' / ');
    }

    // A reading is incomplete if any required sensor value is missing.
    const missingSensors = getMissingSensorFields(measurements);

    if (missingSensors.length === REQUIRED_SENSOR_FIELDS.length) {
        return 'No valid reading';
    }

    if (missingSensors.length > 0) {
        return 'Partial reading';
    }

    return 'Within limits';
}

export function sortFieldStatusResults(results = []) {
    if (!Array.isArray(results)) {
        return [];
    }

    return [...results].sort((left, right) => {
        const leftStatus = getFieldCondition(
            left?.field,
            left?.reading
        );

        const rightStatus = getFieldCondition(
            right?.field,
            right?.reading
        );

        const priorityDifference =
            getStatusPriority(leftStatus) -
            getStatusPriority(rightStatus);

        if (priorityDifference !== 0) {
            return priorityDifference;
        }

        return compareText(
            left?.field?.name,
            right?.field?.name
        );
    });
}

export function groupActiveCropsByField(crops = []) {
    const grouped = new Map();

    if (!Array.isArray(crops)) {
        return grouped;
    }

    crops.forEach((crop) => {
        if (
            !crop ||
            crop.status !== 'active' ||
            (
                crop.deleted_at !== null &&
                crop.deleted_at !== undefined
            ) ||
            crop.field_id === null ||
            crop.field_id === undefined
        ) {
            return;
        }

        const fieldCrops = grouped.get(crop.field_id) || [];

        fieldCrops.push(crop);

        grouped.set(crop.field_id, fieldCrops);
    });

    return grouped;
}

export function sortCropProductionRecords(crops = []) {
    if (!Array.isArray(crops)) {
        return [];
    }

    return [...crops].sort((left, right) => {
        const leftDate = isValidDateKey(left?.planting_date)
            ? left.planting_date
            : '';

        const rightDate = isValidDateKey(right?.planting_date)
            ? right.planting_date
            : '';

        const dateDifference = compareText(
            rightDate,
            leftDate
        );

        if (dateDifference !== 0) {
            return dateDifference;
        }

        return compareText(left?.id, right?.id);
    });
}

export function getCurrentGrowingCropForField(
    crops = [],
    { fieldId, getStatus } = {}
) {
    if (
        !Array.isArray(crops) ||
        typeof getStatus !== 'function'
    ) {
        return null;
    }

    const growingCrops = crops.filter((crop) => {
        if (!crop) {
            return false;
        }

        if (String(crop.field_id) !== String(fieldId)) {
            return false;
        }

        if (
            crop.status !== 'active' ||
            (
                crop.deleted_at !== null &&
                crop.deleted_at !== undefined
            )
        ) {
            return false;
        }

        return getStatus(crop) === 'Growing';
    });

    return sortCropProductionRecords(growingCrops)[0] ?? null;
}

export function getUpcomingHarvests(crops = [], today) {
    if (
        !Array.isArray(crops) ||
        !isValidDateKey(today)
    ) {
        return [];
    }

    const upcoming = crops.filter((crop) => (
        crop &&
        crop.status === 'active' &&
        (
            crop.deleted_at === null ||
            crop.deleted_at === undefined
        ) &&
        isValidDateKey(crop.harvest_date) &&
        crop.harvest_date >= today
    ));

    if (!upcoming.length) {
        return [];
    }

    upcoming.sort((left, right) => (
        compareText(
            left.harvest_date,
            right.harvest_date
        )
    ));

    const nearestDate = upcoming[0].harvest_date;

    return upcoming.filter(
        (crop) => crop.harvest_date === nearestDate
    );
}
