import test from 'node:test';
import assert from 'node:assert/strict';

import {
    getFieldCondition,
    sortFieldStatusResults,
    groupActiveCropsByField,
    sortCropProductionRecords,
    getUpcomingHarvests
} from '../mjs/field-status-tools.mjs';

const field = {
    id: 'field-a',
    name: 'Field A',
    moisture_min: 30,
    temp_max: 35
};

test('prioritizes Needs water when both moisture and temperature are out of range', () => {
    assert.equal(
        getFieldCondition(field, { moisture: 20, temperature: 40 }),
        'Needs water'
    );
});

test('reports High temperature when moisture is acceptable', () => {
    assert.equal(
        getFieldCondition(field, { moisture: 40, temperature: 38 }),
        'High temperature'
    );
});

test('reports No sensor data when a reading is missing or incomplete', () => {
    assert.equal(getFieldCondition(field, null), 'No sensor data');
    assert.equal(
        getFieldCondition(field, { moisture: 40, temperature: null }),
        'No sensor data'
    );
});

test('reports Within limits only when both sensor values are valid and in range', () => {
    assert.equal(
        getFieldCondition(field, { moisture: 40, temperature: 30 }),
        'Within limits'
    );
});

test('sorts field status by attention priority then field name A to Z', () => {
    const results = [
        { field: { id: 'f3', name: 'Field C', moisture_min: 30, temp_max: 35 }, reading: { moisture: 50, temperature: 25 } },
        { field: { id: 'f2', name: 'Field B', moisture_min: 30, temp_max: 35 }, reading: null },
        { field: { id: 'f4', name: 'Field D', moisture_min: 30, temp_max: 35 }, reading: { moisture: 50, temperature: 39 } },
        { field: { id: 'f1', name: 'Field A', moisture_min: 30, temp_max: 35 }, reading: { moisture: 10, temperature: 39 } },
        { field: { id: 'f5', name: 'Field E', moisture_min: 30, temp_max: 35 }, reading: { moisture: 45, temperature: 25 } }
    ];

    assert.deepEqual(
        sortFieldStatusResults(results).map(({ field }) => field.name),
        ['Field A', 'Field D', 'Field B', 'Field C', 'Field E']
    );
});

test('groups every active crop by field without merging records that share dates', () => {
    const crops = [
        { id: 1, field_id: 'field-a', crop_type: 'Rice', planting_date: '2026-10-01', harvest_date: '2027-01-01', status: 'active' },
        { id: 2, field_id: 'field-a', crop_type: 'Corn', planting_date: '2026-10-01', harvest_date: '2027-01-01', status: 'active' },
        { id: 3, field_id: 'field-a', crop_type: 'Beans', planting_date: '2026-10-01', harvest_date: '2027-01-02', status: 'completed' },
        { id: 4, field_id: 'field-a', crop_type: 'Archived', planting_date: '2026-10-01', harvest_date: '2027-01-03', status: 'active', deleted_at: '2026-11-01T00:00:00Z' }
    ];

    const grouped = groupActiveCropsByField(crops);

    assert.deepEqual(grouped.get('field-a').map(({ id }) => id), [1, 2]);
});

test('sorts crop production newest planting date first and retains same-date records', () => {
    const crops = [
        { id: 'older', planting_date: '2026-09-01' },
        { id: 'same-b', planting_date: '2026-11-01' },
        { id: 'same-a', planting_date: '2026-11-01' },
        { id: 'newest', planting_date: '2026-11-15' }
    ];

    assert.deepEqual(
        sortCropProductionRecords(crops).map(({ id }) => id),
        ['newest', 'same-a', 'same-b', 'older']
    );
});

test('shows every active crop tied for the nearest upcoming harvest date', () => {
    const crops = [
        { id: 1, field_id: 'field-a', crop_type: 'Rice', harvest_date: '2026-12-10', status: 'active' },
        { id: 2, field_id: 'field-b', crop_type: 'Corn', harvest_date: '2026-12-10', status: 'active' },
        { id: 3, field_id: 'field-c', crop_type: 'Beans', harvest_date: '2026-12-20', status: 'active' },
        { id: 4, field_id: 'field-d', crop_type: 'Past', harvest_date: '2026-11-27', status: 'active' },
        { id: 5, field_id: 'field-e', crop_type: 'Completed', harvest_date: '2026-12-10', status: 'completed' },
        { id: 6, field_id: 'field-f', crop_type: 'Archived', harvest_date: '2026-12-10', status: 'active', deleted_at: '2026-11-20T00:00:00Z' },
        { id: 7, field_id: 'field-g', crop_type: 'No date', harvest_date: null, status: 'active' }
    ];

    assert.deepEqual(
        getUpcomingHarvests(crops, '2026-11-28').map(({ id }) => id),
        [1, 2]
    );
});

test('returns an empty upcoming harvest list when no active future harvest exists', () => {
    assert.deepEqual(
        getUpcomingHarvests([
            { id: 1, harvest_date: '2026-11-27', status: 'active' },
            { id: 2, harvest_date: '2026-12-01', status: 'completed' }
        ], '2026-11-28'),
        []
    );
});