import {
  filterCropRecords,
  sortCropRecords,
} from "../mjs/admin-crop-records.mjs";

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100];

export function initializeAdminCropRecords({
  formatDate,
  createCell,
  showEmptyRow,
  renderPagination,
}) {
  const elements = {
    status: document.getElementById("cropRecordsStatus"),
    body: document.getElementById("adminCropRecordsBody"),
    search: document.getElementById("cropSearch"),
    farmerFilter: document.getElementById("cropFarmerFilter"),
    statusFilter: document.getElementById("cropStatusFilter"),
    sortOrder: document.getElementById("cropSortOrder"),
    pageSize: document.getElementById("cropRowsPerPage"),
    pagination: document.getElementById("cropPagination"),
    paginationSummary: document.getElementById("cropPaginationSummary"),
    resultCount: document.getElementById("cropResultCount"),
  };

  const state = {
    records: [],
    filteredRecords: [],
    page: 1,
    pageSize: 10,
    sort: { key: "plantingDate", direction: "desc" },
  };

  function populateFarmerFilter() {
    if (!elements.farmerFilter) return;

    const previousValue = elements.farmerFilter.value;

    const options = [...new Set(
      state.records.map((record) => record.fieldFarmer)
    )].sort((first, second) =>
      first.localeCompare(second, undefined, { sensitivity: "base" })
    );

    elements.farmerFilter.replaceChildren(
      new Option("All farmers and fields", "")
    );

    options.forEach((value) => {
      elements.farmerFilter.add(new Option(value, value));
    });

    if (options.includes(previousValue)) {
      elements.farmerFilter.value = previousValue;
    }
  }

  function render() {
    if (!elements.body) return;

    const sorted = sortCropRecords(state.filteredRecords, state.sort);
    const totalPages = Math.max(
      1,
      Math.ceil(sorted.length / state.pageSize)
    );

    state.page = Math.min(state.page, totalPages);

    const start = (state.page - 1) * state.pageSize;
    const visible = sorted.slice(start, start + state.pageSize);

    elements.body.replaceChildren();

    if (elements.resultCount) {
      elements.resultCount.textContent =
        `${sorted.length} ${sorted.length === 1 ? "result" : "results"}`;
    }

    if (visible.length === 0) {
      showEmptyRow(
        elements.body,
        5,
        "No crop records match your search or filters."
      );
    } else {
      visible.forEach((record) => {
        const row = document.createElement("tr");

        row.append(
          createCell(record.crop),
          createCell(record.fieldFarmer),
          createCell(formatDate(record.plantingDate)),
          createCell(formatDate(record.harvestDate))
        );

        const statusCell = document.createElement("td");
        const badge = document.createElement("span");

        badge.className = `admin-crop-status ${
          record.status === "Completed"
            ? "is-completed"
            : record.status === "Harvest reported"
              ? "is-reported"
              : "is-growing"
        }`;

        badge.textContent = record.status;
        statusCell.appendChild(badge);
        row.appendChild(statusCell);

        elements.body.appendChild(row);
      });
    }

    renderPagination({
      container: elements.pagination,
      summary: elements.paginationSummary,
      totalRecords: sorted.length,
      currentPage: state.page,
      pageSize: state.pageSize,
      alwaysShow: true,
      onPageChange: (page) => {
        state.page = page;
        render();
      },
    });
  }

  function applyFilters() {
    state.filteredRecords = filterCropRecords(state.records, {
      query: elements.search?.value || "",
      fieldFarmer: elements.farmerFilter?.value || "",
      status: elements.statusFilter?.value || "",
    });

    state.page = 1;
    render();
  }

  elements.search?.addEventListener("input", applyFilters);
  elements.farmerFilter?.addEventListener("change", applyFilters);
  elements.statusFilter?.addEventListener("change", applyFilters);

  elements.sortOrder?.addEventListener("change", () => {
    const direction = elements.sortOrder.value;

    if (direction === "newest") {
      state.sort = { key: "plantingDate", direction: "desc" };
    } else if (direction === "oldest") {
      state.sort = { key: "plantingDate", direction: "asc" };
    } else {
      return;
    }

    state.page = 1;
    render();
  });

  elements.pageSize?.addEventListener("change", () => {
    const selected = Number(elements.pageSize.value);

    if (!PAGE_SIZE_OPTIONS.includes(selected)) return;

    state.pageSize = selected;
    state.page = 1;
    render();
  });

  document.querySelectorAll("[data-crop-sort]").forEach((button) => {
    button.addEventListener("click", () => {
      const key = button.dataset.cropSort;

      if (state.sort.key === key) {
        state.sort.direction =
          state.sort.direction === "asc" ? "desc" : "asc";
      } else {
        state.sort = { key, direction: "asc" };
      }

      if (elements.sortOrder) {
        elements.sortOrder.value =
          key === "plantingDate"
            ? state.sort.direction === "desc"
              ? "newest"
              : "oldest"
            : "custom";
      }

      state.page = 1;
      render();
    });
  });

  return {
    setRecords(records) {
      state.records = records;
      populateFarmerFilter();
      applyFilters();

      if (elements.status) {
        elements.status.textContent =
          `${state.records.length} crop records across all farmers.`;
      }
    },
  };
}
