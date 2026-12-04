import { supabase } from './supabase.js';

import { getDashboardContext } from './dashboard-context.js';

import {
    getManilaDateKey,
    getUpcomingHarvestEntries,
    getLatestReturnedReportsByCrop
} from '../mjs/harvest-report-tools.mjs';

// HTML elements.
const upcomingHarvestCard = document.getElementById(
    'upcomingHarvestCard'
);

const upcomingHarvestSection = document.querySelector(
    '.harvest-inline'
);

const harvestReportsSection = document.getElementById(
    'harvestReports'
);

const harvestReportsList = document.getElementById(
    'harvestReportsList'
);

const harvestReportsStatus = document.getElementById(
    'harvestReportsStatus'
);

// Report dialog elements.
const reportDialog = document.getElementById(
    'harvestReportDialog'
);

const reportDialogTitle = document.getElementById(
    'harvestReportDialogTitle'
);

const reportDialogDescription = document.getElementById(
    'harvestReportDialogDescription'
);

const reportForm = document.getElementById(
    'harvestReportForm'
);

const actualHarvestDateInput = document.getElementById(
    'actualHarvestDate'
);

const reportNotesInput = document.getElementById(
    'harvestReportNotes'
);

const reportFormMessage = document.getElementById(
    'harvestReportFormMessage'
);

const submitReportButton = document.getElementById(
    'submitHarvestReport'
);

const cancelReportButton = document.getElementById(
    'cancelHarvestReport'
);

// Database statuses.
const PENDING_STATUS = 'awaiting_admin_verification';
const RETURNED_STATUS = 'returned_for_correction';
const CONFIRMED_STATUS = 'confirmed';

// Application state.
let dashboardContext = null;
let currentSubmission = null;

let assignedFields = [];
let activeCrops = [];
let farmerReports = [];

let reportCropsById = new Map();

let isSubmitting = false;
let isRefreshing = false;
let refreshRequested = false;

let dataRequestVersion = 0;

// Keeps the Upcoming harvest card from being overwritten by other scripts.
let lastUpcomingNodes = [];
let hasRenderedUpcoming = false;
let isOwnUpcomingWrite = false;
let upcomingRestoreCount = 0;

// ==================================================
// GENERAL HELPERS
// ==================================================

