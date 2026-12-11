import { supabase } from './supabase.js';

import {
    getDashboardContext,
    applyFieldVisibilityScope
} from './dashboard-context.js';

import {
    isNotificationRead,
    filterNotifications,
    countUnreadNotifications
} from '../mjs/notification-state.mjs';

import {
    buildDailyMoistureSeries,
    buildTwoHourSeries
} from '../mjs/sensor-chart-data.mjs';

/* Dashboard elements */

const soilMoistureCanvas =
    document.getElementById('soilMoistureChart');

const temperatureCanvas =
    document.getElementById('temperatureTrendChart');

const humidityCanvas =
    document.getElementById('humidityTrendChart');

const soilPhCanvas =
    document.getElementById('soilPhTrendChart');

const chartElements = {
    moisture: {
        canvas: soilMoistureCanvas,
        average: document.getElementById('soilMoistureAverage'),
        message: document.getElementById('soilMoistureChartMessage')
    },

    temperature: {
        canvas: temperatureCanvas,
        average: document.getElementById('temperatureAverage'),
        message: document.getElementById('temperatureChartMessage')
    },

    humidity: {
        canvas: humidityCanvas,
        average: document.getElementById('humidityAverage'),
        message: document.getElementById('humidityChartMessage')
    },

    soilPh: {
        canvas: soilPhCanvas,
        average: document.getElementById('soilPhAverage'),
        message: document.getElementById('soilPhChartMessage')
    }
};

const notificationList =
    document.getElementById('notificationList');

const refreshState =
    document.getElementById('sensor-refresh-state');

const notificationFilter =
    document.getElementById('notificationFilter');

const markAllNotificationsReadButton =
    document.getElementById('markAllNotificationsRead');

const notificationStatus =
    document.getElementById('notificationStatus');

const notificationUnreadCount =
    document.getElementById('notificationUnreadCount');

const notificationBell =
    document.getElementById('notificationBell');

/* Sensor dashboard state */

let assignedFields = [];

let trendReadings = [];

let sensorCharts = {
    moisture: null,
    temperature: null,
    humidity: null,
    soilPh: null
};

let trendHistoryInitialized = false;
let trendFieldIdsKey = '';
let lastTrendReadAt = null;

/* Notification state */

let notificationContext = null;
let notificationRecords = [];
let notificationReadStates = new Map();

let notificationRealtimeChannel = null;
let notificationRealtimeUserId = null;
let notificationLoadSequence = 0;

/* Sensor colors */

const SENSOR_COLORS = {
    moisture: '#159447',
    temperature: '#eda316',
    humidity: '#8138dd',
    soilPh: '#2586b8'
};

/* =========================================
   GENERAL DASHBOARD HELPERS
========================================= */

/* Update dashboard values */

function setLiveValue(name, value) {
    document
        .querySelectorAll(`[data-live="${name}"]`)
        .forEach((element) => {
            element.textContent = value;
        });
}

/* Update progress bars */

function setBar(name, percentage) {
    const width = Math.max(
        0,
        Math.min(100, percentage)
    );

    document
        .querySelectorAll(`[data-live="${name}"]`)
        .forEach((element) => {
            element.style.width = `${width}%`;
        });
}

/* Convert database values into numbers */

function toNumber(value) {
    if (
        value === null ||
        value === undefined ||
        value === ''
    ) {
        return null;
    }

    const number = Number(value);

    return Number.isFinite(number) ? number : null;
}

/* Philippine calendar date */

function getManilaDateKey(value) {
    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return null;
    }

    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Manila',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    }).formatToParts(date);

    const part = (type) =>
        parts.find((item) => item.type === type)?.value;

    return `${part('year')}-${part('month')}-${part('day')}`;
}

/* Calculate average */

function average(values) {
    if (!values.length) return null;

    return values.reduce(
        (total, value) => total + value,
        0
    ) / values.length;
}

/* Format sensor values */

function displayNumber(value) {
    return value === null ? '—' : value.toFixed(1);
}

/* Chart status messages */

function setChartMessage(sensor, message = '') {
    const element = chartElements[sensor]?.message;

    if (!element) return;

    element.textContent = message;
    element.hidden = !message;
}

function setAllChartMessages(message) {
    ['moisture', 'temperature', 'humidity', 'soilPh'].forEach((sensor) => {
        setChartMessage(sensor, message);
    });
}

/* =========================================
   PERSISTED NOTIFICATION SYSTEM
========================================= */

