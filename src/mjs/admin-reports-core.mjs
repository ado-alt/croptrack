
function protectSpreadsheetValue(value) {
  const text = String(value ?? "");

  if (/^[\s]*[=+\-@]/.test(text)) {
    return `'${text}`;
  }

  return text;
}

function escapeCsvValue(value) {
  const safeValue = protectSpreadsheetValue(value);
  return `"${safeValue.replace(/"/g, '""')}"`;
}

export function formatReportDate(value) {
  const text = String(value ?? "");
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);

  if (!match) return text;

  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));

  if (
    date.getUTCFullYear() !== Number(year) ||
    date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day)
  ) {
    return text;
  }

  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

export function formatReportDateTime(value) {
  const text = String(value ?? "");
  const date = new Date(text);

  if (!text || Number.isNaN(date.getTime())) return text;

  return new Intl.DateTimeFormat("en-PH", {
    timeZone: "Asia/Manila",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function buildCsv(rows, columns) {
  if (!Array.isArray(columns) || columns.length === 0) {
    throw new Error("CSV columns are required.");
  }

  if (!Array.isArray(rows)) {
    throw new Error("CSV rows must be an array.");
  }

  const headers = columns.map((column) =>
    escapeCsvValue(column.label)
  );

  const records = rows.map((row) =>
    columns.map((column) =>
      escapeCsvValue(row[column.key])
    ).join(",")
  );

  return [headers.join(","), ...records].join("\r\n");
}
