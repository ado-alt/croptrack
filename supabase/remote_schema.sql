


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;


CREATE SCHEMA IF NOT EXISTS "private";


ALTER SCHEMA "private" OWNER TO "postgres";


CREATE SCHEMA IF NOT EXISTS "public";


ALTER SCHEMA "public" OWNER TO "pg_database_owner";


COMMENT ON SCHEMA "public" IS 'standard public schema';



CREATE OR REPLACE FUNCTION "private"."is_active_user"() RETURNS boolean
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles AS p
        WHERE p.id = (SELECT auth.uid())
          AND p.is_active IS TRUE
          AND p.auth_access_state = 'active'
    );
$$;


ALTER FUNCTION "private"."is_active_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."is_admin"() RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.profiles AS p
        WHERE p.id = (SELECT auth.uid())
          AND p.role = 'admin'
    );
$$;


ALTER FUNCTION "private"."is_admin"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."log_profile_status_change"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
    v_actor_id UUID;
    v_actor_text TEXT;
BEGIN
    IF OLD.is_active IS DISTINCT FROM NEW.is_active THEN
        v_actor_text := current_setting('app.croptrack.status_changed_by', TRUE);

        IF v_actor_text IS NOT NULL AND v_actor_text <> '' THEN
            v_actor_id := v_actor_text::UUID;
        ELSE
            v_actor_id := NEW.deactivated_by;
        END IF;

        INSERT INTO public.profile_status_history (
            profile_id,
            action,
            previous_is_active,
            new_is_active,
            auth_access_state,
            changed_by
        )
        VALUES (
            NEW.id,
            CASE WHEN NEW.is_active THEN 'reactivated' ELSE 'deactivated' END,
            OLD.is_active,
            NEW.is_active,
            NEW.auth_access_state,
            v_actor_id
        );
    END IF;

    RETURN NEW;
END;
$$;


ALTER FUNCTION "private"."log_profile_status_change"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."prevent_last_active_admin_change"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
    v_active_admin_count BIGINT;
BEGIN
    PERFORM pg_advisory_xact_lock(74123, 22026);

    IF TG_OP = 'DELETE' THEN
        IF OLD.role = 'admin' THEN
            SELECT count(*)
            INTO v_active_admin_count
            FROM public.profiles
            WHERE role = 'admin'
              AND is_active IS TRUE;

            IF v_active_admin_count <= 1 THEN
                RAISE EXCEPTION 'Cannot remove the last active Admin account';
            END IF;
        END IF;

        RAISE EXCEPTION 'Permanent profile deletion is disabled; deactivate the account instead';
    END IF;

    IF OLD.role = 'admin' AND NEW.role IS DISTINCT FROM 'admin' THEN
        SELECT count(*)
        INTO v_active_admin_count
        FROM public.profiles
        WHERE role = 'admin'
          AND is_active IS TRUE;

        IF v_active_admin_count <= 1 THEN
            RAISE EXCEPTION 'Cannot demote the last active Admin account';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;


ALTER FUNCTION "private"."prevent_last_active_admin_change"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."prevent_profile_status_history_mutation"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
    RAISE EXCEPTION 'profile_status_history is immutable';
END;
$$;


ALTER FUNCTION "private"."prevent_profile_status_history_mutation"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."handle_new_user"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
    INSERT INTO public.profiles (
        id,
        name,
        email,
        role
    )
    VALUES (
        NEW.id,
        LEFT(
            COALESCE(
                NULLIF(
                    TRIM(NEW.raw_user_meta_data ->> 'name'),
                    ''
                ),
                'New Farmer'
            ),
            100
        ),
        NEW.email,
        'farmer'
    );

    RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."handle_new_user"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."record_sensor_reading"("p_field_id" integer, "p_moisture" numeric, "p_temperature" numeric, "p_humidity" numeric DEFAULT NULL::numeric) RETURNS TABLE("ok" boolean, "code" "text", "retry_after_seconds" integer, "reading_id" bigint, "read_at" timestamp with time zone)
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
    v_owner_id UUID;
    v_owner_is_active BOOLEAN;
    v_last_read_at TIMESTAMPTZ;
    v_now TIMESTAMPTZ;
    v_retry_after INTEGER;
    v_reading_id BIGINT;
    v_inserted_at TIMESTAMPTZ;
