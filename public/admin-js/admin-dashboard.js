import { supabase } from "../js/supabase.js";
import { attachPullToRefresh } from "../js/pull-to-refresh.js";
import {
  loadAdminDashboardRecords,
  loadLatestAdminFieldReading,
} from "./admin-data.js";
import { requireAdminProfile, redirectOnAdminSignOut } from "./admin-auth.js";
import {
  initializeAdminViews,
  initializeAdminSidebar,
} from "./admin-navigation.js";
import { initializeAdminCropRecords } from "./admin-crop-records.js";
import { initializeAdminHarvestVerification } from "./admin-harvest-verification.js";
import { buildCropRecords } from "../mjs/admin-crop-records.mjs";

// Dashboard configuration.
const PAGE_SIZE_OPTIONS = [10, 15, 20];
const REFRESH_INTERVAL = 60000;
const READING_MAX_AGE_MS = 10 * 60 * 1000; // readings older than this count as "no reading"

// Dashboard elements.
const elements = {
  appShell: document.getElementById("dashboardApp"),
  sidebar: document.getElementById("dashboardSidebar"),
  sidebarToggle: document.getElementById("sidebarToggle"),

  headerUserName: document.getElementById("headerUserName"),
  headerUserInitials: document.getElementById("headerUserInitials"),
  headerUserRole: document.getElementById("headerUserRole"),
  sidebarUserName: document.getElementById("sidebarUserName"),
  sidebarUserRole: document.getElementById("sidebarUserRole"),
  sidebarUserInitials: document.getElementById("sidebarUserInitials"),
  dashboardStatus: document.getElementById("dashboardStatus"),
  dashboardStatusText: document.getElementById("dashboardStatusText"),
  refreshDashboardButton: document.getElementById("refreshDashboardButton"),

  totalFarmers: document.getElementById("totalFarmers"),
  fieldsNeedingWater: document.getElementById("fieldsNeedingWater"),
  fieldsHighTemperature: document.getElementById("fieldsHighTemperature"),
  reportsToVerify: document.getElementById("reportsToVerify"),
  overdueHarvests: document.getElementById("overdueHarvests"),
  pendingHarvestNavCount: document.getElementById("pendingHarvestNavCount"),

  fieldConditionsBody: document.getElementById("fieldConditionsBody"),
  upcomingHarvestsBody: document.getElementById("upcomingHarvestsBody"),

  fieldRowsPerPage: document.getElementById("fieldRowsPerPage"),
  harvestRowsPerPage: document.getElementById("harvestRowsPerPage"),

  fieldPagination: document.getElementById("fieldPagination"),
  harvestPagination: document.getElementById("harvestPagination"),

  fieldPaginationSummary: document.getElementById("fieldPaginationSummary"),
  harvestPaginationSummary: document.getElementById("harvestPaginationSummary"),

  adminOverviewSection: document.getElementById("adminOverviewSection"),
  adminCropRecordsSection: document.getElementById("adminCropRecordsSection"),
  adminFarmInputsSection: document.getElementById("adminFarmInputsSection"),
  adminHarvestsSection: document.getElementById("adminHarvestsSection"),
  adminReportsSection: document.getElementById("adminReportsSection"),
  adminAccountsSection: document.getElementById("adminAccountsSection"),
  adminFieldsSection: document.getElementById("adminFieldsSection"),
  adminManagementHeader: document.getElementById("adminManagementHeader"),
  adminManagementStats: document.getElementById("adminManagementStats"),
  managementStatus: document.getElementById("pageStatus"),

  cropRecordsStatus: document.getElementById("cropRecordsStatus"),
  harvestReviewStatus: document.getElementById("harvestReviewStatus"),

  logoutDialog: document.getElementById("logoutDialog"),
  openLogoutDialog: document.getElementById("openLogoutDialog"),
  cancelLogout: document.getElementById("cancelLogout"),
  confirmLogout: document.getElementById("confirmLogout"),
};

const authLoading = document.getElementById("authLoading");
const authError = document.getElementById("authError");
const authErrorMessage = document.getElementById("authErrorMessage");
const retryAuth = document.getElementById("retryAuth");

retryAuth?.addEventListener("click", () => {
  window.location.reload();
});

