/* Crop Production pagination, status, and recovery utilities. */

// Returns a validated slice of records and its display range.
export function paginateItems(
    items = [],
    requestedPageSize = 6,
    requestedPage = 1
) {
    const records = Array.isArray(items) ? items : [];

    const parsedSize = Number(requestedPageSize);
    const pageSize = Number.isInteger(parsedSize) && parsedSize > 0
        ? parsedSize
        : 6;

    const totalRecords = records.length;
    const totalPages = Math.ceil(totalRecords / pageSize);

    const parsedPage = Number(requestedPage);
    const safePage = Number.isInteger(parsedPage) && parsedPage > 0
        ? parsedPage
        : 1;

    const currentPage = totalPages === 0
        ? 1
        : Math.min(safePage, totalPages);

    const startIndex = (currentPage - 1) * pageSize;
    const endIndex = Math.min(
        startIndex + pageSize,
        totalRecords
    );

    return {
        items: records.slice(startIndex, endIndex),
        pageSize,
        currentPage,
        totalPages,
        totalRecords,
        startRecord: totalRecords === 0 ? 0 : startIndex + 1,
        endRecord: endIndex
    };
}

// Returns only crops archived by the signed-in farmer.
export function filterRestorableCrops(records, userId) {
    if (
        !Array.isArray(records) ||
        typeof userId !== 'string' ||
        !userId
    ) {
        return [];
    }

    return records.filter((record) => (
        record &&
        Boolean(record.deleted_at) &&
        record.deleted_by === userId
    ));
}

// Clears the soft-delete fields while preserving all original crop data.
export function buildCropRestorePayload() {
    return {
        deleted_at: null,
        deleted_by: null
    };
}

// Derives the displayed crop status from saved crop and field information.
export function getCropProductionStatus({
    cropStatus,
    harvestDate,
    moisture,
    moistureMinimum,
    today
}) {
    if (cropStatus === 'completed') {
        return {
            label: 'Completed',
            tone: 'completed'
        };
    }

    const moistureValue =
        moisture === null ||
        moisture === undefined ||
        moisture === ''
            ? NaN
            : Number(moisture);

    const minimumValue =
        moistureMinimum === null ||
        moistureMinimum === undefined ||
        moistureMinimum === ''
            ? NaN
            : Number(moistureMinimum);

    if (
        Number.isFinite(moistureValue) &&
        Number.isFinite(minimumValue) &&
        moistureValue < minimumValue
    ) {
        return {
            label: 'Needs Water',
            tone: 'needs-water'
        };
    }

    const validHarvestDate =
        typeof harvestDate === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(harvestDate);

    const validToday =
        typeof today === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(today);

    if (
        validHarvestDate &&
        validToday &&
        harvestDate <= today
    ) {
        return {
            label: 'Ready to Harvest',
            tone: 'ready-harvest'
        };
    }

    return {
        label: 'Growing',
        tone: 'growing'
    };
}