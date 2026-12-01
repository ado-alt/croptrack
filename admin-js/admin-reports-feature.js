
import { supabase } from "../js/supabase.js";
import {
  buildCsv,
  formatReportDate,
  formatReportDateTime,
} from "../mjs/admin-reports-core.mjs?v=report-format-2";

const PAGE_SIZE = 1000;

const REPORTS = {
  crops: {
    label: "crop-records",
    columnWidths: [18, 20, 30, 24, 26, 22],
    columns: [
      { key: "crop", label: "Crop" },
      { key: "field", label: "Field" },
      { key: "farmer", label: "Farmer" },
      { key: "plantingDate", label: "Planting date" },
      { key: "harvestDate", label: "Expected harvest date" },
      { key: "status", label: "Status" },
    ],
  },
  inputs: {
    label: "farm-input-records",
    columns: [
      { key: "date", label: "Input date" },
      { key: "type", label: "Type" },
      { key: "item", label: "Item" },
      { key: "amount", label: "Amount" },
      { key: "field", label: "Field" },
      { key: "farmer", label: "Farmer" },
    ],
  },
  readings: {
    label: "sensor-readings",
    columns: [
      { key: "recordedAt", label: "Recorded at" },
      { key: "field", label: "Field" },
      { key: "farmer", label: "Farmer" },
      { key: "moisture", label: "Soil moisture (%)" },
      { key: "temperature", label: "Temperature (°C)" },
      { key: "humidity", label: "Humidity (%)" },
    ],
  },
};

const statusElement = document.getElementById("adminReportsStatus");
const reportButtons = document.querySelectorAll("[data-admin-report]");

function setStatus(message) {
  if (statusElement) {
    statusElement.textContent = message;
  }
}

function getTimestamp() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value])
  );

  return `${values.year}${values.month}${values.day}-${values.hour}${values.minute}`;
}

function safeFilePart(value) {
  return String(value)
    .replace(/[^a-z0-9-]/gi, "-")
    .replace(/-+/g, "-");
}

