export function isNotificationRead(notificationId, readStates) {
    return readStates.get(String(notificationId))?.is_read === true;
}

export function filterNotifications(notifications, readStates, filter = 'all') {
    switch (filter) {
        case 'active':
            return notifications.filter(
                item => item.status === 'active'
            );

        case 'resolved':
            return notifications.filter(
                item => item.status === 'resolved'
            );

        case 'read':
            return notifications.filter(
                item => isNotificationRead(item.id, readStates)
            );

        case 'unread':
            return notifications.filter(
                item => !isNotificationRead(item.id, readStates)
            );

        case 'all':
        default:
            return [...notifications];
    }
}

export function countUnreadNotifications(notifications, readStates) {
    return notifications.reduce(
        (count, item) =>
            count + (isNotificationRead(item.id, readStates) ? 0 : 1),
        0
    );
}