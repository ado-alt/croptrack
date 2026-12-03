import { supabase } from '../js/supabase.js';

import {
    getDashboardContext,
    applyFieldVisibilityScope
} from '../js/dashboard-context.js';

import { createRecordActions } from '../js/record-actions.js';

import {
    buildCropEditPayload
} from './record-management-core.mjs';

import {
    paginateItems,
    getCropProductionStatus
} from './crop-production-tools.mjs';

import {
    getFieldCondition,
    sortFieldStatusResults,
    getCurrentGrowingCropForField,
    sortCropProductionRecords,
    getUpcomingHarvests
} from './field-status-tools.mjs';

// HTML ELEMENTS

const fieldRows = document.getElementById('fieldRows');
const cropRows = document.getElementById('cropRows');

const cropForm = document.getElementById('addCropForm');
const upcomingHarvestCard = document.getElementById('upcomingHarvestCard');

const refreshState = document.getElementById('sensor-refresh-state');

const cropFieldSelect = cropForm?.elements.namedItem('field_id');
const cropButton = cropForm?.querySelector('button');

const cropRowsPerPageSelect = document.getElementById('cropRowsPerPage');
const cropPaginationSummary = document.getElementById('cropPaginationSummary');
const cropPageNumbers = document.getElementById('cropPageNumbers');
const cropPreviousPageButton = document.getElementById('cropPreviousPage');
const cropNextPageButton = document.getElementById('cropNextPage');

// DASHBOARD STATE

let assignedFields = [];
let visibleCropRecords = [];

let cropFieldNames = new Map();
let cropFieldDetails = new Map();
let latestReadingsByField = new Map();

let fieldStatusResults = [];

let cropPageSize = 10;
let cropCurrentPage = 1;

let dashboardContext = null;

// GENERAL HELPERS

function setLiveValue(name, value) {
    document.querySelectorAll(`[data-live="${name}"]`).forEach((element) => {
        element.textContent = value;
    });
}

function showTableMessage(target, message, columns) {
    if (!target) return;

    const row = document.createElement('tr');
    const cell = document.createElement('td');

    cell.colSpan = columns;
    cell.className = 'data-pending';
    cell.textContent = message;

    row.appendChild(cell);
    target.replaceChildren(row);
}

function formatMetric(value, unit) {
    if (value === null || value === undefined || value === '') {
        return '—';
    }

    const number = Number(value);

    return Number.isFinite(number)
        ? `${number.toFixed(1)}${unit}`
        : '—';
}

function formatDate(value) {
    if (!value) return '—';

    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day);

    return new Intl.DateTimeFormat('en-PH', {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
    }).format(date);
}

function getManilaDateKey() {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Manila',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(new Date());

    const values = Object.fromEntries(
        parts.map((part) => [part.type, part.value])
    );

    return `${values.year}-${values.month}-${values.day}`;
}

function formatCropName(value) {
    if (!value) return '—';

    return value.charAt(0).toUpperCase() + value.slice(1);
}

// FIELD STATUS

function createFieldRow(field, crops, reading) {
    const row = document.createElement('tr');

    const fieldCell = document.createElement('td');

    fieldCell.appendChild(
        document.createTextNode(field.name)
    );

    const growingCrop = Array.isArray(crops)
        ? crops[0] ?? null
        : null;

    const cropLabel = document.createElement('small');

    cropLabel.className = 'field-crop-label';
    cropLabel.textContent = growingCrop
        ? formatCropName(growingCrop.crop_type)
        : 'No growing crop';

    fieldCell.appendChild(cropLabel);

    const moistureCell = document.createElement('td');

    moistureCell.textContent = formatMetric(
        reading?.moisture,
        '%'
    );

    const temperatureCell = document.createElement('td');

    temperatureCell.textContent = formatMetric(
        reading?.temperature,
        '°C'
    );

    const humidityCell = document.createElement('td');

    humidityCell.className = 'field-humidity-unavailable';
    humidityCell.textContent = '—';

    humidityCell.setAttribute(
        'aria-label',
        'Humidity unavailable'
    );

    const soilPhCell = document.createElement('td');

    soilPhCell.textContent = formatMetric(
        reading?.soil_ph,
        ''
    );

    const statusCell = document.createElement('td');

    statusCell.textContent = getFieldCondition(
        field,
        reading
    );

    row.append(
        fieldCell,
        moistureCell,
        temperatureCell,
        humidityCell,
        soilPhCell,
        statusCell
    );

    return row;
}