BEGIN
    IF p_field_id IS NULL OR p_field_id < 1
       OR p_moisture IS NULL OR p_moisture < 0 OR p_moisture > 100
       OR p_temperature IS NULL OR p_temperature < 0 OR p_temperature > 60
       OR (p_humidity IS NOT NULL AND (p_humidity < 0 OR p_humidity > 100)) THEN
        ok := FALSE;
        code := 'INVALID_READING';
        retry_after_seconds := NULL;
        reading_id := NULL;
        read_at := NULL;
        RETURN NEXT;
        RETURN;
    END IF;

    SELECT f.user_id
    INTO v_owner_id
    FROM public.fields AS f
    WHERE f.id = p_field_id
    FOR UPDATE;

    IF NOT FOUND THEN
        ok := FALSE;
        code := 'FIELD_NOT_FOUND';
        retry_after_seconds := NULL;
        reading_id := NULL;
        read_at := NULL;
        RETURN NEXT;
        RETURN;
    END IF;

    IF v_owner_id IS NOT NULL THEN
        SELECT p.is_active
        INTO v_owner_is_active
        FROM public.profiles AS p
        WHERE p.id = v_owner_id
        FOR SHARE;

        IF NOT FOUND OR v_owner_is_active IS DISTINCT FROM TRUE THEN
            ok := FALSE;
            code := 'OWNER_INACTIVE';
            retry_after_seconds := NULL;
            reading_id := NULL;
            read_at := NULL;
            RETURN NEXT;
            RETURN;
        END IF;
    END IF;

    -- Use clock_timestamp after lock acquisition so lock wait time does
    -- not make the 60-second calculation stale.
    v_now := clock_timestamp();

    SELECT sr.read_at
    INTO v_last_read_at
    FROM public.sensor_readings AS sr
    WHERE sr.field_id = p_field_id
    ORDER BY sr.read_at DESC, sr.id DESC
    LIMIT 1;

    IF v_last_read_at IS NOT NULL
       AND v_last_read_at > v_now - INTERVAL '60 seconds' THEN
        v_retry_after := GREATEST(
            1,
            CEIL(EXTRACT(EPOCH FROM ((v_last_read_at + INTERVAL '60 seconds') - v_now)))::INTEGER
        );

        ok := FALSE;
        code := 'RATE_LIMITED';
        retry_after_seconds := v_retry_after;
        reading_id := NULL;
        read_at := NULL;
        RETURN NEXT;
        RETURN;
    END IF;

    INSERT INTO public.sensor_readings AS inserted_reading (
        field_id,
        moisture,
        temperature,
        humidity,
        read_at
    )
    VALUES (
        p_field_id,
        p_moisture,
        p_temperature,
        p_humidity,
        v_now
    )
    RETURNING inserted_reading.id, inserted_reading.read_at
    INTO v_reading_id, v_inserted_at;

    ok := TRUE;
    code := 'SAVED';
    retry_after_seconds := NULL;
    reading_id := v_reading_id;
    read_at := v_inserted_at;
    RETURN NEXT;
END;
$$;


ALTER FUNCTION "public"."record_sensor_reading"("p_field_id" integer, "p_moisture" numeric, "p_temperature" numeric, "p_humidity" numeric) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."rls_auto_enable"() RETURNS "event_trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'pg_catalog'
    AS $$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$$;


ALTER FUNCTION "public"."rls_auto_enable"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_farmer_account_status"("p_farmer_id" "uuid", "p_actor_id" "uuid", "p_is_active" boolean) RETURNS TABLE("ok" boolean, "code" "text", "is_active" boolean, "auth_access_state" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
    v_actor_role TEXT;
    v_target_role TEXT;
    v_current_is_active BOOLEAN;
    v_current_auth_state TEXT;
