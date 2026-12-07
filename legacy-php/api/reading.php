
<?php
// Accept sensor readings from POST requests only.
require __DIR__ . '/../config.php';

header('Content-Type: text/plain; charset=utf-8');
header('Cache-Control: no-store');

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    header('Allow: POST');
    exit('POST required');
}

// Read form data or a JSON request body.
$d = $_POST;

if (empty($d)) {
    $body = file_get_contents('php://input');
    $json = json_decode($body, true);
    $d = is_array($json) ? $json : [];
}

// Check the shared sensor key before accepting data.
if (!hash_equals(SENSOR_KEY, (string) ($d['key'] ?? ''))) {
    http_response_code(401);
    exit('bad key');
}

// Validate the field ID without silently converting invalid text.
$fieldId = filter_var(
    $d['field_id'] ?? null,
    FILTER_VALIDATE_INT,
    ['options' => ['min_range' => 1]]
);

$moisture = $d['moisture'] ?? null;
$temperature = $d['temperature'] ?? null;

if (
    $fieldId === false ||
    !is_numeric($moisture) ||
    !is_numeric($temperature)
) {
    http_response_code(400);
    exit('bad data');
}

$moisture = (float) $moisture;
$temperature = (float) $temperature;

// Accept only the agreed CropTrack monitoring ranges.
if (
    !is_finite($moisture) ||
    !is_finite($temperature) ||
    $moisture < 0 ||
    $moisture > 100 ||
    $temperature < 0 ||
    $temperature > 60
) {
    http_response_code(400);
    exit('reading out of range');
}

try {
    // Confirm that the target field exists.
    $check = $db->prepare('SELECT id FROM fields WHERE id = ?');
    $check->execute([$fieldId]);

    if (!$check->fetch()) {
        http_response_code(400);
        exit('unknown field');
    }

    // Save the validated reading using a prepared statement.
    $insert = $db->prepare(
        'INSERT INTO sensor_readings (field_id, moisture, temperature)
         VALUES (?, ?, ?)'
    );

    $insert->execute([$fieldId, $moisture, $temperature]);

    echo 'ok';
} catch (Throwable $error) {
    // Keep technical details in the server log, not the API response.
    error_log('CropTrack sensor API error: ' . $error->getMessage());

    http_response_code(500);
    echo 'unable to save reading';
}
