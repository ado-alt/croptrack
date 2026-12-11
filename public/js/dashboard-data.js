import { supabase } from './supabase.js';
import {
    getDashboardContext,
    applyFieldVisibilityScope
} from './dashboard-context.js';
import { createRecordActions } from './record-actions.js?v=first-click-fix';
import { buildCropEditPayload } from '../mjs/record-management-core.mjs';
import {
    paginateItems,
    getCropProductionStatus
} from '../mjs/crop-production-tools.mjs';
import { getFieldCondition } from '../mjs/field-status-tools.mjs';

// Temporary check: appears once in the Console each time this file loads.
console.info('CropTrack dashboard-data.js loaded (build one-save-2)');

// Gets the HTML elements used to display fields, crops, and dashboard status.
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

// Stores the fields and active crop records visible to the signed-in farmer.
let assignedFields = [];
let visibleCropRecords = [];
let cropFieldNames = new Map();
let cropFieldDetails = new Map();
let latestReadingsByField = new Map();
let cropPageSize = 6;
let cropCurrentPage = 1;
let dashboardContext = null;
let cropTableRendered = false; // becomes true after the first full draw
let cropSort = { key: null, direction: 'asc' }; // key null = original order
let sensorRealtimeChannel = null;
let sensorRealtimeTimer = null;
let lastSensorRefreshAt = 0;

// A reading older than this counts as "sensor not reading" (keep equal to dashboard-sensors.js).
const SENSOR_TIMEOUT_MS = 5 * 60 * 1000;

let hasLoadedDashboardOnce = false; // the first load is handled by the harvest module itself
let cropRealtimeChannel = null;
let cropRealtimeRefreshTimer = null;

// Updates every dashboard element that uses the matching data-live name.
function setLiveValue(name, value) {
    document.querySelectorAll(`[data-live="${name}"]`).forEach((element) => {
        element.textContent = value;
    });
}

// Displays a message inside a table when records are missing or cannot be loaded.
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

// Formats a sensor measurement with its unit or displays a dash if unavailable.
function formatMetric(value, unit) {
    if (value === null || value === undefined || value === '') {
        return '—';
    }

    const number = Number(value);

    return Number.isFinite(number)
        ? `${number.toFixed(1)}${unit}`
        : '—';
}

// Converts a database date into a readable date for the dashboard.
function formatDate(value) {
    if (!value) return '—';

    const [year, month, day] = value.split('-').map(Number);

    const date = new Date(year, month - 1, day);

    return new Intl.DateTimeFormat('en-PH', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
    }).format(date);
}

// Returns the current calendar date in Philippine time.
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

// Capitalizes the first letter of a crop name before displaying it.
function formatCropName(value) {
    if (!value) return '—';

    return value.charAt(0).toUpperCase() + value.slice(1);
}

// Maps the shared field-condition result to a visual status badge.
function getFieldStatusVariant(status) {
    if (status === 'Within limits') return 'success';
    if (status.startsWith('Critical')) return 'danger';

    if (
        status === 'Awaiting data' ||
        status === 'No sensor data' ||
        status === 'No valid reading' ||
        status === 'Partial reading'
    ) {
        return 'neutral';
    }

    return 'warning';
}

