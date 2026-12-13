// CropTrack Admin Management helpers.
// These functions are side-effect-free and covered by unit tests.

/**
 * Checks whether an Admin may deactivate or reactivate an account.
 * Only another Farmer account may have its status changed.
 */
export function canChangeFarmerStatus(profile, currentAdminId) {
    return Boolean(
        profile &&
        profile.role === "farmer" &&
        typeof profile.id === "string" &&
        profile.id !== currentAdminId
    );
}

/**
 * Builds a validated request for the account-status Edge Function.
 * Permanent deletion is intentionally not supported.
 */
export function buildFarmerStatusRequest(
    action,
    profile,
    currentAdminId
) {
    if (
        action !== "deactivate" &&
        action !== "reactivate"
    ) {
        throw new Error("Invalid account action.");
    }

    if (!canChangeFarmerStatus(profile, currentAdminId)) {
        throw new Error(
            "Only another Farmer account can be modified."
        );
    }

    return {
        action,
        farmerId: profile.id
    };
}

/**
 * Calculates safe pagination information.
 * Page numbers are clamped to the available range.
 */
export function getPaginationMeta(
    totalItems,
    requestedPage = 1,
    pageSize = 10
) {
    if (
        !Number.isSafeInteger(totalItems) ||
        totalItems < 0
    ) {
        throw new RangeError(
            "Total items must be a non-negative integer."
        );
    }

    if (
        !Number.isSafeInteger(pageSize) ||
        pageSize < 1
    ) {
        throw new RangeError(
            "Page size must be a positive integer."
        );
    }

    if (
        !Number.isSafeInteger(requestedPage) ||
        requestedPage < 1
    ) {
        throw new RangeError(
            "Page number must be a positive integer."
        );
    }

    const totalPages = Math.ceil(totalItems / pageSize);

    const page = totalPages === 0
        ? 1
        : Math.min(requestedPage, totalPages);

    const startIndex = totalItems === 0
        ? 0
        : (page - 1) * pageSize;

    const endIndex = Math.min(
        startIndex + pageSize,
        totalItems
    );

    return {
        page,
        pageSize,
        totalItems,
        totalPages,
        startIndex,
        endIndex,
        hasPrevious: page > 1,
        hasNext: page < totalPages
    };
}

/**
 * Sorts farm fields without mutating the source array.
 */
export function sortFarmFields(
    fields,
    farmerById,
    sortKey = "name",
    direction = "asc"
) {
    const multiplier = direction === "desc" ? -1 : 1;

    return [...fields].sort((left, right) => {
        let comparison;

        if (sortKey === "moisture" || sortKey === "temperature") {
            const property = sortKey === "moisture"
                ? "moisture_min"
                : "temp_max";
            const fallback = sortKey === "moisture" ? 30 : 34;

            comparison =
                Number(left[property] ?? fallback) -
                Number(right[property] ?? fallback);
        } else {
            const getValue = (field) => {
                if (sortKey === "farmer") {
                    const farmer = farmerById.get(field.user_id);

                    return farmer
                        ? farmer.name || farmer.email || "Unnamed farmer"
                        : field.user_id
                            ? "Assigned account unavailable"
                            : "Unassigned";
                }

                return field.name || "";
            };

            comparison = getValue(left).localeCompare(
                getValue(right),
                undefined,
                { numeric: true, sensitivity: "base" }
            );
        }

        if (comparison === 0) {
            return String(left.id).localeCompare(String(right.id));
        }

        return comparison * multiplier;
    });
}

/**
 * Sorts account records without mutating the source array.
 */
export function sortAccounts(
    accounts,
    sortKey = "name",
    direction = "asc"
) {
    const multiplier = direction === "desc" ? -1 : 1;
    const validSortKeys = ["name", "email", "role", "registered"];
    const key = validSortKeys.includes(sortKey) ? sortKey : "name";
    const collator = new Intl.Collator(undefined, {
        numeric: true,
        sensitivity: "base"
    });

    return [...accounts].sort((left, right) => {
        let comparison;

        if (key === "registered") {
            const leftDate = Date.parse(left.created_at || "");
            const rightDate = Date.parse(right.created_at || "");
            const leftValid = Number.isFinite(leftDate);
            const rightValid = Number.isFinite(rightDate);

            if (leftValid !== rightValid) {
                return leftValid ? -1 : 1;
            }

            comparison = leftValid ? leftDate - rightDate : 0;
        } else {
            comparison = collator.compare(
                String(left[key] ?? ""),
                String(right[key] ?? "")
            );
        }

        if (comparison === 0) {
            return String(left.id).localeCompare(String(right.id));
        }

        return comparison * multiplier;
    });
}