function renderFieldStatusRows() {
    if (!fieldRows) return;

    if (!fieldStatusResults.length) {
        showTableMessage(
            fieldRows,
            'No field records are available.',
            6
        );

        return;
    }

    fieldRows.replaceChildren(
        ...fieldStatusResults.map(({ field, reading, crops }) =>
            createFieldRow(field, crops, reading)
        )
    );
}

// UPCOMING HARVEST

function renderUpcomingHarvest(crops) {
    if (!upcomingHarvestCard) return;

    const harvests = getUpcomingHarvests(
        crops,
        getManilaDateKey()
    );

    if (!harvests.length) {
        const emptyMessage = document.createElement('p');

        emptyMessage.className = 'sub';
        emptyMessage.textContent =
            'No upcoming harvest records found.';

        upcomingHarvestCard.replaceChildren(emptyMessage);
        return;
    }

    const list = document.createElement('ul');

    list.className = 'upcoming-harvest-list';

    harvests.forEach((crop) => {
        const item = document.createElement('li');

        item.className = 'upcoming-harvest-item';

        const details = document.createElement('div');

        details.className = 'upcoming-harvest-details';

        const cropName = document.createElement('strong');

        cropName.textContent = formatCropName(crop.crop_type);

        const fieldName = document.createElement('small');

        fieldName.textContent =
            cropFieldNames.get(crop.field_id) || 'Unknown field';

        const harvestDate = document.createElement('span');

        harvestDate.className = 'upcoming-harvest-date';
        harvestDate.textContent = formatDate(crop.harvest_date);

        details.append(cropName, fieldName);
        item.append(details, harvestDate);

        list.appendChild(item);
    });

    upcomingHarvestCard.replaceChildren(list);
}

// CROP PRODUCTION STATUS

function getCropStatusLabel(crop) {
    const field = cropFieldDetails.get(crop.field_id);
    const reading = latestReadingsByField.get(crop.field_id);

    return getCropProductionStatus({
        cropStatus: crop.status,
        harvestDate: crop.harvest_date,
        moisture: reading?.moisture,
        moistureMinimum: field?.moisture_min,
        today: getManilaDateKey()
    }).label;
}

function getSortedCropRecords() {
    return sortCropProductionRecords(visibleCropRecords);
}

// CROP PRODUCTION RECORD ACTIONS

const cropRecordActions = createRecordActions({
    supabase,
    table: 'crops',
    rowsElement: cropRows,

    recordLabel: 'crop production record',
    actionHeaderLabel: 'Actions',
    archiveActionLabel: 'Remove',
    actionHeaderKey: 'crop',
    editTitle: 'Edit crop production record',

    fields: [
        {
            name: 'cropType',
            label: 'Crop name',
            type: 'text',
            maxLength: 60,
            required: true,
            value: (record) => record.crop_type
        },
        {
            name: 'plantingDate',
            label: 'Planting date',
            type: 'date',
            required: true,
            value: (record) => record.planting_date
        },
        {
            name: 'harvestDate',
            label: 'Harvest date (optional)',
            type: 'date',
            required: false,
            value: (record) => record.harvest_date || ''
        }
    ],

    getContext: () => dashboardContext,
    getRecords: () => visibleCropRecords,

    buildPayload: buildCropEditPayload,

    reload: () => loadDashboardData(),

    statusElement: refreshState
});

// CROP PRODUCTION ROW

