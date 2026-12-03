import { supabase } from "../js/supabase.js";
import { buildCsv } from "../mjs/admin-reports-core.mjs";

const PAGE_SIZE = 1000;

const REPORTS = {
  crops: {
    label: "crop-records",
    columns: [
      { key: "crop", label: "Crop" },
      { key: "field", label: "Field" },
      { key: "farmer", label: "Farmer" },
      { key: "plantingDate", label: "Planting date" },
      { key: "harvestDate", label: "Expected harvest date" },
      { key: "status", label: "Status" },
    ],
    columnWidths: [25, 25, 30, 28, 32, 20],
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
    columnWidths: [30, 18, 40, 22, 26, 32],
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
    columnWidths: [38, 26, 32, 24, 25, 22],
  },
};

const statusElement = document.getElementById("adminReportsStatus");
const reportButtons = document.querySelectorAll("[data-admin-report]");

function setStatus(message) {
  if (statusElement) {
    statusElement.textContent = message;
  }
}

function safeFilePart(value) {
  return String(value)
    .replace(/[^a-z0-9-]/gi, "-")
    .replace(/-+/g, "-");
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

function formatDateForExport(value) {
  if (!value) return "";

  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));

  if (!match) return String(value);

  const date = new Date(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3])
  );

  return new Intl.DateTimeFormat("en-PH", {
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function formatDateTimeForExport(value) {
  if (!value) return "";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return String(value);
  }

  return new Intl.DateTimeFormat("en-PH", {
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "Asia/Manila",
  }).format(date);
}

function parseAmountWithUnit(value) {
  const match = /^\s*([\d,]+(?:\.\d+)?)\s*(.*?)\s*$/.exec(
    String(value ?? "")
  );

  if (!match) return null;

  const amount = Number(match[1].replace(/,/g, ""));

  if (!Number.isFinite(amount)) return null;

  const rawUnit = match[2].trim();
  const unit = rawUnit.toLowerCase() || "unspecified";

  const labels = {
    kg: "kg",
    g: "g",
    ton: "ton",
    tonne: "tonne",
    l: "L",
    ml: "mL",
    bag: "bag",
    sack: "sack",
    bottle: "bottle",
    pack: "pack",
    piece: "piece",
  };

  return {
    amount,
    unit,
    label: labels[unit] || rawUnit || "unit not specified",
  };
}

function formatAmountForExport(value) {
  const parsed = parseAmountWithUnit(value);

  if (!parsed) return value ?? "";

  const formatted = new Intl.NumberFormat("en-PH", {
    maximumFractionDigits: 3,
  }).format(parsed.amount);

  if (parsed.label === "unit not specified") {
    return formatted;
  }

  return `${formatted} ${parsed.label}`;
}

function summarizeInputAmounts(rows) {
  const totals = new Map();

  rows.forEach((row) => {
    const parsed = parseAmountWithUnit(row.amount);

    if (!parsed) return;

    const current = totals.get(parsed.unit) || {
      amount: 0,
      label: parsed.label,
    };

    current.amount += parsed.amount;

    totals.set(parsed.unit, current);
  });

  return [...totals.values()];
}

function prepareRowsForExport(rows, reportKind) {
  const formattedRows = rows.map((row) => ({
    ...row,

    ...(row.date
      ? { date: formatDateForExport(row.date) }
      : {}),

    ...(row.plantingDate
      ? { plantingDate: formatDateForExport(row.plantingDate) }
      : {}),

    ...(row.harvestDate
      ? { harvestDate: formatDateForExport(row.harvestDate) }
      : {}),

    ...(row.recordedAt
      ? { recordedAt: formatDateTimeForExport(row.recordedAt) }
      : {}),

    ...(row.amount !== undefined
      ? { amount: formatAmountForExport(row.amount) }
      : {}),
  }));

  if (reportKind !== "inputs") {
    return formattedRows;
  }

  const totalRows = summarizeInputAmounts(rows).map((total) => ({
    date: "",
    type: "",
    item: "TOTAL",
    amount: `${new Intl.NumberFormat("en-PH", {
      maximumFractionDigits: 3,
    }).format(total.amount)} ${total.label}`,
    field: "",
    farmer: "",
  }));

  return totalRows.length
    ? [...formattedRows, ...totalRows]
    : formattedRows;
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

async function loadReferenceData() {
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
    fieldById,
    farmerById,
  };
}

function getFieldAndFarmer(fieldId, references) {
  const field = references.fieldById.get(fieldId);

  const farmer = field
    ? references.farmerById.get(field.user_id)
    : null;

  return {
    field: field?.name || "Unknown field",
    farmer: farmer?.name || farmer?.email || "Unassigned",
  };
}

async function loadCropRows(references) {
  const crops = await fetchAllRows((from, to) =>
    supabase
      .from("crops")
      .select(
        "id, field_id, crop_type, planting_date, harvest_date, status, deleted_at"
      )
      .is("deleted_at", null)
      .order("planting_date", { ascending: false })
      .range(from, to)
  );

  return crops.map((crop) => ({
    crop: crop.crop_type || "",
    ...getFieldAndFarmer(crop.field_id, references),
    plantingDate: crop.planting_date || "",
    harvestDate: crop.harvest_date || "",
    status: crop.status || "",
  }));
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
    date: input.input_date || "",
    type: input.type || "",
    item: input.item || "",
    amount: input.amount ?? "",
    ...getFieldAndFarmer(input.field_id, references),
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
    recordedAt: reading.read_at || "",
    ...getFieldAndFarmer(reading.field_id, references),
    moisture: reading.moisture ?? "",
    temperature: reading.temperature ?? "",
    humidity: reading.humidity ?? "",
  }));
}

