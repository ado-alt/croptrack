import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildDailyMoistureSeries,
    buildTwoHourSeries,
} from '../mjs/sensor-chart-data.mjs';

const now = new Date('2026-11-27T12:00:00+08:00');

test(
    'daily moisture averages each field first, then averages the fields',
    () => {
        const readings = [
            {
                field_id: 1,
                read_at: '2026-11-21T01:00:00Z',
                moisture: 30
            },
            {
                field_id: 1,
                read_at: '2026-11-21T02:00:00Z',
                moisture: 50
            },
            {
                field_id: 2,
                read_at: '2026-11-21T03:00:00Z',
                moisture: 80
            },
        ];

        const result = buildDailyMoistureSeries(
            readings,
            { days: 7, now }
        );

        assert.equal(result.labels.length, 7);
        assert.equal(result.labels[0], 'Nov 21');
        assert.equal(result.labels[6], 'Nov 27');
        assert.equal(result.values[0], 60);
        assert.equal(result.average, 60);
    }
);

test(
    'daily moisture leaves dates without readings empty',
    () => {
        const result = buildDailyMoistureSeries(
            [
                {
                    field_id: 1,
                    read_at: '2026-11-27T02:00:00Z',
                    moisture: 45
                },
            ],
            { days: 7, now }
        );

        assert.equal(result.values[0], null);
        assert.equal(result.values[6], 45);
    }
);

test(
    'two-hour series has twelve Manila-time buckets from midnight to 10 PM',
    () => {
        const result = buildTwoHourSeries(
            [],
            'temperature',
            { now }
        );

        assert.deepEqual(result.labels, [
            '12 AM',
            '2 AM',
            '4 AM',
            '6 AM',
            '8 AM',
            '10 AM',
            '12 PM',
            '2 PM',
            '4 PM',
            '6 PM',
            '8 PM',
            '10 PM',
        ]);

        assert.equal(result.values.length, 12);
        assert.equal(result.average, null);
    }
);

test(
    'two-hour series groups readings by Manila clock hour and averages across fields',
    () => {
        const readings = [
            {
                field_id: 1,
                read_at: '2026-11-27T00:15:00Z',
                temperature: 28
            },
            {
                field_id: 1,
                read_at: '2026-11-27T01:15:00Z',
                temperature: 30
            },
            {
                field_id: 2,
                read_at: '2026-11-27T00:30:00Z',
                temperature: 32
            },
            {
                field_id: 1,
                read_at: '2026-11-27T08:45:00Z',
                temperature: 34
            },
        ];

        const result = buildTwoHourSeries(
            readings,
            'temperature',
            { now }
        );

        // 8–10 AM: field 1 average 29, field 2 average 32.
        // The average across fields is 30.5.
        assert.equal(result.values[4], 30.5);

        // 4–6 PM: 34 degrees.
        assert.equal(result.values[8], 34);

        assert.equal(result.values[0], null);
    }
);

test(
    'two-hour series ignores readings outside the current Manila day',
    () => {
        const readings = [
            {
                field_id: 1,
                read_at: '2026-11-26T00:00:00Z',
                humidity: 90
            },
            {
                field_id: 1,
                read_at: '2026-11-27T00:00:00Z',
                humidity: 70
            },
        ];

        const result = buildTwoHourSeries(
            readings,
            'humidity',
            { now }
        );

        assert.equal(result.values[0], null);
        assert.equal(result.values[4], 70);
    }
);