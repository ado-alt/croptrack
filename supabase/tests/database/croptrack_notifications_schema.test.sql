
BEGIN;

-- We have 18 database tests.
SELECT extensions.plan(18);


-- ============================================================
-- TEST 1-2: REQUIRED TABLES
-- ============================================================

SELECT extensions.ok(
    to_regclass('public.notifications') IS NOT NULL,
    'Notifications table exists'
);

SELECT extensions.ok(
    to_regclass('public.notification_reads') IS NOT NULL,
    'Notification reads table exists'
);


-- ============================================================
-- TEST 3-6: FIELD ALERT CONFIGURATION
-- ============================================================

SELECT extensions.ok(
    EXISTS (
        SELECT 1
        FROM pg_attribute
        WHERE attrelid = 'public.fields'::regclass
          AND attname = 'moisture_critical_min'
          AND NOT attisdropped
    ),
    'Critical moisture threshold column exists'
);

SELECT extensions.ok(
    EXISTS (
        SELECT 1
        FROM pg_attribute
        WHERE attrelid = 'public.fields'::regclass
          AND attname = 'temp_critical_max'
          AND NOT attisdropped
    ),
    'Critical temperature threshold column exists'
);

SELECT extensions.ok(
    EXISTS (
        SELECT 1
        FROM pg_attribute
        WHERE attrelid = 'public.fields'::regclass
          AND attname = 'humidity_max'
          AND NOT attisdropped
    ),
    'Humidity warning threshold column exists'
);

SELECT extensions.ok(
    EXISTS (
        SELECT 1
        FROM pg_attribute
        WHERE attrelid = 'public.fields'::regclass
          AND attname = 'humidity_critical_max'
          AND NOT attisdropped
    ),
    'Critical humidity threshold column exists'
);


-- ============================================================
-- TEST 7-8: ROW LEVEL SECURITY
-- ============================================================

SELECT extensions.ok(
    COALESCE(
        (
            SELECT relrowsecurity
            FROM pg_class
            WHERE oid = to_regclass('public.notifications')
        ),
        FALSE
    ),
    'Notifications table has RLS enabled'
);

SELECT extensions.ok(
    COALESCE(
        (
            SELECT relrowsecurity
            FROM pg_class
            WHERE oid = to_regclass('public.notification_reads')
        ),
        FALSE
    ),
    'Notification reads table has RLS enabled'
);


-- ============================================================
-- TEST 9-10: NOTIFICATION ACCESS POLICIES
-- ============================================================

SELECT extensions.ok(
    EXISTS (
        SELECT 1
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'notifications'
          AND policyname =
              'Users can view notifications for permitted fields'
          AND cmd = 'SELECT'
    ),
    'Notifications have a field-scoped SELECT policy'
);

SELECT extensions.ok(
    EXISTS (
        SELECT 1
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'notifications'
          AND policyname =
              'Require active account or admin - notifications'
          AND permissive = 'RESTRICTIVE'
    ),
    'Notifications enforce active-account restrictions'
);


-- ============================================================
-- TEST 11-15: NOTIFICATION READ-STATUS POLICIES
-- ============================================================

SELECT extensions.ok(
    EXISTS (
        SELECT 1
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'notification_reads'
          AND policyname =
              'Users can view permitted notification read states'
          AND cmd = 'SELECT'
    ),
    'Users can view their permitted read states'
);

SELECT extensions.ok(
    EXISTS (
        SELECT 1
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'notification_reads'
          AND policyname =
              'Users can create permitted notification read states'
          AND cmd = 'INSERT'
    ),
    'Users can mark permitted notifications as read'
);

SELECT extensions.ok(
    EXISTS (
        SELECT 1
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'notification_reads'
          AND policyname =
              'Users can update permitted notification read states'
          AND cmd = 'UPDATE'
    ),
    'Users can update their permitted read states'
);

SELECT extensions.ok(
    EXISTS (
        SELECT 1
        FROM pg_attribute
        WHERE attrelid = to_regclass('public.notification_reads')
          AND attname = 'is_read'
          AND NOT attisdropped
    ),
    'Notification reads have an is_read column'
);

SELECT extensions.ok(
    EXISTS (
        SELECT 1
        FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'notification_reads'
          AND policyname =
              'Require active account or admin - notification reads'
          AND permissive = 'RESTRICTIVE'
    ),
    'Notification reads enforce active-account restrictions'
);


-- ============================================================
-- TEST 16: DUPLICATE ACTIVE ALERT PREVENTION
-- ============================================================

SELECT extensions.ok(
    EXISTS (
        SELECT 1
        FROM pg_index i
        JOIN pg_class idx
            ON idx.oid = i.indexrelid
        JOIN pg_class tbl
            ON tbl.oid = i.indrelid
        JOIN pg_namespace ns
            ON ns.oid = tbl.relnamespace
        WHERE ns.nspname = 'public'
          AND tbl.relname = 'notifications'
          AND idx.relname =
              'notifications_one_active_per_field_type_idx'
          AND i.indisunique
          AND i.indpred IS NOT NULL
    ),
    'Duplicate active alerts are prevented by a unique partial index'
);


-- ============================================================
-- TEST 17-18: SUPABASE REALTIME
-- ============================================================

SELECT extensions.ok(
    EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'notifications'
    ),
    'Notifications table is included in Supabase Realtime'
);

SELECT extensions.ok(
    EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'notification_reads'
    ),
    'Notification reads table is included in Supabase Realtime'
);


-- ============================================================
-- FINISH TESTS AND ROLLBACK
-- ============================================================

SELECT * FROM extensions.finish();

ROLLBACK;