/* Get notification title */

function getNotificationTitle(alertType) {
    const titles = {
        low_soil_moisture: 'Low soil moisture',
        high_temperature: 'High temperature',
        high_humidity: 'High humidity'
    };

    return titles[alertType] || 'Sensor notification';
}

/* Format notification timestamp */

function formatNotificationTime(value) {
    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return 'Date unavailable';
    }

    return new Intl.DateTimeFormat('en-PH', {
        dateStyle: 'medium',
        timeStyle: 'short',
        timeZone: 'Asia/Manila'
    }).format(date);
}

/* Update unread notification count */

function updateNotificationUnreadCount() {
    const unreadCount = countUnreadNotifications(
        notificationRecords,
        notificationReadStates
    );

    if (notificationUnreadCount) {
        notificationUnreadCount.textContent =
            unreadCount > 99 ? '99+' : String(unreadCount);

        notificationUnreadCount.hidden = unreadCount === 0;
    }

    if (notificationBell) {
        notificationBell.setAttribute(
            'aria-label',
            unreadCount
                ? `Notifications, ${unreadCount} unread`
                : 'Notifications, no unread items'
        );
    }

    if (markAllNotificationsReadButton) {
        markAllNotificationsReadButton.disabled =
            unreadCount === 0;
    }

    if (notificationStatus) {
        notificationStatus.textContent =
            `${notificationRecords.length} saved notification${notificationRecords.length === 1 ? '' : 's'} · ${unreadCount} unread`;
    }
}

/* Create one notification card */

function createNotificationElement(notification, context) {
    const field = assignedFields.find(
        (item) =>
            String(item.id) === String(notification.field_id)
    );

    const isRead = isNotificationRead(
        notification.id,
        notificationReadStates
    );

    const article = document.createElement('article');

    article.className =
        `notification-item${isRead ? '' : ' is-unread'}`;

    article.setAttribute('role', 'listitem');

    article.dataset.notificationId =
        String(notification.id);

    /* Header */

    const header = document.createElement('div');

    header.className = 'notification-item-header';

    const title = document.createElement('strong');

    title.className = 'notification-title';

    title.textContent =
        getNotificationTitle(notification.alert_type);

    header.append(title);

    /* Severity and status badges */

    const badges = document.createElement('div');

    badges.className = 'notification-badges';

    const severityBadge = document.createElement('span');

    const severity =
        notification.severity === 'critical'
            ? 'critical'
            : 'warning';

    severityBadge.className =
        `notification-badge is-${severity}`;

    severityBadge.textContent = severity;

    badges.append(severityBadge);

    const statusBadge = document.createElement('span');

    const status =
        notification.status === 'resolved'
            ? 'resolved'
            : 'active';

    statusBadge.className =
        `notification-badge is-${status}`;

    statusBadge.textContent = status;

    badges.append(statusBadge);

    header.append(badges);

    /* Field navigation */

    const fieldLink = document.createElement('a');

    fieldLink.className = 'notification-field-link';

    fieldLink.href = '#fields';

    fieldLink.textContent =
        field?.name || `Field #${notification.field_id}`;

    fieldLink.setAttribute(
        'aria-label',
        `Go to field ${fieldLink.textContent}`
    );

    /* Message */

    const message = document.createElement('p');

    message.className = 'notification-item-message';

    message.textContent =
        notification.message ||
        'A sensor threshold was crossed.';

    /* Footer */

    const footer = document.createElement('div');

    footer.className = 'notification-item-footer';

    const timestamp = document.createElement('span');

    timestamp.className = 'notification-time';

    timestamp.textContent =
        status === 'resolved' && notification.resolved_at
            ? `Resolved ${formatNotificationTime(notification.resolved_at)}`
            : formatNotificationTime(notification.created_at);

    /* Read/unread action */

    const action = document.createElement('button');

    action.type = 'button';

    action.className = 'notification-read-toggle';

    action.textContent =
        isRead ? 'Mark as unread' : 'Mark as read';

    action.setAttribute(
        'aria-label',
        `Mark notification for ${fieldLink.textContent} as ${isRead ? 'unread' : 'read'}`
    );

    action.addEventListener('click', async () => {
        action.disabled = true;

        try {
            await saveNotificationReadState(
                notification,
                !isRead,
                context
            );
        } catch (error) {
            console.error(
                'CropTrack notification read-state update failed:',
                error
            );

            if (notificationStatus) {
                notificationStatus.textContent =
                    'Unable to update this notification. Please try again.';
            }

            action.disabled = false;
        }
    });

    footer.append(timestamp, action);

    article.append(
        header,
        fieldLink,
        message,
        footer
    );

    return article;
}

