// Switches dashboard sections while keeping the sidebar and toolbar visible.
(() => {
    const app = document.getElementById('dashboardApp');
    const sidebar = document.getElementById('dashboardSidebar');
    const main = app?.querySelector('main');

    if (!app || !sidebar || !main) return;

    const toolbar = main.querySelector('#overview');
    const footer = main.querySelector('.ft');
    const alerts = main.querySelector('#alerts');
    const reports = main.querySelector('#reports');

    const navLinks = [
        ...sidebar.querySelectorAll('a[href^="#"]')
    ];

    const mainPanels = [...main.children].filter(
        (panel) => panel !== toolbar && panel !== footer
    );

    // Finds the direct child of main containing a dashboard section.
    function getMainPanel(element) {
        if (!element) return null;

        let panel = element;

        while (
            panel.parentElement &&
            panel.parentElement !== main
        ) {
            panel = panel.parentElement;
        }

        return panel.parentElement === main
            ? panel
            : null;
    }

    // Groups related dashboard sections under their sidebar features.
    const pages = {
        overview: [
            main.querySelector('.hero'),
            main.querySelector('.stats')
        ],

        fields: [
            getMainPanel(main.querySelector('#fields')),
            getMainPanel(main.querySelector('#harvestReports'))
        ],

        trend: [
            getMainPanel(main.querySelector('#trend')),
            getMainPanel(main.querySelector('#fieldConditionsSummary'))
        ],

        crops: [
            getMainPanel(main.querySelector('#crops'))
        ],

        inputs: [
            getMainPanel(main.querySelector('#inputs'))
        ],

        alerts: [
            getMainPanel(alerts)
        ],

        reports: [
            getMainPanel(reports)
        ]
    };

    // Removes missing sections and prevents duplicate panel entries.
    Object.keys(pages).forEach((page) => {
        pages[page] = [
            ...new Set(pages[page].filter(Boolean))
        ];
    });

    const alertsReportsPanel = getMainPanel(alerts);

    const pageTitles = {
        overview: 'Overview',
        fields: 'Crop fields',
        trend: 'Sensor monitoring',
        crops: 'Production',
        inputs: 'Farm inputs',
        alerts: 'Notifications',
        reports: 'Reports & exports'
    };

    const reduceMotion = window.matchMedia(
        '(prefers-reduced-motion: reduce)'
    );

    let currentPage = null;

    // Checks whether a dashboard feature can be opened.
    function canOpenPage(page) {
        if (
            !Object.prototype.hasOwnProperty.call(
                pages,
                page
            )
        ) {
            return false;
        }

        if (!pages[page].length) {
            return false;
        }

        if (
            page === 'reports' &&
            (!reports || reports.hidden)
        ) {
            return false;
        }

        return true;
    }

    // Updates the active sidebar link.
    function setActiveLink(page) {
        navLinks.forEach((link) => {
            const active =
                link.getAttribute('href') === `#${page}`;

            link.classList.toggle('on', active);

            if (active) {
                link.setAttribute('aria-current', 'page');
            } else {
                link.removeAttribute('aria-current');
            }
        });
    }

    // Animates the visible dashboard panels.
    function animatePanels(panels) {
        if (reduceMotion.matches) return;

        panels.forEach((panel) => {
            panel.classList.remove(
                'sidebar-section-enter'
            );

            void panel.offsetWidth;

            panel.classList.add(
                'sidebar-section-enter'
            );

            panel.addEventListener(
                'animationend',
                () => {
                    panel.classList.remove(
                        'sidebar-section-enter'
                    );
                },
                { once: true }
            );
        });
    }

    // Displays the selected dashboard feature.
    function showPage(
        page,
        {
            animate = false,
            pushHistory = false
        } = {}
    ) {
        if (!canOpenPage(page)) {
            return false;
        }

        const pageChanged = currentPage !== page;

        const visiblePanels = new Set(pages[page]);

        mainPanels.forEach((panel) => {
            const belongsToPage = visiblePanels.has(panel);

            const roleAllowsVisibility =
                panel.dataset.roleVisible !== 'false';

            const visible =
                belongsToPage && roleAllowsVisibility;

            panel.hidden = !visible;
            panel.inert = !visible;

            panel.setAttribute(
                'aria-hidden',
                String(!visible)
            );
        });

        // Handles Notifications and Reports inside their shared layout.
        if (alerts && reports) {
            const showAlerts = page === 'alerts';
            const showReports = page === 'reports';

            const singleCard =
                showAlerts || showReports;

            alerts.classList.toggle(
                'page-card-hidden',
                !showAlerts
            );

            reports.classList.toggle(
                'page-card-hidden',
                !showReports
            );

            alerts.inert = !showAlerts;
            reports.inert = !showReports;

            alerts.setAttribute(
                'aria-hidden',
                String(!showAlerts)
            );

            reports.setAttribute(
                'aria-hidden',
                String(!showReports)
            );

            alertsReportsPanel?.classList.toggle(
                'page-single-card',
                singleCard
            );
        }

        setActiveLink(page);

        currentPage = page;

        document.title = `${pageTitles[page]} | CropTrack`;

        // Updates browser history when a sidebar link is selected.
        if (pushHistory) {
            const url =
                `${location.pathname}${location.search}#${page}`;

            history.pushState(
                { page },
                '',
                url
            );
        }

        if (animate && pageChanged) {
            animatePanels([...visiblePanels]);
        }

        return true;
    }

    // Reads the selected page from the URL.
    function readPageFromHash() {
        try {
            return decodeURIComponent(
                location.hash.slice(1)
            );
        } catch {
            return '';
        }
    }

    // Reads the destination from a sidebar link.
    function readPageFromLink(link) {
        const href = link.getAttribute('href') || '';

        try {
            return decodeURIComponent(
                href.slice(1)
            );
        } catch {
            return '';
        }
    }

    // Handles sidebar navigation.
    app.addEventListener('click', (event) => {
        const target = event.target;

        const link =
            target && typeof target.closest === 'function'
                ? target.closest('a[href^="#"]')
                : null;

        if (!link || !app.contains(link)) {
            return;
        }

        if (link.closest('[hidden], .page-card-hidden')) {
            return;
        }

        const page = readPageFromLink(link);

        if (!canOpenPage(page)) {
            return;
        }

        event.preventDefault();

        if (page === currentPage) {
            return;
        }

        showPage(page, {
            animate: true,
            pushHistory: true
        });
    });

    // Synchronizes the selected page with the URL.
    function syncFromUrl() {
        const page = readPageFromHash();

        if (canOpenPage(page)) {
            showPage(page, {
                animate: true
            });

            return;
        }

        showPage('overview');

        if (location.hash) {
            history.replaceState(
                { page: 'overview' },
                '',
                `${location.pathname}${location.search}#overview`
            );
        }
    }

    // Reapplies the current page after Farmer/Admin role verification.
    window.addEventListener(
        'croptrack:harvest-role-ready',
        () => {
            const page =
                readPageFromHash() ||
                currentPage ||
                'overview';

            if (canOpenPage(page)) {
                showPage(page);
            } else {
                showPage('overview');
            }
        }
    );

    window.addEventListener(
        'popstate',
        syncFromUrl
    );

    window.addEventListener(
        'hashchange',
        syncFromUrl
    );

    // Opens the correct dashboard feature when the page starts.
    syncFromUrl();
})();