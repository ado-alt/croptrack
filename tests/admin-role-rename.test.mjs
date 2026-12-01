import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');

test('login routes Admin profiles to the Admin dashboard and farmers to their dashboard', () => {
  const source = read('js/auth.js');
  assert.match(source, /profile\.role\s*===\s*['"]admin['"]/);
  assert.match(source, /window\.location\.href\s*=\s*['"]admin-dashboard\.html['"]/);
  assert.doesNotMatch(source, /profile\.role\s*===\s*['"]officer['"]/);

  const dashboardAuth = read('js/dashboard-auth.js');
  assert.match(dashboardAuth, /const ADMIN_PAGE = ['"]admin-dashboard\.html['"]/);
});

test('shared dashboard shows Admin and permits only farmer or admin profiles', () => {
  const source = read('js/dashboard-auth.js');
  assert.match(source, /profile\.role\s*===\s*['"]admin['"]/);
  assert.match(source, /window\.location\.replace\(ADMIN_PAGE\)/);
  assert.match(source, /data-admin-only/);
  assert.doesNotMatch(source, /profile\.role\s*===\s*['"]officer['"]|profile\.role\s*!==\s*['"]officer['"]/);
});

test('shared dashboard context exposes isAdmin without isOfficer', () => {
  const source = read('js/dashboard-context.js');
  assert.match(source, /role\s*!==\s*['"]admin['"]/);
  assert.match(source, /isAdmin:\s*role\s*===\s*['"]admin['"]/);
  assert.doesNotMatch(source, /isOfficer|role\s*===\s*['"]officer['"]/);
});

test('dashboard modules use the new Admin context flag', () => {
  for (const path of ['js/dashboard-data.js', 'js/dashboard-inputs.js']) {
    const source = read(path);
    assert.match(source, /isFarmer/);
    assert.doesNotMatch(source, /isOfficer|officer/);
  }
});

test('report exports permit Admin but not Farmer or the retired Officer role', async () => {
  const { canExportReports } = await import('../mjs/reports-core.mjs');
  assert.equal(canExportReports('admin'), true);
  assert.equal(canExportReports('farmer'), false);
  assert.equal(canExportReports('officer'), false);
});

test('Management checks the admin role and uses the farmer status endpoint', () => {
  const source = read('admin-js/admin.js');
  assert.match(source, /requireAdminProfile/);
  assert.match(read('admin-js/admin-auth.js'), /profile\.role\s*!==\s*["']admin["']/);
  assert.match(source, /canChangeFarmerStatus/);
  assert.match(source, /admin-farmer-account-status/);
  assert.match(source, /farmer_id:\s*request\.farmerId/);
  assert.match(source, /is_active:\s*desiredActive/);
  assert.doesNotMatch(source, /deleteFarmerAccount|officer-delete-farmer/);
  assert.doesNotMatch(source, /profile\.role\s*!==\s*["']officer["']|user\.role\s*===\s*["']officer["']/);
});

test('Admin dashboard hosts account and field management in place', () => {
  const page = read('public/admin-dashboard.html');
  const managementScript = read('admin-js/admin.js');
  const navigationScript = read('admin-js/admin-navigation.js');

  assert.match(page, /data-admin-view="accounts"/);
  assert.match(page, /id="adminAccountsSection"\s+data-admin-section="accounts"/);
  assert.match(page, /data-admin-view="fields"/);
  assert.match(page, /id="adminFieldsSection"\s+data-admin-section="fields"/);
  assert.match(page, /id="accountCount"/);
  assert.match(page, /id="fieldCount"/);
  assert.match(navigationScript, /adminManagementStats\.hidden =[\s\S]*view !== "fields"[\s\S]*view !== "accounts"/);
  assert.match(managementScript, /if \(elements\.accountCount\)/);
  assert.match(page, /src="\.\.\/admin-js\/admin\.js\?v=admin-premium-2"/);
  assert.match(managementScript, /if \(!isEmbeddedInAdminDashboard\)/);
});

test('Admin and dashboard pages use Admin labels', () => {
  const admin = read('public/admin-dashboard.html');
  const dashboard = read('public/dashboard.html');
  assert.match(admin, /Catuday cooperative/);
  assert.doesNotMatch(admin, /ADMIN WORKSPACE|WORKSPACE/);
  assert.match(admin, /Checking administrator account/);
  assert.match(admin, /Verifying admin access/);
  assert.doesNotMatch(admin, /officer/i);
  assert.match(read('public/admin.html'), /admin-dashboard\.html/);
  assert.match(dashboard, /data-admin-only/);
  assert.doesNotMatch(dashboard, /data-officer-only/);
});

test('legacy permanent deletion Edge Function is disabled', () => {
  const source = read('supabase/functions/officer-delete-farmer/index.ts');
  assert.match(source, /PERMANENT_DELETION_DISABLED/);
  assert.match(source, /Permanent deletion is disabled/);
  assert.match(source, /410/);
});

test('Management may change status only for another Farmer account', async () => {
  const { canChangeFarmerStatus } = await import('../mjs/admin-management.mjs');
  assert.equal(canChangeFarmerStatus({ id: 'farmer-1', role: 'farmer' }, 'admin-1'), true);
  assert.equal(canChangeFarmerStatus({ id: 'admin-2', role: 'admin' }, 'admin-1'), false);
  assert.equal(canChangeFarmerStatus({ id: 'admin-1', role: 'farmer' }, 'admin-1'), false);
});

test('new field names use farmer names and reject normalized duplicates', async () => {
  const {
    buildNewFieldPayload,
    createFarmerFieldName,
  } = await import('../mjs/admin-management.mjs');

  const name = createFarmerFieldName('  New   Farmer ');

  assert.equal(name, 'New Farmer Fields');
  assert.equal(createFarmerFieldName('A'.repeat(60)).length, 50);
  assert.throws(
    () => buildNewFieldPayload(
      {
        name,
        userId: 'farmer-1',
        moistureMin: 30,
        tempMax: 34,
      },
      ['farmer-1'],
      [{ name: ' new   farmer fields ' }]
    ),
    /already exists/
  );
  assert.equal(
    buildNewFieldPayload(
      {
        name: 'East Farm Fields',
        userId: 'farmer-1',
        moistureMin: 30,
        tempMax: 34,
      },
      ['farmer-1'],
      [{ name: 'West Farm Fields' }]
    ).name,
    'East Farm Fields'
  );
});