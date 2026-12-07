
<?php
// This API gives dashboard.php the latest sensor readings.
// It does not add, edit, or delete any database records.

require '../config.php';

date_default_timezone_set('Asia/Manila');
// Only logged-in users may view live sensor readings.
need_login();

// Tell the browser that the response is JSON and should not be cached.
header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');

try {
    // Get the newest reading for each field.
    // LEFT JOIN keeps fields that do not have any sensor readings yet.
    // is_stale uses the database clock to avoid comparing PHP and MySQL time zones.
    $isOfficer = ($_SESSION['role'] ?? '') === 'officer';
    $userId = (int) ($_SESSION['uid'] ?? 0);

$sql = "
    SELECT
        f.id,
        f.name,
        f.moisture_min,
        f.temp_max,
        r.moisture,
        r.temperature,
        r.read_at,
        CASE
            WHEN r.id IS NOT NULL
                 AND r.read_at < NOW() - INTERVAL 15 MINUTE
            THEN 1
            ELSE 0
        END AS is_stale
    FROM fields f
    LEFT JOIN sensor_readings r
        ON r.id = (
            SELECT MAX(id)
            FROM sensor_readings
            WHERE field_id = f.id
        )
";

if (!$isOfficer) {
    $sql .= " WHERE f.user_id = :user_id";
}

$sql .= " ORDER BY f.id";

$stmt = $db->prepare($sql);

if ($isOfficer) {
    $stmt->execute();
} else {
    $stmt->execute(['user_id' => $userId]);
}

$fields = $stmt->fetchAll(PDO::FETCH_ASSOC);
    // These arrays store usable readings and the alerts shown on the dashboard.
    $live = [];
    $alerts = [];
    $online = 0;

    foreach ($fields as &$field) {
        // Convert database values to consistent types for the JavaScript.
        $field['id'] = (int) $field['id'];
        $field['moisture'] = $field['moisture'] === null
            ? null : (float) $field['moisture'];
        $field['temperature'] = $field['temperature'] === null
            ? null : (float) $field['temperature'];
        $field['moisture_min'] = (float) $field['moisture_min'];
        $field['temp_max'] = (float) $field['temp_max'];

        // A field with no reading yet should show "No data".
        if ($field['read_at'] === null) {
            $field['status_label'] = 'No data';
            $field['status_class'] = 'n';
            continue;
        }

        // A reading older than 15 minutes is stale.
        // Do not use stale values for live averages or active alerts.
        if ((int) $field['is_stale'] === 1) {
            $field['status_label'] = 'No signal';
            $field['status_class'] = 'n';
            continue;
        }

        // Count fields whose latest reading is within the 15-minute window.
        $online++;

        // A recent reading with missing measurements cannot be evaluated.
        if ($field['moisture'] === null || $field['temperature'] === null) {
            $field['status_label'] = 'No data';
            $field['status_class'] = 'n';
            continue;
        }

        // Only fresh readings with both measurements contribute to averages.
        $live[] = $field;

        // Check both warning conditions independently.
        // This allows a field to be both dry and hot at the same time.
        $isHot = $field['temperature'] > $field['temp_max'];
        $isDry = $field['moisture'] < $field['moisture_min'];

        if ($isHot && $isDry) {
            $field['status_label'] = 'Dry and hot';
            $field['status_class'] = 'r';
        } elseif ($isHot) {
            $field['status_label'] = 'Too hot';
            $field['status_class'] = 'r';
        } elseif ($isDry) {
            $field['status_label'] = 'Needs water';
            $field['status_class'] = 'r';
        } elseif (
            $field['moisture'] < $field['moisture_min'] + 15
            || $field['temperature'] > $field['temp_max'] - 2
        ) {
            // Show "Watch" when a measurement is getting close to its limit.
            $field['status_label'] = 'Watch';
            $field['status_class'] = 'w';
        } else {
            // Both measurements are within the configured limits.
            $field['status_label'] = 'Optimal';
            $field['status_class'] = 'g';
        }

        // Add a separate alert for each problem so neither warning is hidden.
        if ($isDry) {
            $alerts[] = [
                'type' => 'Dry soil',
                'class' => 'r',
                'message' => $field['name'] . ' moisture is '
                    . $field['moisture'] . '%, below '
                    . $field['moisture_min'] . '%.',
                'read_at' => $field['read_at']
            ];
        }

        if ($isHot) {
            $alerts[] = [
                'type' => 'Heat',
                'class' => 'w',
                'message' => $field['name'] . ' is at '
                    . $field['temperature'] . '°C, above '
                    . $field['temp_max'] . '°C.',
                'read_at' => $field['read_at']
            ];
        }
    }

    // Stop referencing the last item after the foreach loop.
    unset($field);

    // Calculate averages using fresh readings only.
    $moistureValues = array_column($live, 'moisture');
    $temperatureValues = array_column($live, 'temperature');

    $averageMoisture = count($moistureValues)
        ? round(array_sum($moistureValues) / count($moistureValues), 1)
        : null;

    $averageTemperature = count($temperatureValues)
        ? round(array_sum($temperatureValues) / count($temperatureValues), 1)
        : null;

    // Remove the internal helper column; it is not needed by the dashboard.
    foreach ($fields as &$field) {
        unset($field['is_stale']);
    }
    unset($field);

    // Send the data in the format expected by dashboard.php.
    echo json_encode([
        'fields' => $fields,
        'online' => $online,
        'live_count' => count($live),
        'average_moisture' => $averageMoisture,
        'average_temperature' => $averageTemperature,
        'alerts' => $alerts,
        'checked_at' => date(DATE_ATOM)
    ], JSON_UNESCAPED_UNICODE
        | JSON_UNESCAPED_SLASHES
        | JSON_THROW_ON_ERROR);

} catch (Throwable $error) {
    // Give the browser a safe message while keeping technical details in the server log.
    http_response_code(500);
    echo json_encode([
        'error' => 'Unable to retrieve latest sensor readings.'
    ]);
    error_log('CropTrack latest readings error: ' . $error->getMessage());
}