BEGIN
    IF p_farmer_id IS NULL OR p_actor_id IS NULL OR p_is_active IS NULL THEN
        RETURN QUERY SELECT FALSE, 'INVALID_INPUT', NULL::BOOLEAN, NULL::TEXT;
        RETURN;
    END IF;

    PERFORM pg_advisory_xact_lock(74123, 22026);

    SELECT p.role
    INTO v_actor_role
    FROM public.profiles AS p
    WHERE p.id = p_actor_id
      AND p.is_active IS TRUE
    FOR SHARE;

    IF NOT FOUND OR v_actor_role <> 'admin' THEN
        RETURN QUERY SELECT FALSE, 'ACTOR_NOT_ADMIN', NULL::BOOLEAN, NULL::TEXT;
        RETURN;
    END IF;

    SELECT p.role, p.is_active, p.auth_access_state
    INTO v_target_role, v_current_is_active, v_current_auth_state
    FROM public.profiles AS p
    WHERE p.id = p_farmer_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN QUERY SELECT FALSE, 'FARMER_NOT_FOUND', NULL::BOOLEAN, NULL::TEXT;
        RETURN;
    END IF;

    IF v_target_role <> 'farmer' THEN
        RETURN QUERY SELECT FALSE, 'TARGET_NOT_FARMER', v_current_is_active, v_current_auth_state;
        RETURN;
    END IF;

    -- Same-state calls are intentionally idempotent so a pending Auth
    -- ban/unban can be retried without changing the account status again.
    IF v_current_is_active = p_is_active THEN
        RETURN QUERY SELECT TRUE, 'NO_CHANGE', v_current_is_active, v_current_auth_state;
        RETURN;
    END IF;

    -- Do not allow the opposite transition while an Auth operation is
    -- still pending. Resolve the pending operation first, then retry.
    IF v_current_auth_state IN ('pending_ban', 'pending_unban') THEN
        RETURN QUERY SELECT FALSE, 'AUTH_SYNC_PENDING', v_current_is_active, v_current_auth_state;
        RETURN;
    END IF;

    PERFORM set_config('app.croptrack.status_changed_by', p_actor_id::TEXT, TRUE);

    UPDATE public.profiles AS p
    SET is_active = p_is_active,
        deactivated_at = CASE
            WHEN p_is_active THEN NULL
            ELSE clock_timestamp()
        END,
        deactivated_by = CASE
            WHEN p_is_active THEN NULL
            ELSE p_actor_id
        END,
        auth_access_state = CASE
            WHEN p_is_active THEN 'pending_unban'
            ELSE 'pending_ban'
        END
    WHERE p.id = p_farmer_id;

    RETURN QUERY
    SELECT TRUE, 'UPDATED', p.is_active, p.auth_access_state
    FROM public.profiles AS p
    WHERE p.id = p_farmer_id;
END;
$$;


