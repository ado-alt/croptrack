
import { supabase } from './supabase.js';
import { setDashboardContext } from './dashboard-context.js';

// The login page is the destination for missing sessions or invalid roles.
const LOGIN_PAGE = 'login.html';
const ADMIN_PAGE = 'admin-dashboard.html';

// Cache the authentication-related HTML elements so the module can update them.
const elements = {
    loading: document.getElementById('authLoading'),
    error: document.getElementById('authError'),
    errorMessage: document.getElementById('authErrorMessage'),
    retry: document.getElementById('retryAuth'),
    app: document.getElementById('dashboardApp'),
    logoutDialog: document.getElementById('logoutDialog'),
    openLogoutButtons: document.querySelectorAll('.logout-trigger'),
    cancelLogout: document.getElementById('cancelLogout'),
    confirmLogout: document.getElementById('confirmLogout'),
};

// Switches the page into an error state without exposing protected data.
function showAuthError(message) {
    if (elements.loading) elements.loading.hidden = true;

    if (elements.app) {
        elements.app.classList.remove('is-ready');
        elements.app.hidden = true;
    }

    if (elements.errorMessage) {
        elements.errorMessage.textContent = message;
    }

    if (elements.error) elements.error.hidden = false;
}

// Produces a YYYY-MM-DD date using the Philippines timezone.
function getManilaToday() {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Manila',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(new Date());

    const values = Object.fromEntries(
        parts.map(part => [part.type, part.value])
    );

    return `${values.year}-${values.month}-${values.day}`;
}

// Converts calendar dates to UTC day values so timezone offsets do not affect the result.
function getDaysUntilHarvest(harvestDate, today) {
    function toTimestamp(dateString) {
        const [year, month, day] = dateString.split('-').map(Number);

        return Date.UTC(year, month - 1, day);
    }

    return Math.round(
        (toTimestamp(harvestDate) - toTimestamp(today)) / 86400000
    );
}

// Formats the stored harvest date for the dashboard card.
function formatHarvestDate(dateString) {
    const [year, month, day] = dateString.split('-').map(Number);

    const date = new Date(
        Date.UTC(year, month - 1, day, 12)
    );

    return new Intl.DateTimeFormat('en-PH', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'Asia/Manila',
    }).format(date);
}

// Creates text-only DOM elements so database values are not inserted as HTML.
function createTextElement(tag, className, text) {
    const element = document.createElement(tag);

    element.className = className;
    element.textContent = text;

    return element;
}

// Builds the upcoming-harvest card using the nearest crop returned by Supabase.
function renderUpcomingHarvest(crop, fieldName, today) {
    const card = document.getElementById('upcomingHarvestCard');

    if (!card) return;

    const days = getDaysUntilHarvest(crop.harvest_date, today);

    // Removes old card content before displaying the updated record.
    card.replaceChildren();

    const header = document.createElement('div');
    header.className = 'hd';

    const fieldTitle = createTextElement(
        'h3',
        '',
        fieldName
    );

    const cropBadge = createTextElement(
        'span',
        'ch g',
        crop.crop_type
    );

    header.append(fieldTitle, cropBadge);

    const daysLabel = createTextElement(
        'div',
        'nt',
        days === 0 ? 'Harvest status' : 'Harvest in'
    );

    daysLabel.style.marginTop = '14px';

    const daysValue = document.createElement('div');
    daysValue.className = 'nm';

    if (days === 0) {
        daysValue.textContent = 'Today';
    } else {
        const number = document.createTextNode(String(days));

        const unit = createTextElement(
            'small',
            '',
            days === 1 ? ' day' : ' days'
        );

        daysValue.append(number, unit);
    }

    const dateBox = document.createElement('div');
    dateBox.className = 'box2';

    const dateLabel = createTextElement(
        'div',
        'nt',
        'Est. harvest date'
    );

    const dateValue = createTextElement(
        'b',
        '',
        formatHarvestDate(crop.harvest_date)
    );

    dateBox.append(dateLabel, dateValue);

    const viewLink = createTextElement(
        'a',
        'btn',
        'View harvest details →'
    );

    viewLink.href = '#crops';
    viewLink.style.width = '100%';

    card.append(
        header,
        daysLabel,
        daysValue,
        dateBox,
        viewLink
    );
}

