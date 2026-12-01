
BEGIN;

-- We now have 9 database tests.
SELECT extensions.plan(9);

-- =====================================================
-- TEST SETUP: Start from a known account state
-- =====================================================

SET LOCAL ROLE service_role;

-- TEST 1: Deactivate Farmer through the lifecycle RPC.
SELECT extensions.is(
    (
        SELECT code
        FROM public.set_farmer_account_status(
            p_farmer_id := (
                SELECT id FROM public.profiles
                WHERE email = 'croptrack-farmer@example.test'
            ),
            p_actor_id := (
                SELECT id FROM public.profiles
                WHERE email = 'croptrack-admin@example.test'
                  AND is_active IS TRUE
            ),
            p_is_active := FALSE
        )
    ),
    'UPDATED',
    'Farmer enters pending_ban state'
);

-- =====================================================
-- TEST 2: Simulate completed Auth ban
-- =====================================================

SELECT extensions.is(
    (
        SELECT code
        FROM public.set_farmer_auth_access_state(
            p_farmer_id := (
                SELECT id FROM public.profiles
                WHERE email = 'croptrack-farmer@example.test'
            ),
            p_actor_id := (
                SELECT id FROM public.profiles
                WHERE email = 'croptrack-admin@example.test'
            ),
            p_expected_is_active := FALSE,
            p_new_auth_access_state := 'banned'
        )
    ),
    'UPDATED',
    'Farmer Auth state can transition to banned'
);

-- =====================================================
-- TEST 3-5: Begin reactivation
-- =====================================================

SELECT extensions.is(
    (
        SELECT code
        FROM public.set_farmer_account_status(
            p_farmer_id := (
                SELECT id FROM public.profiles
                WHERE email = 'croptrack-farmer@example.test'
            ),
            p_actor_id := (
                SELECT id FROM public.profiles
                WHERE email = 'croptrack-admin@example.test'
                  AND is_active IS TRUE
            ),
            p_is_active := TRUE
        )
    ),
    'UPDATED',
    'Farmer reactivation begins successfully'
);

SELECT extensions.is(
    (
        SELECT auth_access_state
        FROM public.profiles
        WHERE email = 'croptrack-farmer@example.test'
    ),
    'pending_unban',
    'Reactivated Farmer enters pending_unban state'
);

-- Simulate a request from the Farmer.
RESET ROLE;

SELECT set_config(
    'request.jwt.claim.sub',
    (
        SELECT id::text
        FROM public.profiles
        WHERE email = 'croptrack-farmer@example.test'
    ),
    TRUE
);

SET LOCAL ROLE authenticated;

SELECT extensions.ok(
    private.is_active_user() IS FALSE,
    'Farmer must not access data while Auth unban is pending'
);

-- =====================================================
-- TEST 6-7: Complete Auth synchronization
-- =====================================================

RESET ROLE;
SET LOCAL ROLE service_role;

SELECT extensions.is(
    (
        SELECT code
        FROM public.set_farmer_auth_access_state(
            p_farmer_id := (
                SELECT id FROM public.profiles
                WHERE email = 'croptrack-farmer@example.test'
            ),
            p_actor_id := (
                SELECT id FROM public.profiles
                WHERE email = 'croptrack-admin@example.test'
            ),
            p_expected_is_active := TRUE,
            p_new_auth_access_state := 'active'
        )
    ),
    'UPDATED',
    'Farmer Auth state can transition to active'
);

RESET ROLE;

SELECT set_config(
    'request.jwt.claim.sub',
    (
        SELECT id::text
        FROM public.profiles
        WHERE email = 'croptrack-farmer@example.test'
    ),
    TRUE
);

SET LOCAL ROLE authenticated;

SELECT extensions.ok(
    private.is_active_user() IS TRUE,
    'Fully active Farmer can access protected data'
);

-- =====================================================
-- TEST 8-9: Deactivate Farmer again
-- =====================================================

RESET ROLE;
SET LOCAL ROLE service_role;

SELECT extensions.is(
    (
        SELECT code
        FROM public.set_farmer_account_status(
            p_farmer_id := (
                SELECT id FROM public.profiles
                WHERE email = 'croptrack-farmer@example.test'
            ),
            p_actor_id := (
                SELECT id FROM public.profiles
                WHERE email = 'croptrack-admin@example.test'
                  AND is_active IS TRUE
            ),
            p_is_active := FALSE
        )
    ),
    'UPDATED',
    'Farmer can be deactivated again'
);

RESET ROLE;

SELECT set_config(
    'request.jwt.claim.sub',
    (
        SELECT id::text
        FROM public.profiles
        WHERE email = 'croptrack-farmer@example.test'
    ),
    TRUE
);

SET LOCAL ROLE authenticated;

SELECT extensions.ok(
    private.is_active_user() IS FALSE,
    'Deactivated Farmer cannot access protected data'
);

-- Show results and restore original database state.
SELECT * FROM extensions.finish();

ROLLBACK;
