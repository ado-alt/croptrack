
import { supabase } from "../js/supabase.js";

const PENDING_STATUS = "awaiting_admin_verification";
const CONFIRMED_STATUS = "confirmed";
const RETURNED_STATUS = "returned_for_correction";

const elements = {
  appShell: document.getElementById("appShell"),
  sidebar: document.getElementById("appSidebar"),
  sidebarToggle: document.getElementById("sidebarToggle"),

  headerUserName: document.getElementById("headerUserName"),
  harvestIntro: document.getElementById("harvestIntro"),
  harvestFeedback: document.getElementById("harvestFeedback"),
  harvestSort: document.getElementById("harvestSort"),

  pendingCount: document.getElementById("pendingCount"),
  pendingHarvests: document.getElementById("pendingHarvests"),
  recentHarvests: document.getElementById("recentHarvests"),

  logoutDialog: document.getElementById("logoutDialog"),
  openLogoutDialog: document.getElementById("openLogoutDialog"),
  cancelLogout: document.getElementById("cancelLogout"),
  confirmLogout: document.getElementById("confirmLogout"),
};

const state = {
  profile: null,
  pendingReports: [],
  recentReports: [],
  busyReportIds: new Set(),
};

// Formats dates using the Philippines locale without shifting date-only values.
function formatDate(value) {
  if (!value) return "—";

  const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T00:00:00`)
    : new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return new Intl.DateTimeFormat("en-PH", {
    timeZone: /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? "Asia/Manila"
      : "Asia/Manila",
    month: "long",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

// Displays a page-level message.
function setFeedback(message, type = "") {
  elements.harvestFeedback.textContent = message;
  elements.harvestFeedback.className =
    `harvest-feedback${type ? ` is-${type}` : ""}`;
}

// Creates an element and assigns safe text content.
function createElement(tag, className, text) {
  const element = document.createElement(tag);

  if (className) {
    element.className = className;
  }

  if (text !== undefined) {
    element.textContent = text;
  }

  return element;
}

// Loads the current Admin profile.
async function verifyAdminAccess() {
  const { data: sessionData, error: sessionError } =
    await supabase.auth.getSession();

  if (sessionError) throw sessionError;

  if (!sessionData?.session) {
    window.location.replace("./login.html");
    return false;
  }

  const { data: userData, error: userError } =
    await supabase.auth.getUser();

  if (userError) throw userError;

  const user = userData?.user;

  if (!user) {
    window.location.replace("./login.html");
    return false;
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, name, email, role")
    .eq("id", user.id)
    .single();

  if (profileError) throw profileError;

  if (!profile || profile.role !== "admin") {
    window.location.replace(
      profile?.role === "farmer"
        ? "./dashboard.html"
        : "./login.html"
    );

    return false;
  }

  state.profile = profile;

  elements.headerUserName.textContent =
    `Signed in as ${profile.name || profile.email}`;

  return true;
}

// Retrieves report-related crop, field, and farmer details.
async function enrichReports(reports) {
  if (reports.length === 0) return [];

  const cropIds = [
    ...new Set(reports.map((report) => report.crop_id)),
  ];

  const farmerIds = [
    ...new Set(reports.map((report) => report.farmer_id)),
  ];

  const [cropsResult, farmersResult] = await Promise.all([
    supabase
      .from("crops")
      .select("id, crop_type, field_id, harvest_date, status")
      .in("id", cropIds),

    supabase
      .from("profiles")
      .select("id, name, email")
      .in("id", farmerIds),
  ]);

  if (cropsResult.error) throw cropsResult.error;
  if (farmersResult.error) throw farmersResult.error;

  const crops = cropsResult.data ?? [];
  const farmers = farmersResult.data ?? [];

  const fieldIds = [
    ...new Set(crops.map((crop) => crop.field_id).filter(Boolean)),
  ];

  let fields = [];

  if (fieldIds.length > 0) {
    const fieldsResult = await supabase
      .from("fields")
      .select("id, name")
      .in("id", fieldIds);

    if (fieldsResult.error) throw fieldsResult.error;

    fields = fieldsResult.data ?? [];
  }

  const cropMap = new Map(crops.map((crop) => [crop.id, crop]));
  const farmerMap = new Map(farmers.map((farmer) => [farmer.id, farmer]));
  const fieldMap = new Map(fields.map((field) => [field.id, field]));

  return reports.map((report) => {
    const crop = cropMap.get(report.crop_id);
    const farmer = farmerMap.get(report.farmer_id);
    const field = crop ? fieldMap.get(crop.field_id) : null;

    return {
      ...report,
      cropName: crop?.crop_type || "Unknown crop",
      plannedHarvestDate: crop?.harvest_date || null,
      cropStatus: crop?.status || null,
      farmerName: farmer?.name || farmer?.email || "Unknown farmer",
      fieldName: field?.name || "Unknown field",
    };
  });
}

// Retrieves pending reports and recently reviewed reports.
async function loadHarvestReports() {
  const [pendingResult, recentResult] = await Promise.all([
    supabase
      .from("crop_harvest_reports")
      .select(
        "id, crop_id, farmer_id, actual_harvest_date, notes, status, correction_reason, submitted_at"
      )
      .eq("status", PENDING_STATUS)
      .order("submitted_at", { ascending: true }),

    supabase
      .from("crop_harvest_reports")
      .select(
        "id, crop_id, farmer_id, actual_harvest_date, notes, status, correction_reason, submitted_at, reviewed_at"
      )
      .in("status", [CONFIRMED_STATUS, RETURNED_STATUS])
      .order("reviewed_at", { ascending: false })
      .limit(10),
  ]);

  if (pendingResult.error) throw pendingResult.error;
  if (recentResult.error) throw recentResult.error;

  const [pending, recent] = await Promise.all([
    enrichReports(pendingResult.data ?? []),
    enrichReports(recentResult.data ?? []),
  ]);

  state.pendingReports = pending;
  state.recentReports = recent;

  renderPendingReports();
  renderRecentReports();
}

// Sorts the pending report list.
function getSortedPendingReports() {
  const reports = [...state.pendingReports];
  const sort = elements.harvestSort.value;

  if (sort === "farmer") {
    reports.sort((a, b) =>
      a.farmerName.localeCompare(b.farmerName)
    );
  }

  if (sort === "crop") {
    reports.sort((a, b) =>
      a.cropName.localeCompare(b.cropName)
    );
  }

  if (sort === "submitted") {
    reports.sort((a, b) =>
      new Date(b.submitted_at).getTime() -
      new Date(a.submitted_at).getTime()
    );
  }

  return reports;
}

// Builds the report details section.
function buildReportDetails(report) {
  const details = createElement("div", "harvest-details");

  const submitted = createElement("span");
  submitted.append(
    createElement("strong", "", "Submitted "),
    document.createTextNode(formatDate(report.submitted_at))
  );

  const actual = createElement("span");
  actual.append(
    createElement("strong", "", "Actual harvest "),
    document.createTextNode(formatDate(report.actual_harvest_date))
  );

  const planned = createElement("span");
  planned.append(
    createElement("strong", "", "Planned "),
    document.createTextNode(formatDate(report.plannedHarvestDate))
  );

  details.append(submitted, actual, planned);

  return details;
}

// Builds a pending harvest report card.
function buildPendingCard(report) {
  const card = createElement("article", "harvest-card");
  const header = createElement("div", "harvest-card-header");

  const title = createElement("h3", "harvest-crop-title");
  title.append(
    document.createTextNode(`${report.cropName} · `),
    createElement("span", "", `${report.farmerName}’s field`)
  );

  const badge = createElement(
    "span",
    "harvest-status",
    "Awaiting Admin Verification"
  );

  header.append(title, badge);

  const details = buildReportDetails(report);

  const notes = createElement("p", "harvest-notes");
  notes.append(
    createElement("strong", "", "Farmer notes: "),
    document.createTextNode(report.notes?.trim() || "None")
  );

  const form = createElement("form", "harvest-review-form");
  form.dataset.reportId = String(report.id);

  const reasonField = createElement("div", "harvest-form-field");
  const reasonId = `correction-reason-${report.id}`;

  const reasonLabel = createElement("label", "", "Reason for correction");
  reasonLabel.htmlFor = reasonId;

  const reasonInput = createElement("textarea");
  reasonInput.id = reasonId;
  reasonInput.name = "correction_reason";
  reasonInput.placeholder =
    "Explain what the farmer needs to correct...";
  reasonInput.maxLength = 2000;

  reasonField.append(reasonLabel, reasonInput);

  const actions = createElement("div", "harvest-actions");

  const confirmButton = createElement(
    "button",
    "harvest-button harvest-button-confirm",
    "Confirm Harvest"
  );

  confirmButton.type = "button";
  confirmButton.dataset.action = "confirm";

  const returnButton = createElement(
    "button",
    "harvest-button harvest-button-return",
    "Return for Correction"
  );

  returnButton.type = "button";
  returnButton.dataset.action = "return";

  actions.append(confirmButton, returnButton);

  form.append(reasonField, actions);

  form.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");

    if (!button) return;

    if (button.dataset.action === "confirm") {
      void reviewHarvest(report, CONFIRMED_STATUS, "");
    }

    if (button.dataset.action === "return") {
      const reason = reasonInput.value.trim();

      if (!reason) {
        reasonInput.setCustomValidity(
          "Please provide a reason for correction."
        );

        reasonInput.reportValidity();
        reasonInput.setCustomValidity("");
        reasonInput.focus();
        return;
      }

      void reviewHarvest(report, RETURNED_STATUS, reason);
    }
  });

  card.append(header, details, notes, form);

  return card;
}

// Renders pending reports.
function renderPendingReports() {
  elements.pendingHarvests.replaceChildren();

  const reports = getSortedPendingReports();

  elements.pendingCount.textContent = String(reports.length);

  elements.harvestIntro.textContent =
    `${reports.length} ${
      reports.length === 1 ? "report is" : "reports are"
    } waiting for review. Confirm the harvest, or return it to the farmer with a reason.`;

  if (reports.length === 0) {
    const empty = createElement("div", "harvest-empty");

    empty.append(
      createElement("strong", "", "All caught up!"),
      document.createTextNode(
        "There are no harvest reports waiting for review."
      )
    );

    elements.pendingHarvests.appendChild(empty);
    return;
  }

  reports.forEach((report) => {
    elements.pendingHarvests.appendChild(buildPendingCard(report));
  });

  updateBusyButtons();
}

// Renders recently reviewed reports.
function renderRecentReports() {
  elements.recentHarvests.replaceChildren();

  if (state.recentReports.length === 0) {
    const empty = createElement("div", "harvest-empty");

    empty.append(
      createElement("strong", "", "No reviewed reports yet"),
      document.createTextNode(
        "Confirmed and returned reports will appear here."
      )
    );

    elements.recentHarvests.appendChild(empty);
    return;
  }

  state.recentReports.forEach((report) => {
    const item = createElement("div", "harvest-recent-item");

    const title = createElement("div", "harvest-recent-title");

    title.append(
      createElement("strong", "", report.cropName),
      document.createTextNode(` · ${report.farmerName}`)
    );

    const date = createElement(
      "span",
      "harvest-recent-date",
      `Reviewed ${formatDate(report.reviewed_at)}`
    );

    title.appendChild(date);

    const confirmed = report.status === CONFIRMED_STATUS;

    const status = createElement(
      "span",
      `harvest-recent-status ${
        confirmed ? "is-confirmed" : "is-returned"
      }`,
      confirmed ? "Completed" : "Returned for Correction"
    );

    item.append(title, status);
    elements.recentHarvests.appendChild(item);
  });
}

// Prevents duplicate actions while a report is being reviewed.
function updateBusyButtons() {
  elements.pendingHarvests
    .querySelectorAll("form[data-report-id]")
    .forEach((form) => {
      const reportId = Number(form.dataset.reportId);
      const busy = state.busyReportIds.has(reportId);

      form.querySelectorAll("button").forEach((button) => {
        button.disabled = busy;
      });

      if (busy) {
        const button = form.querySelector(
          'button[data-action="confirm"]'
        );

        if (button) {
          button.textContent = "Saving...";
        }
      }
    });
}

// Applies the selected Admin review action.
async function reviewHarvest(report, nextStatus, reason) {
  if (state.busyReportIds.has(report.id)) return;

  if (
    nextStatus !== CONFIRMED_STATUS &&
    nextStatus !== RETURNED_STATUS
  ) {
    return;
  }

  state.busyReportIds.add(report.id);
  updateBusyButtons();

  setFeedback("Saving harvest review...");

  try {
    const { data: updatedReport, error: reportError } = await supabase
      .from("crop_harvest_reports")
      .update({
        status: nextStatus,
        correction_reason: nextStatus === RETURNED_STATUS ? reason : null,
        reviewed_at: new Date().toISOString(),
        reviewed_by: state.profile.id,
      })
      .eq("id", report.id)
      .eq("status", PENDING_STATUS)
      .select("id")
      .maybeSingle();

    if (reportError) throw reportError;

    if (!updatedReport) {
      throw new Error(
        "This report is no longer awaiting review. Refresh the page to see its latest status."
      );
    }

    if (nextStatus === CONFIRMED_STATUS) {
      const { data: updatedCrop, error: cropError } = await supabase
        .from("crops")
        .update({ status: "completed" })
        .eq("id", report.crop_id)
        .select("id")
        .maybeSingle();

      if (cropError || !updatedCrop) {
        console.error(
          "The report was confirmed, but the crop status update failed:",
          cropError
        );

        setFeedback(
          "The report was confirmed, but the crop could not be marked completed. Please check the crop update permissions and status value.",
          "error"
        );

        await loadHarvestReports();
        return;
      }
    }

    setFeedback(
      nextStatus === CONFIRMED_STATUS
        ? "Harvest confirmed. The crop has been marked as completed."
        : "Report returned to the farmer for correction.",
      "success"
    );

    await loadHarvestReports();

  } catch (error) {
    console.error("Harvest review failed:", error);

    setFeedback(
      error.message || "Unable to save the harvest review.",
      "error"
    );

  } finally {
    state.busyReportIds.delete(report.id);
    updateBusyButtons();
  }
}

// Initializes the sidebar controls.
function initializeSidebar() {
  const { appShell, sidebar, sidebarToggle } = elements;

  if (!appShell || !sidebar || !sidebarToggle) return;

  const mobileQuery = window.matchMedia("(max-width: 860px)");
  const storageKey = "croptrack-sidebar-open";

  let isOpen = localStorage.getItem(storageKey) === "true";

  function updateSidebar(open, saveState = true) {
    if (
      !open &&
      (document.activeElement === sidebar ||
        sidebar.contains(document.activeElement))
    ) {
      sidebarToggle.focus();
    }

    isOpen = open;

    appShell.classList.toggle("sidebar-open", open);
    sidebarToggle.setAttribute("aria-expanded", String(open));
    sidebarToggle.setAttribute(
      "aria-label",
      open ? "Close navigation menu" : "Open navigation menu"
    );

    sidebar.setAttribute("aria-hidden", String(!open));
    sidebar.inert = !open;

    if (saveState) {
      localStorage.setItem(storageKey, String(open));
    }
  }

  sidebarToggle.addEventListener("click", () => {
    updateSidebar(!isOpen);
  });

  sidebar.querySelectorAll("a[href]").forEach((link) => {
    link.addEventListener("click", () => {
      if (mobileQuery.matches) {
        updateSidebar(false);
      }
    });
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isOpen && mobileQuery.matches) {
      updateSidebar(false);
      sidebarToggle.focus();
    }
  });

  mobileQuery.addEventListener("change", () => {
    updateSidebar(isOpen, false);
  });

  updateSidebar(isOpen, false);
}

// Connects sorting and logout controls.
function initializeControls() {
  elements.harvestSort.addEventListener("change", renderPendingReports);

  elements.openLogoutDialog?.addEventListener("click", () => {
    elements.logoutDialog?.showModal();
  });

  elements.cancelLogout?.addEventListener("click", () => {
    elements.logoutDialog?.close();
  });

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

      setFeedback("Unable to log out. Please try again.", "error");

      button.disabled = false;
      button.textContent = "Yes, log out";
    }
  });
}

// Initializes the Verify Harvests page.
async function initializeHarvestPage() {
  initializeSidebar();
  initializeControls();

  try {
    const hasAccess = await verifyAdminAccess();

    if (!hasAccess) return;

    await loadHarvestReports();

  } catch (error) {
    console.error("Verify Harvests initialization failed:", error);

    setFeedback(
      error.message || "Unable to load harvest reports.",
      "error"
    );

    elements.pendingHarvests.replaceChildren(
      createElement(
        "div",
        "harvest-empty",
        "Unable to load harvest reports. Check your connection and permissions."
      )
    );
  }
}

// Redirects to login when the Admin session ends.
supabase.auth.onAuthStateChange((event) => {
  if (event === "SIGNED_OUT") {
    window.location.replace("./login.html");
  }
});

void initializeHarvestPage();