// Loads the closest active harvest date.
// Supabase RLS applies the current user's permitted records.
async function loadUpcomingHarvest() {
    const card = document.getElementById('upcomingHarvestCard');

    if (!card) return;

    card.textContent = 'Loading harvest information...';

    try {
        const today = getManilaToday();

        const { data: crops, error: cropsError } = await supabase
            .from('crops')
            .select('crop_type, harvest_date, field_id')
            .eq('status', 'active')
            .not('harvest_date', 'is', null)
            .gte('harvest_date', today)
            .order('harvest_date', { ascending: true })
            .limit(1);

        if (cropsError) {
            console.error(
                'Upcoming harvest query failed:',
                cropsError
            );

            throw cropsError;
        }

        if (!crops || crops.length === 0) {
            const message = createTextElement(
                'p',
                'sub',
                'No upcoming harvest records found.'
            );

            card.replaceChildren(message);
            return;
        }

        // The first result is the nearest future harvest date.
        const nearestCrop = crops[0];

        // Retrieve the field name connected to the crop.
        const { data: field, error: fieldError } = await supabase
            .from('fields')
            .select('name')
            .eq('id', nearestCrop.field_id)
            .maybeSingle();

        if (fieldError) {
            console.error(
                'Harvest field lookup failed:',
                fieldError
            );
        }

        renderUpcomingHarvest(
            nearestCrop,
            field?.name || 'Your field',
            today
        );

    } catch (error) {
        console.error(
            'Unable to load upcoming harvest:',
            error
        );

        const message = createTextElement(
            'p',
            'sub',
            'Unable to load harvest information. Please refresh the dashboard.'
        );

        card.replaceChildren(message);
    }
}

// Personalizes and reveals the Farmer dashboard after account verification.
function showDashboard(profile, user) {
    const roleLabel = 'Farmer';

    const fullName =
        profile.name?.trim() ||
        user.email?.split('@')[0] ||
        roleLabel;

    const firstName = fullName.split(/\s+/)[0];

    // Determines the greeting using the Philippines local time.
    const hour = Number(
        new Intl.DateTimeFormat('en-PH', {
            hour: 'numeric',
            hourCycle: 'h23',
            timeZone: 'Asia/Manila',
        }).format(new Date())
    );

    const greeting = hour < 12
        ? 'Good morning'
        : hour < 18
            ? 'Good afternoon'
            : 'Good evening';

    // Displays the account holder's first name.
    document.querySelectorAll('[data-auth-name]').forEach((node) => {
        node.textContent = firstName;
    });

    // Displays the appropriate greeting.
    document.querySelectorAll('[data-auth-greeting]').forEach((node) => {
        node.textContent = greeting;
    });

    // Displays the current account role wherever the page provides a role label.
    document.querySelectorAll('[data-auth-role]').forEach((node) => {
        node.textContent = roleLabel;
    });

    // Makes the role available to CSS and other page scripts.
    document.documentElement.dataset.authRole = profile.role;

    // Hide Admin-only links from Farmers.
    document.querySelectorAll('[data-admin-only]').forEach((link) => {
        link.hidden = true;
    });

    // Displays today's date in the dashboard header.
    const dateLabel = document.querySelector(
        '[data-live="today-label"]'
    );

    if (dateLabel) {
        const today = new Intl.DateTimeFormat('en-PH', {
            weekday: 'long',
            month: 'long',
            day: 'numeric',
            timeZone: 'Asia/Manila',
        }).format(new Date());

        dateLabel.textContent =
            `${today.toUpperCase()} · BARANGAY CATUDAY`;
    }

    // Hide the loading state and reveal the dashboard with a smooth fade-in.
    if (elements.loading) elements.loading.hidden = true;
    if (elements.error) elements.error.hidden = true;

    if (elements.app) {
        elements.app.classList.remove('is-ready');
        elements.app.hidden = false;

        requestAnimationFrame(() => {
            elements.app.classList.add('is-ready');
        });
    }

    // Load harvest information after account access has been verified.
    void loadUpcomingHarvest();

    window.dispatchEvent(new Event('resize'));
}