function createCropRow(crop, fieldName) {
    const row = document.createElement('tr');

    const values = [
        formatCropName(crop.crop_type),
        fieldName || 'Unknown field',
        formatDate(crop.planting_date),
        formatDate(crop.harvest_date)
    ];

    values.forEach((value) => {
        const cell = document.createElement('td');

        cell.textContent = value;

        row.appendChild(cell);
    });

    const field = cropFieldDetails.get(crop.field_id);
    const reading = latestReadingsByField.get(crop.field_id);

    const status = getCropProductionStatus({
        cropStatus: crop.status,
        harvestDate: crop.harvest_date,
        moisture: reading?.moisture,
        moistureMinimum: field?.moisture_min,
        today: getManilaDateKey()
    });

    const statusCell = document.createElement('td');
    const badge = document.createElement('span');

    badge.className =
        `crop-status-badge crop-status-${status.tone}`;

    badge.textContent = status.label;

    statusCell.appendChild(badge);
    row.appendChild(statusCell);

    const actionCell = cropRecordActions.createActionCell(crop);

    if (actionCell) {
        row.appendChild(actionCell);
    }

    return row;
}

// CROP PRODUCTION PAGINATION

function renderCropRecordsPage(
    emptyMessage = 'No crop records found.'
) {
    if (!cropRows) return;

    const sortedRecords = getSortedCropRecords();

    const page = paginateItems(
        sortedRecords,
        cropPageSize,
        cropCurrentPage
    );

    cropCurrentPage = page.currentPage;

    if (page.totalRecords === 0) {
        showTableMessage(
            cropRows,
            emptyMessage,
            dashboardContext?.isFarmer ? 6 : 5
        );
    } else {
        cropRows.replaceChildren(
            ...page.items.map((crop) =>
                createCropRow(
                    crop,
                    cropFieldNames.get(crop.field_id)
                )
            )
        );
    }

    renderCropPagination(page);
}

function getCropPageButtons(totalPages, currentPage) {
    if (totalPages <= 7) {
        return Array.from(
            { length: totalPages },
            (_, index) => index + 1
        );
    }

    if (currentPage <= 4) {
        return [1, 2, 3, 4, 5, '…', totalPages];
    }

    if (currentPage >= totalPages - 3) {
        return [
            1,
            '…',
            totalPages - 4,
            totalPages - 3,
            totalPages - 2,
            totalPages - 1,
            totalPages
        ];
    }

    return [
        1,
        '…',
        currentPage - 1,
        currentPage,
        currentPage + 1,
        '…',
        totalPages
    ];
}

function renderCropPagination(page) {
    if (cropPaginationSummary) {
        cropPaginationSummary.textContent =
            `Showing ${page.startRecord}–${page.endRecord} of ${page.totalRecords} records`;
    }

    if (cropPreviousPageButton) {
        cropPreviousPageButton.disabled =
            page.currentPage <= 1;
    }

    if (cropNextPageButton) {
        cropNextPageButton.disabled =
            page.totalPages === 0 ||
            page.currentPage >= page.totalPages;
    }

    if (!cropPageNumbers) return;

    cropPageNumbers.replaceChildren();

    getCropPageButtons(
        page.totalPages,
        page.currentPage
    ).forEach((pageNumber) => {
        if (pageNumber === '…') {
            const ellipsis = document.createElement('span');

            ellipsis.className = 'crop-page-ellipsis';
            ellipsis.textContent = '…';

            cropPageNumbers.appendChild(ellipsis);
            return;
        }

        const button = document.createElement('button');

        button.type = 'button';
        button.className = 'crop-page-button crop-page-number';
        button.textContent = String(pageNumber);

        button.setAttribute(
            'aria-label',
            `Page ${pageNumber}`
        );

        if (pageNumber === page.currentPage) {
            button.classList.add('is-active');

            button.setAttribute(
                'aria-current',
                'page'
            );
        }

        button.addEventListener('click', () => {
            cropCurrentPage = pageNumber;
            renderCropRecordsPage();
        });

        cropPageNumbers.appendChild(button);
    });
}

// FORM CONFIGURATION

function configureCropForm(fields) {
    if (!cropForm || !cropFieldSelect) return;

    cropFieldSelect.replaceChildren();

    const placeholder = document.createElement('option');

    placeholder.value = '';

    placeholder.textContent = fields.length
        ? 'Select field'
        : 'No assigned fields';

    cropFieldSelect.appendChild(placeholder);

    fields.forEach((field) => {
        const option = document.createElement('option');

        option.value = String(field.id);
        option.textContent = field.name;

        cropFieldSelect.appendChild(option);
    });

    const canAddCrops =
        dashboardContext?.isFarmer === true &&
        fields.length > 0;

    cropForm.hidden = !dashboardContext?.isFarmer;

    cropForm.querySelectorAll(
        'input, select, button'
    ).forEach((element) => {
        element.disabled = !canAddCrops;
    });

    if (cropButton) {
        cropButton.type = 'submit';
        cropButton.textContent = 'Add crop';
    }
}

