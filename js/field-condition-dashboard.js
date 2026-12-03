import { supabase } from './supabase.js';

import {
    getDashboardContext,
    applyFieldVisibilityScope
} from './dashboard-context.js';

import {
    buildFieldConditionSummary
} from '../mjs/field-condition-summary.mjs';

// Freshness settings.
const FRESHNESS_WINDOW_MS = 24 * 60 * 60 * 1000;
const REFRESH_INTERVAL_MS = 60000;

// HTML elements.
const averageTemperatureElement =
    document.getElementById('fieldConditionAverageTemperature');

const temperatureStatusElement =
    document.getElementById('fieldConditionTemperatureStatus');

const temperatureMessageElement =
    document.getElementById('fieldConditionTemperatureMessage');

const driestNameElement =
    document.getElementById('fieldConditionDriestName');

const driestValueElement =
    document.getElementById('fieldConditionDriestValue');

const driestNoteElement =
    document.getElementById('fieldConditionDriestNote');

const hottestNameElement =
    document.getElementById('fieldConditionHottestName');

const hottestValueElement =
    document.getElementById('fieldConditionHottestValue');

const hottestNoteElement =
    document.getElementById('fieldConditionHottestNote');

const reportingCountElement =
    document.getElementById('fieldConditionReportingCount');

const reportingNamesElement =
    document.getElementById('fieldConditionReportingNames');

const cardContainer =
    document.getElementById('fieldConditionCards');

let isLoading = false;
let refreshRequested = false;

// ==================================================
// GENERAL HELPERS
// ==================================================

function setText(element, value) {
    if (element) {
        element.textContent = value ?? '';
    }
}

function toNumber(value) {
    if (
        value === null ||
        value === undefined ||
        value === ''
    ) {
        return null;
    }

    const number = Number(value);

    return Number.isFinite(number)
        ? number
        : null;
}

function clamp(value, minimum, maximum) {
    return Math.min(
        maximum,
        Math.max(minimum, value)
    );
}

// ==================================================
// READING TIMESTAMPS
// ==================================================

function formatTimestamp(value) {
    if (!value) {
        return 'Timestamp unavailable';
    }

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return 'Timestamp unavailable';
    }

    return new Intl.DateTimeFormat('en-PH', {
        timeZone: 'Asia/Manila',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit'
    }).format(date);
}

function formatAge(ageMs) {
    if (ageMs === null || ageMs === undefined) {
        return 'age unavailable';
    }

    if (ageMs < 0) {
        return 'invalid future timestamp';
    }

    const minutes = Math.floor(ageMs / 60000);
    const hours = Math.floor(ageMs / 3600000);
    const days = Math.floor(ageMs / 86400000);

    if (minutes < 1) {
        return 'just now';
    }

    if (hours < 1) {
        return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
    }

    if (days < 1) {
        return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
    }

    return `${days} ${days === 1 ? 'day' : 'days'} ago`;
}

// Determines whether a sensor reading is fresh.
function getReadingFreshness(reading, now = Date.now()) {
    if (!reading || !reading.read_at) {
        return {
            isFresh: false,
            ageMs: null,
            ageLabel: 'age unavailable',
            recordedAtLabel: 'Timestamp unavailable'
        };
    }

    const recordedAt = new Date(
        reading.read_at
    ).getTime();

    if (!Number.isFinite(recordedAt)) {
        return {
            isFresh: false,
            ageMs: null,
            ageLabel: 'age unavailable',
            recordedAtLabel: 'Timestamp unavailable'
        };
    }

    const ageMs = now - recordedAt;

    const isFresh =
        ageMs >= 0 &&
        ageMs <= FRESHNESS_WINDOW_MS;

    return {
        isFresh,
        ageMs,
        ageLabel: formatAge(ageMs),
        recordedAtLabel: formatTimestamp(reading.read_at)
    };
}

// ==================================================
// AVERAGE TEMPERATURE
// ==================================================