/* Render saved notifications */

function renderNotifications() {
    if (!notificationList) return;

    const filter = notificationFilter?.value || 'all';

    const visibleNotifications = filterNotifications(
        notificationRecords,
        notificationReadStates,
        filter
    );

    updateNotificationUnreadCount();

    notificationList.setAttribute(
        'aria-busy',
        'false'
    );

    /* No saved notifications */

    if (!notificationRecords.length) {
        const empty = document.createElement('p');

        empty.className = 'notification-empty';

        empty.textContent =
            'No saved notifications yet. New sensor alerts will appear here.';

        notificationList.replaceChildren(empty);

        return;
    }

    /* No matching notifications */

    if (!visibleNotifications.length) {
        const empty = document.createElement('p');

        empty.className = 'notification-empty';

        empty.textContent =
            filter === 'unread'
                ? 'You are all caught up. There are no unread notifications.'
                : `There are no notifications matching the ${filter} filter.`;

        notificationList.replaceChildren(empty);

        return;
    }

    /* Build notification list */

    const fragment = document.createDocumentFragment();

    visibleNotifications.forEach((notification) => {
        fragment.append(
            createNotificationElement(
                notification,
                notificationContext
            )
        );
    });

    notificationList.replaceChildren(fragment);
}

/* Fetch persisted notifications from Supabase */

async function loadPersistedNotifications(
    context = notificationContext
) {
    if (!notificationList || !context) return;

    const requestSequence = ++notificationLoadSequence;

    const fieldIds = assignedFields.map(
        (field) => field.id
    );

    /* No assigned fields */

    if (!fieldIds.length) {
        notificationRecords = [];

        notificationReadStates = new Map();

        renderNotifications();

        return;
    }

    notificationList.setAttribute(
        'aria-busy',
        'true'
    );

    if (notificationStatus) {
        notificationStatus.textContent =
            'Loading saved notifications…';
    }

    try {
        /* Fetch notification history */

        const {
            data: notifications,
            error: notificationsError
        } = await supabase
            .from('notifications')
            .select(
                'id, field_id, alert_type, severity, message, sensor_value, threshold_value, status, created_at, updated_at, resolved_at, latest_reading_id'
            )
            .in('field_id', fieldIds)
            .order('created_at', {
                ascending: false
            });

        if (notificationsError) {
            throw notificationsError;
        }

        if (requestSequence !== notificationLoadSequence) {
            return;
        }

        const rows = notifications || [];

        const notificationIds = rows.map(
            (item) => item.id
        );

        let readRows = [];

        /* Fetch the current user's read states */

        if (notificationIds.length) {
            const {
                data,
                error
            } = await supabase
                .from('notification_reads')
                .select(
                    'notification_id, is_read, read_at'
                )
                .eq('user_id', context.userId)
                .in('notification_id', notificationIds);

            if (error) {
                throw error;
            }

            readRows = data || [];
        }

        if (requestSequence !== notificationLoadSequence) {
            return;
        }

        notificationRecords = rows;

        notificationReadStates = new Map(
            readRows.map((item) => [
                String(item.notification_id),
                item
            ])
        );

        renderNotifications();

    } catch (error) {
        if (requestSequence !== notificationLoadSequence) {
            return;
        }

        console.error(
            'CropTrack persisted notifications could not be loaded:',
            error
        );

        notificationList.setAttribute(
            'aria-busy',
            'false'
        );

        const message = document.createElement('p');

        message.className = 'notification-empty';

        message.textContent =
            'Unable to load saved notifications. Check your connection and permissions, then try again.';

        notificationList.replaceChildren(message);

        if (notificationStatus) {
            notificationStatus.textContent =
                'Notification data could not be synchronized.';
        }

        if (notificationUnreadCount) {
            notificationUnreadCount.hidden = true;
        }
    }
}

/* Save one notification's read/unread state */

async function saveNotificationReadState(
    notification,
    isRead,
    context
) {
    const { error } = await supabase
        .from('notification_reads')
        .upsert(
            {
                notification_id: notification.id,
                user_id: context.userId,
                is_read: isRead,
                read_at: isRead
                    ? new Date().toISOString()
                    : null
            },
            {
                onConflict: 'notification_id,user_id'
            }
        );

    if (error) {
        throw error;
    }

    await loadPersistedNotifications(context);
}