export function createFarmerFieldName(farmerName) {
    const suffix = " Fields";
    const normalizedName = String(farmerName ?? "")
        .trim()
        .replace(/\s+/g, " ") || "Unnamed farmer";
    const namePrefix = normalizedName
        .slice(0, 50 - suffix.length)
        .trimEnd();

    return `${namePrefix}${suffix}`;
}

export function parseOptionalRange(minInput, maxInput, { label, low, high, unit }) {
    if (minInput === undefined && maxInput === undefined) {
        return null;
    }

    const rawMin = String(minInput ?? "").trim();
    const rawMax = String(maxInput ?? "").trim();

    if (!rawMin || !rawMax) {
        throw new Error(
            `${label} minimum and maximum are both required.`
        );
    }

    const min = Number(rawMin);
    const max = Number(rawMax);

    if (!Number.isFinite(min) || !Number.isFinite(max)) {
        throw new Error(`${label} limits must be numbers.`);
    }

    if (min < low || min > high || max < low || max > high) {
        throw new Error(
            `${label} limits must be between ${low} and ${high}${unit}.`
        );
    }

    if (min >= max) {
        throw new Error(
            `${label} minimum must be lower than the maximum.`
        );
    }

    return { min, max };
}

/**
 * Validates and builds the Add Field database payload.
 */
export function buildNewFieldPayload(input, farmerIds, existingFields = []) {
    const name = String(input?.name ?? "")
        .trim()
        .replace(/\s+/g, " ");

    if (!name) {
        throw new Error("Field name is required.");
    }

    if (name.length > 50) {
        throw new Error(
            "Field name must be 50 characters or fewer."
        );
    }

    const normalizedName = name.toLowerCase();
    const hasDuplicateName = existingFields.some((field) =>
        String(field?.name ?? "")
            .trim()
            .replace(/\s+/g, " ")
            .toLowerCase() === normalizedName
    );

    if (hasDuplicateName) {
        throw new Error("A field with this name already exists.");
    }

    const rawMoisture = String(
        input?.moistureMin ?? ""
    ).trim();

    const rawTemperature = String(
        input?.tempMax ?? ""
    ).trim();

    if (!rawMoisture || !rawTemperature) {
        throw new Error(
            "Both alert thresholds are required."
        );
    }

    const moistureMin = Number(rawMoisture);
    const tempMax = Number(rawTemperature);

    if (
        !Number.isInteger(moistureMin) ||
        !Number.isInteger(tempMax)
    ) {
        throw new Error(
            "Alert thresholds must be whole numbers."
        );
    }

    if (moistureMin < 0 || moistureMin > 100) {
        throw new Error(
            "Moisture threshold must be between 0 and 100%."
        );
    }

    if (tempMax < -128 || tempMax > 127) {
        throw new Error(
            "Temperature threshold must be between -128 and 127°C."
        );
    }

    const humidity = parseOptionalRange(
        input?.humidityMin,
        input?.humidityMax,
        { label: "Humidity", low: 0, high: 100, unit: "%" }
    );

    const soilPh = parseOptionalRange(
        input?.soilPhMin,
        input?.soilPhMax,
        { label: "Soil pH", low: 0, high: 14, unit: "" }
    );

    const userId = String(
        input?.userId ?? ""
    ).trim();

    const permittedFarmerIds = new Set(
        farmerIds ?? []
    );

    if (
        userId &&
        !permittedFarmerIds.has(userId)
    ) {
        throw new Error(
            "Choose an active registered farmer account."
        );
    }

    return {
        name,
        user_id: userId || null,
        moisture_min: moistureMin,
        temp_max: tempMax,
        ...(humidity && {
            humidity_min: humidity.min,
            humidity_max: humidity.max
        }),
        ...(soilPh && {
            soil_ph_min: soilPh.min,
            soil_ph_max: soilPh.max
        })
    };
}