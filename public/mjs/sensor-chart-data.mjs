const MANILA_TIME_ZONE = 'Asia/Manila';

const MANILA_DATE_TIME_FORMATTER = new Intl.DateTimeFormat('en-CA', {
    timeZone: MANILA_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
});

const TWO_HOUR_LABELS = [
    '12 AM',
    '2 AM',
    '4 AM',
    '6 AM',
    '8 AM',
    '10 AM',
    '12 PM',
    '2 PM',
    '4 PM',
    '6 PM',
    '8 PM',
    '10 PM',
];

function toFiniteNumber(value) {
    if (
        value === null ||
        value === undefined ||
        value === ''
    ) {
        return null;
    }

    const number = Number(value);

    return Number.isFinite(number) ? number : null;
}

function getManilaDateParts(value) {
    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return null;
    }

    const parts = MANILA_DATE_TIME_FORMATTER.formatToParts(date);

    const get = (type) =>
        parts.find((part) => part.type === type)?.value;

    return {
        dateKey: `${get('year')}-${get('month')}-${get('day')}`,
        hour: Number(get('hour')),
    };
}

function dateKeysEndingAt(dateKey, days) {
    const [year, month, day] = dateKey.split('-').map(Number);

    const finalDayUtc = Date.UTC(year, month - 1, day);

    return Array.from(
        { length: days },
        (_, index) => {
            const date = new Date(
                finalDayUtc - (days - index - 1) * 86400000
            );

            return date.toISOString().slice(0, 10);
        }
    );
}

function formatManilaDateLabel(dateKey) {
    const [year, month, day] = dateKey.split('-').map(Number);

    const date = new Date(
        Date.UTC(year, month - 1, day, 12)
    );

    return new Intl.DateTimeFormat('en-PH', {
        timeZone: MANILA_TIME_ZONE,
        month: 'short',
        day: 'numeric',
    }).format(date);
}

function average(values) {
    if (!values.length) return null;

    return values.reduce(
        (sum, value) => sum + value,
        0
    ) / values.length;
}

function roundValue(value) {
    return value === null
        ? null
        : Math.round(value * 100) / 100;
}

function averageAcrossFields(fieldBuckets) {
    const fieldAverages = [];

    fieldBuckets.forEach((values) => {
        const fieldAverage = average(values);

        if (fieldAverage !== null) {
            fieldAverages.push(fieldAverage);
        }
    });

    return roundValue(average(fieldAverages));
}

function averageVisibleValues(values) {
    return roundValue(
        average(values.filter((value) => value !== null))
    );
}

/**
 * Build one daily soil-moisture average per Manila calendar day.
 * Samples are averaged per field first, then field averages are averaged evenly.
 */
export function buildDailyMoistureSeries(readings, options = {}) {
    const days =
        Number.isInteger(options.days) && options.days > 0
            ? options.days
            : 7;

    const now = options.now instanceof Date
        ? options.now
        : new Date(options.now ?? Date.now());

    const todayParts = getManilaDateParts(now);

    if (!todayParts) {
        return {
            labels: [],
            dateKeys: [],
            values: [],
            average: null,
            hasData: false,
        };
    }

    const dateKeys = dateKeysEndingAt(
        todayParts.dateKey,
        days
    );

    const allowedDates = new Set(dateKeys);
    const buckets = new Map();

    for (const reading of readings ?? []) {
        const parts = getManilaDateParts(reading.read_at);
        const moisture = toFiniteNumber(reading.moisture);

        if (
            !parts ||
            moisture === null ||
            !allowedDates.has(parts.dateKey)
        ) {
            continue;
        }

        if (!buckets.has(parts.dateKey)) {
            buckets.set(parts.dateKey, new Map());
        }

        const fieldsForDate = buckets.get(parts.dateKey);
        const fieldId = String(reading.field_id);

        if (!fieldsForDate.has(fieldId)) {
            fieldsForDate.set(fieldId, []);
        }

        fieldsForDate.get(fieldId).push(moisture);
    }

    const values = dateKeys.map((dateKey) => {
        const fieldsForDate = buckets.get(dateKey);

        return fieldsForDate
            ? averageAcrossFields(fieldsForDate)
            : null;
    });

    return {
        labels: dateKeys.map(formatManilaDateLabel),
        dateKeys,
        values,
        average: averageVisibleValues(values),
        hasData: values.some((value) => value !== null),
    };
}

/**
 * Build twelve 2-hour averages for the current Manila calendar day.
 * Buckets are 00:00–01:59, 02:00–03:59, ... 22:00–23:59.
 */
export function buildTwoHourSeries(readings, sensor, options = {}) {
   if (!['temperature', 'humidity', 'soil_ph'].includes(sensor)) {
    throw new TypeError(
        'Sensor must be temperature, humidity, or soil_ph.'
    );
}

    const now = options.now instanceof Date
        ? options.now
        : new Date(options.now ?? Date.now());

    const todayParts = getManilaDateParts(now);

    if (!todayParts) {
        return {
            labels: [...TWO_HOUR_LABELS],
            values: Array(12).fill(null),
            average: null,
            hasData: false,
        };
    }

    const buckets = Array.from(
        { length: 12 },
        () => new Map()
    );

    for (const reading of readings ?? []) {
        const parts = getManilaDateParts(reading.read_at);
        const value = toFiniteNumber(reading[sensor]);

        if (
            !parts ||
            parts.dateKey !== todayParts.dateKey ||
            value === null
        ) {
            continue;
        }

        const bucketIndex = Math.floor(parts.hour / 2);

        if (bucketIndex < 0 || bucketIndex > 11) {
            continue;
        }

        const fieldId = String(reading.field_id);

        if (!buckets[bucketIndex].has(fieldId)) {
            buckets[bucketIndex].set(fieldId, []);
        }

        buckets[bucketIndex].get(fieldId).push(value);
    }

    const values = buckets.map((fieldBuckets) =>
        averageAcrossFields(fieldBuckets)
    );

    return {
        labels: [...TWO_HOUR_LABELS],
        values,
        average: averageVisibleValues(values),
        hasData: values.some((value) => value !== null),
    };
}