/* Mark all current user's notifications as read */

async function markAllNotificationsAsRead() {
    if (!notificationContext) return;

    const unreadRows = notificationRecords.filter(
        (item) =>
            !isNotificationRead(
                item.id,
                notificationReadStates
            )
    );

    if (!unreadRows.length) return;

    if (markAllNotificationsReadButton) {
        markAllNotificationsReadButton.disabled = true;
    }

    if (notificationStatus) {
        notificationStatus.textContent =
            'Marking notifications as read…';
    }

    try {
        const readAt = new Date().toISOString();

        const updates = unreadRows.map((item) => ({
            notification_id: item.id,
            user_id: notificationContext.userId,
            is_read: true,
            read_at: readAt
        }));

        const { error } = await supabase
            .from('notification_reads')
            .upsert(
                updates,
                {
                    onConflict: 'notification_id,user_id'
                }
            );

        if (error) {
            throw error;
        }

        await loadPersistedNotifications(
            notificationContext
        );

    } catch (error) {
        console.error(
            'CropTrack mark-all-as-read failed:',
            error
        );

        if (notificationStatus) {
            notificationStatus.textContent =
                'Unable to mark notifications as read. Please try again.';
        }

        updateNotificationUnreadCount();
    }
}

/* =========================================
   SUPABASE REALTIME
========================================= */

function subscribeToNotificationChanges(context) {
    if (
        notificationRealtimeUserId === context.userId &&
        notificationRealtimeChannel
    ) {
        return;
    }

    if (notificationRealtimeChannel) {
        void supabase.removeChannel(
            notificationRealtimeChannel
        );

        notificationRealtimeChannel = null;
    }

    notificationRealtimeUserId = context.userId;

    notificationRealtimeChannel = supabase
        .channel(`croptrack-notifications-${context.userId}`)

        /* Notification history changes */

        .on(
            'postgres_changes',
            {
                event: '*',
                schema: 'public',
                table: 'notifications'
            },
            () => {
                void loadPersistedNotifications(context);
            }
        )

        /* Current user's read-state changes */

        .on(
            'postgres_changes',
            {
                event: '*',
                schema: 'public',
                table: 'notification_reads',
                filter: `user_id=eq.${context.userId}`
            },
            () => {
                void loadPersistedNotifications(context);
            }
        )

        .subscribe((status) => {
            console.info(
                '[CropTrack] Notification Realtime status:',
                status
            );

            if (status === 'SUBSCRIBED') {
                console.info(
                    '[CropTrack] Live notification updates connected.'
                );
            }

            if (
                status === 'CHANNEL_ERROR' ||
                status === 'TIMED_OUT' ||
                status === 'CLOSED'
            ) {
                console.error(
                    'CropTrack notification Realtime subscription status:',
                    status
                );

                if (notificationStatus) {
                    notificationStatus.textContent =
                        'Live notification updates are temporarily unavailable. The list will still refresh periodically.';
                }
            }
        });
}

/* Notification event listeners */

if (notificationFilter) {
    notificationFilter.addEventListener(
        'change',
        renderNotifications
    );
}

if (markAllNotificationsReadButton) {
    markAllNotificationsReadButton.addEventListener(
        'click',
        markAllNotificationsAsRead
    );
}

/* Clean up Realtime channel when leaving the page */

window.addEventListener('pagehide', () => {
    if (notificationRealtimeChannel) {
        void supabase.removeChannel(
            notificationRealtimeChannel
        );

        notificationRealtimeChannel = null;
    }
});

/* Restore dashboard data and Realtime after BFCache navigation */

window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;

    console.info(
        '[CropTrack] Dashboard restored from BFCache. Reconnecting live updates.'
    );

    void loadSensorDashboard();
});

/* =========================================
   SENSOR SUMMARY
========================================= */

/* Determine the soil pH classification */

function getSoilPhStatus(value) {
    if (value === null) {
        return 'Awaiting pH sensor';
    }

    if (value < 6.5) {
        return 'Acidic soil';
    }

    if (value <= 7.5) {
        return 'Near neutral soil';
    }

    return 'Alkaline soil';
}

/* A reading older than this counts as "sensor not reading" */

const SENSOR_TIMEOUT_MS = 5 * 60 * 1000; // 5 minutes

function isFreshReading(reading) {
    if (!reading) return false;

    const readAt = new Date(reading.read_at).getTime();

    return Number.isFinite(readAt) &&
        Date.now() - readAt <= SENSOR_TIMEOUT_MS;
}