ALTER FUNCTION "public"."set_farmer_account_status"("p_farmer_id" "uuid", "p_actor_id" "uuid", "p_is_active" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_farmer_auth_access_state"("p_farmer_id" "uuid", "p_actor_id" "uuid", "p_expected_is_active" boolean, "p_new_auth_access_state" "text") RETURNS TABLE("ok" boolean, "code" "text", "auth_access_state" "text")
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
DECLARE
    v_actor_role TEXT;
    v_target_role TEXT;
    v_current_is_active BOOLEAN;
    v_current_auth_state TEXT;
BEGIN
    IF p_farmer_id IS NULL
       OR p_actor_id IS NULL
       OR p_expected_is_active IS NULL
       OR p_new_auth_access_state IS NULL THEN
        RETURN QUERY SELECT FALSE, 'INVALID_INPUT', NULL::TEXT;
        RETURN;
    END IF;

    IF (p_expected_is_active IS TRUE AND p_new_auth_access_state <> 'active')
       OR (p_expected_is_active IS FALSE AND p_new_auth_access_state <> 'banned') THEN
        RETURN QUERY SELECT FALSE, 'INVALID_AUTH_STATE', NULL::TEXT;
        RETURN;
    END IF;

    PERFORM pg_advisory_xact_lock(74123, 22026);

    SELECT p.role
    INTO v_actor_role
    FROM public.profiles AS p
    WHERE p.id = p_actor_id
      AND p.is_active IS TRUE
    FOR SHARE;

    IF NOT FOUND OR v_actor_role <> 'admin' THEN
        RETURN QUERY SELECT FALSE, 'ACTOR_NOT_ADMIN', NULL::TEXT;
        RETURN;
    END IF;

    SELECT p.role, p.is_active, p.auth_access_state
    INTO v_target_role, v_current_is_active, v_current_auth_state
    FROM public.profiles AS p
    WHERE p.id = p_farmer_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN QUERY SELECT FALSE, 'FARMER_NOT_FOUND', NULL::TEXT;
        RETURN;
    END IF;

    IF v_target_role <> 'farmer' THEN
        RETURN QUERY SELECT FALSE, 'TARGET_NOT_FARMER', v_current_auth_state;
        RETURN;
    END IF;

    IF v_current_is_active IS DISTINCT FROM p_expected_is_active THEN
        RETURN QUERY SELECT FALSE, 'STATUS_CHANGED', v_current_auth_state;
        RETURN;
    END IF;

    IF v_current_auth_state = p_new_auth_access_state THEN
        RETURN QUERY SELECT TRUE, 'NO_CHANGE', v_current_auth_state;
        RETURN;
    END IF;

    IF (p_expected_is_active IS TRUE AND v_current_auth_state <> 'pending_unban')
       OR (p_expected_is_active IS FALSE AND v_current_auth_state <> 'pending_ban') THEN
        RETURN QUERY SELECT FALSE, 'AUTH_STATE_NOT_PENDING', v_current_auth_state;
        RETURN;
    END IF;

    UPDATE public.profiles AS p
    SET auth_access_state = p_new_auth_access_state
    WHERE p.id = p_farmer_id;

    RETURN QUERY
    SELECT TRUE, 'UPDATED', p.auth_access_state
    FROM public.profiles AS p
    WHERE p.id = p_farmer_id;
END;
$$;


ALTER FUNCTION "public"."set_farmer_auth_access_state"("p_farmer_id" "uuid", "p_actor_id" "uuid", "p_expected_is_active" boolean, "p_new_auth_access_state" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."sync_profile_email"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
BEGIN
    UPDATE public.profiles
    SET email = NEW.email
    WHERE id = NEW.id;

    RETURN NEW;
END;
$$;


ALTER FUNCTION "public"."sync_profile_email"() OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."crops" (
    "id" integer NOT NULL,
    "field_id" integer NOT NULL,
    "crop_type" character varying(60) NOT NULL,
    "planting_date" "date" NOT NULL,
    "harvest_date" "date",
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "deleted_at" timestamp with time zone,
    "deleted_by" "uuid",
    CONSTRAINT "crops_status_check" CHECK (("status" = ANY (ARRAY['active'::"text", 'completed'::"text"])))
);


ALTER TABLE "public"."crops" OWNER TO "postgres";


COMMENT ON COLUMN "public"."crops"."deleted_at" IS 'Timestamp when this crop production record was soft-deleted; NULL means active.';



COMMENT ON COLUMN "public"."crops"."deleted_by" IS 'Supabase Auth user who soft-deleted this crop production record.';



ALTER TABLE "public"."crops" ALTER COLUMN "id" ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME "public"."crops_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."farm_inputs" (
    "id" integer NOT NULL,
    "field_id" integer NOT NULL,
    "input_date" "date" NOT NULL,
    "type" "text" NOT NULL,
    "item" character varying(100) NOT NULL,
    "amount" character varying(40) NOT NULL,
    "deleted_at" timestamp with time zone,
    "deleted_by" "uuid",
    CONSTRAINT "farm_inputs_type_check" CHECK (("type" = ANY (ARRAY['seed'::"text", 'fertilizer'::"text", 'pesticide'::"text"])))
);


ALTER TABLE "public"."farm_inputs" OWNER TO "postgres";


COMMENT ON COLUMN "public"."farm_inputs"."deleted_at" IS 'Timestamp when this farm input record was soft-deleted; NULL means active.';



COMMENT ON COLUMN "public"."farm_inputs"."deleted_by" IS 'Supabase Auth user who soft-deleted this farm input record.';



ALTER TABLE "public"."farm_inputs" ALTER COLUMN "id" ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME "public"."farm_inputs_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."fields" (
    "id" integer NOT NULL,
    "name" character varying(50) NOT NULL,
    "user_id" "uuid",
    "moisture_min" smallint DEFAULT 30,
    "temp_max" smallint DEFAULT 34,
    CONSTRAINT "fields_moisture_min_check" CHECK ((("moisture_min" >= '-128'::integer) AND ("moisture_min" <= 127))),
    CONSTRAINT "fields_temp_max_check" CHECK ((("temp_max" >= '-128'::integer) AND ("temp_max" <= 127)))
);


