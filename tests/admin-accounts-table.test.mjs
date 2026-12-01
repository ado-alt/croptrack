import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  getPaginationMeta,
  sortAccounts,
} from '../mjs/admin-management.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');

const accounts = [
  { id: '3', name: 'Farmer 10', email: 'z@example.test', role: 'farmer' },
  { id: '2', name: 'Farmer 2', email: 'a@example.test', role: 'farmer' },
  { id: '1', name: 'Admin', email: 'admin@example.test', role: 'admin' },
];

test('accounts sort naturally by name and by registration date', () => {
  assert.deepEqual(
    sortAccounts(accounts, 'name', 'asc').map((account) => account.id),
    ['1', '2', '3']
  );
  assert.deepEqual(
    sortAccounts(accounts, 'email', 'asc').map((account) => account.id),
    ['2', '1', '3']
  );
  assert.deepEqual(
    sortAccounts([
      { id: 'older', created_at: '2025-01-01' },
      { id: 'newer', created_at: '2026-01-01' },
      { id: 'unknown', created_at: null },
    ], 'registered', 'desc').map((account) => account.id),
    ['newer', 'older', 'unknown']
  );
  assert.deepEqual(accounts.map((account) => account.id), ['3', '2', '1']);
});

test('account pagination offers page sizes and sensible defaults in both Admin views', () => {
  const page = getPaginationMeta(705, 1, 25);
  const script = read('admin-js/admin.js');
  const styles = read('style/admin.css');

  assert.equal(page.totalPages, 29);
  assert.equal(page.endIndex, 25);
  assert.match(script, /accountsPageSize:\s*25/);
  assert.match(script, /sortAccounts\(/);
  assert.match(script, /elements\.accountPageSize\.addEventListener\("change"/);
  assert.match(
    styles,
    /\.admin-account-tabs\s*\{[^}]*width:\s*100%;[^}]*justify-content:\s*flex-end/s
  );

  for (const pagePath of [
    'public/admin-dashboard.html',
  ]) {
    const source = read(pagePath);

    assert.match(
      source,
      /id="accountPageSize"[\s\S]*?<option value="10">10<\/option>[\s\S]*?<option value="25" selected>25<\/option>[\s\S]*?<option value="50">50<\/option>[\s\S]*?<option value="100">100<\/option>/
    );

    for (const sortKey of ['name', 'email', 'role', 'registered']) {
      assert.match(source, new RegExp(`data-account-sort="${sortKey}"`));
    }

    assert.match(source, /admin-js\/admin\.js\?v=admin-premium-2/);
    assert.match(source, /admin\.css\?v=admin-premium-2/);
  }

  assert.match(
    read('public/admin.html'),
    /admin-dashboard\.html/
  );
});