function createTextElement(
    tagName,
    className = '',
    text = ''
) {
    const element = document.createElement(tagName);

    if (className) {
        element.className = className;
    }

    element.textContent = text ?? '';

    return element;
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

function formatDate(value) {
    if (!isValidDateKey(value)) return '—';

    const [year, month, day] = value.split('-').map(Number);

    const date = new Date(
        Date.UTC(year, month - 1, day)
    );

    return new Intl.DateTimeFormat('en-PH', {
        timeZone: 'UTC',
        month: 'short',
        day: 'numeric',
        year: 'numeric'
    }).format(date);
}

function formatDateTime(value) {
    if (!value) return '—';

    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return '—';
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

function getReportStatusLabel(status) {
    const labels = {
        [PENDING_STATUS]: 'Awaiting Admin Verification',
        [RETURNED_STATUS]: 'Returned for Correction',
        [CONFIRMED_STATUS]: 'Confirmed'
    };

    return labels[status] || 'Unknown status';
}

function getReportStatusClass(status) {
    if (status === PENDING_STATUS) return 'is-pending';
    if (status === RETURNED_STATUS) return 'is-returned';
    if (status === CONFIRMED_STATUS) return 'is-confirmed';

    return 'is-unknown';
}

// ==================================================
// ROLE AND VISIBILITY
// ==================================================

function updateHarvestRoleVisibility(isFarmer) {
    // Navigation controls the actual hidden state of the report section.
    // This attribute only determines whether the current role may see it.
    if (harvestReportsSection) {
        harvestReportsSection.dataset.roleVisible = String(
            isFarmer === true
        );
    }

    if (upcomingHarvestSection) {
        upcomingHarvestSection.hidden = !isFarmer;
    }

    // Reapply the current dashboard page after the account role is known.
    window.dispatchEvent(
        new Event('croptrack:harvest-role-ready')
    );
}

// ==================================================
// UPCOMING HARVEST
// ==================================================

function writeUpcomingCard(...nodes) {
    isOwnUpcomingWrite = true;

    try {
        upcomingHarvestCard.replaceChildren(...nodes);
    } finally {
        isOwnUpcomingWrite = false;
    }

    lastUpcomingNodes = Array.from(upcomingHarvestCard.children);
}

function upcomingCardIsOurs() {
    const current = Array.from(upcomingHarvestCard.children);

    return (
        current.length === lastUpcomingNodes.length &&
        current.every((node, index) => node === lastUpcomingNodes[index])
    );
}

function showUpcomingMessage(
    message,
    className = 'harvest-empty'
) {
    if (!upcomingHarvestCard) return;

    writeUpcomingCard(
        createTextElement('p', className, message)
    );
}

function createUpcomingHarvestEntry(entry) {
    const card = createTextElement(
        'article',
        'harvest-entry'
    );

    const content = createTextElement(
        'div',
        'harvest-entry-content'
    );

    const heading = createTextElement(
        'div',
        'harvest-entry-heading'
    );

    const cropName = createTextElement(
        'h4',
        'harvest-entry-crop',
        entry.crop.crop_type || 'Unnamed crop'
    );

    const fieldName = createTextElement(
        'span',
        'harvest-entry-field',
        entry.fieldName
    );

    const timing = createTextElement(
        'span',
        `harvest-timing is-${entry.timing.state}`,
        entry.timing.label
    );

    const plannedDate = createTextElement(
        'p',
        'harvest-entry-date',
        `Planned harvest: ${formatDate(entry.crop.harvest_date)}`
    );

    const actions = createTextElement(
        'div',
        'harvest-entry-actions'
    );

    const button = createTextElement(
        'button',
        'harvest-report-action',
        entry.latestReturnedReport
            ? 'Resubmit Report'
            : 'Report Harvest Completed'
    );

    button.type = 'button';

    button.dataset.cropId = String(entry.crop.id);

    if (entry.latestReturnedReport) {
        button.dataset.action = 'resubmit';

        button.dataset.reportId = String(
            entry.latestReturnedReport.id
        );
    } else {
        button.dataset.action = 'report';
    }

    heading.append(cropName, fieldName);

    content.append(
        heading,
        timing,
        plannedDate
    );

    actions.appendChild(button);

    card.append(content, actions);

    return card;
}

// ==================================================
// OVERVIEW: NEXT HARVEST CARD
// ==================================================

const DAY_MS = 24 * 60 * 60 * 1000;

function dateKeyToUtc(value) {
    if (!isValidDateKey(value)) return null;

    const [year, month, day] = value.split('-').map(Number);

    return Date.UTC(year, month - 1, day);
}

function setOverviewText(name, text) {
    document
        .querySelectorAll(`[data-live="${name}"]`)
        .forEach((element) => {
            element.textContent = text;
        });
}

function setOverviewBar(name, percent) {
    const width = Math.max(0, Math.min(100, percent));

    document
        .querySelectorAll(`[data-live="${name}"]`)
        .forEach((element) => {
            element.style.width = `${width}%`;
        });
}

// Fills the Overview "Next harvest" card from the same list the
// Upcoming harvest section uses, so the two always agree.
function updateNextHarvestStat(entries) {
    const today = dateKeyToUtc(getManilaDateKey());

    let next = null;

    entries.forEach((entry) => {
        const time = dateKeyToUtc(entry.crop.harvest_date);

        if (time === null) return;

        if (!next || time < next.time) {
            next = { entry, time };
        }
    });

    if (!next || today === null) {
        setOverviewText('next-harvest-days', '–');
        setOverviewBar('next-harvest-bar', 0);
        setOverviewText('next-harvest-label', 'No upcoming harvest');

        return;
    }

    const crop = next.entry.crop;
    const days = Math.round((next.time - today) / DAY_MS);

    const cropType = String(crop.crop_type || 'Crop');
    const cropName =
        cropType.charAt(0).toUpperCase() + cropType.slice(1);

    const place = next.entry.fieldName
        ? ` · ${next.entry.fieldName}`
        : '';

    let label;

    if (days > 0) {
        label = `${cropName}${place} · ${formatDate(crop.harvest_date)}`;
    } else if (days === 0) {
        label = `Harvest today: ${cropName}${place}`;
    } else {
        label = `Overdue by ${-days} day${-days === 1 ? '' : 's'}: ${cropName}${place}`;
    }

    // The bar shows how far the crop is between planting and harvest.
    const planting = dateKeyToUtc(crop.planting_date);

    let percent = 0;

    if (days <= 0) {
        percent = 100;
    } else if (planting !== null && next.time > planting) {
        percent = ((today - planting) / (next.time - planting)) * 100;
    }

    setOverviewText('next-harvest-days', String(Math.max(days, 0)));
    setOverviewBar('next-harvest-bar', percent);
    setOverviewText('next-harvest-label', label);
}

function renderUpcomingHarvest() {
    if (!upcomingHarvestCard) return;

    const entries = getUpcomingHarvestEntries(
        activeCrops,
        assignedFields,
        farmerReports,
        getManilaDateKey()
    );

    hasRenderedUpcoming = true;

    updateNextHarvestStat(entries);

    if (entries.length === 0) {
        showUpcomingMessage(
            'No active crops with a planned harvest date are waiting for a report.'
        );

        return;
    }

    writeUpcomingCard(
        ...entries.map(createUpcomingHarvestEntry)
    );
}

// ==================================================
// REPORT HISTORY
// ==================================================

function createStatusBadge(status) {
    return createTextElement(
        'span',
        `harvest-report-status ${getReportStatusClass(status)}`,
        getReportStatusLabel(status)
    );
}

function canResubmitReport(
    report,
    latestReturnedByCrop,
    hasPendingOrConfirmed,
    crop
) {
    if (report.status !== RETURNED_STATUS) return false;

    const latestReturned = latestReturnedByCrop.get(
        report.crop_id
    );

    if (
        !latestReturned ||
        String(latestReturned.id) !== String(report.id)
    ) {
        return false;
    }

    if (hasPendingOrConfirmed.has(String(report.crop_id))) {
        return false;
    }

    if (!crop || crop.status !== 'active') {
        return false;
    }

    if (crop.deleted_at !== null && crop.deleted_at !== undefined) {
        return false;
    }

    return true;
}

function createHarvestReportHistoryCard(
    report,
    latestReturnedByCrop,
    hasPendingOrConfirmed
) {
    const crop = reportCropsById.get(
        String(report.crop_id)
    );

    const field = assignedFields.find(
        (item) => String(item.id) === String(crop?.field_id)
    );

    const card = createTextElement(
        'article',
        'harvest-report-history-card'
    );

    const heading = createTextElement(
        'div',
        'harvest-report-history-heading'
    );

    const titleGroup = createTextElement(
        'div',
        'harvest-report-history-title'
    );

    const cropTitle = createTextElement(
        'h4',
        '',
        crop?.crop_type || `Crop record #${report.crop_id}`
    );

    const fieldLabel = createTextElement(
        'p',
        'harvest-report-field',
        field?.name
            ? `Field: ${field.name}`
            : 'Field information unavailable'
    );

    titleGroup.append(cropTitle, fieldLabel);

    heading.append(
        titleGroup,
        createStatusBadge(report.status)
    );

    const details = createTextElement(
        'dl',
        'harvest-report-details'
    );

    const detailItems = [
        [
            'Actual harvest date',
            formatDate(report.actual_harvest_date)
        ],
        [
            'Submitted',
            formatDateTime(report.submitted_at)
        ],
        [
            'Last reviewed',
            report.reviewed_at
                ? formatDateTime(report.reviewed_at)
                : 'Not reviewed yet'
        ]
    ];

    detailItems.forEach(([label, value]) => {
        const wrapper = document.createElement('div');

        wrapper.append(
            createTextElement('dt', '', label),
            createTextElement('dd', '', value)
        );

        details.appendChild(wrapper);
    });

    card.append(heading, details);

    if (report.notes) {
        const notes = createTextElement(
            'p',
            'harvest-report-notes'
        );

        notes.append(
            createTextElement('strong', '', 'Farmer notes: '),
            document.createTextNode(report.notes)
        );

        card.appendChild(notes);
    }

    if (report.correction_reason) {
        card.appendChild(
            createTextElement(
                'p',
                'harvest-report-correction',
                `Admin correction reason: ${report.correction_reason}`
            )
        );
    }

    if (
        canResubmitReport(
            report,
            latestReturnedByCrop,
            hasPendingOrConfirmed,
            crop
        )
    ) {
        const actions = createTextElement(
            'div',
            'harvest-report-history-actions'
        );

        const button = createTextElement(
            'button',
            'harvest-report-action is-secondary',
            'Correct and Resubmit'
        );

        button.type = 'button';
        button.dataset.action = 'resubmit';
        button.dataset.cropId = String(report.crop_id);
        button.dataset.reportId = String(report.id);

        actions.appendChild(button);
        card.appendChild(actions);
    }

    return card;
}

function renderHarvestReportHistory() {
    if (!harvestReportsList || !harvestReportsStatus) {
        return;
    }

    if (farmerReports.length === 0) {
        harvestReportsList.replaceChildren(
            createTextElement(
                'p',
                'harvest-empty',
                'You have not submitted any harvest reports yet.'
            )
        );

        harvestReportsStatus.textContent =
            'No harvest reports yet.';

        return;
    }

    const latestReturnedByCrop =
        getLatestReturnedReportsByCrop(farmerReports);

    const hasPendingOrConfirmed = new Set(
        farmerReports
            .filter((report) =>
                report.status === PENDING_STATUS ||
                report.status === CONFIRMED_STATUS
            )
            .map((report) => String(report.crop_id))
    );

    const cards = farmerReports.map((report) =>
        createHarvestReportHistoryCard(
            report,
            latestReturnedByCrop,
            hasPendingOrConfirmed
        )
    );

    harvestReportsList.replaceChildren(...cards);

    harvestReportsStatus.textContent =
        `${farmerReports.length} harvest report` +
        `${farmerReports.length === 1 ? '' : 's'} in your history.`;
}

// ==================================================
// LOAD FARMER DATA
// ==================================================

async function loadFarmerHarvestData() {
    const requestVersion = ++dataRequestVersion;

    const context = await getDashboardContext();

    if (!context) {
        throw new Error(
            'CropTrack account information is not ready.'
        );
    }

    dashboardContext = context;

    const isFarmer = context.isFarmer === true;

    updateHarvestRoleVisibility(isFarmer);

    if (!isFarmer) {
        assignedFields = [];
        activeCrops = [];
        farmerReports = [];
        reportCropsById = new Map();

        return;
    }

    // Load the Farmer's assigned fields and report history at the same time.
    const [
        { data: fields, error: fieldsError },
        { data: reports, error: reportsError }
    ] = await Promise.all([
        supabase
            .from('fields')
            .select('id, name, user_id')
            .eq('user_id', context.userId)
            .order('id', { ascending: true }),
        supabase
            .from('crop_harvest_reports')
            .select(`
                id,
                crop_id,
                farmer_id,
                resubmitted_from_report_id,
                actual_harvest_date,
                notes,
                status,
                correction_reason,
                submitted_at,
                reviewed_at,
                reviewed_by
            `)
            .eq('farmer_id', context.userId)
            .order('submitted_at', { ascending: false })
    ]);

    if (fieldsError) throw fieldsError;
    if (reportsError) throw reportsError;

    if (requestVersion !== dataRequestVersion) return;

    const nextFields = fields || [];
    const nextReports = reports || [];

    const fieldIds = nextFields.map(
        (field) => field.id
    );

    const reportCropIds = [
        ...new Set(
            nextReports
                .map((report) => report.crop_id)
                .filter(
                    (id) => id !== null && id !== undefined
                )
                .map(String)
        )
    ];

    const emptyResult = { data: [], error: null };

    // Load active crops and the crops used by report history at the same time.
    const [cropsResult, reportCropsResult] = await Promise.all([
        fieldIds.length > 0
            ? supabase
                .from('crops')
                .select(`
                    id,
                    field_id,
                    crop_type,
                    planting_date,
                    harvest_date,
                    status,
                    deleted_at
                `)
                .in('field_id', fieldIds)
                .eq('status', 'active')
                .is('deleted_at', null)
                .order('harvest_date', { ascending: true })
            : Promise.resolve(emptyResult),
        reportCropIds.length > 0
            ? supabase
                .from('crops')
                .select(`
                    id,
                    field_id,
                    crop_type,
                    planting_date,
                    harvest_date,
                    status,
                    deleted_at
                `)
                .in('id', reportCropIds)
            : Promise.resolve(emptyResult)
    ]);

    if (cropsResult.error) throw cropsResult.error;
    if (reportCropsResult.error) throw reportCropsResult.error;

    if (requestVersion !== dataRequestVersion) return;

    const nextCrops = cropsResult.data || [];
    const nextReportCrops = reportCropsResult.data || [];

    // Update application state after successful database requests.
    assignedFields = nextFields;
    farmerReports = nextReports;
    activeCrops = nextCrops;

    reportCropsById = new Map(
        nextReportCrops.map(
            (crop) => [String(crop.id), crop]
        )
    );

    renderUpcomingHarvest();
    renderHarvestReportHistory();

    // Do not change harvestReportsSection.hidden here.
    // sidebar-motion.js owns the section visibility.
}

// ==================================================
// REPORT DIALOG
// ==================================================

function openNewReportDialog(crop) {
    currentSubmission = {
        crop,
        resubmissionReport: null
    };

    reportForm?.reset();

    if (reportFormMessage) {
        reportFormMessage.textContent = '';
    }

    const today = getManilaDateKey();

    if (actualHarvestDateInput) {
        actualHarvestDateInput.min = crop.planting_date || '';
        actualHarvestDateInput.max = today;
        actualHarvestDateInput.value = today;
    }

    if (reportDialogTitle) {
        reportDialogTitle.textContent =
            'Report Harvest Completed';
    }

    if (reportDialogDescription) {
        reportDialogDescription.textContent =
            `Submit the actual harvest date for ${crop.crop_type || 'this crop'}. The crop remains in Production history while the report awaits Admin verification.`;
    }

    if (submitReportButton) {
        submitReportButton.textContent = 'Submit Report';
        submitReportButton.disabled = false;
    }

    if (reportDialog && !reportDialog.open) {
        reportDialog.showModal();
    }
}

function openResubmissionDialog(report, crop) {
    currentSubmission = {
        crop,
        resubmissionReport: report
    };

    reportForm?.reset();

    if (reportFormMessage) {
        reportFormMessage.textContent = '';
    }

    const today = getManilaDateKey();

    if (actualHarvestDateInput) {
        actualHarvestDateInput.min = crop.planting_date || '';
        actualHarvestDateInput.max = today;
        actualHarvestDateInput.value =
            report.actual_harvest_date || today;
    }

    if (reportNotesInput) {
        reportNotesInput.value = report.notes || '';
    }

    if (reportDialogTitle) {
        reportDialogTitle.textContent =
            'Correct and Resubmit Harvest Report';
    }

    if (reportDialogDescription) {
        const reason = report.correction_reason
            ? ` Admin correction reason: ${report.correction_reason}`
            : '';

        reportDialogDescription.textContent =
            `Correct the harvest details for ${crop.crop_type || 'this crop'}.${reason}`;
    }

    if (submitReportButton) {
        submitReportButton.textContent = 'Resubmit Report';
        submitReportButton.disabled = false;
    }

    if (reportDialog && !reportDialog.open) {
        reportDialog.showModal();
    }
}

// ==================================================
// VALIDATION
// ==================================================

function validateActualHarvestDate(crop, actualDate) {
    const today = getManilaDateKey();

    if (!actualDate) {
        return 'Please select the actual harvest date.';
    }

    if (!isValidDateKey(actualDate)) {
        return 'Please enter a valid harvest date.';
    }

    if (
        crop.planting_date &&
        actualDate < crop.planting_date
    ) {
        return 'The actual harvest date cannot be earlier than the planting date.';
    }

    if (actualDate > today) {
        return 'The actual harvest date cannot be in the future.';
    }

    return '';
}

// ==================================================
// IMMEDIATE SCREEN UPDATE
// ==================================================

function applyReportImmediately(savedReport, crop) {
    // Invalidate older requests that might overwrite the new report.
    dataRequestVersion += 1;

    refreshRequested = false;

    reportCropsById.set(
        String(crop.id),
        crop
    );

    farmerReports = [
        savedReport,
        ...farmerReports.filter(
            (report) =>
                String(report.id) !== String(savedReport.id)
        )
    ];

    renderUpcomingHarvest();
    renderHarvestReportHistory();

    if (harvestReportsStatus) {
        harvestReportsStatus.textContent =
            'Your harvest report was successfully submitted for Admin verification.';
    }
}

// ==================================================
// SUBMIT REPORT
// ==================================================

async function handleHarvestReportSubmit(event) {
    event.preventDefault();

    if (
        isSubmitting ||
        !currentSubmission ||
        !dashboardContext?.isFarmer
    ) {
        return;
    }

    const submission = currentSubmission;
    const crop = submission.crop;

    const isResubmission = Boolean(
        submission.resubmissionReport
    );

    const actualDate = String(
        actualHarvestDateInput?.value || ''
    );

    const notes = String(
        reportNotesInput?.value || ''
    ).trim();

    const validationMessage = validateActualHarvestDate(
        crop,
        actualDate
    );

    if (validationMessage) {
        reportFormMessage.textContent = validationMessage;
        actualHarvestDateInput?.focus();
        return;
    }

    if (notes.length > 2000) {
        reportFormMessage.textContent =
            'Notes must not exceed 2,000 characters.';

        reportNotesInput?.focus();
        return;
    }

    isSubmitting = true;

    if (submitReportButton) {
        submitReportButton.disabled = true;

        submitReportButton.textContent =
            isResubmission ? 'Resubmitting...' : 'Submitting...';
    }

    if (reportFormMessage) {
        reportFormMessage.textContent = '';
    }

    // Prepare the new report data.
    const payload = {
        crop_id: crop.id,
        actual_harvest_date: actualDate,
        notes: notes || null
    };

    // Link a corrected report to the previously returned report.
    if (isResubmission) {
        payload.resubmitted_from_report_id =
            submission.resubmissionReport.id;
    }

    try {
        // Both first-time submissions and resubmissions create a report row.
        const {
            data: savedReport,
            error
        } = await supabase
            .from('crop_harvest_reports')
            .insert(payload)
            .select(`
                id,
                crop_id,
                farmer_id,
                resubmitted_from_report_id,
                actual_harvest_date,
                notes,
                status,
                correction_reason,
                submitted_at,
                reviewed_at,
                reviewed_by
            `)
            .single();

        if (error) throw error;

        if (!savedReport) {
            throw new Error(
                'The report was saved, but its details could not be retrieved.'
            );
        }

        // Update both sections using the actual saved record.
        applyReportImmediately(
            savedReport,
            crop
        );

        // Lets the Crop Production table show the new report status right away.
        window.dispatchEvent(
            new Event('croptrack:harvest-report-changed')
        );

        reportDialog?.close();

        currentSubmission = null;

        if (harvestReportsStatus) {
            harvestReportsStatus.textContent =
                isResubmission
                    ? 'Your corrected harvest report was successfully resubmitted.'
                    : 'Your harvest report was successfully submitted for Admin verification.';
        }

    } catch (error) {
        console.error(
            'CropTrack harvest report submission failed:',
            error
        );

        if (reportFormMessage) {
            reportFormMessage.textContent =
                error?.message ||
                'Unable to submit your harvest report. Please try again.';
        }

    } finally {
        isSubmitting = false;

        if (submitReportButton) {
            submitReportButton.disabled = false;
            submitReportButton.textContent = 'Submit Report';
        }
    }
}

// ==================================================
// ACTION BUTTONS
// ==================================================

function handleHarvestActionClick(event) {
    if (!(event.target instanceof Element)) return;

    const button = event.target.closest(
        'button[data-action]'
    );

    if (!button) return;

    const action = button.dataset.action;
    const cropId = button.dataset.cropId;

    if (action === 'report') {
        const crop = activeCrops.find(
            (item) => String(item.id) === cropId
        );

        if (!crop) {
            harvestReportsStatus.textContent =
                'This crop is no longer available for reporting.';

            return;
        }

        openNewReportDialog(crop);

        return;
    }

    if (action === 'resubmit') {
        const reportId = button.dataset.reportId;

        const report = farmerReports.find(
            (item) => String(item.id) === reportId
        );

        const crop = reportCropsById.get(cropId);

        if (!report || !crop) {
            harvestReportsStatus.textContent =
                'The report or crop could not be found.';

            return;
        }

        openResubmissionDialog(report, crop);
    }
}

// ==================================================
// DATABASE REFRESH
// ==================================================

async function refreshHarvestReports() {
    if (isSubmitting) return;

    if (isRefreshing) {
        refreshRequested = true;
        return;
    }

    isRefreshing = true;

    try {
        do {
            refreshRequested = false;

            await loadFarmerHarvestData();

        } while (
            refreshRequested &&
            !isSubmitting
        );

    } catch (error) {
        console.error(
            'CropTrack harvest reports failed to load:',
            error
        );

        if (
            farmerReports.length === 0 &&
            harvestReportsList
        ) {
            harvestReportsList.replaceChildren(
                createTextElement(
                    'p',
                    'harvest-error',
                    'Unable to load your harvest report history.'
                )
            );
        }

        if (
            activeCrops.length === 0 &&
            upcomingHarvestCard
        ) {
            showUpcomingMessage(
                'Unable to load upcoming harvest records.',
                'harvest-error'
            );
        }

        if (harvestReportsStatus) {
            harvestReportsStatus.textContent =
                'Harvest report data could not be loaded.';
        }

    } finally {
        isRefreshing = false;
    }
}

// ==================================================
// DIALOG EVENTS
// ==================================================

function resetReportDialog() {
    if (isSubmitting) return;

    currentSubmission = null;

    reportForm?.reset();

    if (reportFormMessage) {
        reportFormMessage.textContent = '';
    }

    if (submitReportButton) {
        submitReportButton.disabled = false;
        submitReportButton.textContent = 'Submit Report';
    }
}

upcomingHarvestCard?.addEventListener(
    'click',
    handleHarvestActionClick
);

harvestReportsList?.addEventListener(
    'click',
    handleHarvestActionClick
);

reportForm?.addEventListener(
    'submit',
    handleHarvestReportSubmit
);

cancelReportButton?.addEventListener(
    'click',
    () => reportDialog?.close()
);

reportDialog?.addEventListener(
    'close',
    resetReportDialog
);

// ==================================================
// DASHBOARD EVENTS
// ==================================================

window.addEventListener(
    'croptrack:crop-created',
    () => {
        void refreshHarvestReports();
    }
);

// Fired by dashboard-data.js after a crop is added, edited, or removed.
window.addEventListener(
    'croptrack:crops-changed',
    () => {
        void refreshHarvestReports();
    }
);

window.addEventListener(
    'croptrack:crop-restored',
    () => {
        void refreshHarvestReports();
    }
);

window.addEventListener(
    'focus',
    () => {
        void refreshHarvestReports();
    }
);

document.addEventListener(
    'visibilitychange',
    () => {
        if (document.visibilityState === 'visible') {
            void refreshHarvestReports();
        }
    }
);

// ==================================================
// UPCOMING HARVEST GUARD
// ==================================================

if (upcomingHarvestCard) {
    // Temporary check: if another script rewrites the card with replaceChildren,
    // the Console shows which file and line did it.
    const nativeReplaceChildren =
        upcomingHarvestCard.replaceChildren.bind(upcomingHarvestCard);

    upcomingHarvestCard.replaceChildren = (...nodes) => {
        if (!isOwnUpcomingWrite) {
            console.trace(
                'CropTrack: another script is changing Upcoming harvest'
            );
        }

        return nativeReplaceChildren(...nodes);
    };

    // If anything else changes the card, draw the correct cards again.
    new MutationObserver(() => {
        if (!hasRenderedUpcoming || upcomingCardIsOurs()) return;

        // Safety stop so two scripts can never fight forever.
        if (upcomingRestoreCount >= 50) return;

        upcomingRestoreCount += 1;
        renderUpcomingHarvest();
    }).observe(upcomingHarvestCard, { childList: true });
}

// Initial data load.
void refreshHarvestReports();