ALTER TABLE "public"."fields" OWNER TO "postgres";


ALTER TABLE "public"."fields" ALTER COLUMN "id" ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME "public"."fields_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."profile_status_history" (
    "id" bigint NOT NULL,
    "profile_id" "uuid" NOT NULL,
    "action" "text" NOT NULL,
    "previous_is_active" boolean NOT NULL,
    "new_is_active" boolean NOT NULL,
    "auth_access_state" "text" NOT NULL,
    "changed_by" "uuid",
    "changed_at" timestamp with time zone DEFAULT "clock_timestamp"() NOT NULL,
    CONSTRAINT "profile_status_history_action_check" CHECK (("action" = ANY (ARRAY['deactivated'::"text", 'reactivated'::"text"]))),
    CONSTRAINT "profile_status_history_auth_access_state_check" CHECK (("auth_access_state" = ANY (ARRAY['active'::"text", 'pending_unban'::"text", 'pending_ban'::"text", 'banned'::"text"]))),
    CONSTRAINT "profile_status_history_transition_check" CHECK (("previous_is_active" IS DISTINCT FROM "new_is_active"))
);


ALTER TABLE "public"."profile_status_history" OWNER TO "postgres";


ALTER TABLE "public"."profile_status_history" ALTER COLUMN "id" ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME "public"."profile_status_history_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



CREATE TABLE IF NOT EXISTS "public"."profiles" (
    "id" "uuid" NOT NULL,
    "legacy_user_id" integer,
    "name" character varying(100) NOT NULL,
    "email" character varying(120),
    "role" "text" DEFAULT 'farmer'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "deactivated_at" timestamp with time zone,
    "deactivated_by" "uuid",
    "auth_access_state" "text" DEFAULT 'active'::"text" NOT NULL,
    CONSTRAINT "profiles_account_status_consistency_check" CHECK (((("is_active" IS TRUE) AND ("deactivated_at" IS NULL) AND ("deactivated_by" IS NULL) AND ("auth_access_state" = ANY (ARRAY['active'::"text", 'pending_unban'::"text"]))) OR (("is_active" IS FALSE) AND ("deactivated_at" IS NOT NULL) AND ("auth_access_state" = ANY (ARRAY['pending_ban'::"text", 'banned'::"text"]))))),
    CONSTRAINT "profiles_admin_must_remain_active" CHECK ((("role" <> 'admin'::"text") OR ("is_active" IS TRUE))),
    CONSTRAINT "profiles_role_check" CHECK (("role" = ANY (ARRAY['farmer'::"text", 'admin'::"text"])))
);


ALTER TABLE "public"."profiles" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."sensor_readings" (
    "id" bigint NOT NULL,
    "field_id" integer NOT NULL,
    "moisture" numeric(5,2) NOT NULL,
    "temperature" numeric(4,1) NOT NULL,
    "read_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "humidity" numeric(5,2),
    CONSTRAINT "sensor_readings_humidity_range_check" CHECK ((("humidity" IS NULL) OR (("humidity" >= (0)::numeric) AND ("humidity" <= (100)::numeric)))),
    CONSTRAINT "sensor_readings_moisture_range_check" CHECK ((("moisture" >= (0)::numeric) AND ("moisture" <= (100)::numeric))),
    CONSTRAINT "sensor_readings_temperature_range_check" CHECK ((("temperature" >= (0)::numeric) AND ("temperature" <= (60)::numeric)))
);


ALTER TABLE "public"."sensor_readings" OWNER TO "postgres";