// SENSOR READING

async function getLatestReading(fieldId) {
    const { data, error } = await supabase
        .from('sensor_readings')
        .select(`
            field_id,
            moisture,
            temperature,
            humidity,
            soil_ph,
            read_at
        `)
        .eq('field_id', fieldId)
        .order('read_at', { ascending: false })
        .limit(1)
        .maybeSingle();

    if (error) throw error;

    return data;
}

// LOAD CROP RECORDS

async function loadCropRecords(fields) {
    if (!cropRows) return [];

    visibleCropRecords = [];

    cropFieldNames = new Map(
        fields.map((field) => [
            field.id,
            field.name
        ])
    );

    cropFieldDetails = new Map(
        fields.map((field) => [
            field.id,
            field
        ])
    );

    latestReadingsByField = new Map();

    cropCurrentPage = 1;

    cropRecordActions.ensureActionHeader();

    if (!fields.length) {
        renderCropRecordsPage(
            'No crop records are available because no fields are assigned.'
        );

        return [];
    }

    const fieldIds = fields.map(
        (field) => field.id
    );

    const { data: crops, error } = await supabase
        .from('crops')
        .select(`
            id,
            field_id,
            crop_type,
            planting_date,
            harvest_date,
            status
        `)
        .in('field_id', fieldIds)
        .is('deleted_at', null)
        .order('planting_date', { ascending: false })
        .order('id', { ascending: true });

    if (error) throw error;

    visibleCropRecords = sortCropProductionRecords(
        crops || []
    );

    renderCropRecordsPage();

    const activeCrops = visibleCropRecords.filter(
        (crop) => crop.status === 'active'
    );

    const varieties = new Set(
        activeCrops.map(
            (crop) => String(crop.crop_type || '').toLowerCase()
        )
    );

    const activeFields = new Set(
        activeCrops.map((crop) => crop.field_id)
    );

    setLiveValue('active-crop-count', varieties.size);
    setLiveValue('active-field-count', activeFields.size);

    return visibleCropRecords;
}

// LOAD FIELD STATUS

async function loadFieldStatus(fields, crops) {
    if (!fieldRows) return;

    latestReadingsByField = new Map();
    fieldStatusResults = [];

    if (!fields.length) {
        showTableMessage(
            fieldRows,
            'No fields are currently available.',
            6
        );

        renderUpcomingHarvest(crops);
        renderCropRecordsPage();

        return;
    }

    const readingResults = await Promise.all(
        fields.map(async (field) => ({
            field,
            reading: await getLatestReading(field.id)
        }))
    );

    latestReadingsByField = new Map(
        readingResults.map(({ field, reading }) => [
            field.id,
            reading
        ])
    );

    const onlineCount = readingResults.filter(
        (result) => result.reading !== null
    ).length;

    setLiveValue('field-count', fields.length);
    setLiveValue('online-count', onlineCount);

    const results = readingResults.map(({ field, reading }) => {
        const growingCrop = getCurrentGrowingCropForField(crops, {
            fieldId: field.id,
            getStatus: getCropStatusLabel
        });

        return {
            field,
            reading,
            crops: growingCrop ? [growingCrop] : []
        };
    });

    fieldStatusResults = sortFieldStatusResults(results);

    renderFieldStatusRows();
    renderUpcomingHarvest(crops);
    renderCropRecordsPage();
}

// ADD CROP

