export function joinFarmInputRecords(inputs, fields, farmers) {
    const fieldsById = new Map(fields.map((field) => [String(field.id), field]));
    const farmersById = new Map(farmers.map((farmer) => [farmer.id, farmer]));

    return inputs.map((input) => {
        const field = fieldsById.get(String(input.field_id));
        const farmer = field ? farmersById.get(field.user_id) : null;

        return {
            ...input,
            fieldFarmer: field
                ? `${field.name || "Unnamed field"} — ${farmer?.name || farmer?.email || "Unassigned"}`
                : "Unknown field — Unassigned",
        };
    });
}

export function sortFarmInputRecords(records, direction = "desc") {
    const multiplier = direction === "asc" ? 1 : -1;

    return [...records].sort((first, second) => {
        const dateComparison = String(first.input_date || "").localeCompare(
            String(second.input_date || "")
        );

        if (dateComparison !== 0) {
            return dateComparison * multiplier;
        }

        return (
            (Number(first.id) - Number(second.id)) * multiplier
        );
    });
}