// Stores dashboard records, review reports, and table preferences.
const state = {
  profile: null,
  farmers: [],
  fields: [],
  crops: [],
  harvestReports: [],

  fieldsDisplay: [],
  harvests: [],

  fieldPage: 1,
  harvestPage: 1,
  fieldPageSize: 10,
  harvestPageSize: 10,

  fieldSort: { key: "fieldName", direction: "asc" },
  harvestSort: { key: "harvestDate", direction: "asc" },

  refreshTimer: null,
  isLoading: false,
  lastUpdatedAt: null,
  hasRenderedFieldConditions: false,
  initialMotionTimer: null,
};

let cropRecordsFeature;
let harvestVerificationFeature;

// Updates the dashboard status message.
function setDashboardStatus(message, status = "loading") {
  if (elements.dashboardStatus) {
    elements.dashboardStatus.dataset.state = status;
  }

  if (elements.dashboardStatusText) {
    elements.dashboardStatusText.textContent = message;
  }
}

function updateRelativeUpdatedAt() {
  if (
    !state.lastUpdatedAt ||
    state.isLoading ||
    elements.dashboardStatus?.dataset.state === "error"
  ) {
    return;
  }

  const minutes = Math.floor(
    (Date.now() - state.lastUpdatedAt.getTime()) / 60000,
  );

  setDashboardStatus(
    minutes < 1 ? "Updated just now" : `Updated ${minutes} min ago`,
    "ready",
  );
}

function getInitials(name) {
  return (
    String(name || "Admin")
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part.charAt(0).toUpperCase())
      .join("") || "AD"
  );
}

function renderAdminIdentity(profile) {
  const name = profile.name || profile.email || "Administrator";
  const initials = getInitials(profile.name || profile.email);

  [
    [elements.headerUserName, name],
    [elements.sidebarUserName, name],
    [elements.headerUserRole, "Admin"],
    [elements.sidebarUserRole, "Admin"],
    [elements.headerUserInitials, initials],
    [elements.sidebarUserInitials, initials],
  ].forEach(([element, value]) => {
    if (element) element.textContent = value;
  });
}

// Updates the harvest review status message.
function setHarvestReviewStatus(message) {
  if (elements.harvestReviewStatus) {
    elements.harvestReviewStatus.textContent =
      message === "Harvest reports are up to date." ? "" : message;
  }
}

// Gets today's date using the Philippines timezone.
function getManilaToday() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value]),
  );

  return `${values.year}-${values.month}-${values.day}`;
}

// Converts a date-only value into a UTC timestamp.
function dateToTimestamp(dateValue) {
  if (typeof dateValue !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dateValue)) {
    return null;
  }

  const [year, month, day] = dateValue.split("-").map(Number);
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

// Calculates the number of days between two calendar dates.
function getDaysLeft(harvestDate, today) {
  const harvestTimestamp = dateToTimestamp(harvestDate);
  const todayTimestamp = dateToTimestamp(today);

  if (harvestTimestamp === null || todayTimestamp === null) {
    return null;
  }

  return Math.round((harvestTimestamp - todayTimestamp) / 86400000);
}

// Formats a database date without shifting its calendar day.
function formatDate(dateValue) {
  const timestamp = dateToTimestamp(dateValue);

  if (timestamp === null) {
    return "—";
  }

  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(new Date(timestamp));
}