/* Update existing dashboard summary values */

function updateSensorSummary(fields, fieldReadings) {
    const moistureValues = [];
    const temperatureValues = [];
    const humidityValues = [];
    const soilPhValues = [];

    fieldReadings.forEach(({ reading }) => {
        if (!isFreshReading(reading)) return;

        const moisture = toNumber(reading.moisture);
        const temperature = toNumber(reading.temperature);
        const humidity = toNumber(reading.humidity);
        const soilPh = toNumber(reading.soil_ph);

        if (moisture !== null) {
            moistureValues.push(moisture);
        }

        if (temperature !== null) {
            temperatureValues.push(temperature);
        }

        if (humidity !== null) {
            humidityValues.push(humidity);
        }

        if (
            soilPh !== null &&
            soilPh >= 0 &&
            soilPh <= 14
        ) {
            soilPhValues.push(soilPh);
        }
    });

    const averageMoisture = average(moistureValues);
    const averageTemperature = average(temperatureValues);
    const averageHumidity = average(humidityValues);
    const averageSoilPh = average(soilPhValues);

    const onlineCount = fieldReadings.filter(
        (item) => isFreshReading(item.reading)
    ).length;

    setLiveValue('field-count', fields.length);
    setLiveValue('online-count', onlineCount);
    setLiveValue('live-count', moistureValues.length);

    setLiveValue(
        'avg-moisture',
        displayNumber(averageMoisture)
    );

    setLiveValue(
        'avg-moisture-card',
        displayNumber(averageMoisture)
    );

    setLiveValue(
        'avg-temperature',
        displayNumber(averageTemperature)
    );

    setLiveValue(
        'avg-temperature-card',
        displayNumber(averageTemperature)
    );

    setLiveValue(
        'average-temp-condition',
        displayNumber(averageTemperature)
    );

    setLiveValue(
        'avg-humidity',
        displayNumber(averageHumidity)
    );

    setLiveValue(
        'humidity-summary',
        humidityValues.length
            ? `Average across ${humidityValues.length} fields`
            : 'No humidity readings yet'
    );

    setLiveValue(
        'temperature-summary',
        temperatureValues.length
            ? `Average across ${temperatureValues.length} fields`
            : 'No readings yet'
    );

    /* Soil pH summary */

    setLiveValue(
        'avg-soil-ph',
        displayNumber(averageSoilPh)
    );

    setLiveValue(
        'soil-ph-status',
        getSoilPhStatus(averageSoilPh)
    );

    setLiveValue(
        'soil-ph-summary',
        soilPhValues.length
            ? `Average across ${soilPhValues.length} fields`
            : 'No pH readings available'
    );

    setBar(
        'online-bar',
        fields.length
            ? (onlineCount / fields.length) * 100
            : 0
    );

    setBar(
        'moisture-bar',
        averageMoisture ?? 0
    );

    setBar(
        'hero-moisture-bar',
        averageMoisture ?? 0
    );

    setBar(
        'temperature-bar',
        averageTemperature === null
            ? 0
            : (averageTemperature / 60) * 100
    );

    if (!onlineCount) {
        setLiveValue(
            'hero-status',
            'Waiting for sensor readings.'
        );

        setLiveValue(
            'hero-summary',
            'Your assigned fields are ready. Sensor readings will appear when your devices start reporting.'
        );

        setLiveValue('driest-field', '—');
        setLiveValue('hottest-field', '—');
        setLiveValue('temperature-status', 'Awaiting data');

        return;
    }

    setLiveValue(
        'hero-status',
        'Your farm sensor data is available.'
    );

    setLiveValue(
        'hero-summary',
        `${onlineCount} of ${fields.length} assigned fields have sensor readings.`
    );

    const driest = fieldReadings
        .filter(
            (item) =>
                toNumber(item.reading?.moisture) !== null
        )
        .sort(
            (a, b) =>
                Number(a.reading.moisture) -
                Number(b.reading.moisture)
        )[0];

    const hottest = fieldReadings
        .filter(
            (item) =>
                toNumber(item.reading?.temperature) !== null
        )
        .sort(
            (a, b) =>
                Number(b.reading.temperature) -
                Number(a.reading.temperature)
        )[0];

    setLiveValue(
        'driest-field',
        driest?.field.name ?? '—'
    );

    setLiveValue(
        'hottest-field',
        hottest?.field.name ?? '—'
    );

    const hasHighTemperature = fieldReadings.some(
        ({ field, reading }) => {
            const temperature = toNumber(reading?.temperature);

            return (
                temperature !== null &&
                temperature > Number(field.temp_max)
            );
        }
    );

    setLiveValue(
        'temperature-status',
        hasHighTemperature
            ? 'High temperature'
            : 'Within limits'
    );

    setLiveValue(
        'temperature-summary',
        `Average across ${temperatureValues.length} fields`
    );
}

