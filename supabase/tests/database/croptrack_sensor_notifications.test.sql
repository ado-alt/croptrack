
BEGIN;

-- ============================================================
-- CropTrack Sensor Notification Integration Tests
--
-- Total: 26 database tests
--
-- Covers:
--   1. Critical moisture, temperature and humidity alerts
--   2. Warning moisture, temperature and humidity alerts
--   3. Duplicate prevention and severity updates
--   4. Automatic notification resolution
--   5. Notification history preservation
--   6. New alert cycles
--   7. Farmer Auth synchronization protection
--   8. Sensor precision normalization
--
-- All test data is rolled back at the end.
-- ============================================================

SELECT extensions.plan(26);

SET LOCAL ROLE service_role;


-- ============================================================
-- TEST SETUP 1: CREATE NOTIFICATION TEST FIELD
-- ============================================================

WITH new_field AS (
    INSERT INTO public.fields (
        name,
        user_id,
        moisture_min,
        temp_max,
        moisture_critical_min,
        temp_critical_max,
        humidity_max,
        humidity_critical_max
    )
    SELECT
        'pgTAP Notification Test Field',
        p.id,
        30,
        34,
        15,
        45,
        80,
        90
    FROM public.profiles AS p
    WHERE p.email = 'croptrack-farmer@example.test'
    RETURNING id
)
SELECT set_config(
    'croptrack.notification_test_field_id',
    id::TEXT,
    TRUE
)
FROM new_field;


-- ============================================================
-- TEST SETUP 2: CREATE PRECISION TEST FIELD
-- ============================================================

WITH precision_field AS (
    INSERT INTO public.fields (
        name,
        user_id,
        moisture_min,
        temp_max,
        moisture_critical_min,
        temp_critical_max,
        humidity_max,
        humidity_critical_max
    )
    SELECT
        'pgTAP Precision Test Field',
        p.id,
        30,
        34,
        15,
        45,
        80,
        90
    FROM public.profiles AS p
    WHERE p.email = 'croptrack-farmer@example.test'
    RETURNING id
)
SELECT set_config(
    'croptrack.notification_precision_field_id',
    id::TEXT,
    TRUE
)
FROM precision_field;


-- ============================================================
-- TEST 1-3: SENSOR PRECISION NORMALIZATION
-- ============================================================

-- Test 1: Precision boundary reading is accepted.

SELECT extensions.is(
    (
        SELECT code
        FROM public.record_sensor_reading(
            current_setting(
                'croptrack.notification_precision_field_id'
            )::INTEGER,
            29.999,
            34.04,
            80.004
        )
    ),
    'SAVED',
    'Precision boundary sensor reading is saved'
);


-- Test 2: Stored values match normalized precision.

SELECT extensions.ok(
    EXISTS (
        SELECT 1
        FROM public.sensor_readings AS sr
        WHERE sr.field_id =
            current_setting(
                'croptrack.notification_precision_field_id'
            )::INTEGER
          AND sr.moisture = 30.00
          AND sr.temperature = 34.0
          AND sr.humidity = 80.00
    ),
    'Sensor values are stored at the configured precision'
);


-- Test 3: Rounded boundary values do not create false alerts.

SELECT extensions.is(
    (
        SELECT count(*)::INTEGER
        FROM public.notifications
        WHERE field_id =
            current_setting(
                'croptrack.notification_precision_field_id'
            )::INTEGER
          AND status = 'active'
    ),
    0,
    'Rounded boundary values do not create false alerts'
);


-- ============================================================
-- TEST 4-8: INITIAL CRITICAL ALERTS
-- ============================================================

-- Test 4: Save a critical sensor reading.

SELECT extensions.is(
    (
        SELECT code
        FROM public.record_sensor_reading(
            current_setting(
                'croptrack.notification_test_field_id'
            )::INTEGER,
            10,
            50,
            95
        )
    ),
    'SAVED',
    'Critical sensor reading is saved'
);


-- Test 5: Three active notifications are created.

SELECT extensions.is(
    (
        SELECT count(*)::INTEGER
        FROM public.notifications
        WHERE field_id =
            current_setting(
                'croptrack.notification_test_field_id'
            )::INTEGER
          AND status = 'active'
    ),
    3,
    'Three active notifications are created'
);


-- Test 6: Critical low soil moisture.

SELECT extensions.is(
    (
        SELECT count(*)::INTEGER
        FROM public.notifications
        WHERE field_id =
            current_setting(
                'croptrack.notification_test_field_id'
            )::INTEGER
          AND alert_type = 'low_soil_moisture'
          AND severity = 'critical'
          AND status = 'active'
    ),
    1,
    'Low soil moisture creates a Critical alert'
);


-- Test 7: Critical high temperature.

