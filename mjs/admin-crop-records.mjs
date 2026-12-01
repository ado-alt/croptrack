export function buildCropRecords(crops, fields, farmers, harvestReports) {
    const fieldsById = new Map(fields.map((field) => [field.id, field]));
    const farmersById = new Map(farmers.map((farmer) => [farmer.id, farmer]));
    const latestReportByCropId = new Map();

    [...harvestReports]
        .sort((first, second) =>
            Date.parse(second.submitted_at || 0) -
            Date.parse(first.submitted_at || 0)
        )
        .forEach((report) => {
            if (report.crop_id != null && !latestReportByCropId.has(report.crop_id)) {
                latestReportByCropId.set(report.crop_id, report);
            }
        });

    return crops.map((crop) => {
        const field = fieldsById.get(crop.field_id);
        const farmer = field ? farmersById.get(field.user_id) : null;
        const latestReport = latestReportByCropId.get(crop.id);
        const cropStatus = String(crop.status || "").toLowerCase();
        const reportStatus = String(latestReport?.status || "").toLowerCase();

        let status = "Growing";

        if (cropStatus === "completed" || reportStatus === "confirmed") {
            status = "Completed";
        } else if (
            reportStatus === "awaiting_admin_verification" ||
            reportStatus === "returned_for_correction"
        ) {
            status = "Harvest reported";
        }

        const fieldName = field?.name || "Unknown field";
        const farmerName = farmer?.name || farmer?.email || "Unassigned";

        return {
            id: crop.id,
            crop: crop.crop_type || "—",
            fieldName,
            farmer: farmerName,
            fieldFarmer: `${fieldName} — ${farmerName}`,
            plantingDate: crop.planting_date || null,
            harvestDate: crop.harvest_date || null,
            harvestedKg: null,
            status,
        };
    });
}

export function filterCropRecords(records, { query = "", fieldFarmer = "", status = "" } = {}) {
    const normalizedQuery = query.trim().toLowerCase();

    return records.filter((record) => {
        const searchable = [
            record.crop,
            record.farmer,
            record.fieldName,
            record.fieldFarmer,
        ].join(" ").toLowerCase();

        return (
            (!normalizedQuery || searchable.includes(normalizedQuery)) &&
            (!fieldFarmer || record.fieldFarmer === fieldFarmer) &&
            (!status || record.status === status)
        );
    });
}

export function sortCropRecords(records, { key, direction }) {
    const multiplier = direction === "asc" ? 1 : -1;

    return [...records].sort((first, second) => {
        const left = first[key];
        const right = second[key];
        const leftEmpty = left === null || left === undefined || left === "";
        const rightEmpty = right === null || right === undefined || right === "";

        if (leftEmpty || rightEmpty) {
            if (leftEmpty && rightEmpty) return 0;
            return leftEmpty ? 1 : -1;
        }

        if (typeof left === "number" && typeof right === "number") {
            return (left - right) * multiplier;
        }

        return String(left).localeCompare(
            String(right),
            undefined,
            { numeric: true, sensitivity: "base" }
        ) * multiplier;
    });
}
