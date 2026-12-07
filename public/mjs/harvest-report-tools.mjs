const DAY_MS = 24 * 60 * 60 * 1000;

const RETURNED_STATUS = 'returned_for_correction';
const PENDING_STATUS = 'awaiting_admin_verification';
const CONFIRMED_STATUS = 'confirmed';

// Returns the current date using the Philippines timezone.
export function getManilaDateKey(date = new Date()) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
        throw new TypeError('A valid Date instance is required.');
    }

    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Manila',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(date);

    const values = Object.fromEntries(
        parts.map((part) => [part.type, part.value])
    );

    return `${values.year}-${values.month}-${values.day}`;
}

// Converts a date-only value to midnight UTC for accurate day calculations.
function dateKeyToUtc(dateKey) {
    if (
        typeof dateKey !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)
    ) {
        return null;
    }

    const [year, month, day] = dateKey.split('-').map(Number);
    const timestamp = Date.UTC(year, month - 1, day);
    const parsed = new Date(timestamp);

    if (
        parsed.getUTCFullYear() !== year ||
        parsed.getUTCMonth() !== month - 1 ||
        parsed.getUTCDate() !== day
    ) {
        return null;
    }

    return timestamp;
}

// Calculates the harvest countdown.
export function getHarvestTiming(
    harvestDate,
    todayDateKey = getManilaDateKey()
) {
    const harvestTimestamp = dateKeyToUtc(harvestDate);
    const todayTimestamp = dateKeyToUtc(todayDateKey);

    if (
        harvestTimestamp === null ||
        todayTimestamp === null
    ) {
        return {
            daysUntilHarvest: null,
            label: 'No valid harvest date',
            state: 'invalid'
        };
    }

    const daysUntilHarvest = Math.round(
        (harvestTimestamp - todayTimestamp) / DAY_MS
    );

    if (daysUntilHarvest > 0) {
        const unit = daysUntilHarvest === 1 ? 'day' : 'days';

        return {
            daysUntilHarvest,
            label: `In ${daysUntilHarvest} ${unit}`,
            state: 'upcoming'
        };
    }

    if (daysUntilHarvest === 0) {
        return {
            daysUntilHarvest: 0,
            label: 'Today',
            state: 'today'
        };
    }

    const overdueDays = Math.abs(daysUntilHarvest);
    const unit = overdueDays === 1 ? 'day' : 'days';

    return {
        daysUntilHarvest,
        label: `Overdue by ${overdueDays} ${unit}`,
        state: 'overdue'
    };
}

// Gets the latest returned report for every crop.
export function getLatestReturnedReportsByCrop(reports = []) {
    const latestByCrop = new Map();

    reports
        .filter((report) => report?.status === RETURNED_STATUS)
        .forEach((report) => {
            const cropId = report.crop_id;

            if (cropId === null || cropId === undefined) {
                return;
            }

            const current = latestByCrop.get(cropId);

            const currentTime = current?.submitted_at
                ? Date.parse(current.submitted_at)
                : Number.NEGATIVE_INFINITY;

            const candidateTime = report.submitted_at
                ? Date.parse(report.submitted_at)
                : Number.NEGATIVE_INFINITY;

            if (
                !current ||
                candidateTime > currentTime ||
                (
                    candidateTime === currentTime &&
                    Number(report.id) > Number(current.id)
                )
            ) {
                latestByCrop.set(cropId, report);
            }
        });

    return latestByCrop;
}

// Builds the Upcoming Harvest list.
// Pending and confirmed reports hide the crop.
// Returned reports allow the Farmer to correct and resubmit.
export function getUpcomingHarvestEntries(
    crops = [],
    fields = [],
    reports = [],
    todayDateKey = getManilaDateKey()
) {
    const fieldsById = new Map(
        fields.map((field) => [field.id, field])
    );

    const reportsByCrop = new Map();

    reports.forEach((report) => {
        if (
            report?.crop_id === null ||
            report?.crop_id === undefined
        ) {
            return;
        }

        const cropReports = reportsByCrop.get(report.crop_id) || [];

        cropReports.push(report);
        reportsByCrop.set(report.crop_id, cropReports);
    });

    const latestReturnedByCrop =
        getLatestReturnedReportsByCrop(reports);

    const entries = [];

    crops.forEach((crop) => {
        if (crop?.status !== 'active') return;

        if (
            crop.deleted_at !== null &&
            crop.deleted_at !== undefined
        ) {
            return;
        }

        const timing = getHarvestTiming(
            crop.harvest_date,
            todayDateKey
        );

        if (timing.state === 'invalid') return;

        const cropReports = reportsByCrop.get(crop.id) || [];

        const hasPendingOrConfirmedReport = cropReports.some(
            (report) =>
                report.status === PENDING_STATUS ||
                report.status === CONFIRMED_STATUS
        );

        if (hasPendingOrConfirmedReport) return;

        const field = fieldsById.get(crop.field_id) || null;

        entries.push({
            crop,
            field,
            fieldName: field?.name || 'Unknown field',
            timing,
            latestReturnedReport:
                latestReturnedByCrop.get(crop.id) || null
        });
    });

    return entries.sort((left, right) => {
        const dateCompare = String(
            left.crop.harvest_date
        ).localeCompare(
            String(right.crop.harvest_date)
        );

        if (dateCompare !== 0) return dateCompare;

        const fieldCompare = left.fieldName.localeCompare(
            right.fieldName
        );

        if (fieldCompare !== 0) return fieldCompare;

        const cropCompare = String(
            left.crop.crop_type || ''
        ).localeCompare(
            String(right.crop.crop_type || '')
        );

        if (cropCompare !== 0) return cropCompare;

        return Number(left.crop.id) - Number(right.crop.id);
    });
}