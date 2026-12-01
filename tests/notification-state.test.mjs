import test from 'node:test';
import assert from 'node:assert/strict';

import {
    isNotificationRead,
    filterNotifications,
    countUnreadNotifications
} from '../mjs/notification-state.mjs';

const notifications = [
    { id: 1, status: 'active' },
    { id: 2, status: 'resolved' },
    { id: 3, status: 'active' }
];

const readStates = new Map([
    ['1', { is_read: true }],
    ['3', { is_read: false }]
]);

test('notifications without a read-state row are unread', () => {
    assert.equal(isNotificationRead(2, readStates), false);
});

test('explicitly unread notification remains unread', () => {
    assert.equal(isNotificationRead(3, readStates), false);
});

test('read notification is recognized', () => {
    assert.equal(isNotificationRead(1, readStates), true);
});

test('active and resolved filters return the correct records', () => {
    assert.deepEqual(
        filterNotifications(notifications, readStates, 'active').map(item => item.id),
        [1, 3]
    );

    assert.deepEqual(
        filterNotifications(notifications, readStates, 'resolved').map(item => item.id),
        [2]
    );
});

test('read and unread filters are per-user', () => {
    assert.deepEqual(
        filterNotifications(notifications, readStates, 'read').map(item => item.id),
        [1]
    );

    assert.deepEqual(
        filterNotifications(notifications, readStates, 'unread').map(item => item.id),
        [2, 3]
    );
});

test('all filter preserves the supplied notification order', () => {
    assert.deepEqual(
        filterNotifications(notifications, readStates, 'all'),
        notifications
    );
});

test('unread badge count includes missing and explicitly false read states', () => {
    assert.equal(
        countUnreadNotifications(notifications, readStates),
        2
    );
});