/* =========================================
   SENSOR CHART DATA
========================================= */

function getManilaSevenDayStartIso(now = new Date()) {
    const todayKey = getManilaDateKey(now);

    const [year, month, day] =
        todayKey.split('-').map(Number);

    const todayUtc = Date.UTC(
        year,
        month - 1,
        day
    );

    // Manila is UTC+8. Start at 00:00 Manila, six days before today.
    return new Date(
        todayUtc -
        (6 * 86400000) -
        (8 * 60 * 60 * 1000)
    ).toISOString();
}

/* Fetch readings in pages to avoid the Supabase row limit */

async function fetchSensorReadingPages(fieldIds, since) {
    const pageSize = 1000;

    const allRows = [];

    let offset = 0;

    while (true) {
        const { data, error } = await supabase
            .from('sensor_readings')
            .select(
                'id, field_id, moisture, temperature, humidity, soil_ph, read_at'
            )
            .in('field_id', fieldIds)
            .gte('read_at', since)
            .order('read_at', {
                ascending: true
            })
            .order('id', {
                ascending: true
            })
            .range(
                offset,
                offset + pageSize - 1
            );

        if (error) {
            throw error;
        }

        const page = data || [];

        allRows.push(...page);

        if (page.length < pageSize) {
            break;
        }

        offset += pageSize;
    }

    return allRows;
}

/* Load initial history and then only new readings */

async function loadTrendReadings(fieldIds) {
    const now = new Date();

    const historyStart =
        getManilaSevenDayStartIso(now);

    const fieldsKey = fieldIds
        .map(String)
        .sort()
        .join(',');

    const isNewFieldScope =
        fieldsKey !== trendFieldIdsKey;

    if (
        !trendHistoryInitialized ||
        isNewFieldScope
    ) {
        trendReadings = await fetchSensorReadingPages(
            fieldIds,
            historyStart
        );

        trendHistoryInitialized = true;
        trendFieldIdsKey = fieldsKey;

    } else {
        /* Periodic refreshes fetch only new rows */

        const incrementalStart =
            lastTrendReadAt || historyStart;

        const newRows = await fetchSensorReadingPages(
            fieldIds,
            incrementalStart
        );

        const knownIds = new Set(
            trendReadings.map(
                (reading) => String(reading.id)
            )
        );

        for (const reading of newRows) {
            if (!knownIds.has(String(reading.id))) {
                trendReadings.push(reading);

                knownIds.add(String(reading.id));
            }
        }
    }

    /* Remove readings outside the seven-day chart window */

    const historyStartMs =
        new Date(historyStart).getTime();

    trendReadings = trendReadings.filter((reading) => {
        const timestamp =
            new Date(reading.read_at).getTime();

        return (
            Number.isFinite(timestamp) &&
            timestamp >= historyStartMs
        );
    });

    trendReadings.sort((a, b) => {
        const timeDifference =
            new Date(a.read_at) - new Date(b.read_at);

        if (timeDifference !== 0) {
            return timeDifference;
        }

        return String(a.id).localeCompare(
            String(b.id)
        );
    });

    lastTrendReadAt = trendReadings.reduce(
        (latest, reading) => {
            if (
                !latest ||
                new Date(reading.read_at) > new Date(latest)
            ) {
                return reading.read_at;
            }

            return latest;
        },
        null
    );

    return trendReadings;
}

/* =========================================
   CHART RENDERING
========================================= */

/* Destroy an existing chart before recreating it */

function destroySensorChart(sensor) {
    if (sensorCharts[sensor]) {
        sensorCharts[sensor].destroy();

        sensorCharts[sensor] = null;
    }
}

/* Create a vertical gradient for the chart fill */

function createChartGradient(context, color) {
    const { chart } = context;

    const { ctx, chartArea } = chart;

    if (!chartArea) {
        return `${color}22`;
    }

    const gradient = ctx.createLinearGradient(
        0,
        chartArea.top,
        0,
        chartArea.bottom
    );

    gradient.addColorStop(
        0,
        `${color}45`
    );

    gradient.addColorStop(
        1,
        `${color}03`
    );

    return gradient;
}

