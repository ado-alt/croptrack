import test from 'node:test';
import assert from 'node:assert/strict';

import {
    filterRestorableCrops,
    buildCropRestorePayload,
    paginateItems
} from '../mjs/crop-production-tools.mjs';

const farmerId = 'farmer-123';

test('shows only archived crops removed by the signed-in farmer', () => {
    const records = [
        {
            id: 1,
            deleted_at: '2026-11-27T10:00:00Z',
            deleted_by: farmerId
        },
        {
            id: 2,
            deleted_at: null,
            deleted_by: farmerId
        },
        {
            id: 3,
            deleted_at: '2026-11-27T11:00:00Z',
            deleted_by: 'another-farmer'
        },
        {
            id: 4,
            deleted_at: '2026-11-27T12:00:00Z',
            deleted_by: farmerId
        }
    ];

    assert.deepEqual(
        filterRestorableCrops(records, farmerId).map(
            (record) => record.id
        ),
        [1, 4]
    );
});

test('returns no restorable records without a valid farmer identity', () => {
    assert.deepEqual(
        filterRestorableCrops(
            [
                {
                    id: 1,
                    deleted_at: 'now',
                    deleted_by: farmerId
                }
            ],
            null
        ),
        []
    );

    assert.deepEqual(
        filterRestorableCrops(null, farmerId),
        []
    );
});

test('restore payload clears both soft-delete fields and changes no crop data', () => {
    assert.deepEqual(
        buildCropRestorePayload(),
        {
            deleted_at: null,
            deleted_by: null
        }
    );
});

test('paginates the first six records by default', () => {
    const records = Array.from(
        { length: 25 },
        (_, index) => index + 1
    );

    const page = paginateItems(records);

    assert.deepEqual(
        page.items,
        [1, 2, 3, 4, 5, 6]
    );

    assert.equal(page.currentPage, 1);
    assert.equal(page.totalPages, 5);
    assert.equal(page.startRecord, 1);
    assert.equal(page.endRecord, 6);
});

test('paginates a requested page and reports its record range', () => {
    const records = Array.from(
        { length: 25 },
        (_, index) => index + 1
    );

    const page = paginateItems(records, 6, 3);

    assert.deepEqual(
        page.items,
        [13, 14, 15, 16, 17, 18]
    );

    assert.equal(page.currentPage, 3);
    assert.equal(page.startRecord, 13);
    assert.equal(page.endRecord, 18);
});

test('clamps page number and supports a partial final page', () => {
    const records = Array.from(
        { length: 25 },
        (_, index) => index + 1
    );

    const page = paginateItems(records, 6, 99);

    assert.deepEqual(page.items, [25]);

    assert.equal(page.currentPage, 5);
    assert.equal(page.startRecord, 25);
    assert.equal(page.endRecord, 25);
});

test('returns a safe empty page for empty input', () => {
    const page = paginateItems([], 6, 1);

    assert.deepEqual(page.items, []);
    assert.equal(page.totalPages, 0);
    assert.equal(page.totalRecords, 0);
    assert.equal(page.startRecord, 0);
    assert.equal(page.endRecord, 0);
});