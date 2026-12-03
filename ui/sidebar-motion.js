(() => {
  const app =
    document.getElementById('dashboardApp') ||
    document.getElementById('appShell');

  if (!app) return;

  const sidebar =
    app.querySelector('#dashboardSidebar') ||
    app.querySelector('#appSidebar') ||
    app.querySelector('.side');

  const toggle = app.querySelector('#sidebarToggle');

  if (!sidebar || !toggle) {
    console.warn('CropTrack sidebar elements not found.');
    return;
  }

  /* Add accessible names and hover labels to navigation icons. */
  function initializeSidebarLabels() {
    const items = sidebar.querySelectorAll(':scope > a, :scope > button');

    items.forEach((item) => {
      const label = item.querySelector('.side-label, .wk, span');

      if (!label) return;

      const name = label.textContent.trim();

      if (!name) return;

      item.setAttribute('aria-label', name);
    });
  }

  initializeSidebarLabels();

  /* =========================================
     DESKTOP COLLAPSED SIDEBAR LABELS
  ========================================= */

  const sidebarTooltip = document.createElement('div');

  sidebarTooltip.className = 'croptrack-nav-tooltip';
  sidebarTooltip.setAttribute('role', 'tooltip');

  document.body.appendChild(sidebarTooltip);

  let activeTooltipItem = null;

  function hideSidebarTooltip() {
    sidebarTooltip.classList.remove('visible');
    activeTooltipItem = null;
  }

  function showSidebarTooltip(item) {
    const isDesktop = window.matchMedia(
      '(min-width: 861px)'
    ).matches;

    if (!isDesktop || app.classList.contains('sidebar-open')) {
      hideSidebarTooltip();
      return;
    }

    if (item.hidden) return;

    const label = item.querySelector('.side-label');

    if (!label) return;

    const name = label.textContent.trim();

    if (!name) return;

    const rect = item.getBoundingClientRect();

    activeTooltipItem = item;
    sidebarTooltip.textContent = name;

    sidebarTooltip.style.left = `${rect.right + 12}px`;
    sidebarTooltip.style.top =
      `${rect.top + rect.height / 2}px`;

    sidebarTooltip.classList.add('visible');
  }

  sidebar.querySelectorAll(':scope > a, :scope > button')
    .forEach((item) => {
      item.removeAttribute('title');

      item.addEventListener('mouseenter', () => {
        showSidebarTooltip(item);
      });

      item.addEventListener('mouseleave', hideSidebarTooltip);

      item.addEventListener('focus', () => {
        showSidebarTooltip(item);
      });

      item.addEventListener('blur', hideSidebarTooltip);
    });

  window.addEventListener('resize', hideSidebarTooltip);

  sidebar.addEventListener('scroll', hideSidebarTooltip);

  const STORAGE_KEY = 'croptrack-sidebar-open';
  const mobileQuery = window.matchMedia('(max-width: 860px)');

  let isMobile = mobileQuery.matches;
  let isOpen = isMobile ? false : getSavedState();

  function getSavedState() {
    try {
      return localStorage.getItem(STORAGE_KEY) === 'true';
    } catch (error) {
      console.warn('Could not restore sidebar state:', error);
      return false;
    }
  }

  function saveState() {
    if (isMobile) return;

    try {
      localStorage.setItem(STORAGE_KEY, String(isOpen));
    } catch (error) {
      console.warn('Could not save sidebar state:', error);
    }
  }

  // Create mobile backdrop.
  const backdrop = document.createElement('button');

  backdrop.type = 'button';
  backdrop.className = 'croptrack-sidebar-backdrop';
  backdrop.setAttribute('aria-label', 'Close navigation menu');
  backdrop.setAttribute('aria-hidden', 'true');
  backdrop.hidden = true;

  document.body.appendChild(backdrop);

  function updateSidebar() {
    app.classList.toggle('sidebar-open', isOpen);

    if (isOpen || isMobile) {
      hideSidebarTooltip();
    }

    sidebar.removeAttribute("inert");

    toggle.setAttribute('aria-expanded', String(isOpen));
    toggle.setAttribute('aria-controls', sidebar.id);
    toggle.setAttribute(
      'aria-label',
      isOpen ? 'Close sidebar' : 'Open sidebar'
    );

    toggle.setAttribute('title', isOpen ? 'Close sidebar' : 'Open sidebar');

    const showBackdrop = isMobile && isOpen;

    backdrop.hidden = !showBackdrop;
    backdrop.setAttribute('aria-hidden', String(!showBackdrop));

    document.body.classList.toggle(
      'croptrack-drawer-active',
      showBackdrop
    );
  }

  function setSidebarState(open, restoreFocus = false) {
    if (
      !open &&
      (sidebar.contains(document.activeElement) ||
        document.activeElement === sidebar)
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
    if (!isOpen || isMobile) return;

    sidebar.classList.remove('sidebar-refresh-fade');

    void sidebar.offsetWidth;

    sidebar.classList.add('sidebar-refresh-fade');

    sidebar.addEventListener('animationend', (event) => {
      if (event.animationName === 'croptrack-sidebar-fade-in') {
        sidebar.classList.remove('sidebar-refresh-fade');
      }
    }, { once: true });
  }

  // Initialize sidebar state.
  updateSidebar();

  // Restore desktop animation after authentication.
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
      attributeFilter: ['hidden']
    });
  }

  // Toggle sidebar.
  toggle.addEventListener('click', () => {
    setSidebarState(!isOpen);
  });

  // Close when clicking outside.
  backdrop.addEventListener('click', () => {
    setSidebarState(false, true);
  });

  // Close after selecting a navigation link.
  sidebar.addEventListener('click', (event) => {
    const target = event.target;

    if (!(target instanceof Element)) return;

    const link = target.closest('a[href]');

    if (!link || !sidebar.contains(link)) return;

    if (isMobile) {
      setSidebarState(false, true);
    }
  });

  // Close using Escape.
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && isOpen && isMobile) {
      setSidebarState(false, true);
    }
  });

  // Handle desktop and mobile transitions.
  mobileQuery.addEventListener('change', (event) => {
    isMobile = event.matches;

    isOpen = isMobile ? false : getSavedState();

    updateSidebar();
  });
})();