/* Update average badge */

function updateChartAverage(sensor, value, unit) {
    const element = chartElements[sensor]?.average;

    if (!element) return;

    element.textContent =
        value === null
            ? 'Avg —'
            : `Avg ${value.toFixed(1)}${unit}`;
}

/* Render one sensor chart */

function renderSensorLineChart(sensor, series, config) {
    const elements = chartElements[sensor];

    if (!elements?.canvas) {
        console.error(
            `CropTrack ${sensor} chart canvas was not found.`
        );

        return;
    }

    updateChartAverage(
        sensor,
        series.average,
        config.unit
    );

    if (typeof window.Chart !== 'function') {
        destroySensorChart(sensor);

        setChartMessage(
            sensor,
            'Chart.js could not load. Check the local vendor/chart.umd.min.js file.'
        );

        return;
    }

    if (!series.hasData) {
        destroySensorChart(sensor);

        setChartMessage(
            sensor,
            config.emptyMessage
        );

        return;
    }

    destroySensorChart(sensor);

    setChartMessage(sensor);

    const color = config.color;

    sensorCharts[sensor] = new window.Chart(
        elements.canvas,
        {
            type: 'line',

            data: {
                labels: series.labels,

                datasets: [{
                    label: config.label,

                    data: series.values,

                    borderColor: color,

                    backgroundColor: (context) =>
                        createChartGradient(context, color),

                    borderWidth: 3,

                    tension: 0.35,

                    fill: true,

                    spanGaps: false,

                    pointRadius: 3.5,

                    pointHoverRadius: 6,

                    pointBackgroundColor: '#ffffff',

                    pointBorderColor: color,

                    pointBorderWidth: 2.5
                }]
            },

            options: {
                responsive: true,

                maintainAspectRatio: false,

                animation: {
                    duration: 350
                },

                interaction: {
                    mode: 'index',
                    intersect: false
                },

                plugins: {
                    legend: {
                        display: false
                    },

                    tooltip: {
                        backgroundColor: '#143d2c',

                        padding: 11,

                        cornerRadius: 8,

                        callbacks: {
                            label(context) {
                                const value =
                                    context.parsed.y;

                                if (
                                    value === null ||
                                    !Number.isFinite(value)
                                ) {
                                    return `${config.label}: No reading`;
                                }

                                return (
                                    `${config.label}: ` +
                                    `${value.toFixed(1)} ` +
                                    `${config.unit.trim()}`
                                );
                            }
                        }
                    }
                },

                layout: {
                    padding: {
                        top: 3,
                        right: 5,
                        left: 2,
                        bottom: 0
                    }
                },

                scales: {
                    x: {
                        grid: {
                            color: 'rgba(105, 124, 110, 0.12)',
                            borderDash: [4, 4],
                            drawTicks: true
                        },

                        ticks: {
                            color: '#526258',
                            autoSkip: false,
                            maxRotation: 0,
                            minRotation: 0,
                            font: {
                                size: 11
                            }
                        },

                        border: {
                            color: '#cbd2ca'
                        }
                    },

                    y: {
                        min: config.min,
                        max: config.max,

                        suggestedMin: config.suggestedMin,
                        suggestedMax: config.suggestedMax,

                        grid: {
                            color: 'rgba(105, 124, 110, 0.13)',
                            borderDash: [4, 4]
                        },

                        ticks: {
                            stepSize: config.stepSize,
                            color: '#526258',

                            font: {
                                size: 11
                            },

                            callback(value) {
                                return `${value}${config.tickSuffix}`;
                            }
                        },

                        border: {
                            color: '#cbd2ca'
                        }
                    }
                }
            }
        }
    );
}

/* Build and render all four charts */

