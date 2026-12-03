
import { loadAdminFarmInputRecords } from "./admin-data.js";
import { sortFarmInputRecords } from "../mjs/admin-farm-inputs.mjs";

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100];

const elements = {
  status: document.getElementById("farmInputsStatus"),
  body: document.getElementById("farmInputsBody"),
  pageSize: document.getElementById("farmInputsRowsPerPage"),
  pagination: document.getElementById("farmInputsPagination"),
  paginationSummary: document.getElementById("farmInputsPaginationSummary"),
};

const state = {
  records: [],
  page: 1,
  pageSize: 10,
  sortDirection: "desc",
  isLoading: false,
};

// Formats the date using the actual month name.
function formatInputDate(value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return "—";
  }

  const [year, month, day] = value.split("-").map(Number);
  const timestamp = Date.UTC(year, month - 1, day);
  const parsedDate = new Date(timestamp);

  if (
    parsedDate.getUTCFullYear() !== year ||
    parsedDate.getUTCMonth() !== month - 1 ||
    parsedDate.getUTCDate() !== day
  ) {
    return "—";
  }

  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "UTC",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(parsedDate);
}

// Creates a safe table cell.
function createCell(value) {
  const cell = document.createElement("td");

  cell.textContent =
    value === null || value === undefined || value === ""
      ? "—"
      : String(value);

  return cell;
}

// Displays an empty table message.
function showEmptyState(message) {
  const row = document.createElement("tr");
  const cell = document.createElement("td");

  cell.colSpan = 5;
  cell.textContent = message;

  row.appendChild(cell);
  elements.body.replaceChildren(row);
}

// Renders pagination controls.
function renderPagination(totalRecords, totalPages) {
  if (!elements.pagination || !elements.paginationSummary) {
    return;
  }

  const start = totalRecords === 0
    ? 0
    : (state.page - 1) * state.pageSize + 1;

  const end = Math.min(
    state.page * state.pageSize,
    totalRecords
  );

  elements.paginationSummary.textContent =
    `Showing ${start}–${end} of ${totalRecords} records`;

  elements.pagination.replaceChildren();

  const previous = document.createElement("button");
  previous.type = "button";
  previous.className = "admin-page-button";
  previous.textContent = "Previous";
  previous.disabled = state.page <= 1;

  previous.addEventListener("click", () => {
    state.page -= 1;
    renderFarmInputs();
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
    renderFarmInputs();
  });

  elements.pagination.append(previous, label, next);
}

// Sorts and renders farm input records.
function renderFarmInputs() {
  if (!elements.body) return;

  const sorted = sortFarmInputRecords(state.records, state.sortDirection);

  const totalPages = Math.max(
    1,
    Math.ceil(sorted.length / state.pageSize)
  );

  state.page = Math.min(state.page, totalPages);

  const start = (state.page - 1) * state.pageSize;
  const visible = sorted.slice(start, start + state.pageSize);

  elements.body.replaceChildren();

  if (visible.length === 0) {
    showEmptyState("No active farm input records found.");
  } else {
    visible.forEach((record) => {
      const row = document.createElement("tr");

      row.append(
        createCell(formatInputDate(record.input_date)),
        createCell(record.type),
        createCell(record.item),
        createCell(record.fieldFarmer),
        createCell(record.amount)
      );

      elements.body.appendChild(row);
    });
  }

  renderPagination(sorted.length, totalPages);
}

// Loads non-deleted farm inputs and resolves each field's farmer name.
async function loadFarmInputs() {
  if (state.isLoading || !elements.body) return;

  state.isLoading = true;

  if (elements.status) {
    elements.status.textContent = "Loading farm input records...";
  }

  try {
    state.records = await loadAdminFarmInputRecords();

    state.page = 1;

    renderFarmInputs();

    if (elements.status) {
      elements.status.textContent =
        `${state.records.length} active farm input records.`;
    }

  } catch (error) {
    console.error("Farm input records failed to load:", error);

    showEmptyState(
      "Unable to load farm input records. Pull down to refresh and try again."
    );

    if (elements.status) {
      elements.status.textContent =
        error.message || "Unable to load farm input records.";
    }

  } finally {
    state.isLoading = false;
  }
}

// Initializes Farm Inputs controls.
function initializeFarmInputs() {
  if (!elements.body) return;

  elements.pageSize?.addEventListener("change", () => {
    const selected = Number(elements.pageSize.value);

    if (!PAGE_SIZE_OPTIONS.includes(selected)) {
      return;
    }

    state.pageSize = selected;
    state.page = 1;

    renderFarmInputs();
  });

  document
    .querySelectorAll("[data-farm-input-sort]")
    .forEach((button) => {
      button.addEventListener("click", () => {
        state.sortDirection =
          state.sortDirection === "asc" ? "desc" : "asc";

        state.page = 1;

        renderFarmInputs();

        button.setAttribute(
          "aria-label",
          `Date sorted ${
            state.sortDirection === "asc"
              ? "ascending"
              : "descending"
          }`
        );
      });
    });

  void loadFarmInputs();
}

window.addEventListener("admin:pull-to-refresh", (event) => {
  const tasks = event.detail?.tasks;
  if (!Array.isArray(tasks)) return;

  tasks.push(loadFarmInputs());
});

// Start Farm Inputs.
initializeFarmInputs();
