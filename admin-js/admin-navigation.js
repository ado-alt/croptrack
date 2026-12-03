export function initializeAdminViews(elements, state, refreshDashboardData) {
  const links = document.querySelectorAll("[data-admin-view]");
  const sections = {
    overview: elements.adminOverviewSection,
    crops: elements.adminCropRecordsSection,
    farmInputs: elements.adminFarmInputsSection,
    harvests: elements.adminHarvestsSection,
    reports: elements.adminReportsSection,
    accounts: elements.adminAccountsSection,
    fields: elements.adminFieldsSection,
  };
  const pageCopy = {
    accounts: {
      title: "Farmer account management",
      description: "Manage farmer access and account status.",
    },
    fields: {
      title: "Farm fields",
      description: "Review field assignments and sensor alert thresholds.",
    },
  };
  const managementTitle = document.getElementById("adminManagementTitle");
  const managementDescription = document.getElementById("adminManagementDescription");
  const fieldsAction = document.querySelector("[data-fields-action]");

  links.forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      const view = link.dataset.adminView;
      if (!sections[view]) return;

      Object.entries(sections).forEach(([name, section]) => {
        if (section) section.hidden = name !== view;
      });

      const isManagementView = view === "accounts" || view === "fields";
      if (elements.adminManagementHeader) {
        elements.adminManagementHeader.hidden = !isManagementView;
      }
      if (managementTitle && pageCopy[view]) {
        managementTitle.textContent = pageCopy[view].title;
      }
      if (managementDescription && pageCopy[view]) {
        managementDescription.textContent = pageCopy[view].description;
      }
      if (fieldsAction) {
        fieldsAction.hidden = view !== "fields";
      }
      if (elements.adminManagementStats) {
        elements.adminManagementStats.hidden =
          view !== "fields" && view !== "accounts";
      }
      if (elements.managementStatus) {
        elements.managementStatus.hidden = !isManagementView;
      }

      links.forEach((item) => {
        const active = item.dataset.adminView === view;
        item.classList.toggle("on", active);
        if (active) item.setAttribute("aria-current", "page");
        else item.removeAttribute("aria-current");
      });

      if (
        (view === "harvests" && state.harvestReports.length === 0) ||
        (view === "crops" && state.crops.length === 0)
      ) {
        void refreshDashboardData();
      }
    });
  });

  const userMenu = document.querySelector(".admin-user-menu");
  document.addEventListener("click", (event) => {
    if (userMenu?.open && !userMenu.contains(event.target)) {
      userMenu.open = false;
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && userMenu?.open) {
      userMenu.open = false;
      userMenu.querySelector("summary")?.focus();
    }
  });
}

export function initializeAdminSidebar({ appShell, sidebar, sidebarToggle }) {
  if (!appShell || !sidebar || !sidebarToggle) {
    console.error("Admin sidebar elements are missing.");
    return;
  }

  const storageKey = "croptrack-sidebar-open";
  const mobileQuery = window.matchMedia("(max-width: 860px)");
  function getSavedState() {
    try {
      return localStorage.getItem(storageKey) === "true";
    } catch (error) {
      console.warn("Could not restore Admin sidebar state:", error);
      return false;
    }
  }

  let isOpen = mobileQuery.matches
    ? false
    : getSavedState();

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
    const shouldHideSidebar = mobileQuery.matches && !open;
    sidebar.setAttribute("aria-hidden", String(shouldHideSidebar));
    sidebar.inert = shouldHideSidebar;
    if (saveState && !mobileQuery.matches) {
      try {
        localStorage.setItem(storageKey, String(open));
      } catch (error) {
        console.warn("Could not save Admin sidebar state:", error);
      }
    }
  }

  sidebarToggle.addEventListener("click", () => updateSidebar(!isOpen));
  appShell.addEventListener("click", (event) => {
    if (mobileQuery.matches && isOpen && event.target === appShell) {
      updateSidebar(false);
    }
  });
  sidebar.querySelectorAll("a[href]").forEach((link) => {
    link.addEventListener("click", () => {
      if (mobileQuery.matches) updateSidebar(false);
    });
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isOpen && mobileQuery.matches) {
      updateSidebar(false);
      sidebarToggle.focus();
    }
  });
  mobileQuery.addEventListener("change", () => {
    isOpen = mobileQuery.matches
      ? false
      : getSavedState();
    updateSidebar(isOpen, false);
  });
  updateSidebar(isOpen, false);
}