ALTER TABLE "public"."sensor_readings" ALTER COLUMN "id" ADD GENERATED BY DEFAULT AS IDENTITY (
    SEQUENCE NAME "public"."sensor_readings_id_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);



ALTER TABLE ONLY "public"."crops"
    ADD CONSTRAINT "crops_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."farm_inputs"
    ADD CONSTRAINT "farm_inputs_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."fields"
    ADD CONSTRAINT "fields_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profile_status_history"
    ADD CONSTRAINT "profile_status_history_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_email_key" UNIQUE ("email");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_legacy_user_id_key" UNIQUE ("legacy_user_id");



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_pkey" PRIMARY KEY ("id");



ALTER TABLE ONLY "public"."sensor_readings"
    ADD CONSTRAINT "sensor_readings_pkey" PRIMARY KEY ("id");



CREATE INDEX "crops_active_field_planting_date_idx" ON "public"."crops" USING "btree" ("field_id", "planting_date" DESC) WHERE ("deleted_at" IS NULL);



CREATE INDEX "farm_inputs_active_field_input_date_idx" ON "public"."farm_inputs" USING "btree" ("field_id", "input_date" DESC) WHERE ("deleted_at" IS NULL);



CREATE INDEX "idx_crops_field_id" ON "public"."crops" USING "btree" ("field_id");



CREATE INDEX "idx_farm_inputs_field_id" ON "public"."farm_inputs" USING "btree" ("field_id");



CREATE INDEX "idx_fields_user_id" ON "public"."fields" USING "btree" ("user_id");



CREATE INDEX "idx_sensor_readings_field_read_at" ON "public"."sensor_readings" USING "btree" ("field_id", "read_at");



CREATE INDEX "profile_status_history_profile_changed_idx" ON "public"."profile_status_history" USING "btree" ("profile_id", "changed_at" DESC);



CREATE INDEX "profiles_role_active_created_idx" ON "public"."profiles" USING "btree" ("role", "is_active", "created_at" DESC);



CREATE OR REPLACE TRIGGER "profile_status_history_block_truncate" BEFORE TRUNCATE ON "public"."profile_status_history" FOR EACH STATEMENT EXECUTE FUNCTION "private"."prevent_profile_status_history_mutation"();



CREATE OR REPLACE TRIGGER "profile_status_history_block_update_delete" BEFORE DELETE OR UPDATE ON "public"."profile_status_history" FOR EACH ROW EXECUTE FUNCTION "private"."prevent_profile_status_history_mutation"();



CREATE OR REPLACE TRIGGER "profiles_log_status_change" AFTER UPDATE OF "is_active" ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "private"."log_profile_status_change"();



CREATE OR REPLACE TRIGGER "profiles_protect_last_active_admin" BEFORE DELETE OR UPDATE OF "role" ON "public"."profiles" FOR EACH ROW EXECUTE FUNCTION "private"."prevent_last_active_admin_change"();



ALTER TABLE ONLY "public"."crops"
    ADD CONSTRAINT "crops_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."crops"
    ADD CONSTRAINT "crops_field_id_fkey" FOREIGN KEY ("field_id") REFERENCES "public"."fields"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."farm_inputs"
    ADD CONSTRAINT "farm_inputs_deleted_by_fkey" FOREIGN KEY ("deleted_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."farm_inputs"
    ADD CONSTRAINT "farm_inputs_field_id_fkey" FOREIGN KEY ("field_id") REFERENCES "public"."fields"("id") ON DELETE RESTRICT;



ALTER TABLE ONLY "public"."fields"
    ADD CONSTRAINT "fields_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_deactivated_by_fkey" FOREIGN KEY ("deactivated_by") REFERENCES "public"."profiles"("id") ON DELETE SET NULL;



ALTER TABLE ONLY "public"."profiles"
    ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY ("id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;



ALTER TABLE ONLY "public"."sensor_readings"
    ADD CONSTRAINT "sensor_readings_field_id_fkey" FOREIGN KEY ("field_id") REFERENCES "public"."fields"("id") ON DELETE RESTRICT;



CREATE POLICY "Admins can view profile status history" ON "public"."profile_status_history" FOR SELECT TO "authenticated" USING (( SELECT "private"."is_admin"() AS "is_admin"));



CREATE POLICY "Farmers can add crops to own fields" ON "public"."crops" FOR INSERT TO "authenticated" WITH CHECK (((NOT ( SELECT "private"."is_admin"() AS "is_admin")) AND ("deleted_at" IS NULL) AND ("deleted_by" IS NULL) AND (EXISTS ( SELECT 1
   FROM "public"."fields" "f"
  WHERE (("f"."id" = "crops"."field_id") AND ("f"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



CREATE POLICY "Farmers can add inputs to own fields" ON "public"."farm_inputs" FOR INSERT TO "authenticated" WITH CHECK (((NOT ( SELECT "private"."is_admin"() AS "is_admin")) AND ("deleted_at" IS NULL) AND ("deleted_by" IS NULL) AND (EXISTS ( SELECT 1
   FROM "public"."fields" "f"
  WHERE (("f"."id" = "farm_inputs"."field_id") AND ("f"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



CREATE POLICY "Farmers can update crops in own fields" ON "public"."crops" FOR UPDATE TO "authenticated" USING (((NOT ( SELECT "private"."is_admin"() AS "is_admin")) AND ("deleted_at" IS NULL) AND (EXISTS ( SELECT 1
   FROM "public"."fields" "f"
  WHERE (("f"."id" = "crops"."field_id") AND ("f"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))))) WITH CHECK (((NOT ( SELECT "private"."is_admin"() AS "is_admin")) AND (EXISTS ( SELECT 1
   FROM "public"."fields" "f"
  WHERE (("f"."id" = "crops"."field_id") AND ("f"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))) AND ((("deleted_at" IS NULL) AND ("deleted_by" IS NULL)) OR (("deleted_at" IS NOT NULL) AND ("deleted_by" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "Farmers can update inputs in own fields" ON "public"."farm_inputs" FOR UPDATE TO "authenticated" USING (((NOT ( SELECT "private"."is_admin"() AS "is_admin")) AND ("deleted_at" IS NULL) AND (EXISTS ( SELECT 1
   FROM "public"."fields" "f"
  WHERE (("f"."id" = "farm_inputs"."field_id") AND ("f"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))))) WITH CHECK (((NOT ( SELECT "private"."is_admin"() AS "is_admin")) AND (EXISTS ( SELECT 1
   FROM "public"."fields" "f"
  WHERE (("f"."id" = "farm_inputs"."field_id") AND ("f"."user_id" = ( SELECT "auth"."uid"() AS "uid"))))) AND ((("deleted_at" IS NULL) AND ("deleted_by" IS NULL)) OR (("deleted_at" IS NOT NULL) AND ("deleted_by" = ( SELECT "auth"."uid"() AS "uid"))))));



CREATE POLICY "Require active account or admin - crops" ON "public"."crops" AS RESTRICTIVE TO "authenticated" USING ((( SELECT "private"."is_admin"() AS "is_admin") OR ( SELECT "private"."is_active_user"() AS "is_active_user"))) WITH CHECK ((( SELECT "private"."is_admin"() AS "is_admin") OR ( SELECT "private"."is_active_user"() AS "is_active_user")));



CREATE POLICY "Require active account or admin - farm inputs" ON "public"."farm_inputs" AS RESTRICTIVE TO "authenticated" USING ((( SELECT "private"."is_admin"() AS "is_admin") OR ( SELECT "private"."is_active_user"() AS "is_active_user"))) WITH CHECK ((( SELECT "private"."is_admin"() AS "is_admin") OR ( SELECT "private"."is_active_user"() AS "is_active_user")));



CREATE POLICY "Require active account or admin - fields" ON "public"."fields" AS RESTRICTIVE TO "authenticated" USING ((( SELECT "private"."is_admin"() AS "is_admin") OR ( SELECT "private"."is_active_user"() AS "is_active_user"))) WITH CHECK ((( SELECT "private"."is_admin"() AS "is_admin") OR ( SELECT "private"."is_active_user"() AS "is_active_user")));



CREATE POLICY "Require active account or admin - sensor readings" ON "public"."sensor_readings" AS RESTRICTIVE TO "authenticated" USING ((( SELECT "private"."is_admin"() AS "is_admin") OR ( SELECT "private"."is_active_user"() AS "is_active_user"))) WITH CHECK ((( SELECT "private"."is_admin"() AS "is_admin") OR ( SELECT "private"."is_active_user"() AS "is_active_user")));



CREATE POLICY "Users can create permitted fields" ON "public"."fields" FOR INSERT TO "authenticated" WITH CHECK ((("user_id" = ( SELECT "auth"."uid"() AS "uid")) OR "private"."is_admin"()));



CREATE POLICY "Users can delete permitted fields" ON "public"."fields" FOR DELETE TO "authenticated" USING ((("user_id" = ( SELECT "auth"."uid"() AS "uid")) OR "private"."is_admin"()));



CREATE POLICY "Users can update permitted fields" ON "public"."fields" FOR UPDATE TO "authenticated" USING ((("user_id" = ( SELECT "auth"."uid"() AS "uid")) OR "private"."is_admin"())) WITH CHECK ((("user_id" = ( SELECT "auth"."uid"() AS "uid")) OR "private"."is_admin"()));



CREATE POLICY "Users can view permitted crops" ON "public"."crops" FOR SELECT TO "authenticated" USING (("private"."is_admin"() OR (EXISTS ( SELECT 1
   FROM "public"."fields"
  WHERE (("fields"."id" = "crops"."field_id") AND ("fields"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



CREATE POLICY "Users can view permitted farm inputs" ON "public"."farm_inputs" FOR SELECT TO "authenticated" USING (("private"."is_admin"() OR (EXISTS ( SELECT 1
   FROM "public"."fields"
  WHERE (("fields"."id" = "farm_inputs"."field_id") AND ("fields"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



CREATE POLICY "Users can view permitted fields" ON "public"."fields" FOR SELECT TO "authenticated" USING ((("user_id" = ( SELECT "auth"."uid"() AS "uid")) OR "private"."is_admin"()));



CREATE POLICY "Users can view permitted sensor readings" ON "public"."sensor_readings" FOR SELECT TO "authenticated" USING (("private"."is_admin"() OR (EXISTS ( SELECT 1
   FROM "public"."fields"
  WHERE (("fields"."id" = "sensor_readings"."field_id") AND ("fields"."user_id" = ( SELECT "auth"."uid"() AS "uid")))))));



CREATE POLICY "Users can view their own profile" ON "public"."profiles" FOR SELECT TO "authenticated" USING ((("id" = ( SELECT "auth"."uid"() AS "uid")) OR "private"."is_admin"()));



ALTER TABLE "public"."crops" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."farm_inputs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."fields" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."profile_status_history" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."sensor_readings" ENABLE ROW LEVEL SECURITY;


GRANT USAGE ON SCHEMA "private" TO "authenticated";



GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";



REVOKE ALL ON FUNCTION "private"."is_active_user"() FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."is_active_user"() TO "authenticated";



REVOKE ALL ON FUNCTION "private"."is_admin"() FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."is_admin"() TO "authenticated";



REVOKE ALL ON FUNCTION "private"."log_profile_status_change"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "private"."prevent_last_active_admin_change"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "private"."prevent_profile_status_history_mutation"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."handle_new_user"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."record_sensor_reading"("p_field_id" integer, "p_moisture" numeric, "p_temperature" numeric, "p_humidity" numeric) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."record_sensor_reading"("p_field_id" integer, "p_moisture" numeric, "p_temperature" numeric, "p_humidity" numeric) TO "service_role";



REVOKE ALL ON FUNCTION "public"."rls_auto_enable"() FROM PUBLIC;



REVOKE ALL ON FUNCTION "public"."set_farmer_account_status"("p_farmer_id" "uuid", "p_actor_id" "uuid", "p_is_active" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_farmer_account_status"("p_farmer_id" "uuid", "p_actor_id" "uuid", "p_is_active" boolean) TO "service_role";



REVOKE ALL ON FUNCTION "public"."set_farmer_auth_access_state"("p_farmer_id" "uuid", "p_actor_id" "uuid", "p_expected_is_active" boolean, "p_new_auth_access_state" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_farmer_auth_access_state"("p_farmer_id" "uuid", "p_actor_id" "uuid", "p_expected_is_active" boolean, "p_new_auth_access_state" "text") TO "service_role";



REVOKE ALL ON FUNCTION "public"."sync_profile_email"() FROM PUBLIC;



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."crops" TO "service_role";
GRANT SELECT,INSERT,UPDATE ON TABLE "public"."crops" TO "authenticated";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."farm_inputs" TO "service_role";
GRANT SELECT,INSERT,UPDATE ON TABLE "public"."farm_inputs" TO "authenticated";



GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."fields" TO "service_role";
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE "public"."fields" TO "authenticated";



GRANT SELECT ON TABLE "public"."profile_status_history" TO "authenticated";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."profiles" TO "service_role";
GRANT SELECT ON TABLE "public"."profiles" TO "authenticated";



GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLE "public"."sensor_readings" TO "service_role";
GRANT SELECT ON TABLE "public"."sensor_readings" TO "authenticated";



ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";






ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT REFERENCES,TRIGGER,TRUNCATE,MAINTAIN ON TABLES TO "service_role";