function renderSensorCharts(readings) {
    const now = new Date();

    /* Seven-day moisture chart */

    const moistureSeries = buildDailyMoistureSeries(
        readings,
        {
            days: 7,
            now
        }
    );

    /* Two-hour temperature chart */

    const temperatureSeries = buildTwoHourSeries(
        readings,
        'temperature',
        { now }
    );

    /* Two-hour humidity chart */

    const humiditySeries = buildTwoHourSeries(
        readings,
        'humidity',
        { now }
    );

    /* Two-hour soil pH chart */

    const soilPhSeries = buildTwoHourSeries(
        readings,
        'soil_ph',
        { now }
    );

    /* Soil moisture */

    renderSensorLineChart(
        'moisture',
        moistureSeries,
        {
            label: 'Soil moisture',
            color: SENSOR_COLORS.moisture,
            unit: '%',
            tickSuffix: '%',
            min: 0,
            max: 100,
            stepSize: 20,
            emptyMessage:
                'No soil-moisture readings are available for the last 7 days.'
        }
    );

    /* Temperature */

    renderSensorLineChart(
        'temperature',
        temperatureSeries,
        {
            label: 'Temperature',
            color: SENSOR_COLORS.temperature,
            unit: '°C',
            tickSuffix: '°',
            suggestedMin: 20,
            suggestedMax: 36,
            stepSize: 4,
            emptyMessage:
                'No temperature readings are available for today yet.'
        }
    );

    /* Humidity */

    renderSensorLineChart(
        'humidity',
        humiditySeries,
        {
            label: 'Humidity',
            color: SENSOR_COLORS.humidity,
            unit: '% RH',
            tickSuffix: '%',
            min: 0,
            max: 100,
            stepSize: 25,
            emptyMessage:
                'No humidity readings are available for today yet.'
        }
    );

    /* Soil pH */

    renderSensorLineChart(
        'soilPh',
        soilPhSeries,
        {
            label: 'Soil pH',
            color: SENSOR_COLORS.soilPh,
            unit: 'pH',
            tickSuffix: '',
            min: 0,
            max: 14,
            stepSize: 2,
            emptyMessage:
                'No soil pH readings are available for today yet.'
        }
    );
}

/* =========================================
   LOAD DASHBOARD DATA
========================================= */

/* Load sensor information from Supabase */

async function loadSensorDashboard() {
    try {
        const context = await getDashboardContext();

        if (!context) return;

        /* Get fields visible to this user */

        const fieldsQuery = applyFieldVisibilityScope(
            supabase
                .from('fields')
                .select(
                    'id, name, moisture_min, temp_max'
                ),
            context
        );

        const {
            data: fields,
            error: fieldsError
        } = await fieldsQuery.order('id');

        if (fieldsError) {
            throw fieldsError;
        }

        assignedFields = fields || [];

        /* Initialize notification system */

        notificationContext = context;

        subscribeToNotificationChanges(context);

        /* Handle accounts with no assigned fields */

        if (!assignedFields.length) {
            updateSensorSummary([], []);

            await loadPersistedNotifications(context);

            trendReadings = [];

            trendHistoryInitialized = false;

            trendFieldIdsKey = '';

            lastTrendReadAt = null;

            renderSensorCharts([]);

            return;
        }

        const fieldIds = assignedFields.map(
            (field) => field.id
        );

        /* Load latest reading for each assigned field */

        const latestResults = await Promise.all(
            assignedFields.map(async (field) => {
                const {
                    data,
                    error
                } = await supabase
                    .from('sensor_readings')
                    .select(
                        'field_id, moisture, temperature, humidity, soil_ph, read_at'
                    )
                    .eq('field_id', field.id)
                    .order('read_at', {
                        ascending: false
                    })
                    .limit(1)
                    .maybeSingle();

                if (error) {
                    throw error;
                }

                return {
                    field,
                    reading: data
                };
            })
        );

        /* Load last seven Manila calendar days */

        await loadTrendReadings(fieldIds);

        /* Update existing dashboard summaries */

        updateSensorSummary(
            assignedFields,
            latestResults
        );

        /* Load saved notification history */

        await loadPersistedNotifications(context);

        /* Draw separate sensor charts */

        renderSensorCharts(trendReadings);

        if (refreshState) {
            refreshState.textContent =
                '· Sensor data synchronized with Supabase.';
        }

    } catch (error) {
        console.error(
            'CropTrack sensor dashboard error:',
            error
        );

        setAllChartMessages(
            'Unable to load sensor readings. Please check your connection and try again.'
        );

        if (refreshState) {
            refreshState.textContent =
                '· Sensor data could not be refreshed.';
        }
    }
}

/* Refresh sensor cards and charts when a new DB reading arrives */

window.addEventListener(
    'croptrack:sensor-reading-received',
    () => {
        if (document.visibilityState !== 'visible') return;

        void loadSensorDashboard();
    }
);

/* Initial dashboard load */

void loadSensorDashboard();

/* Keep the existing 60-second dashboard refresh as a fallback */

window.setInterval(
    loadSensorDashboard,
    60000
);