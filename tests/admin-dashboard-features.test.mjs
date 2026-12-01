import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  buildCropRecords,
  filterCropRecords,
  sortCropRecords,
} from "../mjs/admin-crop-records.mjs";
import {
  joinFarmInputRecords,
  sortFarmInputRecords,
} from "../mjs/admin-farm-inputs.mjs";
import {
  CONFIRMED_HARVEST_STATUS,
  RETURNED_HARVEST_STATUS,
  filterReviewedHarvestReports,
  validateHarvestReview,
} from "../mjs/admin-harvest-verification.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(resolve(root, path), "utf8");

test("Crop Records joins farmer data and uses the latest harvest report", () => {
  const records = buildCropRecords(
    [
      { id: 1, field_id: 3, crop_type: "Rice", status: "active" },
      { id: 2, field_id: 4, crop_type: "Corn", status: "completed" },
    ],
    [
      { id: 3, name: "North Field", user_id: "farmer-a" },
      { id: 4, name: "South Field", user_id: "farmer-b" },
    ],
    [
      { id: "farmer-a", name: "Ava" },
      { id: "farmer-b", email: "farmer@example.test" },
    ],
    [
      {
        crop_id: 1,
        status: "confirmed",
        submitted_at: "2026-03-02T00:00:00Z",
      },
      {
        crop_id: 1,
        status: "awaiting_admin_verification",
        submitted_at: "2026-03-01T00:00:00Z",
      },
    ]
  );

  assert.deepEqual(
    records.map(({ fieldFarmer, status }) => [fieldFarmer, status]),
    [
      ["North Field — Ava", "Completed"],
      ["South Field — farmer@example.test", "Completed"],
    ]
  );
});

test("Crop Records filters across crop, farmer, and field and sorts empty values last", () => {
  const records = [
    { crop: "Rice", farmer: "Ava", fieldName: "North", fieldFarmer: "North — Ava", status: "Growing", harvestDate: null },
    { crop: "Corn", farmer: "Ben", fieldName: "South", fieldFarmer: "South — Ben", status: "Completed", harvestDate: "2026-04-01" },
  ];

  assert.deepEqual(
    filterCropRecords(records, { query: "SOUTH", status: "Completed" }),
    [records[1]]
  );
  assert.deepEqual(
    sortCropRecords(records, { key: "harvestDate", direction: "desc" }),
    [records[1], records[0]]
  );
});

test("Farm Inputs resolves field ownership and sorts consistently", () => {
  const records = joinFarmInputRecords(
    [
      { id: 2, field_id: "8", input_date: "2026-02-01" },
      { id: 1, field_id: 8, input_date: "2026-02-01" },
      { id: 3, field_id: 99, input_date: "2026-01-01" },
    ],
    [{ id: 8, name: "West Field", user_id: "farmer-a" }],
    [{ id: "farmer-a", name: "Ava" }]
  );

  assert.equal(records[0].fieldFarmer, "West Field — Ava");
  assert.equal(records[2].fieldFarmer, "Unknown field — Unassigned");
  assert.deepEqual(
    sortFarmInputRecords(records, "asc").map((record) => record.id),
    [3, 1, 2]
  );
  assert.deepEqual(
    sortFarmInputRecords(records, "desc").map((record) => record.id),
    [2, 1, 3]
  );
});