function renderTemperatureSummary(summary) {
    const average = summary.averageTemperature;

    setText(
        averageTemperatureElement,
        average === null
            ? '—'
            : average.toFixed(1)
    );

    if (
        !temperatureStatusElement ||
        !temperatureMessageElement
    ) {
        return;
    }

    if (average === null) {
        temperatureStatusElement.dataset.status = 'empty';

        temperatureStatusElement.textContent =
            summary.staleCount > 0
                ? 'No fresh readings'
                : 'Waiting for readings';

        temperatureMessageElement.textContent =
            summary.staleCount > 0
                ? `No fresh temperature readings in the past 24 hours. ${summary.staleCount} field(s) only have older readings.`
                : 'Temperature readings will appear when your assigned fields begin reporting.';

        return;
    }

    if (summary.hasHighTemperature) {
        temperatureStatusElement.dataset.status = 'alert';

        temperatureStatusElement.textContent =
            'High temperature detected';

        temperatureMessageElement.textContent =
            'At least one field with a fresh reading is above its configured temperature limit.';

        return;
    }

    temperatureStatusElement.dataset.status = 'normal';

    temperatureStatusElement.textContent =
        'Within limits';

    temperatureMessageElement.textContent =
        'Fresh field temperatures are within their configured limits.';
}

// ==================================================
// DRIEST FIELD
// ==================================================

function renderDriestField(summary) {
    const fields = summary.driestFields ?? [];
    const field = fields[0];

    setText(
        driestNameElement,
        fields.length
            ? fields.map((item) => item.name).join(' · ')
            : 'No fresh readings'
    );

    setText(
        driestValueElement,
        field
            ? `${field.moisture.toFixed(0)}% moisture`
            : '—'
    );

    let note = 'No soil-moisture readings available.';

    if (!field && summary.staleCount > 0) {
        note =
            'No fresh soil-moisture readings. Older values are marked stale below.';
    } else if (field && fields.length > 1) {
        note =
            `Tied lowest fresh moisture reading across ${fields.length} fields.`;
    } else if (
        field &&
        field.moistureMinimum !== null &&
        field.moisture < field.moistureMinimum
    ) {
        note =
            `Below this field’s minimum of ${field.moistureMinimum}%.`;
    } else if (field) {
        note = 'Lowest fresh moisture reading.';
    }

    setText(driestNoteElement, note);
}

// ==================================================
// HOTTEST FIELD
// ==================================================

function renderHottestField(summary) {
    const fields = summary.hottestFields ?? [];
    const field = fields[0];

    setText(
        hottestNameElement,
        fields.length
            ? fields.map((item) => item.name).join(' · ')
            : 'No fresh readings'
    );

    setText(
        hottestValueElement,
        field
            ? `${field.temperature.toFixed(1)}°C`
            : '—'
    );

    let note = 'No temperature readings available.';

    if (!field && summary.staleCount > 0) {
        note =
            'No fresh temperature readings. Older values are marked stale below.';
    } else if (field && fields.length > 1) {
        note =
            `Tied highest fresh temperature across ${fields.length} fields.`;
    } else if (
        field &&
        field.temperatureMaximum !== null &&
        field.temperature > field.temperatureMaximum
    ) {
        note =
            `Above this field’s maximum of ${field.temperatureMaximum}°C.`;
    } else if (field) {
        note = 'Highest fresh temperature reading.';
    }

    setText(hottestNoteElement, note);
}

// ==================================================
// SOIL MOISTURE GAUGE
// ==================================================

function createGauge(field) {
    const gauge = document.createElement('div');

    gauge.className = 'field-condition-gauge';

    const gaugeColors = {
        good: '#279b64',
        dry: '#d95750',
        hot: '#e4a02b',
        'dry-hot': '#d95750',
        'no-data': '#aab2aa'
    };

    gauge.style.setProperty(
        '--field-gauge-value',
        `${field.gaugeValue}%`
    );

    gauge.style.setProperty(
        '--field-gauge-color',
        gaugeColors[field.status] ?? gaugeColors.good
    );

    const gaugeValue = document.createElement('span');

    gaugeValue.textContent = field.moisture === null
        ? '—'
        : `${field.moisture.toFixed(0)}%`;

    gauge.append(gaugeValue);

    gauge.setAttribute('role', 'img');

    gauge.setAttribute(
        'aria-label',
        field.moisture === null
            ? `${field.name}: no soil moisture reading`
            : `${field.name}: ${field.moisture.toFixed(1)} percent soil moisture`
    );

    return gauge;
}

// ==================================================
// INDIVIDUAL FIELD CARDS
// ==================================================