async function loadReportRows(reportKind) {
  const references = await loadReferenceData();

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

function exportCsv(rows, report, filename, reportKind) {
  const exportRows = prepareRowsForExport(rows, reportKind);
  const csv = buildCsv(exportRows, report.columns);

  const blob = new Blob(["\uFEFF", csv], {
    type: "text/csv;charset=utf-8;",
  });

  downloadBlob(blob, `${filename}.csv`);
}

function exportExcel(rows, report, filename, reportKind) {
  if (!window.XLSX) {
    throw new Error(
      "The Excel export library did not load. Please try CSV export or reload the page."
    );
  }

  const exportRows = prepareRowsForExport(rows, reportKind);

  const sheetRows = exportRows.map((row) =>
    Object.fromEntries(
      report.columns.map((column) => [
        column.label,
        row[column.key] ?? "",
      ])
    )
  );

  const worksheet = window.XLSX.utils.json_to_sheet(sheetRows);
  const workbook = window.XLSX.utils.book_new();

  // Set wider columns to prevent text from overlapping.
  worksheet["!cols"] = report.columns.map((column, index) => {
    const longestValue = sheetRows.reduce(
      (longest, row) =>
        Math.max(
          longest,
          String(row[column.label] ?? "").length
        ),
      column.label.length
    );

    const minimumWidth = report.columnWidths[index] || 18;

    return {
      wch: Math.min(48, Math.max(minimumWidth, longestValue + 2)),
    };
  });

  // Give rows enough height for readability.
  worksheet["!rows"] = sheetRows.map(() => ({
    hpt: 28,
  }));

  // Keep formatted dates as text in Excel.
  const dateColumns = {
    crops: ["D", "E"],
    inputs: ["A"],
    readings: ["A"],
  };

  (dateColumns[reportKind] || []).forEach((column) => {
    for (let row = 2; row <= sheetRows.length + 1; row += 1) {
      const cellAddress = `${column}${row}`;
      const cell = worksheet[cellAddress];

      if (cell && typeof cell.v === "string") {
        cell.t = "s";
        cell.z = "@";
      }
    }
  });

  // Enable filtering on the report headings.
  if (worksheet["!ref"]) {
    worksheet["!autofilter"] = {
      ref: worksheet["!ref"],
    };
  }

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

    if (rows.length === 0) {
      setStatus(`No ${report.label.replaceAll("-", " ")} found.`);
      return;
    }

    const filename =
      `croptrack-${safeFilePart(report.label)}-${getTimestamp()}`;

    if (format === "csv") {
      exportCsv(rows, report, filename, reportKind);
    } else {
      exportExcel(rows, report, filename, reportKind);
    }

    setStatus(
      `${rows.length.toLocaleString("en-PH")} ${report.label.replaceAll("-", " ")} exported successfully.`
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