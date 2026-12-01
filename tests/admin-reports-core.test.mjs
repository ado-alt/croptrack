
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildCsv,
  formatReportDate,
  formatReportDateTime,
} from "../mjs/admin-reports-core.mjs";

test("formats date-only report values with a written month", () => {
  assert.equal(formatReportDate("2026-11-30"), "November 30, 2026");
  assert.equal(formatReportDate(""), "");
  assert.equal(formatReportDate("2026-02-30"), "2026-02-30");
});

test("formats report timestamps in Philippines local time", () => {
  assert.equal(
    formatReportDateTime("2026-11-30T12:00:00Z"),
    "Nov 30, 2026, 8:00 PM"
  );
  assert.equal(formatReportDateTime(""), "");
});

test("builds CSV headers and rows", () => {
  const csv = buildCsv(
    [{ crop: "Rice", status: "Growing" }],
    [
      { key: "crop", label: "Crop" },
      { key: "status", label: "Status" },
    ]
  );

  assert.equal(
    csv,
    '"Crop","Status"\r\n"Rice","Growing"'
  );
});

test("escapes quotes inside values", () => {
  const csv = buildCsv(
    [{ crop: 'Farmer\'s "Golden Rice"' }],
    [{ key: "crop", label: "Crop" }]
  );

  assert.equal(
    csv,
    '"Crop"\r\n"Farmer\'s ""Golden Rice"""'
  );
});

test("protects against spreadsheet formula injection", () => {
  const csv = buildCsv(
    [{ name: "=SUM(A1:A5)" }],
    [{ key: "name", label: "Name" }]
  );

  assert.equal(
    csv,
    '"Name"\r\n"\'=SUM(A1:A5)"'
  );
});

test("handles empty records", () => {
  const csv = buildCsv(
    [],
    [{ key: "crop", label: "Crop" }]
  );

  assert.equal(csv, '"Crop"');
});

test("rejects missing columns", () => {
  assert.throws(
    () => buildCsv([], []),
    /CSV columns are required/
  );
});
