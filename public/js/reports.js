
import { supabase } from "../js/supabase.js";
import { buildCsv } from "../mjs/admin-reports-core.mjs";

const PAGE_SIZE = 1000;
const SENSOR_OFFLINE_AFTER_MS = 2 * 60 * 1000;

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
      { key: "ph", label: "pH" },
      { key: "sensorStatus", label: "Sensor Status" },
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

function getSensorStatus(readAt) {
  if (!readAt) {
    return "No Data";
  }

  const readingTime = new Date(readAt).getTime();

  if (!Number.isFinite(readingTime)) {
    return "No Data";
  }

  const elapsedTime = Date.now() - readingTime;

  if (elapsedTime < 0) {
    return "No Data";
  }

  return elapsedTime <= SENSOR_OFFLINE_AFTER_MS
    ? "Online"
    : "Offline";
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
        "id, field_id, moisture, temperature, humidity, ph, read_at"
      )
      .order("read_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to)
  );

  // Find the newest reading for each field.
  const latestReadingByField = new Map();

  for (const reading of readings) {
    if (!latestReadingByField.has(reading.field_id)) {
      latestReadingByField.set(reading.field_id, reading);
    }
  }

  return readings.map((reading) => {
    const latestReading = latestReadingByField.get(reading.field_id);

    return {
      recordedAt: reading.read_at || "",
      ...getFieldAndFarmer(reading.field_id, references),
      moisture: reading.moisture ?? "",
      temperature: reading.temperature ?? "",
      humidity: reading.humidity ?? "",
      ph: reading.ph ?? "",
      sensorStatus: getSensorStatus(latestReading?.read_at),
    };
  });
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
      "The Excel export library did not load. Please try CSV export or reload the page."
    );
  }

  const sheetRows = rows.map((row) =>
    Object.fromEntries(
      report.columns.map((column) => [
        column.label,
        row[column.key] ?? "",
      ])
    )
  );

  const worksheet = window.XLSX.utils.json_to_sheet(sheetRows);
  const workbook = window.XLSX.utils.book_new();

  // Set readable column widths.
  worksheet["!cols"] = report.columns.map((column) => ({
    wch: Math.max(column.label.length + 5, 18),
  }));

  // Set readable row heights.
  worksheet["!rows"] = [
    { hpt: 25 },
    ...sheetRows.map(() => ({ hpt: 22 })),
  ];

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