SELECT extensions.is(
    (
        SELECT count(*)::INTEGER
        FROM public.notifications
        WHERE field_id =
            current_setting(
                'croptrack.notification_test_field_id'
            )::INTEGER
          AND alert_type = 'high_temperature'
          AND severity = 'critical'
          AND status = 'active'
    ),
    1,
    'High temperature creates a Critical alert'
);


-- Test 8: Critical high humidity.

SELECT extensions.is(
    (
        SELECT count(*)::INTEGER
        FROM public.notifications
        WHERE field_id =
            current_setting(
                'croptrack.notification_test_field_id'
            )::INTEGER
          AND alert_type = 'high_humidity'
          AND severity = 'critical'
          AND status = 'active'
    ),
    1,
    'High humidity creates a Critical alert'
);


-- ============================================================
-- TEST 9-13: WARNING ALERTS AND DUPLICATE PREVENTION
-- ============================================================

-- Backdate the previous reading to pass the 60-second limit.

UPDATE public.sensor_readings
SET read_at = clock_timestamp() - INTERVAL '61 seconds'
WHERE field_id =
    current_setting(
        'croptrack.notification_test_field_id'
    )::INTEGER;


-- Test 9: Save a Warning-level reading.

SELECT extensions.is(
    (
        SELECT code
        FROM public.record_sensor_reading(
            current_setting(
                'croptrack.notification_test_field_id'
            )::INTEGER,
            20,
            40,
            85
        )
    ),
    'SAVED',
    'Warning-level sensor reading is saved'
);


-- Test 10: No duplicate active alerts.

SELECT extensions.is(
    (
        SELECT count(*)::INTEGER
        FROM public.notifications
        WHERE field_id =
            current_setting(
                'croptrack.notification_test_field_id'
            )::INTEGER
          AND status = 'active'
    ),
    3,
    'Repeated readings do not create duplicate active alerts'
);


-- Test 11: Moisture severity changes to Warning.

SELECT extensions.is(
    (
        SELECT count(*)::INTEGER
        FROM public.notifications
        WHERE field_id =
            current_setting(
                'croptrack.notification_test_field_id'
            )::INTEGER
          AND alert_type = 'low_soil_moisture'
          AND severity = 'warning'
          AND status = 'active'
    ),
    1,
    'Low moisture severity changes to Warning'
);


-- Test 12: Temperature severity changes to Warning.

SELECT extensions.is(
    (
        SELECT count(*)::INTEGER
        FROM public.notifications
        WHERE field_id =
            current_setting(
                'croptrack.notification_test_field_id'
            )::INTEGER
          AND alert_type = 'high_temperature'
          AND severity = 'warning'
          AND status = 'active'
    ),
    1,
    'Temperature severity changes to Warning'
);


-- Test 13: Humidity severity changes to Warning.

SELECT extensions.is(
    (
        SELECT count(*)::INTEGER
        FROM public.notifications
        WHERE field_id =
            current_setting(
                'croptrack.notification_test_field_id'
            )::INTEGER
          AND alert_type = 'high_humidity'
          AND severity = 'warning'
          AND status = 'active'
    ),
    1,
    'Humidity severity changes to Warning'
);


-- ============================================================
-- TEST 14-17: AUTOMATIC NOTIFICATION RESOLUTION
-- ============================================================

UPDATE public.sensor_readings
SET read_at = clock_timestamp() - INTERVAL '61 seconds'
WHERE field_id =
    current_setting(
        'croptrack.notification_test_field_id'
    )::INTEGER;


-- Test 14: Save normal sensor values.

SELECT extensions.is(
    (
        SELECT code
        FROM public.record_sensor_reading(
            current_setting(
                'croptrack.notification_test_field_id'
            )::INTEGER,
            40,
            30,
            70
        )
    ),
    'SAVED',
    'Normal sensor reading is saved'
);


-- Test 15: Active notifications are resolved.

SELECT extensions.is(
    (
        SELECT count(*)::INTEGER
        FROM public.notifications
        WHERE field_id =
            current_setting(
                'croptrack.notification_test_field_id'
            )::INTEGER
          AND status = 'active'
    ),
    0,
    'Notifications resolve when readings return to range'
);


-- Test 16: Resolved notification history is preserved.

SELECT extensions.is(
    (
        SELECT count(*)::INTEGER
        FROM public.notifications
        WHERE field_id =
            current_setting(
                'croptrack.notification_test_field_id'
            )::INTEGER
          AND status = 'resolved'
    ),
    3,
    'All three alert records are preserved as resolved history'
);


-- Test 17: Every resolved alert has a timestamp.

SELECT extensions.is(
    (
        SELECT count(*)::INTEGER
        FROM public.notifications
        WHERE field_id =
            current_setting(
                'croptrack.notification_test_field_id'
            )::INTEGER
          AND status = 'resolved'
          AND resolved_at IS NOT NULL
    ),
    3,
    'Every resolved notification has a resolution timestamp'
);


