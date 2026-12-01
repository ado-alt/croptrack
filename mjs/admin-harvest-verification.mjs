export const PENDING_HARVEST_STATUS = "awaiting_admin_verification";
export const CONFIRMED_HARVEST_STATUS = "confirmed";
export const RETURNED_HARVEST_STATUS = "returned_for_correction";

export function validateHarvestReview(action, correctionReason) {
    if (
        action !== CONFIRMED_HARVEST_STATUS &&
        action !== RETURNED_HARVEST_STATUS
    ) {
        throw new Error("Invalid review action.");
    }

    const reason = String(correctionReason || "").trim();

    if (action === RETURNED_HARVEST_STATUS && !reason) {
        throw new Error("A correction reason is required.");
    }

    return {
        action,
        correctionReason: action === RETURNED_HARVEST_STATUS ? reason : null,
    };
}

export function filterReviewedHarvestReports(
    reports,
    status = "all",
    sort = "newest"
) {
    let filtered = reports.filter((report) =>
        report.status === CONFIRMED_HARVEST_STATUS ||
        report.status === RETURNED_HARVEST_STATUS
    );

    if (status !== "all") {
        filtered = filtered.filter((report) => report.status === status);
    }

    return filtered.sort((first, second) => {
        const firstTime = Date.parse(first.reviewed_at || first.submitted_at || 0);
        const secondTime = Date.parse(second.reviewed_at || second.submitted_at || 0);

        if (sort === "oldest") return firstTime - secondTime;

        if (sort === "confirmed" && first.status !== second.status) {
            return first.status === CONFIRMED_HARVEST_STATUS ? -1 : 1;
        }

        if (sort === "returned" && first.status !== second.status) {
            return first.status === RETURNED_HARVEST_STATUS ? -1 : 1;
        }

        return secondTime - firstTime;
    });
}