async function handleCropSubmit(event) {
    event.preventDefault();

    if (!cropForm || !cropButton) return;

    if (dashboardContext?.isAdmin) {
        alert(
            'Admin accounts can view farmer records but cannot add crop records.'
        );

        return;
    }

    const formData = new FormData(cropForm);

    const fieldId = Number(formData.get('field_id'));

    const cropType = String(
        formData.get('crop_type') || ''
    ).trim();

    const plantingDate = String(
        formData.get('planting_date') || ''
    );

    const harvestDate = String(
        formData.get('harvest_date') || ''
    );

    const permittedField = assignedFields.some(
        (field) => String(field.id) === String(fieldId)
    );

    if (!permittedField) {
        alert('Please select one of your assigned fields.');
        return;
    }

    let cropPayload;

    try {
        cropPayload = buildCropEditPayload({
            cropType,
            plantingDate,
            harvestDate
        });

    } catch (error) {
        alert(error.message);
        return;
    }

    cropButton.disabled = true;
    cropButton.textContent = 'Saving...';

    try {
        const { error } = await supabase
            .from('crops')
            .insert({
                field_id: fieldId,
                ...cropPayload
            });

        if (error) throw error;

        cropForm.reset();

        if (refreshState) {
            refreshState.textContent =
                '· Crop record successfully saved.';
        }

        await loadDashboardData();

    } catch (error) {
        console.error(
            'CropTrack crop creation failed:',
            error
        );

        alert(
            'Unable to save crop record. Please check your connection and permissions.'
        );

    } finally {
        cropButton.disabled = assignedFields.length === 0;
        cropButton.textContent = 'Add crop';
    }
}

// LOAD DASHBOARD DATA

async function loadDashboardData() {
    if (!fieldRows) return;

    try {
        dashboardContext = await getDashboardContext();

        if (!dashboardContext) return;

        if (cropForm) {
            cropForm.hidden = dashboardContext.isAdmin;
        }

        const fieldsQuery = applyFieldVisibilityScope(
            supabase
                .from('fields')
                .select('id, name, moisture_min, temp_max'),
            dashboardContext
        );

        const { data: fields, error: fieldsError } =
            await fieldsQuery.order('id');

        if (fieldsError) throw fieldsError;

        assignedFields = fields || [];

        setLiveValue(
            'field-count',
            assignedFields.length
        );

        configureCropForm(assignedFields);

        let crops = [];

        try {
            crops = await loadCropRecords(assignedFields);

        } catch (error) {
            console.error(
                'CropTrack crop loading failed:',
                error
            );

            showTableMessage(
                cropRows,
                'Unable to load crop records. Please try again.',
                dashboardContext?.isFarmer ? 6 : 5
            );
        }

        try {
            await loadFieldStatus(
                assignedFields,
                crops
            );

        } catch (error) {
            console.error(
                'CropTrack field loading failed:',
                error
            );

            showTableMessage(
                fieldRows,
                'Unable to load field records. Please try again.',
                6
            );
        }

        if (refreshState) {
            refreshState.textContent =
                '· Dashboard data loaded from Supabase.';
        }

    } catch (error) {
        console.error(
            'CropTrack dashboard data loading failed:',
            error
        );

        showTableMessage(
            fieldRows,
            'Unable to load your fields. Please refresh the page.',
            6
        );

        showTableMessage(
            cropRows,
            'Unable to load crop records.',
            dashboardContext?.isFarmer ? 6 : 5
        );
    }
}

// EVENT LISTENERS

cropRecordActions.bind();

if (cropRowsPerPageSelect) {
    cropPageSize = Number(
        cropRowsPerPageSelect.value
    ) || 10;

    cropRowsPerPageSelect.addEventListener('change', () => {
        cropPageSize = Number(
            cropRowsPerPageSelect.value
        ) || 10;

        cropCurrentPage = 1;

        renderCropRecordsPage();
    });
}

cropPreviousPageButton?.addEventListener('click', () => {
    if (cropCurrentPage <= 1) return;

    cropCurrentPage -= 1;

    renderCropRecordsPage();
});

cropNextPageButton?.addEventListener('click', () => {
    const totalRecords = getSortedCropRecords().length;

    const totalPages = Math.ceil(
        totalRecords / cropPageSize
    );

    if (cropCurrentPage >= totalPages) return;

    cropCurrentPage += 1;

    renderCropRecordsPage();
});

if (cropForm) {
    cropForm.addEventListener(
        'submit',
        handleCropSubmit
    );
}

window.addEventListener(
    'croptrack:crop-restored',
    () => {
        void loadDashboardData();
    }
);

void loadDashboardData();

// FIELD CONDITION SUMMARY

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