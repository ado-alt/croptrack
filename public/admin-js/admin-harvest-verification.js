import { saveAdminHarvestReview } from "./admin-data.js";
import {
  CONFIRMED_HARVEST_STATUS,
  PENDING_HARVEST_STATUS,
  RETURNED_HARVEST_STATUS,
  filterReviewedHarvestReports,
  validateHarvestReview,
} from "../mjs/admin-harvest-verification.mjs";

export function initializeAdminHarvestVerification({
  formatDate,
  formatDateTime,
  refreshDashboardData,
  setStatus,
}) {
  const elements = {
    count: document.getElementById("pendingHarvestCount"),
    pending: document.getElementById("adminPendingHarvests"),
    recent: document.getElementById("adminRecentHarvests"),
  };

  const state = {
    reports: [],
    crops: [],
    fields: [],
    farmers: [],
    page: 1,
    pageSize: 10,
    status: "all",
    sort: "newest",
    busyReportIds: new Set(),
  };

  function getReportDetails(report) {
    const crop = state.crops.find((item) => item.id === report.crop_id);
    const field = crop
      ? state.fields.find((item) => item.id === crop.field_id)
      : null;
    const farmer = state.farmers.find((item) => item.id === report.farmer_id);

    return {
      cropName: crop?.crop_type || "Unknown crop",
      fieldName: field?.name || "Unknown field",
      farmerName: farmer?.name || farmer?.email || "Unknown farmer",
    };
  }

  function createStatusBadge(status) {
    const badge = document.createElement("span");
    badge.className = "admin-harvest-status";

    if (status === CONFIRMED_HARVEST_STATUS) {
      badge.classList.add("is-confirmed");
      badge.textContent = "Confirmed";
    } else if (status === RETURNED_HARVEST_STATUS) {
      badge.classList.add("is-returned");
      badge.textContent = "Returned for correction";
    } else {
      badge.textContent = "Awaiting verification";
    }

    return badge;
  }

  function createDetail(label, value) {
    const item = document.createElement("span");
    item.textContent = `${label}: ${value || "—"}`;
    return item;
  }

  function createReportMeta(report, details, includeReviewed = false) {
    const meta = document.createElement("div");
    meta.className = "admin-harvest-meta";
    meta.append(
      createDetail("Farmer", details.farmerName),
      createDetail("Field", details.fieldName),
      createDetail("Actual harvest date", formatDate(report.actual_harvest_date)),
      createDetail("Submitted", formatDateTime(report.submitted_at))
    );
    if (includeReviewed) {
      meta.appendChild(createDetail("Reviewed", formatDateTime(report.reviewed_at)));
    }
    return meta;
  }

  function createPendingCard(report) {
    const details = getReportDetails(report);
    const card = document.createElement("article");
    card.className = "admin-harvest-card";

    const header = document.createElement("div");
    header.className = "admin-harvest-card-header";
    const title = document.createElement("h3");
    title.textContent = details.cropName;
    header.append(title, createStatusBadge(report.status));

    const notes = document.createElement("p");
    notes.textContent = report.notes?.trim()
      ? `Farmer's notes: ${report.notes.trim()}`
      : "Farmer's notes: None provided";

    const reasonWrapper = document.createElement("div");
    reasonWrapper.className = "admin-harvest-reason";
    const reasonLabel = document.createElement("label");
    reasonLabel.textContent = "Reason for correction";
    reasonLabel.htmlFor = `correctionReason-${report.id}`;
    const reasonInput = document.createElement("textarea");
    reasonInput.id = `correctionReason-${report.id}`;
    reasonInput.placeholder = "Enter the reason if this report needs correction...";
    reasonInput.maxLength = 2000;
    reasonWrapper.append(reasonLabel, reasonInput);

    const actions = document.createElement("div");
    actions.className = "admin-harvest-actions";
    const confirmButton = document.createElement("button");
    confirmButton.type = "button";
    confirmButton.className = "admin-harvest-confirm";
    confirmButton.textContent = "Confirm harvest";
    confirmButton.disabled = state.busyReportIds.has(report.id);
    confirmButton.addEventListener("click", () => {
      void review(report.id, CONFIRMED_HARVEST_STATUS, null);
    });

    const returnButton = document.createElement("button");
    returnButton.type = "button";
    returnButton.className = "admin-harvest-return";
    returnButton.textContent = "Return for Correction";
    returnButton.disabled = state.busyReportIds.has(report.id);
    returnButton.addEventListener("click", () => {
      const reason = reasonInput.value.trim();
      if (!reason) {
        reasonInput.setCustomValidity(
          "Please provide a reason for returning this report."
        );
        reasonInput.reportValidity();
        reasonInput.addEventListener(
          "input",
          () => reasonInput.setCustomValidity(""),
          { once: true }
        );
        return;
      }
      void review(report.id, RETURNED_HARVEST_STATUS, reason);
    });

    actions.append(confirmButton, returnButton);
    card.append(
      header,
      createReportMeta(report, details),
      notes,
      reasonWrapper,
      actions
    );
    return card;
  }

  function createReviewedCard(report) {
    const details = getReportDetails(report);
    const card = document.createElement("article");
    card.className = "admin-harvest-card";
    const header = document.createElement("div");
    header.className = "admin-harvest-card-header";
    const title = document.createElement("h3");
    title.textContent = details.cropName;
    header.append(title, createStatusBadge(report.status));
    card.append(header, createReportMeta(report, details, true));

    if (report.correction_reason) {
      const reason = document.createElement("p");
      reason.textContent = `Correction reason: ${report.correction_reason}`;
      card.appendChild(reason);
    }
    return card;
  }

  function renderPagination(totalRecords, totalPages) {
    const summary = document.createElement("p");
    summary.setAttribute("aria-live", "polite");
    const start = totalRecords === 0 ? 0 : (state.page - 1) * state.pageSize + 1;
    const end = Math.min(state.page * state.pageSize, totalRecords);
    summary.textContent = `Showing ${start}–${end} of ${totalRecords} reports`;

    const nav = document.createElement("nav");
    nav.className = "admin-pagination-controls";
    nav.setAttribute("aria-label", "Recently reviewed harvest pagination");
    const previous = document.createElement("button");
    previous.type = "button";
    previous.className = "admin-page-button";
    previous.textContent = "Previous";
    previous.disabled = state.page <= 1;
    previous.addEventListener("click", () => {
      state.page -= 1;
      render();
    });

    const label = document.createElement("span");
    label.textContent = `Page ${state.page} of ${totalPages}`;
    const next = document.createElement("button");
    next.type = "button";
    next.className = "admin-page-button";
    next.textContent = "Next";
    next.disabled = state.page >= totalPages;
    next.addEventListener("click", () => {
      state.page += 1;
      render();
    });
    nav.append(previous, label, next);

    const pagination = document.createElement("div");
    pagination.className = "admin-recent-harvest-pagination";
    const pageSizeLabel = document.createElement("label");
    pageSizeLabel.className = "admin-page-size-control";
    const pageSizeCaption = document.createElement("span");
    pageSizeCaption.textContent = "Rows per page";
    const pageSize = document.createElement("select");
    pageSize.setAttribute("aria-label", "Reviewed reports per page");
    [10, 25, 50, 100].forEach((size) => {
      pageSize.add(new Option(String(size), String(size), false, size === state.pageSize));
    });
    pageSize.addEventListener("change", () => {
      const selected = Number(pageSize.value);
      if (![10, 25, 50, 100].includes(selected)) return;
      state.pageSize = selected;
      state.page = 1;
      render();
    });
    pageSizeLabel.append(pageSizeCaption, pageSize);
    pagination.append(summary, pageSizeLabel, nav);
    elements.recent?.insertAdjacentElement("afterend", pagination);
  }

  function render() {
    if (!elements.pending || !elements.recent) return;

    const pending = state.reports.filter(
      (report) => report.status === PENDING_HARVEST_STATUS
    );
    const reviewed = filterReviewedHarvestReports(
      state.reports,
      state.status,
      state.sort
    );
    const totalPages = Math.max(1, Math.ceil(reviewed.length / state.pageSize));
    state.page = Math.min(state.page, totalPages);
    const visibleReviewed = reviewed.slice(
      (state.page - 1) * state.pageSize,
      state.page * state.pageSize
    );

    if (elements.count) elements.count.textContent = `${pending.length} pending`;
    elements.pending.replaceChildren();
    elements.recent.replaceChildren();

    if (pending.length === 0) {
      const empty = document.createElement("p");
      empty.className = "admin-harvest-empty";
      empty.textContent = "All caught up. New harvest reports will appear here when farmers submit them.";
      elements.pending.appendChild(empty);
    } else {
      pending.forEach((report) => elements.pending.appendChild(createPendingCard(report)));
    }

    if (visibleReviewed.length === 0) {
      const empty = document.createElement("p");
      empty.className = "admin-harvest-empty";
      empty.textContent = reviewed.length === 0
        ? "No reviewed harvest reports match the selected filter."
        : "No reviewed harvest reports on this page.";
      elements.recent.appendChild(empty);
    } else {
      visibleReviewed.forEach((report) => {
        elements.recent.appendChild(createReviewedCard(report));
      });
    }

    const oldPagination = elements.recent.nextElementSibling;
    if (oldPagination?.classList.contains("admin-recent-harvest-pagination")) {
      oldPagination.remove();
    }
    renderPagination(reviewed.length, totalPages);
  }

  async function review(reportId, action, correctionReason) {
    if (state.busyReportIds.has(reportId)) return;

    let reviewPayload;
    try {
      reviewPayload = validateHarvestReview(action, correctionReason);
    } catch (error) {
      setStatus(error.message);
      return;
    }

    state.busyReportIds.add(reportId);
    render();
    setStatus("Saving your harvest review...");

    try {
      await saveAdminHarvestReview(
        reportId,
        reviewPayload.action,
        reviewPayload.correctionReason
      );
      setStatus(
        action === CONFIRMED_HARVEST_STATUS
          ? "Harvest report confirmed successfully."
          : "Harvest report returned to the farmer for correction."
      );
      await refreshDashboardData();
    } catch (error) {
      console.error("Harvest review failed:", error);
      setStatus(error.message || "Unable to save the harvest review.");
    } finally {
      state.busyReportIds.delete(reportId);
      render();
    }
  }

  function createSelectControl(labelText, id, options, value, onChange) {
    const label = document.createElement("label");
    label.className = "admin-recent-harvest-control";
    label.htmlFor = id;
    const caption = document.createElement("span");
    caption.textContent = labelText;
    const select = document.createElement("select");
    select.id = id;
    options.forEach(([optionLabel, optionValue]) => {
      select.add(new Option(optionLabel, optionValue));
    });
    select.value = value;
    select.addEventListener("change", onChange);
    label.append(caption, select);
    return label;
  }

  function initializeControls() {
    if (!elements.recent) return;
    const section = elements.recent.closest(".admin-dashboard-table-card");
    const heading = section?.querySelector(".admin-dashboard-table-heading");
    if (!section || !heading) return;

    const toolbar = document.createElement("div");
    toolbar.className = "admin-recent-harvest-toolbar";
    toolbar.append(
      createSelectControl("Status", "recentHarvestStatusFilter", [
        ["All statuses", "all"],
        ["Confirmed", CONFIRMED_HARVEST_STATUS],
        ["Returned for Correction", RETURNED_HARVEST_STATUS],
      ], state.status, (event) => {
        state.status = event.currentTarget.value;
        state.page = 1;
        render();
      }),
      createSelectControl("Sort by", "recentHarvestSort", [
        ["Newest first", "newest"],
        ["Oldest first", "oldest"],
        ["Confirmed first", "confirmed"],
        ["Returned first", "returned"],
      ], state.sort, (event) => {
        state.sort = event.currentTarget.value;
        state.page = 1;
        render();
      }),
    );
    heading.insertAdjacentElement("afterend", toolbar);
  }

  initializeControls();

  return {
    setData(reports, crops, fields, farmers) {
      state.reports = reports;
      state.crops = crops;
      state.fields = fields;
      state.farmers = farmers;
      render();
    },
  };
}
