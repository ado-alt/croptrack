
(() => {
  const app =
    document.getElementById("dashboardApp") ||
    document.getElementById("appShell");

  if (!app) return;

  const sidebar =
    app.querySelector("#dashboardSidebar") ||
    app.querySelector("#appSidebar") ||
    app.querySelector(".side");

  const toggle = app.querySelector("#sidebarToggle");

  if (!sidebar || !toggle) return;

  const STORAGE_KEY = "croptrack-sidebar-open";

  let isOpen = false;

  try {
    isOpen = localStorage.getItem(STORAGE_KEY) === "true";
  } catch (error) {
    console.warn("Could not restore sidebar state:", error);
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, String(isOpen));
    } catch (error) {
      console.warn("Could not save sidebar state:", error);
    }
  }

  function updateSidebar() {
    app.classList.toggle("sidebar-open", isOpen);

    if (isOpen) {
      sidebar.removeAttribute("inert");
    } else {
      sidebar.setAttribute("inert", "");
    }

    toggle.setAttribute("aria-expanded", String(isOpen));
    toggle.setAttribute("aria-controls", sidebar.id);
    toggle.setAttribute(
      "aria-label",
      isOpen ? "Close sidebar" : "Open sidebar"
    );
  }

  function setSidebarState(open, restoreFocus = false) {
    if (
      !open &&
      (document.activeElement === sidebar ||
        sidebar.contains(document.activeElement))
    ) {
      toggle.focus();
    }

    isOpen = open;

    updateSidebar();
    saveState();

    if (!isOpen && restoreFocus) {
      toggle.focus();
    }
  }

  function fadeSidebarOnRefresh() {
    if (!isOpen) return;

    sidebar.classList.remove("sidebar-refresh-fade");

    void sidebar.offsetWidth;

    sidebar.classList.add("sidebar-refresh-fade");

    sidebar.addEventListener("animationend", (event) => {
      if (event.animationName === "croptrack-sidebar-fade-in") {
        sidebar.classList.remove("sidebar-refresh-fade");
      }
    });
  }

  // Restore the saved state.
  updateSidebar();

  // Wait until the dashboard becomes visible.
  if (!app.hidden) {
    requestAnimationFrame(fadeSidebarOnRefresh);
  } else {
    const observer = new MutationObserver(() => {
      if (!app.hidden) {
        requestAnimationFrame(fadeSidebarOnRefresh);
        observer.disconnect();
      }
    });

    observer.observe(app, {
      attributes: true,
      attributeFilter: ["hidden"]
    });
  }

  // Hamburger button.
  toggle.addEventListener("click", () => {
    setSidebarState(!isOpen);
  });

  // NEW: Automatically collapse the sidebar after
  // selecting a navigation link on mobile.
  sidebar.addEventListener("click", (event) => {
    const link = event.target.closest("a[href]");

    if (!link || !sidebar.contains(link)) return;

    const isMobile = window.matchMedia("(max-width: 860px)").matches;

    if (isMobile) {
      setSidebarState(false);
    }
  });

  // Escape closes the sidebar.
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isOpen) {
      setSidebarState(false, true);
    }
  });
})();