// Creates a Field Status row containing all active crops, sensor readings, and condition.
function createFieldRow(field, crops, reading) {
    const row = document.createElement('tr');

    const fieldCell = document.createElement('td');
    fieldCell.appendChild(document.createTextNode(field.name));

    // A field can have more than one active crop. Display each crop name.
    const activeCrops = Array.isArray(crops)
        ? crops
        : crops
            ? [crops]
            : [];

    fieldCell.appendChild(document.createElement('br'));

    if (activeCrops.length > 0) {
        activeCrops.forEach((crop, index) => {
            if (index > 0) {
                fieldCell.appendChild(document.createElement('br'));
            }

            const cropLabel = document.createElement('small');
            cropLabel.className = 'field-crop-label';
            cropLabel.textContent = formatCropName(crop.crop_type);
            fieldCell.appendChild(cropLabel);
        });
    } else {
        const cropLabel = document.createElement('small');
        cropLabel.className = 'field-crop-label';
        cropLabel.textContent = 'No active crop';
        fieldCell.appendChild(cropLabel);
    }

    const moistureCell = document.createElement('td');
    moistureCell.textContent = formatMetric(reading?.moisture, '%');

    const temperatureCell = document.createElement('td');
    temperatureCell.textContent = formatMetric(reading?.temperature, '°C');

    const humidityCell = document.createElement('td');
    humidityCell.textContent = formatMetric(reading?.humidity, '%');

    const soilPhCell = document.createElement('td');
    soilPhCell.textContent = formatMetric(reading?.soil_ph, '');

    const statusCell = document.createElement('td');
    const statusText = getFieldCondition(field, reading);
    const statusBadge = document.createElement('span');
    statusBadge.className = 'field-status-badge';
    statusBadge.dataset.variant = getFieldStatusVariant(statusText);
    statusBadge.textContent = statusText;
    statusCell.appendChild(statusBadge);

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

// Shared Edit/Archive manager. Database ownership is still enforced by Supabase RLS.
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

// Works out the status badge for one crop (also used for sorting by Status).
function getCropStatusInfo(crop) {
    const field = cropFieldDetails.get(crop.field_id);
    const reading = latestReadingsByField.get(crop.field_id);

    return getCropProductionStatus({
        cropStatus: crop.status,
        harvestDate: crop.harvest_date,
        moisture: reading?.moisture,
        moistureMinimum: field?.moisture_min,
        today: getManilaDateKey()
    });
}

// Gets the value a column is sorted by.
function getCropSortValue(crop, key) {
    switch (key) {
        case 'crop':
            return crop.crop_type;
        case 'field':
            return cropFieldNames.get(crop.field_id);
        case 'planting':
            return crop.planting_date;
        case 'harvest':
            return crop.harvest_date;
        case 'status':
            return getCropStatusInfo(crop).label;
        default:
            return null;
    }
}

// Returns a sorted copy of the crops. Empty values always go last.
function getSortedCropRecords() {
    if (!cropSort.key) return visibleCropRecords;

    const direction = cropSort.direction === 'desc' ? -1 : 1;

    return [...visibleCropRecords].sort((a, b) => {
        const first = getCropSortValue(a, cropSort.key);
        const second = getCropSortValue(b, cropSort.key);

        const firstEmpty =
            first === null || first === undefined || first === '';
        const secondEmpty =
            second === null || second === undefined || second === '';

        if (firstEmpty || secondEmpty) {
            if (firstEmpty && secondEmpty) return 0;
            return firstEmpty ? 1 : -1;
        }

        return (
            direction *
            String(first).localeCompare(String(second), undefined, {
                numeric: true,
                sensitivity: 'base'
            })
        );
    });
}

// Creates a Crop Production row with a data-derived status and farmer actions.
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

    const status = getCropStatusInfo(crop);

    const statusCell = document.createElement('td');
    const badge = document.createElement('span');

    badge.className = `crop-status-badge crop-status-${status.tone}`;
    badge.textContent = status.label;

    statusCell.appendChild(badge);
    row.appendChild(statusCell);

    const actionCell = cropRecordActions.createActionCell(crop);

    if (actionCell) {
        row.appendChild(actionCell);
    }

    return row;
}

// Renders the selected crop page without changing the full record list used by Edit/Remove.
function renderCropRecordsPage(emptyMessage = 'No crop records found.') {
    if (!cropRows) return;

    const page = paginateItems(
        getSortedCropRecords(),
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

    cropTableRendered = true;
}

// Keeps page controls compact when the table has many pages.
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

// Updates the record range, Previous/Next buttons, and page buttons.
function renderCropPagination(page) {
    if (cropPaginationSummary) {
        cropPaginationSummary.textContent =
            `Showing ${page.startRecord}–${page.endRecord} of ${page.totalRecords} records`;
    }

    if (cropPreviousPageButton) {
        cropPreviousPageButton.disabled = page.currentPage <= 1;
    }

    if (cropNextPageButton) {
        cropNextPageButton.disabled =
            page.totalPages === 0 ||
            page.currentPage >= page.totalPages;
    }

    if (!cropPageNumbers) return;

    cropPageNumbers.replaceChildren();

    getCropPageButtons(page.totalPages, page.currentPage).forEach((pageNumber) => {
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
        button.setAttribute('aria-label', `Page ${pageNumber}`);

        if (pageNumber === page.currentPage) {
            button.classList.add('is-active');
            button.setAttribute('aria-current', 'page');
        }

        button.addEventListener('click', () => {
            cropCurrentPage = pageNumber;
            renderCropRecordsPage();
        });

        cropPageNumbers.appendChild(button);
    });
}

// Fills the Add Crop field dropdown and disables the form when no fields are assigned.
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

    // Farmers may add crops when they have fields; admins only inspect records.
    const canAddCrops =
        dashboardContext?.isFarmer === true &&
        fields.length > 0;

    cropForm.hidden = !dashboardContext?.isFarmer;

    cropForm.querySelectorAll('input, select, button').forEach((element) => {
        element.disabled = !canAddCrops;
    });

    // The JavaScript handles saving, so the button submits this form without reloading the page.
    if (cropButton) {
        cropButton.type = 'submit';
        cropButton.textContent = 'Add crop';
    }
}

