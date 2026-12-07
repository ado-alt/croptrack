// Shared, dependency-free validation and payload builders for CropTrack records.
// Keep database ownership and archive columns out of normal edit payloads.

export const FARM_INPUT_TYPES = Object.freeze([
    'seed',
    'fertilizer',
    'pesticide'
]);

// Checks a real calendar date in YYYY-MM-DD format.
export function isValidDateOnly(value) {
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

    return date.getUTCFullYear() === year
        && date.getUTCMonth() === month - 1
        && date.getUTCDate() === day;
}

// Validates crop production edits and returns only editable database columns.
export function buildCropEditPayload(input) {
    const cropType = String(input?.cropType ?? '').trim();
    const plantingDate = String(input?.plantingDate ?? '').trim();
    const harvestDate = String(input?.harvestDate ?? '').trim();

    if (!cropType) {
        throw new Error('Crop name is required.');
    }

    if (cropType.length > 60) {
        throw new Error(
            'Crop name must be 60 characters or fewer.'
        );
    }

    if (!isValidDateOnly(plantingDate)) {
        throw new Error('Enter a valid planting date.');
    }

    if (harvestDate && !isValidDateOnly(harvestDate)) {
        throw new Error('Enter a valid harvest date.');
    }

    if (harvestDate && harvestDate < plantingDate) {
        throw new Error(
            'Harvest date cannot be earlier than the planting date.'
        );
    }

    return {
        crop_type: cropType,
        planting_date: plantingDate,
        harvest_date: harvestDate || null
    };
}

// Validates farm-input edits and returns only editable database columns.
export function buildFarmInputEditPayload(input) {
    const inputDate = String(input?.inputDate ?? '').trim();
    const type = String(input?.type ?? '').trim();
    const item = String(input?.item ?? '').trim();
    const amount = String(input?.amount ?? '').trim();

    if (!isValidDateOnly(inputDate)) {
        throw new Error('Enter a valid input date.');
    }

    if (!FARM_INPUT_TYPES.includes(type)) {
        throw new Error('Choose a valid farm input type.');
    }

    if (!item) {
        throw new Error('Input item is required.');
    }

    if (item.length > 100) {
        throw new Error(
            'Input item must be 100 characters or fewer.'
        );
    }

    if (!amount) {
        throw new Error('Input amount is required.');
    }

    if (amount.length > 40) {
        throw new Error(
            'Input amount must be 40 characters or fewer.'
        );
    }

    return {
        input_date: inputDate,
        type,
        item,
        amount
    };
}

// Allows record-management controls only for a verified farmer context.
export function canManageOwnRecords(context) {
    return Boolean(
        context
        && context.isFarmer === true
        && typeof context.userId === 'string'
        && context.userId.trim()
    );
}

// Builds the soft-delete metadata without accepting a user ID from a form.
export function buildArchivePayload(
    userId,
    deletedAt = new Date().toISOString()
) {
    if (
        typeof userId !== 'string' ||
        !userId.trim()
    ) {
        throw new Error(
            'A verified signed-in user is required to archive this record.'
        );
    }

    const timestamp = new Date(deletedAt);

    if (Number.isNaN(timestamp.getTime())) {
        throw new Error('A valid archive timestamp is required.');
    }

    return {
        deleted_at: timestamp.toISOString(),
        deleted_by: userId
    };
}