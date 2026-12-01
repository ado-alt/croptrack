import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import {
    canChangeFarmerStatus,
    buildFarmerStatusRequest,
    getPaginationMeta
} from '../mjs/admin-management.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');

const farmer = {
    id: 'farmer-1',
    role: 'farmer'
};

const adminId = 'admin-1';

test('only another farmer account can have its status changed', () => {
    assert.equal(canChangeFarmerStatus(farmer, adminId), true);
    assert.equal(
        canChangeFarmerStatus({ id: 'admin-2', role: 'admin' }, adminId),
        false
    );
    assert.equal(
        canChangeFarmerStatus({ id: adminId, role: 'farmer' }, adminId),
        false
    );
    assert.equal(canChangeFarmerStatus(null, adminId), false);
});

test('deactivation creates the correct request', () => {
    assert.deepEqual(
        buildFarmerStatusRequest('deactivate', farmer, adminId),
        {
            action: 'deactivate',
            farmerId: 'farmer-1'
        }
    );
});

test('reactivation creates the correct request', () => {
    assert.deepEqual(
        buildFarmerStatusRequest('reactivate', farmer, adminId),
        {
            action: 'reactivate',
            farmerId: 'farmer-1'
        }
    );
});

test('invalid status actions are rejected', () => {
    assert.throws(
        () => buildFarmerStatusRequest('delete', farmer, adminId),
        /Invalid account action/
    );
});

test('pagination calculates the correct third page', () => {
    const result = getPaginationMeta(45, 3, 10);

    assert.equal(result.totalItems, 45);
    assert.equal(result.page, 3);
    assert.equal(result.pageSize, 10);
    assert.equal(result.totalPages, 5);
    assert.equal(result.startIndex, 20);
    assert.equal(result.endIndex, 30);
    assert.equal(result.hasPrevious, true);
    assert.equal(result.hasNext, true);
});

test('pagination handles an empty account list', () => {
    const result = getPaginationMeta(0, 1, 10);

    assert.equal(result.totalItems, 0);
    assert.equal(result.page, 1);
    assert.equal(result.totalPages, 0);
    assert.equal(result.hasPrevious, false);
    assert.equal(result.hasNext, false);
});

test('Management no longer uses the permanent deletion function', () => {
    const source = read('admin-js/admin.js');

    assert.doesNotMatch(
        source,
        /deleteFarmerAccount|officer-delete-farmer|Delete farmer/i
    );
});

test('Management page includes separate Active and Archive sections', () => {
    const source = read('public/admin-dashboard.html');

    assert.match(source, /activeAccountsTab/);
    assert.match(source, /archiveBoxTab/);
    assert.match(source, /activeAccountsPagination/);
    assert.match(source, /archiveBoxPagination/);
});