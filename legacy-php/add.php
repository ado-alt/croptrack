
<?php
/*
 * add.php: receives the Add crop and Add input forms from the dashboard.
 */
require 'config.php';

// Only permitted roles may continue.
need_role(...EDIT_ROLES);

// Get submitted form values.
$k = $_POST['kind'] ?? '';
$f = (int) ($_POST['field_id'] ?? 0);

// Accept only the two existing form types.
if (!in_array($k, ['crop', 'input'], true)) {
    http_response_code(400);
    exit('Invalid form type.');
}

// Check that the field exists and that the user can access it.
$isOfficer = ($_SESSION['role'] ?? '') === 'officer';

$sql = 'SELECT id FROM fields WHERE id = ?';
$params = [$f];

if (!$isOfficer) {
    $sql .= ' AND user_id = ?';
    $params[] = (int) ($_SESSION['uid'] ?? 0);
}

$stmt = $db->prepare($sql);
$stmt->execute($params);

if (!$stmt->fetchColumn()) {
    http_response_code(403);
    exit('You are not allowed to access this field.');
}

// Crop form: save a row in the crops table.
if ($k === 'crop') {
    $db->prepare(
        'INSERT INTO crops (field_id, crop_type, planting_date, harvest_date)
         VALUES (?,?,?,?)'
    )->execute([
        $f,
        trim($_POST['crop_type'] ?? ''),
        $_POST['planting_date'] ?? '',
        ($_POST['harvest_date'] ?? '') ?: null
    ]);

// Farm input form: save a row in farm_inputs.
} elseif ($k === 'input') {
    $db->prepare(
        'INSERT INTO farm_inputs (field_id, input_date, type, item, amount)
         VALUES (?,?,?,?,?)'
    )->execute([
        $f,
        $_POST['input_date'] ?? '',
        $_POST['type'] ?? '',
        trim($_POST['item'] ?? ''),
        trim($_POST['amount'] ?? '')
    ]);
}

// Return to the dashboard section.
header('Location: dashboard.php#' . ($k === 'crop' ? 'crops' : 'inputs'));
exit;
