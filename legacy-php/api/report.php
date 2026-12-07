<?php
/*
 * report.php: downloads a report as a CSV file that Excel can open.
 * Usage: report.php?t=crops  or  t=inputs  or  t=readings
 * Note: cells that start with = + - or @ can run as formulas in Excel. Planned fix in Phase 2.
 */
require 'config.php';
// Only roles in REPORT_ROLES (config.php) may download reports. Checked on the server.
need_role(...REPORT_ROLES);
// The only three reports allowed: ready-made SQL kept in a fixed list.
// The visitor chooses a NAME (crops, inputs, readings) and never writes SQL, so this is safe.
$q = [
  'crops' => 'SELECT f.name AS field, c.crop_type, c.planting_date, c.harvest_date FROM crops c JOIN fields f ON f.id = c.field_id ORDER BY c.planting_date DESC',
  'inputs' => 'SELECT f.name AS field, i.input_date, i.type, i.item, i.amount FROM farm_inputs i JOIN fields f ON f.id = i.field_id ORDER BY i.input_date DESC',
  'readings' => 'SELECT f.name AS field, r.moisture, r.temperature, r.read_at FROM sensor_readings r JOIN fields f ON f.id = r.field_id ORDER BY r.read_at DESC LIMIT 5000',
];
// Which report was asked for. Crops is the default.
$t = $_GET['t'] ?? 'crops';
// Unknown report name: stop.
if (!isset($q[$t]))
  exit;
// Tell the browser this is a CSV file to download, named after the report.
header('Content-Type: text/csv');
header("Content-Disposition: attachment; filename=$t.csv");
// Open the output so each CSV line goes straight into the download.
$o = fopen('php://output', 'w');
$first = true;
// Loop over the database rows. The first row also writes the column names as the header line.
foreach ($db->query($q[$t]) as $r) {
  if ($first) {
    fputcsv($o, array_keys($r), ',', '"', '');
    $first = false;
  }
  fputcsv($o, $r, ',', '"', '');
}