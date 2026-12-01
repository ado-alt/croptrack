import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  getPaginationMeta,
  sortFarmFields,
} from '../mjs/admin-management.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');

const farmers = new Map([
  ['farmer-a', { name: 'Zelda' }],
  ['farmer-b', { name: 'Ava' }],
]);

const fields = [
  {
    id: '10',
    name: 'Field 10',
    user_id: 'farmer-b',
    moisture_min: 60,
    temp_max: 20,
  },
  {
    id: '2',
    name: 'Field 2',
    user_id: 'farmer-a',
    moisture_min: 20,
    temp_max: 30,
  },
  {
    id: '1',
    name: 'Field 1',
    user_id: null,
    moisture_min: 40,
    temp_max: 40,
  },
];

test('farm fields sort naturally by name, farmer, and numeric thresholds', () => {
  assert.deepEqual(
    sortFarmFields(fields, farmers, 'name', 'asc').map((field) => field.id),
    ['1', '2', '10']
  );
  assert.deepEqual(
    sortFarmFields(fields, farmers, 'farmer', 'asc').map((field) => field.id),
    ['10', '1', '2']
  );
  assert.deepEqual(
    sortFarmFields(fields, farmers, 'moisture', 'desc').map((field) => field.id),
    ['10', '1', '2']
  );
  assert.deepEqual(
    sortFarmFields(fields, farmers, 'temperature', 'asc').map((field) => field.id),
    ['10', '2', '1']
  );
  assert.deepEqual(fields.map((field) => field.id), ['10', '2', '1']);
});

test('field table pages support 10, 25, 50, and 100 rows', () => {
  const pageSizes = [10, 25, 50, 100];
  const styles = read('style/admin.css');
  const managementScript = read('admin-js/admin.js');

  assert.match(
    styles,
    /\.admin-field-toolbar-controls\s*\{[^}]*flex-wrap:\s*nowrap/s
  );
  assert.match(
    styles,
    /\.admin-field-toolbar-controls \.admin-search\s*\{[^}]*flex:\s*1 1 0/s
  );
  assert.match(
    styles,
    /\.admin-fields-controls\s*\{[^}]*justify-content:\s*flex-end/s
  );
  assert.match(managementScript, /container\.append\(previous, status, next\)/);
  assert.match(managementScript, /sortedFields\s*\.slice\(page\.startIndex,\s*page\.endIndex\)/);

  for (const pageSize of pageSizes) {
    const page = getPaginationMeta(125, 2, pageSize);

    assert.equal(page.pageSize, pageSize);
    assert.equal(page.startIndex, pageSize);
    assert.equal(page.endIndex, Math.min(pageSize * 2, 125));
  }

  for (const pagePath of [
    'public/admin-dashboard.html',
  ]) {
    const source = read(pagePath);
    const toolbar = source.match(
      /<div class="admin-field-toolbar-controls">([\s\S]*?)<\/div>/
    )?.[1];
    const pagination = source.match(
      /<div class="admin-table-pagination admin-fields-controls">([\s\S]*?)<\/div>/
    )?.[1];

    assert.ok(toolbar, `${pagePath} has a field toolbar`);
    assert.match(toolbar, /id="fieldSearch"/);
    assert.doesNotMatch(toolbar, /id="fieldPageSize"/);
    assert.ok(pagination, `${pagePath} has field pagination`);
    assert.match(pagination, /id="fieldsPagination"/);
    assert.match(pagination, /id="fieldPageSize"/);
    assert.match(
      source,
      /id="fieldPageSize"[\s\S]*?<option value="10" selected>10<\/option>[\s\S]*?<option value="25">25<\/option>[\s\S]*?<option value="50">50<\/option>[\s\S]*?<option value="100">100<\/option>/
    );
    assert.match(source, /id="fieldsPagination"/);

    for (const sortKey of ['name', 'farmer', 'moisture', 'temperature']) {
      assert.match(source, new RegExp(`data-field-sort="${sortKey}"`));
    }
  }

  assert.match(
    read('public/admin.html'),
    /admin-dashboard\.html/
  );
});