async function verifyAdminReportAccess() {
  const { data, error } = await supabase.auth.getUser();

  if (error) throw error;

  const user = data?.user;

  if (!user) {
    window.location.replace("./login.html");
    return false;
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, role, is_active")
    .eq("id", user.id)
    .single();

  if (profileError) throw profileError;

  if (
    !profile ||
    profile.role !== "admin" ||
    profile.is_active === false
  ) {
    window.location.replace(
      profile?.role === "farmer"
        ? "./dashboard.html"
        : "./login.html"
    );

    return false;
  }

  return true;
}

async function fetchAllRows(queryFactory) {
  const rows = [];

  for (let offset = 0; ; offset += PAGE_SIZE) {
    const { data, error } = await queryFactory(
      offset,
      offset + PAGE_SIZE - 1
    );

    if (error) throw error;

    const page = data ?? [];

    rows.push(...page);

    if (page.length < PAGE_SIZE) break;
  }

  return rows;
}

async function loadReferences() {
  const [fields, farmers] = await Promise.all([
    fetchAllRows((from, to) =>
      supabase
        .from("fields")
        .select("id, name, user_id")
        .order("id", { ascending: true })
        .range(from, to)
    ),

    fetchAllRows((from, to) =>
      supabase
        .from("profiles")
        .select("id, name, email")
        .eq("role", "farmer")
        .order("id", { ascending: true })
        .range(from, to)
    ),
  ]);

  const fieldById = new Map(
    fields.map((field) => [field.id, field])
  );

  const farmerById = new Map(
    farmers.map((farmer) => [farmer.id, farmer])
  );

  return {
    getFieldAndFarmer(fieldId) {
      const field = fieldById.get(fieldId);

      const farmer = field
        ? farmerById.get(field.user_id)
        : null;

      return {
        field: field?.name || "Unknown field",
        farmer: farmer?.name || farmer?.email || "Unassigned",
      };
    },
  };
}

async function loadCropRows(references) {
  const [crops, harvestReports] = await Promise.all([
    fetchAllRows((from, to) =>
      supabase
        .from("crops")
        .select(
          "id, field_id, crop_type, planting_date, harvest_date, status, deleted_at"
        )
        .is("deleted_at", null)
        .order("planting_date", { ascending: false })
        .range(from, to)
    ),

    fetchAllRows((from, to) =>
      supabase
        .from("crop_harvest_reports")
        .select("id, crop_id, status, submitted_at")
        .order("submitted_at", { ascending: false })
        .range(from, to)
    ),
  ]);

  const latestReportByCropId = new Map();

  harvestReports.forEach((report) => {
    if (
      report.crop_id !== null &&
      !latestReportByCropId.has(report.crop_id)
    ) {
      latestReportByCropId.set(report.crop_id, report);
    }
  });

  return crops.map((crop) => {
    const { field, farmer } =
      references.getFieldAndFarmer(crop.field_id);

    const latestReport = latestReportByCropId.get(crop.id);

    const cropStatus = String(crop.status || "").toLowerCase();
    const reportStatus = String(
      latestReport?.status || ""
    ).toLowerCase();

    let status = "Growing";

    if (
      cropStatus === "completed" ||
      reportStatus === "confirmed"
    ) {
      status = "Completed";
    } else if (
      reportStatus === "awaiting_admin_verification" ||
      reportStatus === "returned_for_correction"
    ) {
      status = "Harvest reported";
    }

    return {
      crop: crop.crop_type || "",
      field,
      farmer,
      plantingDate: formatReportDate(crop.planting_date),
      harvestDate: formatReportDate(crop.harvest_date),
      status,
    };
  });
}

async function loadFarmInputRows(references) {
  const inputs = await fetchAllRows((from, to) =>
    supabase
      .from("farm_inputs")
      .select(
        "id, field_id, input_date, type, item, amount, deleted_at"
      )
      .is("deleted_at", null)
      .order("input_date", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to)
  );

  return inputs.map((input) => ({
    date: formatReportDate(input.input_date),
    type: input.type || "",
    item: input.item || "",
    amount: input.amount ?? "",
    ...references.getFieldAndFarmer(input.field_id),
  }));
}

async function loadSensorRows(references) {
  const readings = await fetchAllRows((from, to) =>
    supabase
      .from("sensor_readings")
      .select(
        "id, field_id, moisture, temperature, humidity, read_at"
      )
      .order("read_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to)
  );

  return readings.map((reading) => ({
    recordedAt: formatReportDateTime(reading.read_at),
    ...references.getFieldAndFarmer(reading.field_id),
    moisture: reading.moisture ?? "",
    temperature: reading.temperature ?? "",
    humidity: reading.humidity ?? "",
  }));
}

async function loadReportRows(reportKind) {
  const references = await loadReferences();

  if (reportKind === "crops") {
    return loadCropRows(references);
  }

  if (reportKind === "inputs") {
    return loadFarmInputRows(references);
  }

  if (reportKind === "readings") {
    return loadSensorRows(references);
  }

  throw new Error("Unknown report type.");
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  anchor.href = url;
  anchor.download = filename;
  anchor.hidden = true;

  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();

  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}

function exportCsv(rows, report, filename) {
  const csv = buildCsv(rows, report.columns);

  const blob = new Blob(["\uFEFF", csv], {
    type: "text/csv;charset=utf-8;",
  });

  downloadBlob(blob, `${filename}.csv`);
}

function exportExcel(rows, report, filename) {
  if (!window.XLSX) {
    throw new Error(
      "The Excel export library did not load. Try CSV export or reload the page."
    );
  }

  const sheetRows = rows.map((row) =>
    Object.fromEntries(
      report.columns.map((column) => [
        column.label,
        String(row[column.key] ?? "").replace(
          /^[\s]*([=+\-@])/,
          "'$1"
        ),
      ])
    )
  );

  const worksheet = window.XLSX.utils.json_to_sheet(sheetRows);
  worksheet["!cols"] = report.columns.map((column, index) => {
    const longestValue = sheetRows.reduce(
      (longest, row) => Math.max(
        longest,
        String(row[column.label] ?? "").length
      ),
      column.label.length
    );

    const minimumWidth = report.columnWidths?.[index] ?? 18;

    return {
      wch: Math.min(40, Math.max(minimumWidth, longestValue + 2)),
    };
  });

  sheetRows.forEach((row, rowIndex) => {
    report.columns.forEach((column, columnIndex) => {
      const cell = worksheet[
        window.XLSX.utils.encode_cell({
          r: rowIndex + 1,
          c: columnIndex,
        })
      ];

      if (cell && typeof row[column.label] === "string") {
        cell.t = "s";
        cell.v = row[column.label];
        delete cell.z;
      }
    });
  });

  if (worksheet["!ref"]) {
    worksheet["!autofilter"] = { ref: worksheet["!ref"] };
  }

  const workbook = window.XLSX.utils.book_new();

  window.XLSX.utils.book_append_sheet(
    workbook,
    worksheet,
    "Report"
  );

  window.XLSX.writeFile(
    workbook,
    `${filename}.xlsx`
  );
}

async function handleReportExport(button) {
  const reportKind = button.dataset.adminReport;
  const format = button.dataset.reportFormat;
  const report = REPORTS[reportKind];

  if (!report || !["csv", "xlsx"].includes(format)) {
    return;
  }

  const relatedButtons = document.querySelectorAll(
    `[data-admin-report="${reportKind}"]`
  );

  relatedButtons.forEach((item) => {
    item.disabled = true;
  });

  setStatus(
    `Preparing ${report.label.replaceAll("-", " ")}...`
  );

  try {
    const hasAccess = await verifyAdminReportAccess();

    if (!hasAccess) return;

    const rows = await loadReportRows(reportKind);

    const filename =
      `croptrack-${safeFilePart(report.label)}-${getTimestamp()}`;

    if (format === "csv") {
      exportCsv(rows, report, filename);
    } else {
      exportExcel(rows, report, filename);
    }

    setStatus(
      `${rows.length} ${report.label.replaceAll("-", " ")} exported successfully.`
    );
  } catch (error) {
    console.error("Admin report export failed:", error);

    setStatus(
      error.message || "Unable to export this report."
    );
  } finally {
    relatedButtons.forEach((item) => {
      item.disabled = false;
    });
  }
}

async function initializeAdminReports() {
  if (reportButtons.length === 0) return;

  try {
    const hasAccess = await verifyAdminReportAccess();

    if (!hasAccess) return;

    reportButtons.forEach((button) => {
      button.addEventListener("click", () => {
        void handleReportExport(button);
      });
    });

    setStatus(
      "Reports are ready. Choose a dataset and export format."
    );
  } catch (error) {
    console.error("Admin Reports initialization failed:", error);

    setStatus(
      error.message || "Unable to initialize Admin Reports."
    );

    reportButtons.forEach((button) => {
      button.disabled = true;
    });
  }
}

void initializeAdminReports();