// Retrieves the newest sensor reading, including humidity, for a specific field.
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

    if (!data) return null;

    const ageMs = Date.now() - new Date(data.read_at).getTime();

    return ageMs <= SENSOR_TIMEOUT_MS ? data : null;
}

// Loads permitted active crop records and initializes their pagination.
async function loadCropRecords(fields) {
    if (!cropRows) return [];

    visibleCropRecords = [];

    cropFieldNames = new Map(
        fields.map((field) => [field.id, field.name])
    );

    cropFieldDetails = new Map(
        fields.map((field) => [field.id, field])
    );

    latestReadingsByField = new Map();

    // The current page is kept on reload, so saving an edit on page 3
    // does not send the farmer back to page 1.

    cropRecordActions.ensureActionHeader();

    if (!fields.length) {
        renderCropRecordsPage(
            'No crop records are available because no fields are assigned.'
        );

        return [];
    }

    // Farmers are already limited to their assigned fields; RLS remains authoritative.
    const fieldIds = fields.map((field) => field.id);

    const { data: crops, error } = await supabase
        .from('crops')
        .select('id, field_id, crop_type, planting_date, harvest_date, status')
        .in('field_id', fieldIds)
        .is('deleted_at', null)
        .order('planting_date', { ascending: false });

    if (error) throw error;

    visibleCropRecords = crops || [];

    // Draw early only the first time. On later reloads the table is drawn once,
    // after the sensor readings arrive, so rows do not flash twice.
    if (!cropTableRendered) {
        renderCropRecordsPage();
    }

    // Counts unique active crop varieties and fields containing active crops.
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

// Creates a Crop Production row with a data-derived status and farmer actions.
async function loadFieldStatus(fields, crops) {
    if (!fieldRows) return;

    latestReadingsByField = new Map();

    if (!fields.length) {
        showTableMessage(
            fieldRows,
            'No fields are currently available.',
            6
        );

        renderCropRecordsPage();
        return;
    }

    // Groups every active crop under its assigned field.
    const cropsByField = new Map();

    crops
        .filter((crop) => crop.status === 'active')
        .forEach((crop) => {
            const fieldCrops = cropsByField.get(crop.field_id) || [];
            fieldCrops.push(crop);
            cropsByField.set(crop.field_id, fieldCrops);
        });

    const results = await Promise.all(
        fields.map(async (field) => ({
            field,
            reading: await getLatestReading(field.id)
        }))
    );

    latestReadingsByField = new Map(
        results.map(({ field, reading }) => [
            field.id,
            reading
        ])
    );

    const onlineCount = results.filter(
        (result) => result.reading !== null
    ).length;

    setLiveValue('field-count', fields.length);
    setLiveValue('online-count', onlineCount);

    fieldRows.replaceChildren(
        ...results.map(({ field, reading }) =>
            createFieldRow(
                field,
                cropsByField.get(field.id) || [],
                reading
            )
        )
    );

    // Refreshes status badges after the latest readings have been collected.
    renderCropRecordsPage();
}

// Validates and saves a new crop record, then refreshes the dashboard data.
async function handleCropSubmit(event) {
    event.preventDefault();

    // Blocks a second submit while one is already being saved. The flag is
    // stored on the form itself, so it also works if this file loads twice.
    if (!cropForm || cropForm.dataset.saving === 'true') return;

    cropForm.dataset.saving = 'true';

    try {
        await saveNewCrop();
    } finally {
        delete cropForm.dataset.saving;
    }
}

// Does the actual validation and saving for the Add Crop form.
async function saveNewCrop() {
    if (!cropForm || !cropButton) return;

    // Admins can inspect records but cannot add crops from the shared dashboard.
    if (dashboardContext?.isAdmin) {
        alert('Admin accounts can view farmer records but cannot add crop records.');
        return;
    }

    // Reads the values entered in the Add Crop form.
    const formData = new FormData(cropForm);

    const fieldId = Number(formData.get('field_id'));
    const cropType = String(formData.get('crop_type') || '').trim();
    const plantingDate = String(formData.get('planting_date') || '');
    const harvestDate = String(formData.get('harvest_date') || '');

    // Checks that the selected field is assigned to the signed-in farmer.
    const permittedField = assignedFields.some(
        (field) => field.id === fieldId
    );

    if (!permittedField) {
        alert('Please select one of your assigned fields.');
        return;
    }

    // One active crop per field: block adding while the field still has one.
    const activeCropInField = visibleCropRecords.find(
        (crop) =>
            crop.field_id === fieldId &&
            crop.status === 'active'
    );

    if (activeCropInField) {
        alert(
            `This field already has an active crop (${formatCropName(activeCropInField.crop_type)}). Harvest or remove it before adding a new crop.`
        );
        return;
    }

    // Applies the same strict validation used when editing a saved crop.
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

    // Prevents another submission while the crop record is being saved.
    cropButton.disabled = true;
    cropButton.textContent = 'Saving...';

    try {
        // Temporary check: one line in the Console per real save.
        console.trace('CropTrack: saving crop now');

        // Saves the new crop record in the Supabase crops table.
        const { error } = await supabase
            .from('crops')
            .insert({
                field_id: fieldId,
                ...cropPayload
            });

        if (error) throw error;

        // Clears the form after a successful insertion.
        cropForm.reset();

        // Displays a success message on the dashboard.
        if (refreshState) {
            refreshState.textContent =
                '· Crop record successfully saved.';
        }

        // Reloads the dashboard so the new crop appears.
        await loadDashboardData();

    } catch (error) {
        console.error('CropTrack crop creation failed:', error);

        alert(
            'Unable to save crop record. Please check your connection and permissions.'
        );

    } finally {
        // Restores the button after the save operation finishes.
        cropButton.disabled = assignedFields.length === 0;
        cropButton.textContent = 'Add crop';
    }
}

// Debounces incoming crop changes so rapid events produce one refresh.
function scheduleCropRealtimeRefresh() {
    // Add Crop already refreshes after its insert succeeds.
    if (cropForm?.dataset.saving === 'true') return;

    if (cropRealtimeRefreshTimer !== null) {
        window.clearTimeout(cropRealtimeRefreshTimer);
    }

    cropRealtimeRefreshTimer = window.setTimeout(() => {
        cropRealtimeRefreshTimer = null;

        if (document.visibilityState === 'visible') {
            void loadDashboardData();
        }
    }, 350);
}

// Subscribes once to crop inserts, updates, and deletes.
function ensureCropRealtimeSubscription() {
    if (cropRealtimeChannel) return;

    cropRealtimeChannel = supabase
        .channel('croptrack-crops-live-updates')
        .on(
            'postgres_changes',
            {
                event: '*',
                schema: 'public',
                table: 'crops'
            },
            () => {
                console.info('CropTrack: crop change received.');
                scheduleCropRealtimeRefresh();
            }
        )
        .subscribe((status, error) => {
            if (status === 'SUBSCRIBED') {
                console.info('CropTrack: live crop updates connected.');
            } else if (
                status === 'CHANNEL_ERROR' ||
                status === 'TIMED_OUT'
            ) {
                console.error(
                    'CropTrack: Realtime subscription failed:',
                    status,
                    error || ''
                );
            }
        });
}

// A new sensor reading refreshes the dashboard, at most once every 5 seconds.
function scheduleSensorRealtimeRefresh() {
    // One refresh is already waiting. It will load the newest reading anyway.
        if (sensorRealtimeTimer !== null) return;

    const wait = Math.max(
        1000,
        5000 - (Date.now() - lastSensorRefreshAt)
    );

    sensorRealtimeTimer = window.setTimeout(() => {
        sensorRealtimeTimer = null;

        // Skip while the tab is hidden or a crop is being saved.
        if (document.visibilityState !== 'visible') return;
        if (cropForm?.dataset.saving === 'true') return;

        lastSensorRefreshAt = Date.now();

        // Tells dashboard-sensors.js to reload its cards and charts.
        window.dispatchEvent(new Event('croptrack:sensor-reading-received'));

        // Reloads the Field status table. This also refreshes field conditions.
        void loadDashboardData();
    }, wait);
}

// Subscribes once to new sensor readings. Supabase RLS limits which rows arrive.
function ensureSensorRealtimeSubscription() {
    if (sensorRealtimeChannel) return;

    sensorRealtimeChannel = supabase
        .channel('croptrack-sensor-readings-live')
        .on(
            'postgres_changes',
            {
                event: 'INSERT',
                schema: 'public',
                table: 'sensor_readings'
            },
            () => {
                console.info('CropTrack: new sensor reading received.');
                scheduleSensorRealtimeRefresh();
            }
        )
        .subscribe((status, error) => {
            if (status === 'SUBSCRIBED') {
                console.info('CropTrack: sensor Realtime updates connected.');
            } else if (
                status === 'CHANNEL_ERROR' ||
                status === 'TIMED_OUT'
            ) {
                console.error(
                    'CropTrack: sensor Realtime subscription failed:',
                    status,
                    error || ''
                );
            }
        });
}

// Loads the signed-in farmer's assigned fields and their related dashboard records.
async function loadDashboardData() {
    if (!fieldRows) return;

    try {
        // Waits for dashboard-auth.js to publish the verified user role.
        dashboardContext = await getDashboardContext();

        if (!dashboardContext) return;

        // Start the crop subscription after the account context is verified.
        ensureCropRealtimeSubscription();
        ensureSensorRealtimeSubscription();

        // Admins can view records, but farmer-only crop entry stays hidden.
        if (cropForm) {
            cropForm.hidden = dashboardContext.isAdmin;
        }

        // Farmers are limited to their own fields; admins follow existing RLS policies.
        const fieldsQuery = applyFieldVisibilityScope(
            supabase
                .from('fields')
                .select(`
                    id,
                    name,
                    moisture_min,
                    temp_max,
                    humidity_min,
                    humidity_critical_min,
                    humidity_max,
                    humidity_critical_max,
                    soil_ph_min,
                    soil_ph_critical_min,
                    soil_ph_max,
                    soil_ph_critical_max
                `),
            dashboardContext
        );

        const { data: fields, error: fieldsError } =
            await fieldsQuery.order('id');

        if (fieldsError) throw fieldsError;

        // Stores the fields assigned to this account.
        assignedFields = fields || [];

        // Updates the assigned field total.
        setLiveValue('field-count', assignedFields.length);

        // Populates the field dropdown in the Add Crop form.
        configureCropForm(assignedFields);

        let crops = [];
        let cropsLoaded = false;

        // Loads crop records and displays an error if the request fails.
        try {
            crops = await loadCropRecords(assignedFields);
            cropsLoaded = true;
        } catch (error) {
            console.error('CropTrack crop loading failed:', error);

            showTableMessage(
                cropRows,
                'Unable to load crop records. Please try again.',
                dashboardContext?.isFarmer ? 6 : 5
            );
        }

        // Loads field status and the latest sensor readings.
        try {
            await loadFieldStatus(assignedFields, crops);
        } catch (error) {
            console.error('CropTrack field loading failed:', error);

            showTableMessage(
                fieldRows,
                'Unable to load field records. Please try again.',
                6
            );

            // Still show the crop rows if only the sensor readings failed.
            if (cropsLoaded) {
                renderCropRecordsPage();
            }
        }

        // Updates the dashboard message after the data has loaded.
        if (refreshState) {
            refreshState.textContent =
                '· Dashboard data loaded from Supabase.';
        }

        // Refreshes the Farmer harvest module after crop data changes.
        window.dispatchEvent(new Event('croptrack:dashboard-data-loaded'));

        // After the first load, tell the harvest module that crops changed
        // (added, edited, removed, restored) so Upcoming harvest updates too.
        if (hasLoadedDashboardOnce) {
            window.dispatchEvent(new Event('croptrack:crops-changed'));
        }

        hasLoadedDashboardOnce = true;

    } catch (error) {
        console.error('CropTrack dashboard data loading failed:', error);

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

// Shared delegated listener remains attached when table rows are refreshed.
cropRecordActions.bind();

// Column headers that can be clicked to sort, in table order.
const CROP_SORT_KEYS = ['crop', 'field', 'planting', 'harvest', 'status'];

// Updates the arrows and aria-sort on the sortable headers.
function updateCropSortHeaders(headers) {
    headers.forEach((header, index) => {
        const active = cropSort.key === CROP_SORT_KEYS[index];
        const arrow = header.querySelector('.crop-sort-arrow');

        header.setAttribute(
            'aria-sort',
            active
                ? (cropSort.direction === 'asc' ? 'ascending' : 'descending')
                : 'none'
        );

        if (arrow) {
            arrow.textContent = active
                ? (cropSort.direction === 'asc' ? ' ▲' : ' ▼')
                : ' ↕';
            arrow.style.opacity = active ? '1' : '0.35';
        }
    });
}

// Click a header: A to Z, then Z to A, then back to the original order.
function setupCropSorting() {
    const headers = Array.from(
        cropRows?.closest('table')?.querySelectorAll('thead th') || []
    ).slice(0, CROP_SORT_KEYS.length);

    if (headers.length < CROP_SORT_KEYS.length) return;

    headers.forEach((header, index) => {
        const key = CROP_SORT_KEYS[index];
        const arrow = document.createElement('span');

        arrow.className = 'crop-sort-arrow';
        arrow.setAttribute('aria-hidden', 'true');

        header.appendChild(arrow);
        header.tabIndex = 0;
        header.style.cursor = 'pointer';
        header.style.userSelect = 'none';

        const activate = () => {
            if (cropSort.key !== key) {
                cropSort = { key, direction: 'asc' };
            } else if (cropSort.direction === 'asc') {
                cropSort = { key, direction: 'desc' };
            } else {
                cropSort = { key: null, direction: 'asc' };
            }

            cropCurrentPage = 1;
            updateCropSortHeaders(headers);
            renderCropRecordsPage();
        };

        header.addEventListener('click', activate);

        header.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                activate();
            }
        });
    });

    updateCropSortHeaders(headers);
}