function createFieldCard(field) {
    const card = document.createElement('article');

    card.className = `field-condition-card is-${field.status}`;

    card.setAttribute('role', 'listitem');

    const content = document.createElement('div');

    content.className = 'field-condition-card-content';

    const heading = document.createElement('div');

    heading.className = 'field-condition-card-heading';

    const name = document.createElement('h3');

    name.textContent = field.name;

    const status = document.createElement('span');

    status.className = 'field-condition-badge';
    status.textContent = field.statusLabel;

    heading.append(name, status);

    const readings = document.createElement('p');

    readings.className = 'field-condition-readings';

    const values = [];

    if (field.moisture !== null) {
        values.push(
            `${field.moisture.toFixed(1)}% moisture`
        );
    }

    if (field.temperature !== null) {
        values.push(
            `${field.temperature.toFixed(1)}°C`
        );
    }

    if (field.humidity !== null) {
        values.push(
            `${field.humidity.toFixed(1)}% RH`
        );
    }

    if (values.length) {
        readings.textContent = field.isStale
            ? `Last recorded: ${values.join(' · ')}`
            : values.join(' · ');
    } else {
        readings.textContent = field.hasReading
            ? 'Sensor record contains no valid measurements.'
            : 'No sensor readings have been recorded.';
    }

    const description = document.createElement('p');

    description.className = 'field-condition-description';

    description.textContent = field.isStale
        ? `Last update: ${field.recordedAtLabel} (${field.ageLabel}). Values are for reference only.`
        : field.description;

    content.append(
        heading,
        readings,
        description
    );

    card.append(
        createGauge(field),
        content
    );

    return card;
}

// ==================================================
// RENDER INDIVIDUAL FIELDS
// ==================================================

function renderFieldCards(fields) {
    if (!cardContainer) return;

    if (!fields.length) {
        const empty = document.createElement('p');

        empty.className = 'field-condition-empty';

        empty.textContent =
            'No assigned fields are available.';

        cardContainer.replaceChildren(empty);

        return;
    }

    const fragment = document.createDocumentFragment();

    fields.forEach((field) => {
        fragment.append(
            createFieldCard(field)
        );
    });

    cardContainer.replaceChildren(fragment);
}

// ==================================================
// BUILD FRESH AND STALE SUMMARY
// ==================================================

function buildFreshnessAwareSummary(
    fields,
    fieldReadings,
    now = Date.now()
) {
    const freshFieldReadings = [];
    const freshnessByField = new Map();

    fieldReadings.forEach(({ field, reading }) => {
        const freshness = getReadingFreshness(
            reading,
            now
        );

        freshnessByField.set(
            String(field.id),
            freshness
        );

        // Only fresh records are allowed into today's calculations.
        freshFieldReadings.push({
            field,
            reading: freshness.isFresh
                ? reading
                : null
        });
    });

    const summary = buildFieldConditionSummary(
        fields,
        freshFieldReadings
    );

    const staleFieldReadings = fieldReadings.filter(
        ({ field, reading }) => {
            const freshness = freshnessByField.get(
                String(field.id)
            );

            return Boolean(reading) && !freshness.isFresh;
        }
    );

    summary.staleCount = staleFieldReadings.length;

    // Keeps historical values visible without counting them as current.
    summary.fieldCards = summary.fieldCards.map(
        (fieldCard, index) => {
            const original = fieldReadings[index];

            if (!original || !original.reading) {
                fieldCard.humidity = null;
                fieldCard.isStale = false;
                fieldCard.hasReading = false;

                return fieldCard;
            }

            const reading = original.reading;

            const freshness = freshnessByField.get(
                String(original.field.id)
            );

            if (freshness.isFresh) {
                fieldCard.humidity = toNumber(reading.humidity);
                fieldCard.isStale = false;
                fieldCard.hasReading = true;

                fieldCard.recordedAtLabel =
                    freshness.recordedAtLabel;

                fieldCard.ageLabel =
                    freshness.ageLabel;

                return fieldCard;
            }

            const moisture = toNumber(reading.moisture);
            const temperature = toNumber(reading.temperature);
            const humidity = toNumber(reading.humidity);

            fieldCard.moisture = moisture;
            fieldCard.temperature = temperature;
            fieldCard.humidity = humidity;

            fieldCard.gaugeValue = moisture === null
                ? 0
                : clamp(moisture, 0, 100);

            fieldCard.status = 'no-data';
            fieldCard.statusLabel = 'Stale reading';

            fieldCard.description =
                'This reading is older than 24 hours and is excluded from today’s summary.';

            fieldCard.isStale = true;
            fieldCard.hasReading = true;

            fieldCard.recordedAtLabel =
                freshness.recordedAtLabel;

            fieldCard.ageLabel =
                freshness.ageLabel;

            return fieldCard;
        }
    );

    return summary;
}

// ==================================================
// RENDER COMPLETE FIELD SUMMARY
// ==================================================