-- ============================================================
-- TEST 18-20: NEW ALERT CYCLE
-- ============================================================

UPDATE public.sensor_readings
SET read_at = clock_timestamp() - INTERVAL '61 seconds'
WHERE field_id =
    current_setting(
        'croptrack.notification_test_field_id'
    )::INTEGER;


-- Test 18: Save another critical reading.

SELECT extensions.is(
    (
        SELECT code
        FROM public.record_sensor_reading(
            current_setting(
                'croptrack.notification_test_field_id'
            )::INTEGER,
            10,
            50,
            95
        )
    ),
    'SAVED',
    'A new critical reading is saved'
);


-- Test 19: New alert cycle creates new history records.

SELECT extensions.is(
    (
        SELECT count(*)::INTEGER
        FROM public.notifications
        WHERE field_id =
            current_setting(
                'croptrack.notification_test_field_id'
            )::INTEGER
    ),
    6,
    'A new alert cycle creates new history records'
);


-- Test 20: Only one active alert per alert type.

SELECT extensions.is(
    (
        SELECT count(*)::INTEGER
        FROM public.notifications
        WHERE field_id =
            current_setting(
                'croptrack.notification_test_field_id'
            )::INTEGER
          AND status = 'active'
    ),
    3,
    'Only one active notification exists for each alert type'
);


-- ============================================================
-- TEST 21-24: FARMER AUTH LIFECYCLE
-- ============================================================

-- Test 21: Deactivate Farmer through lifecycle RPC.

SELECT extensions.is(
    (
        SELECT code
        FROM public.set_farmer_account_status(
            p_farmer_id := (
                SELECT id
                FROM public.profiles
                WHERE email = 'croptrack-farmer@example.test'
            ),
            p_actor_id := (
                SELECT id
                FROM public.profiles
                WHERE email = 'croptrack-admin@example.test'
            ),
            p_is_active := FALSE
        )
    ),
    'UPDATED',
    'Farmer enters pending_ban state'
);


-- Test 22: Simulate completed Auth ban.

SELECT extensions.is(
    (
        SELECT code
        FROM public.set_farmer_auth_access_state(
            p_farmer_id := (
                SELECT id
                FROM public.profiles
                WHERE email = 'croptrack-farmer@example.test'
            ),
            p_actor_id := (
                SELECT id
                FROM public.profiles
                WHERE email = 'croptrack-admin@example.test'
            ),
            p_expected_is_active := FALSE,
            p_new_auth_access_state := 'banned'
        )
    ),
    'UPDATED',
    'Farmer Auth state becomes banned'
);


-- Test 23: Begin Farmer reactivation.

SELECT extensions.is(
    (
        SELECT code
        FROM public.set_farmer_account_status(
            p_farmer_id := (
                SELECT id
                FROM public.profiles
                WHERE email = 'croptrack-farmer@example.test'
            ),
            p_actor_id := (
                SELECT id
                FROM public.profiles
                WHERE email = 'croptrack-admin@example.test'
            ),
            p_is_active := TRUE
        )
    ),
    'UPDATED',
    'Farmer reactivation begins'
);


-- Test 24: Farmer enters pending_unban state.

SELECT extensions.is(
    (
        SELECT auth_access_state
        FROM public.profiles
        WHERE email = 'croptrack-farmer@example.test'
    ),
    'pending_unban',
    'Farmer remains pending Auth unban'
);


-- ============================================================
-- TEST 25-26: SENSOR ACCESS DURING PENDING AUTH UNBAN
-- ============================================================

UPDATE public.sensor_readings
SET read_at = clock_timestamp() - INTERVAL '61 seconds'
WHERE field_id =
    current_setting(
        'croptrack.notification_test_field_id'
    )::INTEGER;


-- Test 25: Sensor RPC must reject pending_unban Farmer.

SELECT extensions.is(
    (
        SELECT code
        FROM public.record_sensor_reading(
            current_setting(
                'croptrack.notification_test_field_id'
            )::INTEGER,
            40,
            30,
            70
        )
    ),
    'OWNER_INACTIVE',
    'Sensor RPC rejects Farmer while Auth unban is pending'
);


-- Test 26: Rejected reading must not be inserted.

SELECT extensions.is(
    (
        SELECT count(*)::INTEGER
        FROM public.sensor_readings
        WHERE field_id =
            current_setting(
                'croptrack.notification_test_field_id'
            )::INTEGER
    ),
    4,
    'No sensor reading is recorded while Auth unban is pending'
);


-- ============================================================
-- FINISH AND ROLLBACK
-- ============================================================

SELECT * FROM extensions.finish();

ROLLBACK;