setupCropSorting();

// Changing the page size starts at page one so no records are skipped.
if (cropRowsPerPageSelect) {
    cropPageSize = Number(cropRowsPerPageSelect.value) || 6;

    cropRowsPerPageSelect.addEventListener('change', () => {
        cropPageSize = Number(cropRowsPerPageSelect.value) || 6;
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
    const totalPages = Math.ceil(
        visibleCropRecords.length / cropPageSize
    );

    if (cropCurrentPage >= totalPages) return;

    cropCurrentPage += 1;
    renderCropRecordsPage();
});

// Connects the Add Crop form to its submission handler.
// The listeners run first (capture phase) and stop other scripts' listeners on
// this form, so the crop can only be saved by this file, and only once.
if (cropForm && cropForm.dataset.cropSubmitBound !== 'true') {
    window.addEventListener(
        'submit',
        (event) => {
            if (event.target !== cropForm) return;

            event.stopImmediatePropagation();
            void handleCropSubmit(event);
        },
        true
    );

    window.addEventListener(
        'click',
        (event) => {
            if (
                cropButton &&
                event.target instanceof Node &&
                cropButton.contains(event.target)
            ) {
                event.stopImmediatePropagation();
            }
        },
        true
    );

    cropForm.dataset.cropSubmitBound = 'true';
}

// A submitted harvest report changes a crop's status, so refresh the Production table.
window.addEventListener('croptrack:harvest-report-changed', () => {
    void loadDashboardData();
});

// A crop restored from Recently Removed must reappear in the active Production table.
window.addEventListener('croptrack:crop-restored', () => {
    void loadDashboardData();
});

window.addEventListener('pagehide', () => {
    console.log('[CropTrack] Page entering BFCache.');

    if (cropRealtimeRefreshTimer !== null) {
        window.clearTimeout(cropRealtimeRefreshTimer);
        cropRealtimeRefreshTimer = null;
    }

    if (sensorRealtimeTimer !== null) {
        window.clearTimeout(sensorRealtimeTimer);
        sensorRealtimeTimer = null;
    }

    if (cropRealtimeChannel) {
        void supabase.removeChannel(cropRealtimeChannel);
        cropRealtimeChannel = null;
    }

    if (sensorRealtimeChannel) {
        void supabase.removeChannel(sensorRealtimeChannel);
        sensorRealtimeChannel = null;
    }
});

window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;

    console.log('[CropTrack] Page restored from BFCache.');

    // Restore live crop and sensor subscriptions.
    void loadDashboardData();
});

// Catch up on crop changes when returning to a previously hidden dashboard tab.
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
        scheduleCropRealtimeRefresh();
    }
});

// Loads the dashboard data when this module starts.
loadDashboardData();

// Recheck every 60 seconds so old readings turn to "—" without a reload.
window.setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (cropForm?.dataset.saving === 'true') return;

    void loadDashboardData();
}, 60000);