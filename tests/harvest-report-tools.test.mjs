import test from 'node:test';
import assert from 'node:assert/strict';

import {
    getManilaDateKey,
    getHarvestTiming,
    getUpcomingHarvestEntries,
    getLatestReturnedReportsByCrop
} from '../mjs/harvest-report-tools.mjs';

test('gets the Manila calendar date instead of the UTC date', () => {
    const instant = new Date('2026-11-28T16:30:00.000Z');

    assert.equal(
        getManilaDateKey(instant),
        '2026-11-29'
    );
});

test('labels future, same-day, and overdue harvest dates', () => {
    assert.deepEqual(
        getHarvestTiming('2026-12-02', '2026-11-29'),
        {
            daysUntilHarvest: 3,
            label: 'In 3 days',
            state: 'upcoming'
        }
    );

    assert.deepEqual(
        getHarvestTiming('2026-11-29', '2026-11-29'),
        {
            daysUntilHarvest: 0,
            label: 'Today',
            state: 'today'
        }
    );

    assert.deepEqual(
        getHarvestTiming('2026-11-26', '2026-11-29'),
        {
            daysUntilHarvest: -3,
            label: 'Overdue by 3 days',
            state: 'overdue'
        }
    );
});

test('returns active crops with valid harvest dates, including overdue crops', () => {
    const crops = [
        {
            id: 1,
            field_id: 10,
            crop_type: 'Rice',
            planting_date: '2026-09-01',
            harvest_date: '2026-12-02',
            status: 'active'
        },
        {
            id: 2,
            field_id: 11,
            crop_type: 'Corn',
            planting_date: '2026-08-01',
            harvest_date: '2026-11-20',
            status: 'active'
        },
        {
            id: 3,
            field_id: 10,
            crop_type: 'Eggplant',
            planting_date: '2026-08-01',
            harvest_date: null,
            status: 'active'
        },
        {
            id: 4,
            field_id: 10,
            crop_type: 'Tomato',
            planting_date: '2026-08-01',
            harvest_date: '2026-12-03',
            status: 'completed'
        },
        {
            id: 5,
            field_id: 10,
            crop_type: 'Okra',
            planting_date: '2026-08-01',
            harvest_date: 'not-a-date',
            status: 'active'
        },
        {
            id: 6,
            field_id: 10,
            crop_type: 'Peanut',
            planting_date: '2026-08-01',
            harvest_date: '2026-12-04',
            status: 'active',
            deleted_at: '2026-11-01T00:00:00Z'
        }
    ];

    const fields = [
        { id: 10, name: 'Field A' },
        { id: 11, name: 'Field A2' }
    ];

    const result = getUpcomingHarvestEntries(
        crops,
        fields,
        [],
        '2026-11-29'
    );

    assert.deepEqual(
        result.map((entry) => entry.crop.id),
        [2, 1]
    );

    assert.equal(
        result[0].fieldName,
        'Field A2'
    );

    assert.equal(
        result[0].timing.state,
        'overdue'
    );
});

test('suppresses crops with pending or confirmed reports but allows returned reports', () => {
    const crops = [
        {
            id: 1,
            field_id: 10,
            crop_type: 'Rice',
            planting_date: '2026-09-01',
            harvest_date: '2026-12-02',
            status: 'active'
        },
        {
            id: 2,
            field_id: 10,
            crop_type: 'Corn',
            planting_date: '2026-09-01',
            harvest_date: '2026-12-03',
            status: 'active'
        },
        {
            id: 3,
            field_id: 10,
            crop_type: 'Eggplant',
            planting_date: '2026-09-01',
            harvest_date: '2026-12-04',
            status: 'active'
        }
    ];

    const reports = [
        {
            id: 101,
            crop_id: 1,
            status: 'awaiting_admin_verification',
            submitted_at: '2026-11-28T10:00:00Z'
        },
        {
            id: 102,
            crop_id: 2,
            status: 'confirmed',
            submitted_at: '2026-11-28T11:00:00Z'
        },
        {
            id: 103,
            crop_id: 3,
            status: 'returned_for_correction',
            submitted_at: '2026-11-28T12:00:00Z'
        }
    ];

    const result = getUpcomingHarvestEntries(
        crops,
        [{ id: 10, name: 'Field A' }],
        reports,
        '2026-11-29'
    );

    assert.deepEqual(
        result.map((entry) => entry.crop.id),
        [3]
    );

    assert.equal(
        result[0].latestReturnedReport.id,
        103
    );
});

test('chooses only the newest returned report for each crop', () => {
    const reports = [
        {
            id: 12,
            crop_id: 5,
            status: 'returned_for_correction',
            submitted_at: '2026-11-28T12:00:00Z'
        },
        {
            id: 10,
            crop_id: 5,
            status: 'returned_for_correction',
            submitted_at: '2026-11-27T12:00:00Z'
        },
        {
            id: 11,
            crop_id: 6,
            status: 'returned_for_correction',
            submitted_at: '2026-11-27T13:00:00Z'
        }
    ];

    const latest = getLatestReturnedReportsByCrop(reports);

    assert.equal(latest.get(5).id, 12);
    assert.equal(latest.get(6).id, 11);
});