// Formats a timestamp for display in the Philippines timezone.
function formatDateTime(dateValue) {
  if (!dateValue) return "—";

  const date = new Date(dateValue);

  if (Number.isNaN(date.getTime())) return "—";

  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

// Creates a safe table cell using text content.
function createCell(value) {
  const cell = document.createElement("td");
  cell.textContent = value ?? "—";

  return cell;
}

// Displays an empty table message.
function showEmptyRow(tableBody, columnCount, message) {
  const row = document.createElement("tr");
  const cell = document.createElement("td");

  cell.colSpan = columnCount;
  cell.textContent = message;

  row.appendChild(cell);
  tableBody.replaceChildren(row);
}

// Determines whether a value is a valid numeric sensor reading.
function isValidSensorValue(value) {
  return (
    value !== null &&
    value !== undefined &&
    value !== "" &&
    Number.isFinite(Number(value))
  );
}

// Determines whether a sensor reading is recent enough to display.
function isReadingFresh(reading) {
  if (!reading?.read_at) return false;

  const readAt = new Date(reading.read_at).getTime();

  return Number.isFinite(readAt) && Date.now() - readAt <= READING_MAX_AGE_MS;
}

// Determines a field condition using its configured thresholds.
function getFieldStatus(field, reading) {
  if (!reading) {
    return {
      label: "No reading",
      className: "is-no-reading",
    };
  }

  const moisture = isValidSensorValue(reading.moisture)
    ? Number(reading.moisture)
    : null;

  const temperature = isValidSensorValue(reading.temperature)
    ? Number(reading.temperature)
    : null;

  const humidity = isValidSensorValue(reading.humidity)
    ? Number(reading.humidity)
    : null;

  const soilPh = isValidSensorValue(reading.soil_ph)
    ? Number(reading.soil_ph)
    : null;

  const hasThreshold = (value) =>
    value !== null && value !== undefined && Number.isFinite(Number(value));

  // Soil moisture.
  if (
    moisture !== null &&
    hasThreshold(field.moisture_critical_min) &&
    moisture <= Number(field.moisture_critical_min)
  ) {
    return {
      label: "Critical moisture",
      className: "is-needs-water",
    };
  }

  if (
    moisture !== null &&
    hasThreshold(field.moisture_min) &&
    moisture < Number(field.moisture_min)
  ) {
    return {
      label: "Needs water",
      className: "is-needs-water",
    };
  }

  // Temperature.
  if (
    temperature !== null &&
    hasThreshold(field.temp_critical_max) &&
    temperature >= Number(field.temp_critical_max)
  ) {
    return {
      label: "Critical temperature",
      className: "is-high-temperature-critical",
    };
  }

  if (
    temperature !== null &&
    hasThreshold(field.temp_max) &&
    temperature > Number(field.temp_max)
  ) {
    return {
      label: "High temperature",
      className: "is-high-temperature",
    };
  }

  // Humidity.
  if (
    humidity !== null &&
    hasThreshold(field.humidity_critical_min) &&
    humidity <= Number(field.humidity_critical_min)
  ) {
    return {
      label: "Critical low humidity",
      className: "is-low-humidity-critical",
    };
  }

  if (
    humidity !== null &&
    hasThreshold(field.humidity_min) &&
    humidity < Number(field.humidity_min)
  ) {
    return {
      label: "Low humidity",
      className: "is-low-humidity",
    };
  }

  if (
    humidity !== null &&
    hasThreshold(field.humidity_critical_max) &&
    humidity >= Number(field.humidity_critical_max)
  ) {
    return {
      label: "Critical high humidity",
      className: "is-high-humidity-critical",
    };
  }

  if (
    humidity !== null &&
    hasThreshold(field.humidity_max) &&
    humidity > Number(field.humidity_max)
  ) {
    return {
      label: "High humidity",
      className: "is-high-humidity",
    };
  }

  // Soil pH.
  if (
    soilPh !== null &&
    hasThreshold(field.soil_ph_critical_min) &&
    soilPh <= Number(field.soil_ph_critical_min)
  ) {
    return {
      label: "Critical low soil pH",
      className: "is-low-soil-ph-critical",
    };
  }

  if (
    soilPh !== null &&
    hasThreshold(field.soil_ph_min) &&
    soilPh < Number(field.soil_ph_min)
  ) {
    return {
      label: "Low soil pH",
      className: "is-low-soil-ph",
    };
  }

  if (
    soilPh !== null &&
    hasThreshold(field.soil_ph_critical_max) &&
    soilPh >= Number(field.soil_ph_critical_max)
  ) {
    return {
      label: "Critical high soil pH",
      className: "is-high-soil-ph-critical",
    };
  }

  if (
    soilPh !== null &&
    hasThreshold(field.soil_ph_max) &&
    soilPh > Number(field.soil_ph_max)
  ) {
    return {
      label: "High soil pH",
      className: "is-high-soil-ph",
    };
  }

  return {
    label: "Normal",
    className: "is-normal",
  };
}

// Creates the field condition status badge.
function createFieldStatusBadge(label, className) {
  const badge = document.createElement("span");

  badge.className = `admin-status-badge ${className || "is-normal"}`;
  badge.textContent = label || "Normal";

  return badge;
}

// Updates an overview metric.
function setAttentionMetric(element, value) {
  if (element) {
    element.textContent = String(value);
  }
}

// Creates the soil moisture cell and visual indicator.
function createMoistureCell(reading, threshold, fieldName, animate = false) {
  const cell = document.createElement("td");
  cell.className = "admin-moisture-cell";

  if (!isValidSensorValue(reading)) {
    cell.textContent = "—";
    return cell;
  }

  const value = Number(reading);
  const valueLabel = document.createElement("span");
  valueLabel.className = "admin-moisture-value";
  valueLabel.textContent = `${value.toFixed(1)}%`;

  const track = document.createElement("span");
  track.className = "admin-moisture-track";
  track.setAttribute("role", "img");
  track.setAttribute(
    "aria-label",
    `${fieldName}: ${value.toFixed(1)} percent soil moisture`,
  );

  const fill = document.createElement("span");
  fill.className = "admin-moisture-fill";

  if (animate) fill.classList.add("is-entering");

  fill.style.setProperty(
    "--reading",
    `${Math.max(0, Math.min(100, value))}%`,
  );

  const tick = document.createElement("span");
  tick.className = "admin-moisture-threshold";

  if (isValidSensorValue(threshold)) {
    tick.style.setProperty(
      "--threshold",
      `${Math.max(0, Math.min(100, Number(threshold)))}%`,
    );
  }

  track.append(fill, tick);
  cell.append(valueLabel, track);

  return cell;
}

// Retrieves cooperative data and the reports needed by the dashboard.
async function loadCooperativeData() {
  const today = getManilaToday();

  const { farmers, fields, crops, pendingReportCount, harvestReports } =
    await loadAdminDashboardRecords();

  state.farmers = farmers;
  state.fields = fields;
  state.crops = crops;
  state.harvestReports = harvestReports;

  const farmerById = new Map(
    state.farmers.map((farmer) => [farmer.id, farmer]),
  );

  const fieldById = new Map(state.fields.map((field) => [field.id, field]));

  cropRecordsFeature.setRecords(
    buildCropRecords(
      state.crops,
      state.fields,
      state.farmers,
      state.harvestReports,
    ),
  );

  // Finds the newest active crop for each field.
  const cropByFieldId = new Map();

  state.crops
    .filter((crop) => String(crop.status || "").toLowerCase() === "active")
    .forEach((crop) => {
      if (!cropByFieldId.has(crop.field_id)) {
        cropByFieldId.set(crop.field_id, crop);
      }
    });

  // Retrieves the latest actual sensor reading for each field.
  const latestReadings = await Promise.all(
    state.fields.map(async (field) => {
      const latest = await loadLatestAdminFieldReading(field.id);

      return { field, reading: isReadingFresh(latest) ? latest : null };
    }),
  );

  state.fieldsDisplay = latestReadings.map(({ field, reading }) => {
    const farmer = farmerById.get(field.user_id);
    const crop = cropByFieldId.get(field.id);
    const status = getFieldStatus(field, reading);

    return {
      farmer: farmer?.name || farmer?.email || "Unassigned",
      crop: crop?.crop_type || "—",

      moisture: isValidSensorValue(reading?.moisture)
        ? Number(reading.moisture)
        : null,

      temperature: isValidSensorValue(reading?.temperature)
        ? Number(reading.temperature)
        : null,

      humidity: isValidSensorValue(reading?.humidity)
        ? Number(reading.humidity)
        : null,

      soilPh: isValidSensorValue(reading?.soil_ph)
        ? Number(reading.soil_ph)
        : null,

      status: status.label,
      statusClass: status.className,
      fieldName: field.name,
      moistureThreshold: field.moisture_min,
      temperatureThreshold: field.temp_max,
      readAt: reading?.read_at || null,
    };
  });

  // Includes active crops with planned harvest dates.
  state.harvests = state.crops
    .filter((crop) => String(crop.status || "").toLowerCase() === "active")
    .filter((crop) => dateToTimestamp(crop.harvest_date) !== null)
    .map((crop) => {
      const field = fieldById.get(crop.field_id);
      const farmer = field ? farmerById.get(field.user_id) : null;

      return {
        farmer: farmer?.name || farmer?.email || "Unassigned",
        crop: crop.crop_type || "—",
        harvestDate: crop.harvest_date,
        daysLeft: getDaysLeft(crop.harvest_date, today),
      };
    });

  const fieldsNeedingWater = state.fieldsDisplay.filter(
    (field) =>
      field.status === "Needs water" ||
      field.status === "Critical moisture",
  ).length;

  const fieldsHighTemperature = state.fieldsDisplay.filter(
    (field) =>
      field.status === "High temperature" ||
      field.status === "Critical temperature",
  ).length;

  const overdueHarvests = state.harvests.filter(
    (harvest) => harvest.daysLeft !== null && harvest.daysLeft < 0,
  ).length;

  // Updates the overview summary cards.
  if (elements.totalFarmers) {
    elements.totalFarmers.textContent = state.farmers.filter(
      (farmer) => farmer.is_active === true,
    ).length;
  }

  setAttentionMetric(elements.fieldsNeedingWater, fieldsNeedingWater);
  setAttentionMetric(elements.fieldsHighTemperature, fieldsHighTemperature);
  setAttentionMetric(elements.reportsToVerify, pendingReportCount);

  if (elements.pendingHarvestNavCount) {
    elements.pendingHarvestNavCount.textContent = String(pendingReportCount);
    elements.pendingHarvestNavCount.hidden = pendingReportCount === 0;
  }

  setAttentionMetric(elements.overdueHarvests, overdueHarvests);

  if (!state.hasRenderedFieldConditions) {
    const stats = document.querySelector(".cooperative-stats");
    stats?.classList.add("is-first-load");

    window.clearTimeout(state.initialMotionTimer);

    state.initialMotionTimer = window.setTimeout(
      () => stats?.classList.remove("is-first-load"),
      600,
    );
  }

  renderFieldConditions();
  renderUpcomingHarvests();

  harvestVerificationFeature.setData(
    state.harvestReports,
    state.crops,
    state.fields,
    state.farmers,
  );
}

// Sorts records based on the selected column.
function sortRecords(records, sortState) {
  const { key, direction } = sortState;

  return [...records].sort((a, b) => {
    const first = a[key];
    const second = b[key];

    let comparison = 0;

    if (typeof first === "number" && typeof second === "number") {
      comparison = first - second;
    } else {
      comparison = String(first ?? "").localeCompare(
        String(second ?? ""),
        undefined,
        {
          numeric: true,
          sensitivity: "base",
        },
      );
    }

    return direction === "asc" ? comparison : -comparison;
  });
}

// Renders pagination buttons.
function renderPagination({
  container,
  summary,
  totalRecords,
  currentPage,
  pageSize,
  onPageChange,
  alwaysShow = false,
}) {
  if (!container) return;

  container.replaceChildren();

  const totalPages = Math.max(1, Math.ceil(totalRecords / pageSize));
  const start = totalRecords === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const end = Math.min(currentPage * pageSize, totalRecords);

  if (summary) {
    summary.textContent =
      totalRecords === 0
        ? "No records"
        : `Showing ${start}–${end} of ${totalRecords}`;
  }

  const previous = document.createElement("button");
  previous.type = "button";
  previous.className = "admin-page-button";
  previous.textContent = "Previous";
  previous.disabled = currentPage <= 1;

  previous.addEventListener("click", () => {
    onPageChange(currentPage - 1);
  });

  const pageLabel = document.createElement("span");
  pageLabel.textContent = `Page ${currentPage} of ${totalPages}`;

  const next = document.createElement("button");
  next.type = "button";
  next.className = "admin-page-button";
  next.textContent = "Next";
  next.disabled = currentPage >= totalPages;

  next.addEventListener("click", () => {
    onPageChange(currentPage + 1);
  });

  container.append(previous, pageLabel, next);
}

// Adds the Humidity column to the Field Conditions table.
function initializeFieldHumidityColumn() {
  const table = document.getElementById("fieldConditionsTable");
  const headerRow = table?.querySelector("thead tr");

  if (!headerRow || headerRow.querySelector('[data-sort-key="humidity"]')) {
    return;
  }

  const statusHeader = headerRow
    .querySelector('[data-sort-key="status"]')
    ?.closest("th");

  if (!statusHeader) return;

  const humidityHeader = document.createElement("th");
  const humidityButton = document.createElement("button");

  humidityButton.type = "button";
  humidityButton.dataset.sortTable = "fields";
  humidityButton.dataset.sortKey = "humidity";
  humidityButton.textContent = "Humidity (%)";

  humidityHeader.appendChild(humidityButton);
  headerRow.insertBefore(humidityHeader, statusHeader);

  document
    .querySelector("#fieldConditionsBody tr td[colspan]")
    ?.setAttribute("colspan", "7");
}

// Adds the Soil pH column to the Field Conditions table.
function initializeFieldPhColumn() {
  const table = document.getElementById("fieldConditionsTable");
  const headerRow = table?.querySelector("thead tr");

  if (!headerRow) return;

  const statusHeader = headerRow
    .querySelector('[data-sort-key="status"]')
    ?.closest("th");

  if (!statusHeader) return;

  if (!headerRow.querySelector('[data-sort-key="soilPh"]')) {
    const phHeader = document.createElement("th");
    const phButton = document.createElement("button");

    phButton.type = "button";
    phButton.dataset.sortTable = "fields";
    phButton.dataset.sortKey = "soilPh";
    phButton.textContent = "Soil pH";

    phHeader.appendChild(phButton);
    headerRow.insertBefore(phHeader, statusHeader);
  }

  document
    .querySelector("#fieldConditionsBody tr td[colspan]")
    ?.setAttribute("colspan", "8");
}

// Sorts and renders field conditions with pagination.
function renderFieldConditions() {
  if (!elements.fieldConditionsBody) return;

  const sorted = sortRecords(state.fieldsDisplay, state.fieldSort);

  const totalPages = Math.max(
    1,
    Math.ceil(sorted.length / state.fieldPageSize),
  );

  state.fieldPage = Math.min(state.fieldPage, totalPages);

  const start = (state.fieldPage - 1) * state.fieldPageSize;
  const visibleRecords = sorted.slice(start, start + state.fieldPageSize);

  elements.fieldConditionsBody.replaceChildren();

  if (visibleRecords.length === 0) {
    showEmptyRow(elements.fieldConditionsBody, 8, "No field conditions found.");
  } else {
    visibleRecords.forEach((record) => {
      const row = document.createElement("tr");

      row.appendChild(createCell(record.fieldName));
      row.appendChild(createCell(record.farmer));
      row.appendChild(createCell(record.crop));

      row.appendChild(
        createMoistureCell(
          record.moisture,
          record.moistureThreshold,
          record.fieldName,
          !state.hasRenderedFieldConditions,
        ),
      );

      const temperatureCell = createCell(
        record.temperature === null
          ? "—"
          : `${record.temperature.toFixed(1)} °C`,
      );

      temperatureCell.classList.add("admin-numeric-cell");
      row.appendChild(temperatureCell);

      const humidityCell = createCell(
        record.humidity === null ? "—" : `${record.humidity.toFixed(1)}%`,
      );

      humidityCell.classList.add("admin-numeric-cell");
      row.appendChild(humidityCell);

      const soilPhCell = createCell(
        record.soilPh === null ? "—" : record.soilPh.toFixed(2),
      );

      soilPhCell.classList.add("admin-numeric-cell");
      row.appendChild(soilPhCell);

      const statusCell = document.createElement("td");

      statusCell.appendChild(
        createFieldStatusBadge(record.status, record.statusClass),
      );

      row.appendChild(statusCell);
      elements.fieldConditionsBody.appendChild(row);
    });
  }

  renderPagination({
    container: elements.fieldPagination,
    summary: elements.fieldPaginationSummary,
    totalRecords: sorted.length,
    currentPage: state.fieldPage,
    pageSize: state.fieldPageSize,
    onPageChange: (page) => {
      state.fieldPage = page;
      renderFieldConditions();
    },
  });

  state.hasRenderedFieldConditions = true;
}

// Displays the days remaining or overdue label.
function getDaysLabel(daysLeft) {
  if (daysLeft === null) return "—";
  if (daysLeft < 0) return "Overdue";
  if (daysLeft === 0) return "Today";

  return String(daysLeft);
}

// Renders the upcoming harvest table.
function renderUpcomingHarvests() {
  if (!elements.upcomingHarvestsBody) return;

  const sorted = sortRecords(state.harvests, state.harvestSort);

  const totalPages = Math.max(
    1,
    Math.ceil(sorted.length / state.harvestPageSize),
  );

  state.harvestPage = Math.min(state.harvestPage, totalPages);

  const start = (state.harvestPage - 1) * state.harvestPageSize;
  const visibleRecords = sorted.slice(start, start + state.harvestPageSize);

  elements.upcomingHarvestsBody.replaceChildren();

  if (visibleRecords.length === 0) {
    showEmptyRow(
      elements.upcomingHarvestsBody,
      4,
      "No planned harvests yet. Add a harvest date to a crop record to see it here.",
    );
  } else {
    visibleRecords.forEach((record) => {
      const row = document.createElement("tr");

      row.appendChild(createCell(record.farmer));
      row.appendChild(createCell(record.crop));
      row.appendChild(createCell(formatDate(record.harvestDate)));

      const daysCell = createCell(getDaysLabel(record.daysLeft));
      daysCell.classList.add("admin-numeric-cell");

      if (record.daysLeft !== null && record.daysLeft >= 0) {
        const chip = document.createElement("span");
        chip.className = "admin-days-chip";
        chip.textContent =
          record.daysLeft === 0 ? "Today" : `${record.daysLeft} days`;

        daysCell.replaceChildren(chip);
      }

      if (record.daysLeft !== null && record.daysLeft < 0) {
        daysCell.classList.add("is-overdue");
      } else if (record.daysLeft === 0) {
        daysCell.classList.add("is-today");
      }

      row.appendChild(daysCell);
      elements.upcomingHarvestsBody.appendChild(row);
    });
  }

  renderPagination({
    container: elements.harvestPagination,
    summary: elements.harvestPaginationSummary,
    totalRecords: sorted.length,
    currentPage: state.harvestPage,
    pageSize: state.harvestPageSize,
    onPageChange: (page) => {
      state.harvestPage = page;
      renderUpcomingHarvests();
    },
  });
}

// Connects sortable headings in the Overview tables.
function initializeSorting() {
  document.querySelectorAll("[data-sort-table]").forEach((button) => {
    button.addEventListener("click", () => {
      const tableName = button.dataset.sortTable;
      const key = button.dataset.sortKey;

      const sortState =
        tableName === "fields" ? state.fieldSort : state.harvestSort;

      if (sortState.key === key) {
        sortState.direction = sortState.direction === "asc" ? "desc" : "asc";
      } else {
        sortState.key = key;
        sortState.direction = "asc";
      }

      if (tableName === "fields") {
        state.fieldPage = 1;
        renderFieldConditions();
      } else {
        state.harvestPage = 1;
        renderUpcomingHarvests();
      }

      updateSortIndicators(tableName);
    });
  });
}

// Updates sorting accessibility labels without displaying arrow symbols.
function updateSortIndicators(tableName) {
  const sortState =
    tableName === "fields" ? state.fieldSort : state.harvestSort;

  document
    .querySelectorAll(`[data-sort-table="${tableName}"]`)
    .forEach((button) => {
      button.querySelector(".sort-indicator")?.replaceChildren();

      const isActive = button.dataset.sortKey === sortState.key;

      button.setAttribute(
        "aria-label",
        `${button.textContent.trim()}: ${
          isActive
            ? `sorted ${sortState.direction === "asc" ? "ascending" : "descending"}`
            : "sort"
        }`,
      );
    });
}

// Connects rows-per-page controls.
function initializePageSizes() {
  elements.fieldRowsPerPage?.addEventListener("change", () => {
    const selected = Number(elements.fieldRowsPerPage.value);

    if (!PAGE_SIZE_OPTIONS.includes(selected)) return;

    state.fieldPageSize = selected;
    state.fieldPage = 1;
    renderFieldConditions();
  });

  elements.harvestRowsPerPage?.addEventListener("change", () => {
    const selected = Number(elements.harvestRowsPerPage.value);

    if (!PAGE_SIZE_OPTIONS.includes(selected)) return;

    state.harvestPageSize = selected;
    state.harvestPage = 1;
    renderUpcomingHarvests();
  });
}

// Loads dashboard data and prevents overlapping refresh requests.
async function refreshDashboardData() {
  if (state.isLoading) return;

  state.isLoading = true;

  setDashboardStatus("Refreshing field readings", "loading");
  setHarvestReviewStatus("Refreshing harvest reports...");

  try {
    await loadCooperativeData();

    state.lastUpdatedAt = new Date();
    updateRelativeUpdatedAt();

    setHarvestReviewStatus("Harvest reports are up to date.");
  } catch (error) {
    console.error("Cooperative dashboard loading failed:", error);

    setDashboardStatus(
      error.message || "Unable to load cooperative data.",
      "error",
    );

    setHarvestReviewStatus(error.message || "Unable to load harvest reports.");

    if (elements.cropRecordsStatus) {
      elements.cropRecordsStatus.textContent =
        error.message || "Unable to load crop records.";
    }
  } finally {
    state.isLoading = false;
  }
}

// Verifies that the signed-in user has an active Admin profile.
async function verifyAdminAccess() {
  const profile = await requireAdminProfile({ activeOnly: true });

  if (!profile) return false;

  state.profile = profile;
  renderAdminIdentity(profile);

  return true;
}

// Opens the logout confirmation dialog.
elements.openLogoutDialog?.addEventListener("click", () => {
  elements.logoutDialog?.showModal();
});

// Closes the logout confirmation dialog.
elements.cancelLogout?.addEventListener("click", () => {
  elements.logoutDialog?.close();
});

// Signs out through Supabase Auth.
elements.confirmLogout?.addEventListener("click", async () => {
  const button = elements.confirmLogout;

  button.disabled = true;
  button.textContent = "Logging out...";

  try {
    const { error } = await supabase.auth.signOut();

    if (error) throw error;

    window.location.replace("./login.html");
  } catch (error) {
    console.error("Admin logout failed:", error);

    setDashboardStatus("Unable to log out. Please try again.");

    button.disabled = false;
    button.textContent = "Yes, log out";
  }
});

elements.refreshDashboardButton?.addEventListener("click", () => {
  void refreshDashboardData();
});

// Initializes all Admin dashboard features.
async function initializeAdminDashboard() {
  initializeAdminSidebar({
    appShell: elements.appShell,
    sidebar: elements.sidebar,
    sidebarToggle: elements.sidebarToggle,
  });

  initializeAdminViews(elements, state, refreshDashboardData);

  cropRecordsFeature = initializeAdminCropRecords({
    formatDate,
    createCell,
    showEmptyRow,
    renderPagination,
  });

  harvestVerificationFeature = initializeAdminHarvestVerification({
    formatDate,
    formatDateTime,
    refreshDashboardData,
    setStatus: setHarvestReviewStatus,
  });

  initializeFieldHumidityColumn();
  initializeFieldPhColumn();
  initializeSorting();
  initializePageSizes();

  try {
    const hasAccess = await verifyAdminAccess();

    if (!hasAccess) return;

    updateSortIndicators("fields");
    updateSortIndicators("harvests");

    await refreshDashboardData();

    if (authLoading) authLoading.hidden = true;
    if (authError) authError.hidden = true;

    const dashboardApp = document.getElementById("dashboardApp");

    if (dashboardApp) dashboardApp.hidden = false;

    state.refreshTimer = window.setInterval(
      refreshDashboardData,
      REFRESH_INTERVAL,
    );

    window.setInterval(updateRelativeUpdatedAt, 15000);
  } catch (error) {
    console.error("Admin dashboard initialization failed:", error);

    setDashboardStatus("Unable to verify Admin access or load dashboard data.");

    setHarvestReviewStatus("Unable to initialize harvest verification.");

    if (authLoading) authLoading.hidden = true;

    if (authErrorMessage) {
      authErrorMessage.textContent =
        error?.message || "Unable to verify Admin access. Please try again.";
    }

    if (authError) authError.hidden = false;
  }
}

attachPullToRefresh({
  onRefresh: async () => {
    const tasks = [refreshDashboardData()];

    const refreshEvent = new CustomEvent("admin:pull-to-refresh", {
      detail: { tasks },
    });

    window.dispatchEvent(refreshEvent);
    await Promise.all(tasks);
  },

  onError: (error) => {
    setDashboardStatus(error?.message || "Unable to refresh dashboard data.");
  },
});

redirectOnAdminSignOut(supabase);

// Starts the dashboard.
void initializeAdminDashboard();