test("Harvest Verification requires correction reasons and filters reviewed reports", () => {
  assert.deepEqual(
    validateHarvestReview(RETURNED_HARVEST_STATUS, " Please update the weight. "),
    {
      action: RETURNED_HARVEST_STATUS,
      correctionReason: "Please update the weight.",
    }
  );
  assert.deepEqual(
    validateHarvestReview(CONFIRMED_HARVEST_STATUS, "ignored"),
    { action: CONFIRMED_HARVEST_STATUS, correctionReason: null }
  );
  assert.throws(
    () => validateHarvestReview(RETURNED_HARVEST_STATUS, "  "),
    /correction reason is required/
  );
  assert.throws(
    () => validateHarvestReview("delete", ""),
    /Invalid review action/
  );

  const reports = [
    { id: "pending", status: "awaiting_admin_verification", submitted_at: "2026-03-03" },
    { id: "confirmed", status: CONFIRMED_HARVEST_STATUS, reviewed_at: "2026-03-01" },
    { id: "returned", status: RETURNED_HARVEST_STATUS, reviewed_at: "2026-03-02" },
  ];

  assert.deepEqual(
    filterReviewedHarvestReports(reports).map((report) => report.id),
    ["returned", "confirmed"]
  );
  assert.deepEqual(
    filterReviewedHarvestReports(reports, RETURNED_HARVEST_STATUS).map((report) => report.id),
    ["returned"]
  );
});

test("Admin features use their own modules and one dashboard data boundary", () => {
  const dashboard = read("admin-js/admin-dashboard.js");
  const html = read("public/admin-dashboard.html");
  const farmInputs = read("admin-js/farm-inputs.js");
  const auth = read("admin-js/admin-auth.js");
  const navigation = read("admin-js/admin-navigation.js");

  assert.match(dashboard, /from "\.\/admin-auth\.js"/);
  assert.match(dashboard, /from "\.\/admin-navigation\.js"/);
  assert.match(dashboard, /from "\.\/admin-crop-records\.js"/);
  assert.match(dashboard, /from "\.\/admin-harvest-verification\.js"/);
  assert.match(dashboard, /from "\.\/admin-data\.js"/);
  assert.doesNotMatch(dashboard, /\.from\(["'](?:farm_inputs|sensor_readings|profiles|crops|fields|crop_harvest_reports)["']\)/);
  assert.doesNotMatch(dashboard, /function renderFarmInputs/);
  assert.doesNotMatch(dashboard, /function createPendingHarvestCard/);
  assert.match(read("admin-js/admin-harvest-verification.js"), /saveAdminHarvestReview/);
  assert.match(html, /src="\.\.\/admin-js\/farm-inputs\.js/);
  assert.match(farmInputs, /loadAdminFarmInputRecords/);
  assert.match(auth, /profile\.role !== "admin"/);
  assert.match(auth, /profile\.role === "farmer"/);
  assert.match(auth, /activeOnly && profile\.is_active === false/);
  assert.match(navigation, /data-admin-view/);
  assert.match(navigation, /aria-current/);
  assert.match(navigation, /croptrack-sidebar-open/);
});

test("Admin visual shell keeps views, exports, and field creation wired", () => {
  const html = read("public/admin-dashboard.html");
  const dashboard = read("admin-js/admin-dashboard.js");
  const management = read("admin-js/admin.js");

  for (const view of [
    "overview",
    "crops",
    "harvests",
    "farmInputs",
    "reports",
    "accounts",
    "fields",
  ]) {
    assert.match(html, new RegExp(`data-admin-view="${view}"`));
    assert.match(html, new RegExp(`data-admin-section="${view}"`));
  }

  assert.match(html, /id="fieldDrawer"[\s\S]*?id="createFieldForm"/);
  assert.match(html, /id="openFieldDrawer"/);
  assert.match(management, /elements\.fieldDrawer\?\.showModal\(\)/);
  assert.match(management, /setTimeout\(closeAssignmentModal, 6000\)/);
  assert.match(html, /id="pendingHarvestNavCount"/);
  assert.match(html, /id="refreshDashboardButton"/);
  assert.match(dashboard, /createMoistureCell/);
  assert.match(dashboard, /loadLatestAdminFieldReading/);
  assert.match(html, /data-admin-report="crops"[\s\S]*?data-report-format="csv"/);
  assert.match(html, /data-admin-report="readings"[\s\S]*?data-report-format="xlsx"/);
});
