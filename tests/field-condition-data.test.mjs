import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = await readFile(
    new URL('../mjs/field-condition-data.mjs', import.meta.url),
    'utf8'
);

const summaryMarker = '// FIELD CONDITION SUMMARY';
const summaryIndex = source.lastIndexOf(summaryMarker);

if (summaryIndex === -1) {
    throw new Error('Field condition summary section was not found.');
}

const summarySource = source
    .slice(summaryIndex)
    .replace(
        'export function buildFieldConditionSummary(',
        'function buildFieldConditionSummary('
    );

if (!summarySource.includes('function buildFieldConditionSummary(')) {
    throw new Error('buildFieldConditionSummary was not found.');
}

const buildFieldConditionSummary = new Function(
    `${summarySource}\nreturn buildFieldConditionSummary;`
)();

const fields = [
    { id: 1, name: 'Field A', moisture_min: 30, temp_max: 34 },
    { id: 2, name: 'Field B', moisture_min: 30, temp_max: 34 },
    { id: 3, name: 'Field C', moisture_min: 30, temp_max: 34 },
    { id: 4, name: 'Field D', moisture_min: 30, temp_max: 34 }
];

test('summarizes average temperature, driest, hottest, and reporting fields', () => {
    const result = buildFieldConditionSummary(fields, [
        { field: fields[0], reading: { moisture: 63, temperature: 29.1 } },
        { field: fields[1], reading: { moisture: 28, temperature: 32.4 } },
        { field: fields[2], reading: { moisture: 56, temperature: 30.2 } },
        { field: fields[3], reading: { moisture: 47, temperature: 34.5 } }
    ]);

    assert.equal(result.averageTemperature, 31.55);
    assert.equal(result.reportingCount, 4);
    assert.equal(result.fieldCount, 4);
    assert.equal(result.driestField.name, 'Field B');
    assert.equal(result.hottestField.name, 'Field D');
    assert.equal(result.hasHighTemperature, true);
});

test('classifies fields using their own configured thresholds', () => {
    const result = buildFieldConditionSummary(fields, [
        { field: fields[0], reading: { moisture: 63, temperature: 29.1 } },
        { field: fields[1], reading: { moisture: 28, temperature: 32.4 } },
        { field: fields[3], reading: { moisture: 47, temperature: 34.5 } }
    ]);

    assert.equal(result.fieldCards[0].status, 'good');
    assert.equal(result.fieldCards[1].status, 'dry');
    assert.equal(result.fieldCards[2].status, 'no-data');
    assert.equal(result.fieldCards[3].status, 'hot');
});

test('does not invent sensor values when no fields have readings', () => {
    const result = buildFieldConditionSummary(
        fields,
        fields.map((field) => ({ field, reading: null }))
    );

    assert.equal(result.averageTemperature, null);
    assert.equal(result.driestField, null);
    assert.equal(result.hottestField, null);
    assert.deepEqual(result.driestFields, []);
    assert.deepEqual(result.hottestFields, []);
    assert.equal(result.reportingCount, 0);

    assert.ok(
        result.fieldCards.every(
            (card) => card.status === 'no-data'
        )
    );
});

test('handles an empty field list', () => {
    const result = buildFieldConditionSummary([], []);

    assert.equal(result.fieldCount, 0);
    assert.equal(result.reportingCount, 0);
    assert.deepEqual(result.fieldCards, []);
    assert.equal(result.averageTemperature, null);
});

test('does not count a reading with all missing measurements as reporting', () => {
    const result = buildFieldConditionSummary(fields.slice(0, 1), [
        {
            field: fields[0],
            reading: {
                moisture: null,
                temperature: null
            }
        }
    ]);

    assert.equal(result.reportingCount, 0);
    assert.equal(result.fieldCards[0].status, 'no-data');
});

test('includes every field when moisture and temperature readings are tied', () => {
    const result = buildFieldConditionSummary(fields, [
        {
            field: fields[0],
            reading: {
                moisture: 45,
                temperature: 28.5
            }
        },
        {
            field: fields[1],
            reading: {
                moisture: 45,
                temperature: 28.5
            }
        }
    ]);

    assert.deepEqual(
        result.driestFields.map((field) => field.name),
        ['Field A', 'Field B']
    );

    assert.deepEqual(
        result.hottestFields.map((field) => field.name),
        ['Field A', 'Field B']
    );

    assert.equal(result.driestField.name, 'Field A');
    assert.equal(result.hottestField.name, 'Field A');
});