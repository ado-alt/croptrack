const FIELD_STATUS_PRIORITY = Object.freeze({
    'Needs water': 0,
    'High temperature': 1,
    'No sensor data': 2,
    'Within limits': 3
});

function toFiniteNumber(value) {
    if (value === null || value === undefined || value === '') {
        return null;
    }

    const number = Number(value);
    return Number.isFinite(number) ? number : null;
}

function isValidDateKey(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }

    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));

    return date.getUTCFullYear() === year &&
        date.getUTCMonth() === month - 1 &&
        date.getUTCDate() === day;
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

export function getFieldCondition(field, reading) {
    const moisture = toFiniteNumber(reading?.moisture);
    const temperature = toFiniteNumber(reading?.temperature);
    const minimumMoisture = toFiniteNumber(field?.moisture_min);
    const maximumTemperature = toFiniteNumber(field?.temp_max);

    if (
        moisture !== null &&
        minimumMoisture !== null &&
        moisture < minimumMoisture
    ) {
        return 'Needs water';
    }

    if (
        temperature !== null &&
        maximumTemperature !== null &&
        temperature > maximumTemperature
    ) {
        return 'High temperature';
    }

    if (moisture === null || temperature === null) {
        return 'No sensor data';
    }

    return 'Within limits';
}

export function sortFieldStatusResults(results = []) {
    if (!Array.isArray(results)) {
        return [];
    }

    return [...results].sort((left, right) => {
        const leftStatus = getFieldCondition(left?.field, left?.reading);
        const rightStatus = getFieldCondition(right?.field, right?.reading);

        const priorityDifference =
            (FIELD_STATUS_PRIORITY[leftStatus] ?? Number.MAX_SAFE_INTEGER) -
            (FIELD_STATUS_PRIORITY[rightStatus] ?? Number.MAX_SAFE_INTEGER);

        if (priorityDifference !== 0) {
            return priorityDifference;
        }

        return compareText(left?.field?.name, right?.field?.name);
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
            (crop.deleted_at !== null && crop.deleted_at !== undefined) ||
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

        const dateDifference = compareText(rightDate, leftDate);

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
            (crop.deleted_at !== null && crop.deleted_at !== undefined)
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
        (crop.deleted_at === null || crop.deleted_at === undefined) &&
        isValidDateKey(crop.harvest_date) &&
        crop.harvest_date >= today
    ));

    if (!upcoming.length) {
        return [];
    }

    upcoming.sort((left, right) => (
        compareText(left.harvest_date, right.harvest_date)
    ));

    const nearestDate = upcoming[0].harvest_date;

    return upcoming.filter(
        (crop) => crop.harvest_date === nearestDate
    );
}