// Checks the Supabase session, retrieves the matching profile, and verifies the role.
async function checkDashboardAccess() {
    if (!elements.app || !elements.loading || !elements.error) {
        console.error(
            'CropTrack dashboard is missing required authentication elements.'
        );

        return;
    }

    elements.error.hidden = true;
    elements.loading.hidden = false;
    elements.app.classList.remove('is-ready');
    elements.app.hidden = true;

    try {
        // Ask Supabase for the current authenticated account.
        const {
            data: authData,
            error: authError
        } = await supabase.auth.getUser();

        if (authError) {
            console.error(
                'CropTrack authentication check failed:',
                authError
            );

            window.location.replace(LOGIN_PAGE);
            return;
        }

        const user = authData?.user;

        // A missing user means the browser has no active session.
        if (!user) {
            window.location.replace(LOGIN_PAGE);
            return;
        }

        // Retrieve the profile belonging to the authenticated Supabase user.
        const {
            data: profile,
            error: profileError
        } = await supabase
            .from('profiles')
            .select('id, name, email, role')
            .eq('id', user.id)
            .maybeSingle();

        if (profileError) {
            console.error(
                'CropTrack profile lookup failed:',
                profileError
            );

            showAuthError(
                'We could not load your account profile. Check your connection, then try again.'
            );

            return;
        }

        // A user without a profile cannot use the dashboard.
        if (!profile) {
            await supabase.auth.signOut({ scope: 'local' });

            window.location.replace(LOGIN_PAGE);
            return;
        }

        // Admin accounts must use the Management dashboard.
        if (profile.role === 'admin') {
            window.location.replace(ADMIN_PAGE);
            return;
        }

        // Only Farmer accounts can access the Farmer dashboard.
        if (profile.role !== 'farmer') {
            await supabase.auth.signOut({ scope: 'local' });

            window.location.replace(LOGIN_PAGE);
            return;
        }

        // Publish the verified Farmer account for data modules waiting for authentication.
        setDashboardContext(profile, user);

        // Display the Farmer dashboard.
        showDashboard(profile, user);

    } catch (error) {
        console.error(
            'Unexpected CropTrack dashboard authentication error:',
            error
        );

        showAuthError(
            'Something went wrong while checking your session. Please try again.'
        );
    }
}

// Connects the logout confirmation dialog to Supabase sign-out.
function wireLogoutDialog() {
    let returnFocusButton = null;

    if (
        !elements.logoutDialog ||
        !elements.openLogoutButtons.length ||
        !elements.cancelLogout ||
        !elements.confirmLogout
    ) {
        return;
    }

    elements.openLogoutButtons.forEach((button) => {
        button.addEventListener('click', (event) => {
            const opener = event.currentTarget;
            returnFocusButton = opener.closest('.profile-menu-dropdown')
                ? document.getElementById('profileMenuTrigger')
                : opener;

            elements.logoutDialog.showModal();
        });
    });

    elements.cancelLogout.addEventListener('click', () => {
        elements.logoutDialog.close();
    });

    elements.logoutDialog.addEventListener('close', () => {
        const focusTarget = returnFocusButton;
        returnFocusButton = null;
        focusTarget?.focus();
    });

    elements.confirmLogout.addEventListener('click', async () => {
        elements.confirmLogout.disabled = true;
        elements.confirmLogout.textContent = 'Logging out…';

        const { error } = await supabase.auth.signOut({
            scope: 'local'
        });

        if (error) {
            console.error('CropTrack sign-out failed:', error);

            elements.confirmLogout.disabled = false;
            elements.confirmLogout.textContent = 'Yes, log out';

            showAuthError(
                'We could not end your session. Please try again.'
            );

            return;
        }

        window.location.replace(LOGIN_PAGE);
    });
}

// Lets the user retry the authentication check after a temporary error.
if (elements.retry) {
    elements.retry.addEventListener(
        'click',
        checkDashboardAccess
    );
}

wireLogoutDialog();
checkDashboardAccess();

// Return to login if the Supabase session is signed out.
supabase.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') {
        window.location.replace(LOGIN_PAGE);
    }
});
