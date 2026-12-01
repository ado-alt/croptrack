import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(resolve(root, path), 'utf8');

test('Admin pages replace feature refresh buttons with pull-to-refresh', () => {
  const adminPage = read('public/admin.html');
  const dashboardPage = read('public/admin-dashboard.html');
  const managementScript = read('admin-js/admin.js');
  const dashboardScript = read('admin-js/admin-dashboard.js');
  const farmInputsScript = read('admin-js/farm-inputs.js');
  const refreshHelper = read('js/pull-to-refresh.js');
  const styles = read('style/admin.css');

  for (const page of [adminPage, dashboardPage]) {
    assert.doesNotMatch(page, /id="refresh(?:Data|Dashboard|CropRecords|FarmInputs|HarvestReports)"/);
    assert.doesNotMatch(page, /Refresh (?:data|records|reports)/i);
  }

  assert.match(managementScript, /attachPullToRefresh/);
  assert.match(managementScript, /admin:pull-to-refresh/);
  assert.match(dashboardScript, /attachPullToRefresh/);
  assert.match(dashboardScript, /Promise\.all\(tasks\)/);
  assert.match(farmInputsScript, /admin:pull-to-refresh/);
  assert.match(refreshHelper, /touchstart/);
  assert.match(refreshHelper, /touchmove/);
  assert.match(refreshHelper, /Release to refresh/);
  assert.match(styles, /\.pull-to-refresh-loader/);
});