function renderFieldConditionSummary(
    fields,
    fieldReadings
) {
    const summary = buildFreshnessAwareSummary(
        fields,
        fieldReadings
    );

    renderTemperatureSummary(summary);
    renderDriestField(summary);
    renderHottestField(summary);

    setText(
        reportingCountElement,
        `${summary.reportingCount} of ${summary.fieldCount}`
    );

    let reportingLabel = 'No fields reporting yet.';

    if (summary.reportingFieldNames.length) {
        reportingLabel =
            summary.reportingFieldNames.join(' · ');

    } else if (summary.staleFieldNames?.length) {
        reportingLabel =
            `No fresh readings. Last recorded fields: ${summary.staleFieldNames.join(' · ')}`;

    } else if (summary.staleCount > 0) {
        const staleNames = fieldReadings
            .filter(({ reading }) => Boolean(reading))
            .map(({ field }) => field.name);

        reportingLabel =
            `No fresh readings. Last recorded fields: ${staleNames.join(' · ')}`;
    }

    setText(
        reportingNamesElement,
        reportingLabel
    );

    renderFieldCards(summary.fieldCards);
}

// ==================================================
// ERROR DISPLAY
// ==================================================

function renderFieldConditionError(message) {
    if (temperatureStatusElement) {
        temperatureStatusElement.dataset.status = 'empty';

        temperatureStatusElement.textContent =
            'Unable to load';
    }

    setText(
        temperatureMessageElement,
        message
    );

    setText(
        averageTemperatureElement,
        '—'
    );

    setText(driestNameElement, 'Unavailable');
    setText(driestValueElement, '—');
    setText(driestNoteElement, message);

    setText(hottestNameElement, 'Unavailable');
    setText(hottestValueElement, '—');
    setText(hottestNoteElement, message);

    setText(reportingCountElement, '—');
    setText(reportingNamesElement, 'Unable to load fields.');

    if (cardContainer) {
        const error = document.createElement('p');

        error.className = 'field-condition-empty';
        error.textContent = message;

        cardContainer.replaceChildren(error);
    }
}

// ==================================================
// LOAD FIELD READINGS
// ==================================================

async function loadFieldConditionSummary() {
    if (!cardContainer) return;

    if (isLoading) {
        refreshRequested = true;
        return;
    }

    isLoading = true;
    refreshRequested = false;

    try {
        const context = await getDashboardContext();

        if (!context) return;

        // Preserves the existing Farmer and Admin field visibility rules.
        const fieldsQuery = applyFieldVisibilityScope(
            supabase
                .from('fields')
                .select(`
                    id,
                    name,
                    moisture_min,
                    temp_max
                `),
            context
        );

        const {
            data: fields,
            error: fieldsError
        } = await fieldsQuery.order('id');

        if (fieldsError) throw fieldsError;

        const assignedFields = fields || [];

        if (!assignedFields.length) {
            renderFieldConditionSummary([], []);
            return;
        }

        // Retrieves humidity and the timestamp for freshness validation.
        const fieldReadings = await Promise.all(
            assignedFields.map(async (field) => {
                const {
                    data,
                    error
                } = await supabase
                    .from('sensor_readings')
                    .select(`
                        field_id,
                        moisture,
                        temperature,
                        humidity,
                        read_at
                    `)
                    .eq('field_id', field.id)
                    .order('read_at', { ascending: false })
                    .limit(1)
                    .maybeSingle();

                if (error) throw error;

                return {
                    field,
                    reading: data
                };
            })
        );

        renderFieldConditionSummary(
            assignedFields,
            fieldReadings
        );

    } catch (error) {
        console.error(
            'CropTrack field conditions error:',
            error
        );

        renderFieldConditionError(
            'Unable to load field conditions. Please check your connection and permissions.'
        );

    } finally {
        isLoading = false;

        if (
            refreshRequested &&
            document.visibilityState === 'visible'
        ) {
            refreshRequested = false;

            void loadFieldConditionSummary();
        }
    }
}

// ==================================================
// INITIAL LOAD AND AUTOMATIC REFRESH
// ==================================================

if (cardContainer) {
    void loadFieldConditionSummary();

    window.setInterval(
        loadFieldConditionSummary,
        REFRESH_INTERVAL_MS
    );

    window.addEventListener(
        'focus',
        () => {
            void loadFieldConditionSummary();
        }
    );

    document.addEventListener(
        'visibilitychange',
        () => {
            if (document.visibilityState === 'visible') {
                void loadFieldConditionSummary();
            }
        }
    );

    // Refreshes field condition cards after the main dashboard reloads.
    window.addEventListener(
        'croptrack:dashboard-data-loaded',
        () => {
            void loadFieldConditionSummary();
        }
    );
}