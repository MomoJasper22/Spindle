-- ============================================================================
-- Migration 007: Consolidate Lookup & Junction Tables
--
-- Consolidates 4 tables into `public.appointments` and `public.users` (reducing
-- the active schema from 10 tables to 6 tables):
--   - `service_branches` -> atomic `branch_*` columns on `public.appointments`
--     plus `branch_location` VARCHAR(100) + CHECK on `public.users`
--   - `user_types` -> `users.user_type` VARCHAR(20) + CHECK ('customer'|'technician'|'admin')
--   - `technician_specializations` -> `users.specializations` & `users.proposed_specializations`
--     TEXT[] + 13-category CHECK constraints + GIN index
--   - `admin_permissions` -> `users.admin_permissions` TEXT[] NULL (NULL = full admin)
--     + role/key CHECK constraints
-- Retains all protected `public.users` identity/credential/address columns.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Drop Dependent Views & Changed-Signature / Obsolete RPCs First
-- ----------------------------------------------------------------------------
DROP VIEW IF EXISTS public.v_payment_details;
DROP VIEW IF EXISTS public.v_appointment_details;
DROP VIEW IF EXISTS public.v_repair_details;

DROP FUNCTION IF EXISTS public.rpc_set_admin_permissions(VARCHAR, TEXT[]);
DROP FUNCTION IF EXISTS public.rpc_set_technician_specializations(VARCHAR, TEXT[], TEXT[]);
DROP FUNCTION IF EXISTS public.rpc_create_repair_with_appointment(
  VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, DATE, VARCHAR, TEXT,
  VARCHAR, BOOLEAN, NUMERIC, NUMERIC, VARCHAR, NUMERIC, VARCHAR, VARCHAR, TEXT, BOOLEAN
);

-- ----------------------------------------------------------------------------
-- 2. Add Consolidated Columns to public.users
-- ----------------------------------------------------------------------------
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS user_type VARCHAR(20),
  ADD COLUMN IF NOT EXISTS branch_location VARCHAR(100),
  ADD COLUMN IF NOT EXISTS specializations TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  ADD COLUMN IF NOT EXISTS proposed_specializations TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  ADD COLUMN IF NOT EXISTS admin_permissions TEXT[] NULL;

-- Backfill & sanitize public.users before tightening CHECK / NOT NULL constraints
DO $$
DECLARE
  v_valid_branches CONSTANT TEXT[] := ARRAY[
    'Metro Manila - North (Quezon City)',
    'Metro Manila - Central (Makati / Pasig)',
    'Metro Manila - South (Alabang / Paranaque)',
    'CALABARZON Hub (Sta. Rosa, Laguna)',
    'Central Visayas Hub (Cebu City)',
    'Southern Mindanao Hub (Davao City)'
  ];
  v_valid_cats CONSTANT TEXT[] := ARRAY[
    'Split-Type Aircon',
    'Window-Type Aircon',
    'Inverter Refrigerator',
    'Front-Load Washing Machine',
    'Top-Load Washing Machine',
    'Gas / Induction Range',
    'Commercial Chiller / Freezer',
    'Microwave Oven',
    'Water Dispenser',
    'Television',
    'Clothes Dryer',
    'Electric Fan',
    'Water Heater'
  ];
  v_valid_perms CONSTANT TEXT[] := ARRAY[
    'dashboard',
    'repairs',
    'payments',
    'revenue',
    'technicians',
    'appliances',
    'users'
  ];
BEGIN
  -- 2a. Backfill user_type from user_types / user_type_id
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'user_type_id'
  ) THEN
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'user_types'
    ) THEN
      UPDATE public.users u
      SET user_type = ut.type_name
      FROM public.user_types ut
      WHERE ut.user_type_id = u.user_type_id
        AND (u.user_type IS NULL OR u.user_type NOT IN ('customer', 'technician', 'admin'));
    END IF;

    UPDATE public.users
    SET user_type = CASE user_type_id
      WHEN 'UTP-TECH' THEN 'technician'
      WHEN 'UTP-ADMIN' THEN 'admin'
      ELSE 'customer'
    END
    WHERE user_type IS NULL
       OR user_type NOT IN ('customer', 'technician', 'admin');
  ELSE
    UPDATE public.users
    SET user_type = 'customer'
    WHERE user_type IS NULL
       OR user_type NOT IN ('customer', 'technician', 'admin');
  END IF;

  -- 2b. Backfill branch_location from service_branches via branch_id
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'branch_id'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'service_branches'
  ) THEN
    UPDATE public.users u
    SET branch_location = sb.branch_name
    FROM public.service_branches sb
    WHERE u.branch_id IS NOT NULL
      AND sb.branch_id = u.branch_id
      AND u.branch_location IS NULL;
  END IF;

  UPDATE public.users
  SET branch_location = NULL
  WHERE branch_location IS NOT NULL
    AND NOT (branch_location = ANY(v_valid_branches));

  -- 2c. Backfill specializations & proposed_specializations from technician_specializations
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'technician_specializations'
  ) THEN
    UPDATE public.users u
    SET
      specializations = COALESCE(
        (
          SELECT ARRAY_AGG(ts.category ORDER BY ts.category)
          FROM public.technician_specializations ts
          WHERE ts.technician_id = u.user_id
            AND ts.status = 'assigned'
            AND ts.category = ANY(v_valid_cats)
        ),
        '{}'::TEXT[]
      ),
      proposed_specializations = COALESCE(
        (
          SELECT ARRAY_AGG(ts.category ORDER BY ts.category)
          FROM public.technician_specializations ts
          WHERE ts.technician_id = u.user_id
            AND ts.status = 'proposed'
            AND ts.category = ANY(v_valid_cats)
        ),
        '{}'::TEXT[]
      )
    WHERE u.user_type = 'technician';
  END IF;

  -- Sanitize specialization arrays
  UPDATE public.users
  SET
    specializations = ARRAY(
      SELECT DISTINCT TRIM(s)
      FROM UNNEST(COALESCE(specializations, '{}'::TEXT[])) AS s
      WHERE TRIM(s) = ANY(v_valid_cats)
    ),
    proposed_specializations = ARRAY(
      SELECT DISTINCT TRIM(s)
      FROM UNNEST(COALESCE(proposed_specializations, '{}'::TEXT[])) AS s
      WHERE TRIM(s) = ANY(v_valid_cats)
    );

  -- 2d. Backfill admin_permissions from admin_permissions junction table
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'admin_permissions'
  ) THEN
    UPDATE public.users u
    SET admin_permissions = (
      SELECT ARRAY_AGG(ap.permission ORDER BY ap.permission)
      FROM public.admin_permissions ap
      WHERE ap.admin_id = u.user_id
        AND ap.permission = ANY(v_valid_perms)
    )
    WHERE u.user_type = 'admin'
      AND u.is_system_admin = FALSE;
  END IF;

  -- Sanitize admin_permissions so CHECK constraints never fail
  UPDATE public.users
  SET admin_permissions = CASE
    WHEN user_type <> 'admin' OR is_system_admin = TRUE THEN NULL
    WHEN admin_permissions IS NULL THEN NULL
    ELSE (
      SELECT CASE
        WHEN cardinality(cleaned) > 0 THEN cleaned
        ELSE NULL
      END
      FROM (
        SELECT ARRAY(
          SELECT DISTINCT TRIM(p)
          FROM UNNEST(admin_permissions) AS p
          WHERE TRIM(p) = ANY(v_valid_perms)
        ) AS cleaned
      ) sub
    )
  END;
END $$;

ALTER TABLE public.users
  ALTER COLUMN user_type SET DEFAULT 'customer',
  ALTER COLUMN user_type SET NOT NULL;

ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS chk_users_user_type,
  DROP CONSTRAINT IF EXISTS chk_users_branch_location,
  DROP CONSTRAINT IF EXISTS chk_users_specializations_valid,
  DROP CONSTRAINT IF EXISTS chk_users_proposed_specializations_valid,
  DROP CONSTRAINT IF EXISTS chk_users_admin_permissions_valid,
  DROP CONSTRAINT IF EXISTS chk_users_admin_permissions_role;

ALTER TABLE public.users
  ADD CONSTRAINT chk_users_user_type
    CHECK (user_type IN ('customer', 'technician', 'admin')),
  ADD CONSTRAINT chk_users_branch_location
    CHECK (
      branch_location IS NULL
      OR branch_location IN (
        'Metro Manila - North (Quezon City)',
        'Metro Manila - Central (Makati / Pasig)',
        'Metro Manila - South (Alabang / Paranaque)',
        'CALABARZON Hub (Sta. Rosa, Laguna)',
        'Central Visayas Hub (Cebu City)',
        'Southern Mindanao Hub (Davao City)'
      )
    ),
  ADD CONSTRAINT chk_users_specializations_valid
    CHECK (
      specializations <@ ARRAY[
        'Split-Type Aircon',
        'Window-Type Aircon',
        'Inverter Refrigerator',
        'Front-Load Washing Machine',
        'Top-Load Washing Machine',
        'Gas / Induction Range',
        'Commercial Chiller / Freezer',
        'Microwave Oven',
        'Water Dispenser',
        'Television',
        'Clothes Dryer',
        'Electric Fan',
        'Water Heater'
      ]::TEXT[]
    ),
  ADD CONSTRAINT chk_users_proposed_specializations_valid
    CHECK (
      proposed_specializations <@ ARRAY[
        'Split-Type Aircon',
        'Window-Type Aircon',
        'Inverter Refrigerator',
        'Front-Load Washing Machine',
        'Top-Load Washing Machine',
        'Gas / Induction Range',
        'Commercial Chiller / Freezer',
        'Microwave Oven',
        'Water Dispenser',
        'Television',
        'Clothes Dryer',
        'Electric Fan',
        'Water Heater'
      ]::TEXT[]
    ),
  ADD CONSTRAINT chk_users_admin_permissions_valid
    CHECK (
      admin_permissions IS NULL
      OR (
        cardinality(admin_permissions) > 0
        AND admin_permissions <@ ARRAY[
          'dashboard',
          'repairs',
          'payments',
          'revenue',
          'technicians',
          'appliances',
          'users'
        ]::TEXT[]
      )
    ),
  ADD CONSTRAINT chk_users_admin_permissions_role
    CHECK ((user_type = 'admin' AND NOT is_system_admin) OR admin_permissions IS NULL);

-- ----------------------------------------------------------------------------
-- 3. Consolidate service_branches Columns into public.appointments
-- ----------------------------------------------------------------------------
ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS branch_name VARCHAR(100),
  ADD COLUMN IF NOT EXISTS branch_region VARCHAR(60),
  ADD COLUMN IF NOT EXISTS branch_street VARCHAR(150),
  ADD COLUMN IF NOT EXISTS branch_barangay VARCHAR(100),
  ADD COLUMN IF NOT EXISTS branch_city VARCHAR(100),
  ADD COLUMN IF NOT EXISTS branch_province VARCHAR(100),
  ADD COLUMN IF NOT EXISTS branch_contact_email VARCHAR(255) NOT NULL DEFAULT 'customersupport@spindle.com',
  ADD COLUMN IF NOT EXISTS branch_contact_phone VARCHAR(25) NOT NULL DEFAULT '09123456789',
  ADD COLUMN IF NOT EXISTS branch_walk_in_days VARCHAR(30) NOT NULL DEFAULT 'Mon-Sat',
  ADD COLUMN IF NOT EXISTS branch_opens_at TIME NOT NULL DEFAULT '08:00:00',
  ADD COLUMN IF NOT EXISTS branch_closes_at TIME NOT NULL DEFAULT '17:00:00';

-- Backfill appointments.branch_name from customer profile branch_location
UPDATE public.appointments ap
SET branch_name = CASE
  WHEN u.branch_location IN (
    'Metro Manila - North (Quezon City)',
    'Metro Manila - Central (Makati / Pasig)',
    'Metro Manila - South (Alabang / Paranaque)',
    'CALABARZON Hub (Sta. Rosa, Laguna)',
    'Central Visayas Hub (Cebu City)',
    'Southern Mindanao Hub (Davao City)'
  ) THEN u.branch_location
  ELSE 'Metro Manila - Central (Makati / Pasig)'
END
FROM public.repair r
JOIN public.users u ON u.user_id = r.customer_id
WHERE ap.ticket_id = r.ticket_id
  AND (
    ap.branch_name IS NULL
    OR ap.branch_name NOT IN (
      'Metro Manila - North (Quezon City)',
      'Metro Manila - Central (Makati / Pasig)',
      'Metro Manila - South (Alabang / Paranaque)',
      'CALABARZON Hub (Sta. Rosa, Laguna)',
      'Central Visayas Hub (Cebu City)',
      'Southern Mindanao Hub (Davao City)'
    )
  );

UPDATE public.appointments
SET branch_name = 'Metro Manila - Central (Makati / Pasig)'
WHERE branch_name IS NULL
   OR branch_name NOT IN (
     'Metro Manila - North (Quezon City)',
     'Metro Manila - Central (Makati / Pasig)',
     'Metro Manila - South (Alabang / Paranaque)',
     'CALABARZON Hub (Sta. Rosa, Laguna)',
     'Central Visayas Hub (Cebu City)',
     'Southern Mindanao Hub (Davao City)'
   );

-- Populate all sibling atomic branch columns consistently
UPDATE public.appointments
SET
  branch_region = CASE branch_name
    WHEN 'CALABARZON Hub (Sta. Rosa, Laguna)' THEN 'CALABARZON'
    WHEN 'Central Visayas Hub (Cebu City)' THEN 'Central Visayas'
    WHEN 'Southern Mindanao Hub (Davao City)' THEN 'Davao Region'
    ELSE 'Metro Manila'
  END,
  branch_street = CASE branch_name
    WHEN 'Metro Manila - North (Quezon City)' THEN 'Timog Ave.'
    WHEN 'Metro Manila - South (Alabang / Paranaque)' THEN 'Alabang-Zapote Rd.'
    WHEN 'CALABARZON Hub (Sta. Rosa, Laguna)' THEN 'Sta. Rosa - Tagaytay Rd.'
    WHEN 'Central Visayas Hub (Cebu City)' THEN 'Gorordo Ave.'
    WHEN 'Southern Mindanao Hub (Davao City)' THEN 'J.P. Laurel Ave.'
    ELSE 'Shaw Blvd.'
  END,
  branch_barangay = CASE branch_name
    WHEN 'Metro Manila - North (Quezon City)' THEN 'Sacred Heart'
    WHEN 'Metro Manila - South (Alabang / Paranaque)' THEN 'Alabang'
    WHEN 'CALABARZON Hub (Sta. Rosa, Laguna)' THEN 'Pulong Sta. Cruz'
    WHEN 'Central Visayas Hub (Cebu City)' THEN 'Lahug'
    WHEN 'Southern Mindanao Hub (Davao City)' THEN 'Bajada'
    ELSE 'Kapitolyo'
  END,
  branch_city = CASE branch_name
    WHEN 'Metro Manila - North (Quezon City)' THEN 'Quezon City'
    WHEN 'Metro Manila - South (Alabang / Paranaque)' THEN 'Muntinlupa City'
    WHEN 'CALABARZON Hub (Sta. Rosa, Laguna)' THEN 'Sta. Rosa'
    WHEN 'Central Visayas Hub (Cebu City)' THEN 'Cebu City'
    WHEN 'Southern Mindanao Hub (Davao City)' THEN 'Davao City'
    ELSE 'Pasig City'
  END,
  branch_province = CASE branch_name
    WHEN 'CALABARZON Hub (Sta. Rosa, Laguna)' THEN 'Laguna'
    WHEN 'Central Visayas Hub (Cebu City)' THEN 'Cebu'
    WHEN 'Southern Mindanao Hub (Davao City)' THEN 'Davao del Sur'
    ELSE 'Metro Manila'
  END,
  branch_contact_email = 'customersupport@spindle.com',
  branch_contact_phone = '09123456789',
  branch_walk_in_days = 'Mon-Sat',
  branch_opens_at = '08:00:00',
  branch_closes_at = '17:00:00';

ALTER TABLE public.appointments
  ALTER COLUMN branch_name SET DEFAULT 'Metro Manila - Central (Makati / Pasig)',
  ALTER COLUMN branch_name SET NOT NULL,
  ALTER COLUMN branch_region SET DEFAULT 'Metro Manila',
  ALTER COLUMN branch_region SET NOT NULL,
  ALTER COLUMN branch_street SET DEFAULT 'Shaw Blvd.',
  ALTER COLUMN branch_street SET NOT NULL,
  ALTER COLUMN branch_barangay SET DEFAULT 'Kapitolyo',
  ALTER COLUMN branch_barangay SET NOT NULL,
  ALTER COLUMN branch_city SET DEFAULT 'Pasig City',
  ALTER COLUMN branch_city SET NOT NULL,
  ALTER COLUMN branch_province SET DEFAULT 'Metro Manila',
  ALTER COLUMN branch_province SET NOT NULL;

ALTER TABLE public.appointments
  DROP CONSTRAINT IF EXISTS chk_appointments_branch_name,
  DROP CONSTRAINT IF EXISTS chk_appointments_branch_region,
  DROP CONSTRAINT IF EXISTS chk_appointments_branch_hours;

ALTER TABLE public.appointments
  ADD CONSTRAINT chk_appointments_branch_name CHECK (
    branch_name IN (
      'Metro Manila - North (Quezon City)',
      'Metro Manila - Central (Makati / Pasig)',
      'Metro Manila - South (Alabang / Paranaque)',
      'CALABARZON Hub (Sta. Rosa, Laguna)',
      'Central Visayas Hub (Cebu City)',
      'Southern Mindanao Hub (Davao City)'
    )
  ),
  ADD CONSTRAINT chk_appointments_branch_region CHECK (
    branch_region IN ('Metro Manila', 'CALABARZON', 'Central Visayas', 'Davao Region')
  ),
  ADD CONSTRAINT chk_appointments_branch_hours CHECK (branch_opens_at < branch_closes_at);

CREATE OR REPLACE FUNCTION public.populate_appointment_branch_details()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_branch_name VARCHAR(100);
BEGIN
  v_branch_name := NULLIF(TRIM(COALESCE(NEW.branch_name, '')), '');

  IF v_branch_name IS NULL AND NEW.ticket_id IS NOT NULL THEN
    SELECT u.branch_location
    INTO v_branch_name
    FROM public.repair r
    JOIN public.users u ON u.user_id = r.customer_id
    WHERE r.ticket_id = NEW.ticket_id;
  END IF;

  IF v_branch_name IS NULL OR v_branch_name NOT IN (
    'Metro Manila - North (Quezon City)',
    'Metro Manila - Central (Makati / Pasig)',
    'Metro Manila - South (Alabang / Paranaque)',
    'CALABARZON Hub (Sta. Rosa, Laguna)',
    'Central Visayas Hub (Cebu City)',
    'Southern Mindanao Hub (Davao City)'
  ) THEN
    v_branch_name := 'Metro Manila - Central (Makati / Pasig)';
  END IF;

  NEW.branch_name := v_branch_name;
  NEW.branch_region := CASE v_branch_name
    WHEN 'CALABARZON Hub (Sta. Rosa, Laguna)' THEN 'CALABARZON'
    WHEN 'Central Visayas Hub (Cebu City)' THEN 'Central Visayas'
    WHEN 'Southern Mindanao Hub (Davao City)' THEN 'Davao Region'
    ELSE 'Metro Manila'
  END;
  NEW.branch_street := CASE v_branch_name
    WHEN 'Metro Manila - North (Quezon City)' THEN 'Timog Ave.'
    WHEN 'Metro Manila - South (Alabang / Paranaque)' THEN 'Alabang-Zapote Rd.'
    WHEN 'CALABARZON Hub (Sta. Rosa, Laguna)' THEN 'Sta. Rosa - Tagaytay Rd.'
    WHEN 'Central Visayas Hub (Cebu City)' THEN 'Gorordo Ave.'
    WHEN 'Southern Mindanao Hub (Davao City)' THEN 'J.P. Laurel Ave.'
    ELSE 'Shaw Blvd.'
  END;
  NEW.branch_barangay := CASE v_branch_name
    WHEN 'Metro Manila - North (Quezon City)' THEN 'Sacred Heart'
    WHEN 'Metro Manila - South (Alabang / Paranaque)' THEN 'Alabang'
    WHEN 'CALABARZON Hub (Sta. Rosa, Laguna)' THEN 'Pulong Sta. Cruz'
    WHEN 'Central Visayas Hub (Cebu City)' THEN 'Lahug'
    WHEN 'Southern Mindanao Hub (Davao City)' THEN 'Bajada'
    ELSE 'Kapitolyo'
  END;
  NEW.branch_city := CASE v_branch_name
    WHEN 'Metro Manila - North (Quezon City)' THEN 'Quezon City'
    WHEN 'Metro Manila - South (Alabang / Paranaque)' THEN 'Muntinlupa City'
    WHEN 'CALABARZON Hub (Sta. Rosa, Laguna)' THEN 'Sta. Rosa'
    WHEN 'Central Visayas Hub (Cebu City)' THEN 'Cebu City'
    WHEN 'Southern Mindanao Hub (Davao City)' THEN 'Davao City'
    ELSE 'Pasig City'
  END;
  NEW.branch_province := CASE v_branch_name
    WHEN 'CALABARZON Hub (Sta. Rosa, Laguna)' THEN 'Laguna'
    WHEN 'Central Visayas Hub (Cebu City)' THEN 'Cebu'
    WHEN 'Southern Mindanao Hub (Davao City)' THEN 'Davao del Sur'
    ELSE 'Metro Manila'
  END;
  NEW.branch_contact_email := COALESCE(NULLIF(TRIM(COALESCE(NEW.branch_contact_email, '')), ''), 'customersupport@spindle.com');
  NEW.branch_contact_phone := COALESCE(NULLIF(TRIM(COALESCE(NEW.branch_contact_phone, '')), ''), '09123456789');
  NEW.branch_walk_in_days := COALESCE(NULLIF(TRIM(COALESCE(NEW.branch_walk_in_days, '')), ''), 'Mon-Sat');
  NEW.branch_opens_at := COALESCE(NEW.branch_opens_at, '08:00:00'::TIME);
  NEW.branch_closes_at := COALESCE(NEW.branch_closes_at, '17:00:00'::TIME);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_appointments_populate_branch ON public.appointments;

CREATE TRIGGER trg_appointments_populate_branch
  BEFORE INSERT OR UPDATE OF branch_name, ticket_id ON public.appointments
  FOR EACH ROW
  EXECUTE FUNCTION public.populate_appointment_branch_details();

-- ----------------------------------------------------------------------------
-- 4. Update Private RBAC, Error Logging, and Notification Helpers
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.current_user_role()
RETURNS VARCHAR(30)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.user_type
  FROM public.users u
  WHERE u.auth_user_id = (select auth.uid())
    AND u.is_active = TRUE
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.is_full_admin(p_user_id VARCHAR DEFAULT NULL)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.user_id = COALESCE(p_user_id, private.current_user_id())
      AND u.user_type = 'admin'
      AND u.is_active = TRUE
      AND u.admin_permissions IS NULL
  );
$$;

CREATE OR REPLACE FUNCTION private.has_admin_permission(
  p_feature TEXT,
  p_user_id VARCHAR DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.user_id = COALESCE(p_user_id, private.current_user_id())
      AND u.user_type = 'admin'
      AND u.is_active = TRUE
      AND (
        u.admin_permissions IS NULL
        OR (p_feature IS NOT NULL AND p_feature = ANY(u.admin_permissions))
      )
  );
$$;

CREATE OR REPLACE FUNCTION private.log_db_error(
  p_source TEXT,
  p_error_code TEXT,
  p_message TEXT,
  p_context JSONB DEFAULT '{}'::jsonb,
  p_user_id VARCHAR DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_admin RECORD;
BEGIN
  FOR v_admin IN
    SELECT u.user_id
    FROM public.users u
    WHERE u.user_type = 'admin'
      AND u.is_active = TRUE
      AND u.admin_permissions IS NULL
  LOOP
    INSERT INTO public.notifications (
      recipient_id,
      actor_id,
      type,
      severity,
      title,
      message,
      entity_type,
      entity_id,
      action_url,
      error_source,
      error_code,
      error_context,
      resolved_at
    ) VALUES (
      v_admin.user_id,
      p_user_id,
      'system_error',
      'error',
      LEFT('System Error: ' || COALESCE(p_source, 'database'), 160),
      COALESCE(p_message, 'Unknown database error'),
      'system',
      NULL,
      '/admin/notifications?tab=errors',
      LEFT(COALESCE(p_source, 'unknown'), 100),
      LEFT(p_error_code, 50),
      COALESCE(p_context, '{}'::jsonb),
      NULL
    );
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$$;

CREATE OR REPLACE FUNCTION private.notify_admins(
  p_actor_id VARCHAR,
  p_required_feature TEXT,
  p_type VARCHAR,
  p_severity VARCHAR,
  p_title VARCHAR,
  p_message TEXT,
  p_entity_type VARCHAR DEFAULT NULL,
  p_entity_id VARCHAR DEFAULT NULL,
  p_action_url TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_admin RECORD;
BEGIN
  FOR v_admin IN
    SELECT u.user_id
    FROM public.users u
    WHERE u.user_type = 'admin'
      AND u.is_active = TRUE
      AND u.user_id <> COALESCE(p_actor_id, '')
      AND (
        p_required_feature IS NULL
        OR u.admin_permissions IS NULL
        OR p_required_feature = ANY(u.admin_permissions)
      )
  LOOP
    PERFORM private.create_notification(
      v_admin.user_id,
      p_actor_id,
      p_type,
      p_severity,
      p_title,
      p_message,
      p_entity_type,
      p_entity_id,
      p_action_url
    );
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  PERFORM private.log_db_error(
    'private.notify_admins',
    SQLSTATE,
    SQLERRM,
    jsonb_build_object('feature', p_required_feature, 'type', p_type, 'entity_id', p_entity_id),
    p_actor_id
  );
END;
$$;

REVOKE EXECUTE ON FUNCTION private.current_user_role() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION private.is_full_admin(VARCHAR) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION private.has_admin_permission(TEXT, VARCHAR) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.log_db_error(TEXT, TEXT, TEXT, JSONB, VARCHAR) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_admins(VARCHAR, TEXT, VARCHAR, VARCHAR, VARCHAR, TEXT, VARCHAR, VARCHAR, TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION private.current_user_role() TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_full_admin(VARCHAR) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.has_admin_permission(TEXT, VARCHAR) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.log_db_error(TEXT, TEXT, TEXT, JSONB, VARCHAR) TO service_role;
GRANT EXECUTE ON FUNCTION private.notify_admins(VARCHAR, TEXT, VARCHAR, VARCHAR, VARCHAR, TEXT, VARCHAR, VARCHAR, TEXT) TO service_role;

-- ----------------------------------------------------------------------------
-- 5. Update Field-Lock Trigger & Users RLS Policies
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_user_field_locks()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_role VARCHAR(30);
  v_caller_id VARCHAR(20);
  v_caller RECORD;
  v_caller_is_full BOOLEAN;
  v_target_is_full BOOLEAN;
BEGIN
  IF (select auth.uid()) IS NULL THEN
    RETURN NEW;
  END IF;

  v_role := private.current_user_role();
  v_caller_id := private.current_user_id();

  IF v_role = 'customer' THEN
    IF NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
       OR NEW.email IS DISTINCT FROM OLD.email
       OR NEW.user_type IS DISTINCT FROM OLD.user_type
       OR NEW.is_system_admin IS DISTINCT FROM OLD.is_system_admin
       OR NEW.admin_permissions IS DISTINCT FROM OLD.admin_permissions
       OR NEW.specializations IS DISTINCT FROM OLD.specializations
       OR NEW.proposed_specializations IS DISTINCT FROM OLD.proposed_specializations
       OR NEW.certification_no IS DISTINCT FROM OLD.certification_no THEN
      RAISE EXCEPTION 'Forbidden: customers cannot modify account identity, role, or privileges.';
    END IF;
  END IF;

  IF v_role = 'technician' THEN
    IF OLD.is_onboarded = FALSE THEN
      IF NEW.user_id IS DISTINCT FROM OLD.user_id
         OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
         OR NEW.email IS DISTINCT FROM OLD.email
         OR NEW.user_type IS DISTINCT FROM OLD.user_type
         OR NEW.is_system_admin IS DISTINCT FROM OLD.is_system_admin
         OR NEW.admin_permissions IS DISTINCT FROM OLD.admin_permissions
         OR NEW.specializations IS DISTINCT FROM OLD.specializations THEN
        RAISE EXCEPTION 'Forbidden: technicians cannot modify account identity, role, or assigned specializations during onboarding.';
      END IF;
    ELSIF NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
       OR NEW.first_name IS DISTINCT FROM OLD.first_name
       OR NEW.middle_name IS DISTINCT FROM OLD.middle_name
       OR NEW.last_name IS DISTINCT FROM OLD.last_name
       OR NEW.email IS DISTINCT FROM OLD.email
       OR NEW.phone IS DISTINCT FROM OLD.phone
       OR NEW.branch_location IS DISTINCT FROM OLD.branch_location
       OR NEW.address_street IS DISTINCT FROM OLD.address_street
       OR NEW.address_barangay IS DISTINCT FROM OLD.address_barangay
       OR NEW.address_city IS DISTINCT FROM OLD.address_city
       OR NEW.address_province IS DISTINCT FROM OLD.address_province
       OR NEW.address_zip_code IS DISTINCT FROM OLD.address_zip_code
       OR NEW.user_type IS DISTINCT FROM OLD.user_type
       OR NEW.is_onboarded IS DISTINCT FROM OLD.is_onboarded
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.is_system_admin IS DISTINCT FROM OLD.is_system_admin
       OR NEW.admin_permissions IS DISTINCT FROM OLD.admin_permissions
       OR NEW.specializations IS DISTINCT FROM OLD.specializations
       OR NEW.proposed_specializations IS DISTINCT FROM OLD.proposed_specializations
       OR NEW.certification_no IS DISTINCT FROM OLD.certification_no THEN
      RAISE EXCEPTION 'Forbidden: technicians may only edit their nickname and profile photo.';
    END IF;
  END IF;

  IF v_role = 'admin' THEN
    SELECT u.user_id, u.is_system_admin
    INTO v_caller
    FROM public.users u
    WHERE u.user_id = v_caller_id;

    v_caller_is_full := private.is_full_admin(v_caller_id);
    v_target_is_full := (OLD.user_type = 'admin' AND OLD.admin_permissions IS NULL);

    IF OLD.is_system_admin = TRUE AND NEW.is_system_admin = FALSE THEN
      RAISE EXCEPTION 'Forbidden: primary System Admin status cannot be revoked.';
    END IF;

    IF OLD.is_system_admin = TRUE AND NEW.admin_permissions IS NOT NULL THEN
      RAISE EXCEPTION 'Forbidden: the primary System Admin privileges cannot be restricted.';
    END IF;

    IF OLD.is_system_admin = TRUE AND v_caller_id <> OLD.user_id AND NOT COALESCE(v_caller.is_system_admin, FALSE) THEN
      IF NEW.is_active IS DISTINCT FROM OLD.is_active
         OR NEW.user_type IS DISTINCT FROM OLD.user_type
         OR NEW.email IS DISTINCT FROM OLD.email
         OR NEW.password IS DISTINCT FROM OLD.password
         OR NEW.admin_permissions IS DISTINCT FROM OLD.admin_permissions THEN
        RAISE EXCEPTION 'Forbidden: critical fields of the primary System Admin cannot be modified.';
      END IF;
    END IF;

    IF NOT v_caller_is_full THEN
      IF OLD.user_id = v_caller_id THEN
        IF NEW.user_id IS DISTINCT FROM OLD.user_id
           OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
           OR NEW.first_name IS DISTINCT FROM OLD.first_name
           OR NEW.middle_name IS DISTINCT FROM OLD.middle_name
           OR NEW.last_name IS DISTINCT FROM OLD.last_name
           OR NEW.email IS DISTINCT FROM OLD.email
           OR NEW.phone IS DISTINCT FROM OLD.phone
           OR NEW.branch_location IS DISTINCT FROM OLD.branch_location
           OR NEW.address_street IS DISTINCT FROM OLD.address_street
           OR NEW.address_barangay IS DISTINCT FROM OLD.address_barangay
           OR NEW.address_city IS DISTINCT FROM OLD.address_city
           OR NEW.address_province IS DISTINCT FROM OLD.address_province
           OR NEW.address_zip_code IS DISTINCT FROM OLD.address_zip_code
           OR NEW.user_type IS DISTINCT FROM OLD.user_type
           OR NEW.admin_permissions IS DISTINCT FROM OLD.admin_permissions
           OR NEW.specializations IS DISTINCT FROM OLD.specializations
           OR NEW.proposed_specializations IS DISTINCT FROM OLD.proposed_specializations
           OR NEW.is_onboarded IS DISTINCT FROM OLD.is_onboarded
           OR NEW.is_active IS DISTINCT FROM OLD.is_active
           OR NEW.is_system_admin IS DISTINCT FROM OLD.is_system_admin THEN
          RAISE EXCEPTION 'Forbidden: limited administrators may only update their profile photo.';
        END IF;
      ELSE
        IF OLD.is_system_admin = TRUE OR v_target_is_full THEN
          RAISE EXCEPTION 'Forbidden: limited administrators cannot modify the System Admin or full-access administrators.';
        END IF;

        IF NEW.user_id IS DISTINCT FROM OLD.user_id
           OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
           OR NEW.email IS DISTINCT FROM OLD.email
           OR NEW.password IS DISTINCT FROM OLD.password
           OR NEW.user_type IS DISTINCT FROM OLD.user_type
           OR NEW.is_system_admin IS DISTINCT FROM OLD.is_system_admin
           OR NEW.admin_permissions IS DISTINCT FROM OLD.admin_permissions
           OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
          RAISE EXCEPTION 'Forbidden: limited administrators cannot edit critical account, role, email, or status fields.';
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP POLICY IF EXISTS users_insert_admin ON public.users;
DROP POLICY IF EXISTS users_update_self_or_admin ON public.users;

CREATE POLICY users_insert_admin
  ON public.users
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (select private.is_admin())
    AND is_system_admin = FALSE
    AND (
      user_type <> 'admin'
      OR (select private.is_full_admin())
    )
  );

CREATE POLICY users_update_self_or_admin
  ON public.users
  FOR UPDATE
  TO authenticated
  USING (
    (select private.is_admin())
    OR (auth_user_id = (select auth.uid()) AND is_active = TRUE)
  )
  WITH CHECK (
    (select private.is_admin())
    OR (
      auth_user_id = (select auth.uid())
      AND user_type = (select private.current_user_role())
    )
  );

-- ----------------------------------------------------------------------------
-- 6. Recreate Consolidated RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.rpc_create_repair_with_appointment(
  p_customer_id VARCHAR(20),
  p_appliance_id VARCHAR(20),
  p_service_type VARCHAR(30),
  p_priority VARCHAR(20) DEFAULT NULL,
  p_issue_description TEXT DEFAULT '',
  p_scheduled_date DATE DEFAULT CURRENT_DATE,
  p_time_slot VARCHAR(30) DEFAULT '08:00 AM - 10:00 AM',
  p_remarks TEXT DEFAULT NULL,
  p_ticket_source VARCHAR(20) DEFAULT 'walk_in',
  p_is_urgent_safety BOOLEAN DEFAULT FALSE,
  p_estimated_cost_php NUMERIC(10,2) DEFAULT NULL,
  p_final_cost_php NUMERIC(10,2) DEFAULT NULL,
  p_technician_id VARCHAR(20) DEFAULT NULL,
  p_initial_payment_amount NUMERIC(10,2) DEFAULT NULL,
  p_initial_payment_method VARCHAR(60) DEFAULT NULL,
  p_initial_payment_reference_no VARCHAR(100) DEFAULT NULL,
  p_initial_payment_remarks TEXT DEFAULT NULL,
  p_verify_initial_payment BOOLEAN DEFAULT FALSE,
  p_branch_name VARCHAR(100) DEFAULT NULL
)
RETURNS TABLE (
  ticket_id VARCHAR(20),
  appointment_id VARCHAR(20),
  payment_id VARCHAR(20)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_caller_id VARCHAR(20);
  v_caller_role VARCHAR(30);
  v_appliance RECORD;
  v_appliance_label TEXT;
  v_customer RECORD;
  v_tech_user RECORD;
  v_ticket_id VARCHAR(20);
  v_appointment_id VARCHAR(20);
  v_payment_id VARCHAR(20) := NULL;
  v_ticket_source VARCHAR(20);
  v_priority VARCHAR(20);
  v_estimated_cost NUMERIC(10,2);
  v_final_cost NUMERIC(10,2);
  v_service_fee NUMERIC(10,2);
  v_repair_status VARCHAR(30) := 'pending';
  v_apt_status VARCHAR(30) := 'requested';
  v_slot_conflict_count INT;
  v_clean_ref VARCHAR(100);
  v_bill_cap NUMERIC(10,2);
  v_branch_name VARCHAR(100);
BEGIN
  v_caller_id := private.current_user_id();
  v_caller_role := private.current_user_role();

  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: inactive or unauthenticated user.';
  END IF;

  IF v_caller_role <> 'admin' AND v_caller_id <> p_customer_id THEN
    RAISE EXCEPTION 'Forbidden: customers can only create repair requests for their own account.';
  END IF;

  IF v_caller_role <> 'admin' AND (
    p_technician_id IS NOT NULL
    OR (p_initial_payment_amount IS NOT NULL AND p_initial_payment_amount > 0)
    OR p_final_cost_php IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Forbidden: only administrators can assign technicians or set upfront billing on creation.';
  END IF;

  v_ticket_source := COALESCE(
    NULLIF(TRIM(COALESCE(p_ticket_source, '')), ''),
    CASE WHEN v_caller_role = 'customer' THEN 'app' ELSE 'walk_in' END
  );
  IF v_ticket_source NOT IN ('walk_in', 'phone', 'app') THEN
    RAISE EXCEPTION 'Validation error: invalid ticket source (%).', v_ticket_source;
  END IF;

  IF p_scheduled_date < (NOW() AT TIME ZONE 'Asia/Manila')::DATE THEN
    RAISE EXCEPTION 'Validation error: scheduled date cannot be in the past.';
  END IF;

  SELECT user_id, first_name, last_name, branch_location, is_active
  INTO v_customer
  FROM public.users
  WHERE user_id = p_customer_id
  FOR UPDATE;

  IF NOT FOUND OR v_customer.is_active = FALSE THEN
    RAISE EXCEPTION 'Customer account is not active or does not exist.';
  END IF;

  SELECT appliance_id, customer_id, registration_status, brand, category, model_number, appliance_name
  INTO v_appliance
  FROM public.customer_appliances
  WHERE appliance_id = p_appliance_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Appliance % not found.', p_appliance_id;
  END IF;

  IF v_appliance.customer_id <> p_customer_id THEN
    RAISE EXCEPTION 'Appliance % does not belong to customer %.', p_appliance_id, p_customer_id;
  END IF;

  IF v_appliance.registration_status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot book repair for a cancelled appliance registration.';
  END IF;

  v_appliance_label := COALESCE(
    NULLIF(TRIM(COALESCE(v_appliance.appliance_name, '')), ''),
    v_appliance.brand || ' ' || v_appliance.category
  );

  v_priority := COALESCE(
    NULLIF(TRIM(COALESCE(p_priority, '')), ''),
    public.resolve_repair_priority(
      v_appliance.category,
      p_service_type,
      p_scheduled_date,
      p_issue_description,
      COALESCE(p_is_urgent_safety, FALSE)
    )
  );

  IF v_priority NOT IN ('low', 'normal', 'high', 'urgent') THEN
    RAISE EXCEPTION 'Validation error: invalid priority (%).', v_priority;
  END IF;

  v_service_fee := public.resolve_service_fee_php(p_service_type);

  v_estimated_cost := CASE
    WHEN p_estimated_cost_php IS NOT NULL AND p_estimated_cost_php >= 0 THEN p_estimated_cost_php
    WHEN p_service_type = 'diagnostic' THEN 350.00
    WHEN p_service_type = 'maintenance_cleaning' THEN 1200.00
    WHEN p_service_type = 'installation' THEN 2000.00
    ELSE 1500.00
  END;

  v_final_cost := p_final_cost_php;

  IF p_technician_id IS NOT NULL AND TRIM(p_technician_id) <> '' THEN
    SELECT u.user_id, u.first_name, u.last_name, u.is_active, u.user_type
    INTO v_tech_user
    FROM public.users u
    WHERE u.user_id = p_technician_id
    FOR UPDATE;

    IF NOT FOUND OR v_tech_user.is_active = FALSE OR v_tech_user.user_type <> 'technician' THEN
      RAISE EXCEPTION 'Selected user % is not an active technician.', p_technician_id;
    END IF;

    PERFORM 1
    FROM public.appointments ap
    JOIN public.repair r ON r.ticket_id = ap.ticket_id
    WHERE r.technician_id = p_technician_id
      AND r.scheduled_date = p_scheduled_date
      AND r.status <> 'awaiting_deposit'
      AND ap.appointment_status NOT IN ('cancelled', 'completed')
    ORDER BY ap.appointment_id
    FOR UPDATE OF ap;

    SELECT COUNT(*)::INT
    INTO v_slot_conflict_count
    FROM public.appointments ap
    JOIN public.repair r ON r.ticket_id = ap.ticket_id
    WHERE r.technician_id = p_technician_id
      AND r.scheduled_date = p_scheduled_date
      AND r.status <> 'awaiting_deposit'
      AND ap.time_slot = p_time_slot
      AND ap.appointment_status NOT IN ('cancelled', 'completed');

    IF v_slot_conflict_count > 0 THEN
      RAISE EXCEPTION 'Double-booking conflict: technician already has an appointment on % (%).',
        TO_CHAR(p_scheduled_date, 'Mon DD, YYYY'), p_time_slot;
    END IF;

    v_repair_status := 'assigned';
    v_apt_status := 'confirmed';
  END IF;

  INSERT INTO public.repair (
    customer_id,
    technician_id,
    appliance_id,
    service_type,
    ticket_source,
    is_urgent_safety,
    issue_description,
    status,
    priority,
    estimated_cost_php,
    final_cost_php,
    service_fee_php,
    scheduled_date
  ) VALUES (
    p_customer_id,
    NULLIF(TRIM(COALESCE(p_technician_id, '')), ''),
    p_appliance_id,
    p_service_type,
    v_ticket_source,
    COALESCE(p_is_urgent_safety, FALSE),
    TRIM(p_issue_description),
    v_repair_status,
    v_priority,
    v_estimated_cost,
    v_final_cost,
    v_service_fee,
    p_scheduled_date
  )
  RETURNING public.repair.ticket_id INTO v_ticket_id;

  v_branch_name := COALESCE(
    NULLIF(TRIM(COALESCE(p_branch_name, '')), ''),
    v_customer.branch_location,
    'Metro Manila - Central (Makati / Pasig)'
  );

  INSERT INTO public.appointments (
    ticket_id,
    branch_name,
    time_slot,
    appointment_status,
    remarks
  ) VALUES (
    v_ticket_id,
    v_branch_name,
    p_time_slot,
    v_apt_status,
    NULLIF(TRIM(COALESCE(p_remarks, '')), '')
  )
  RETURNING public.appointments.appointment_id INTO v_appointment_id;

  IF p_initial_payment_amount IS NOT NULL AND p_initial_payment_amount > 0 THEN
    IF p_initial_payment_method IS NULL OR TRIM(p_initial_payment_method) = '' THEN
      RAISE EXCEPTION 'Validation error: initial payment method is required when recording an initial payment.';
    END IF;

    v_clean_ref := NULLIF(TRIM(COALESCE(p_initial_payment_reference_no, '')), '');

    v_bill_cap := COALESCE(v_final_cost, v_estimated_cost);
    IF v_bill_cap IS NOT NULL AND v_bill_cap > 0 AND p_initial_payment_amount > v_bill_cap THEN
      RAISE EXCEPTION 'Overpayment blocked: initial payment exceeds ticket amount of PHP %.',
        TO_CHAR(v_bill_cap, 'FM999,999,990.00');
    END IF;

    INSERT INTO public.payments (
      ticket_id,
      received_by,
      payment_method,
      amount_php,
      installment_no,
      reference_no,
      payment_status,
      payment_type,
      remarks
    ) VALUES (
      v_ticket_id,
      v_caller_id,
      p_initial_payment_method,
      p_initial_payment_amount,
      1,
      v_clean_ref,
      CASE WHEN COALESCE(p_verify_initial_payment, FALSE) THEN 'verified' ELSE 'pending_verification' END,
      CASE WHEN v_bill_cap IS NOT NULL AND p_initial_payment_amount >= v_bill_cap THEN 'full_payment' ELSE 'service_fee' END,
      COALESCE(
        NULLIF(TRIM(COALESCE(p_initial_payment_remarks, '')), ''),
        FORMAT('Service Fee (Non-Refundable PHP %s) collected on ticket creation', TO_CHAR(v_service_fee, 'FM999,999,990.00'))
      )
    )
    RETURNING public.payments.payment_id INTO v_payment_id;
  END IF;

  PERFORM private.create_notification(
    p_customer_id,
    v_caller_id,
    'ticket_created',
    CASE WHEN v_priority = 'urgent' THEN 'warning' ELSE 'info' END,
    CASE
      WHEN p_technician_id IS NOT NULL AND TRIM(p_technician_id) <> ''
        THEN FORMAT('Booking Confirmed & Assigned (%s)', v_ticket_id)
      ELSE FORMAT('Service Ticket Created (%s)', v_ticket_id)
    END,
    FORMAT(
      'Your %s for %s is scheduled on %s (%s).',
      REPLACE(p_service_type, '_', ' '),
      v_appliance_label,
      TO_CHAR(p_scheduled_date, 'Mon DD, YYYY'),
      p_time_slot
    ),
    'repair',
    v_ticket_id,
    '/customer/bookings/' || v_ticket_id
  );

  IF p_technician_id IS NOT NULL AND TRIM(p_technician_id) <> '' THEN
    PERFORM private.create_notification(
      p_technician_id,
      v_caller_id,
      'technician_assigned',
      CASE WHEN v_priority IN ('urgent', 'high') THEN 'warning' ELSE 'info' END,
      FORMAT('New %s Job Assigned (%s)', UPPER(v_priority), v_ticket_id),
      FORMAT(
        '%s %s — %s on %s (%s).',
        v_customer.first_name,
        v_customer.last_name,
        v_appliance_label,
        TO_CHAR(p_scheduled_date, 'Mon DD, YYYY'),
        p_time_slot
      ),
      'repair',
      v_ticket_id,
      '/technician/jobs?ticket=' || v_ticket_id
    );
  END IF;

  IF v_caller_role <> 'admin' THEN
    PERFORM private.notify_admins(
      v_caller_id,
      'repairs',
      'ticket_created',
      CASE WHEN v_priority = 'urgent' THEN 'warning' ELSE 'info' END,
      FORMAT('New %s Ticket (%s)', UPPER(v_priority), v_ticket_id),
      FORMAT(
        '%s %s booked %s for %s on %s (%s).',
        v_customer.first_name,
        v_customer.last_name,
        REPLACE(p_service_type, '_', ' '),
        v_appliance_label,
        TO_CHAR(p_scheduled_date, 'Mon DD, YYYY'),
        p_time_slot
      ),
      'repair',
      v_ticket_id,
      '/admin/repairs?ticket=' || v_ticket_id
    );
  END IF;

  RETURN QUERY SELECT v_ticket_id, v_appointment_id, v_payment_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_create_repair_with_appointment(
  VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, DATE, VARCHAR, TEXT,
  VARCHAR, BOOLEAN, NUMERIC, NUMERIC, VARCHAR, NUMERIC, VARCHAR, VARCHAR, TEXT, BOOLEAN, VARCHAR
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.rpc_create_repair_with_appointment(
  VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, DATE, VARCHAR, TEXT,
  VARCHAR, BOOLEAN, NUMERIC, NUMERIC, VARCHAR, NUMERIC, VARCHAR, VARCHAR, TEXT, BOOLEAN, VARCHAR
) TO authenticated;

CREATE OR REPLACE FUNCTION public.rpc_assign_technician_and_confirm_slot(
  p_ticket_id VARCHAR(20),
  p_technician_id VARCHAR(20),
  p_scheduled_date DATE DEFAULT NULL,
  p_time_slot VARCHAR(30) DEFAULT NULL
)
RETURNS TABLE (
  ticket_id VARCHAR(20),
  appointment_id VARCHAR(20),
  technician_id VARCHAR(20),
  scheduled_date DATE,
  time_slot VARCHAR(30)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_caller_id VARCHAR(20);
  v_caller_role VARCHAR(30);
  v_repair RECORD;
  v_tech_user RECORD;
  v_appointment RECORD;
  v_target_date DATE;
  v_target_slot VARCHAR(30);
  v_slot_conflict_count INT;
  v_prev_tech_id VARCHAR(20);
BEGIN
  v_caller_id := private.current_user_id();
  v_caller_role := private.current_user_role();

  IF v_caller_id IS NULL OR v_caller_role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: only active administrators can assign technicians.';
  END IF;

  SELECT r.ticket_id, r.customer_id, r.technician_id, r.status, r.priority, r.scheduled_date
  INTO v_repair
  FROM public.repair r
  WHERE r.ticket_id = p_ticket_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Repair ticket % not found.', p_ticket_id;
  END IF;

  IF v_repair.status IN ('awaiting_deposit', 'completed', 'cancelled') THEN
    RAISE EXCEPTION 'Cannot assign technician to a % repair ticket.', v_repair.status;
  END IF;

  v_prev_tech_id := v_repair.technician_id;

  SELECT u.user_id, u.first_name, u.last_name, u.is_active, u.user_type
  INTO v_tech_user
  FROM public.users u
  WHERE u.user_id = p_technician_id
  FOR UPDATE;

  IF NOT FOUND OR v_tech_user.is_active = FALSE OR v_tech_user.user_type <> 'technician' THEN
    RAISE EXCEPTION 'Selected user % is not an active technician.', p_technician_id;
  END IF;

  SELECT ap.appointment_id, ap.time_slot, ap.appointment_status
  INTO v_appointment
  FROM public.appointments ap
  WHERE ap.ticket_id = p_ticket_id
    AND ap.appointment_status <> 'cancelled'
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No active appointment found for ticket %.', p_ticket_id;
  END IF;

  v_target_date := COALESCE(p_scheduled_date, v_repair.scheduled_date);
  v_target_slot := COALESCE(p_time_slot, v_appointment.time_slot);

  PERFORM 1
  FROM public.appointments ap
  JOIN public.repair r ON r.ticket_id = ap.ticket_id
  WHERE r.technician_id = p_technician_id
    AND r.scheduled_date = v_target_date
    AND r.status <> 'awaiting_deposit'
    AND ap.appointment_status NOT IN ('cancelled', 'completed')
  ORDER BY ap.appointment_id
  FOR UPDATE OF ap;

  SELECT COUNT(*)::INT
  INTO v_slot_conflict_count
  FROM public.appointments ap
  JOIN public.repair r ON r.ticket_id = ap.ticket_id
  WHERE r.technician_id = p_technician_id
    AND r.scheduled_date = v_target_date
    AND r.status <> 'awaiting_deposit'
    AND ap.time_slot = v_target_slot
    AND ap.appointment_status NOT IN ('cancelled', 'completed')
    AND ap.appointment_id <> v_appointment.appointment_id;

  IF v_slot_conflict_count > 0 THEN
    RAISE EXCEPTION 'Double-booking conflict: technician already has an appointment on % (%).',
      TO_CHAR(v_target_date, 'Mon DD, YYYY'), v_target_slot;
  END IF;

  UPDATE public.repair
  SET technician_id = p_technician_id,
      scheduled_date = v_target_date,
      status = CASE
        WHEN status IN ('pending', 'confirmed') THEN 'assigned'
        ELSE status
      END
  WHERE public.repair.ticket_id = p_ticket_id;

  UPDATE public.appointments
  SET time_slot = v_target_slot,
      appointment_status = CASE
        WHEN appointment_status IN ('requested', 'rescheduled') THEN 'confirmed'
        ELSE appointment_status
      END
  WHERE public.appointments.appointment_id = v_appointment.appointment_id;

  PERFORM private.create_notification(
    v_repair.customer_id,
    v_caller_id,
    'technician_assigned',
    'info',
    FORMAT('Technician Assigned (%s)', p_ticket_id),
    FORMAT(
      '%s %s has been assigned to your visit on %s (%s).',
      v_tech_user.first_name,
      v_tech_user.last_name,
      TO_CHAR(v_target_date, 'Mon DD, YYYY'),
      v_target_slot
    ),
    'repair',
    p_ticket_id,
    '/customer/bookings/' || p_ticket_id
  );

  PERFORM private.create_notification(
    p_technician_id,
    v_caller_id,
    'technician_assigned',
    CASE WHEN v_repair.priority IN ('urgent', 'high') THEN 'warning' ELSE 'info' END,
    FORMAT('New %s Job Assigned (%s)', UPPER(v_repair.priority), p_ticket_id),
    FORMAT(
      'You are scheduled on %s (%s). Open job details to review appliance notes.',
      TO_CHAR(v_target_date, 'Mon DD, YYYY'),
      v_target_slot
    ),
    'repair',
    p_ticket_id,
    '/technician/jobs?ticket=' || p_ticket_id
  );

  IF v_prev_tech_id IS NOT NULL AND v_prev_tech_id <> p_technician_id THEN
    PERFORM private.create_notification(
      v_prev_tech_id,
      v_caller_id,
      'technician_reassigned',
      'info',
      FORMAT('Job Reassigned (%s)', p_ticket_id),
      FORMAT('Dispatch reassigned ticket %s to another technician.', p_ticket_id),
      'repair',
      p_ticket_id,
      '/technician/jobs'
    );
  END IF;

  RETURN QUERY SELECT
    p_ticket_id,
    v_appointment.appointment_id,
    p_technician_id,
    v_target_date,
    v_target_slot;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_admin_dashboard_summary()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id VARCHAR(20);
  v_verified_revenue NUMERIC(14,2) := 0.00;
  v_settled_count INT := 0;
  v_pending_payments INT := 0;
  v_active_repairs INT := 0;
  v_total_repairs INT := 0;
  v_unassigned_repairs INT := 0;
  v_active_techs INT := 0;
  v_pending_appliances INT := 0;
  v_status_counts JSONB := '{}'::JSONB;
BEGIN
  v_caller_id := private.current_user_id();
  IF v_caller_id IS NULL OR NOT private.has_admin_permission('dashboard', v_caller_id) THEN
    RAISE EXCEPTION 'Unauthorized: Executive Summary admin access required.';
  END IF;

  SELECT
    COALESCE(
      SUM(
        CASE
          WHEN p.payment_status IN ('verified', 'refund_requested', 'refunded')
            THEN p.amount_php - (CASE WHEN p.payment_status = 'refunded' THEN COALESCE(p.refund_amount_php, 0.00) ELSE 0.00 END)
          ELSE 0.00
        END
      ),
      0.00
    ),
    COUNT(*) FILTER (WHERE p.payment_status IN ('verified', 'refund_requested', 'refunded'))::INT,
    COUNT(*) FILTER (WHERE p.payment_status = 'pending_verification')::INT
  INTO v_verified_revenue, v_settled_count, v_pending_payments
  FROM public.payments p
  JOIN public.repair r ON r.ticket_id = p.ticket_id
  WHERE r.status <> 'awaiting_deposit'
    AND p.payment_status NOT IN ('awaiting_payment', 'expired');

  SELECT
    COUNT(*) FILTER (WHERE r.status <> 'awaiting_deposit')::INT,
    COUNT(*) FILTER (WHERE r.status NOT IN ('awaiting_deposit', 'completed', 'cancelled'))::INT,
    COUNT(*) FILTER (WHERE r.status NOT IN ('awaiting_deposit', 'completed', 'cancelled') AND r.technician_id IS NULL)::INT,
    JSONB_BUILD_OBJECT(
      'pending', COUNT(*) FILTER (WHERE r.status = 'pending')::INT,
      'confirmed', COUNT(*) FILTER (WHERE r.status = 'confirmed')::INT,
      'assigned', COUNT(*) FILTER (WHERE r.status = 'assigned')::INT,
      'in_progress', COUNT(*) FILTER (WHERE r.status = 'in_progress')::INT,
      'awaiting_payment', COUNT(*) FILTER (WHERE r.status = 'awaiting_payment')::INT,
      'completed', COUNT(*) FILTER (WHERE r.status = 'completed')::INT,
      'cancelled', COUNT(*) FILTER (WHERE r.status = 'cancelled')::INT
    )
  INTO v_total_repairs, v_active_repairs, v_unassigned_repairs, v_status_counts
  FROM public.repair r;

  SELECT COUNT(*)::INT
  INTO v_active_techs
  FROM public.users u
  WHERE u.user_type = 'technician'
    AND u.is_active = TRUE;

  SELECT COUNT(*)::INT
  INTO v_pending_appliances
  FROM public.customer_appliances ca
  WHERE ca.registration_status = 'pending_verification';

  RETURN JSONB_BUILD_OBJECT(
    'verified_revenue_php', v_verified_revenue,
    'settled_payment_count', v_settled_count,
    'active_repairs_count', v_active_repairs,
    'total_repairs_count', v_total_repairs,
    'unassigned_repairs_count', v_unassigned_repairs,
    'active_technicians_count', v_active_techs,
    'pending_appliances_count', v_pending_appliances,
    'pending_payments_count', v_pending_payments,
    'status_counts', v_status_counts
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. Drop Legacy Columns, Helper, Indexes, and Consolidated Tables
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS private.current_user_type_id();

DROP INDEX IF EXISTS public.idx_users_user_type_active;
DROP INDEX IF EXISTS public.idx_users_type_active_created;
DROP INDEX IF EXISTS public.idx_users_branch_id;
DROP INDEX IF EXISTS public.idx_users_search_trgm;
DROP INDEX IF EXISTS public.idx_tech_specs_category_status;
DROP INDEX IF EXISTS public.idx_admin_permissions_permission;

ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS fk_users_branch_id,
  DROP COLUMN IF EXISTS user_type_id,
  DROP COLUMN IF EXISTS branch_id;

DROP TABLE IF EXISTS
  public.admin_permissions,
  public.technician_specializations,
  public.user_types,
  public.service_branches;

-- ----------------------------------------------------------------------------
-- 8. Recreate Indexes on Consolidated Schema
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_users_user_type_active
  ON public.users (user_type, is_active);

CREATE INDEX IF NOT EXISTS idx_users_type_active_created
  ON public.users (user_type, is_active, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_users_branch_location
  ON public.users (branch_location);

CREATE INDEX IF NOT EXISTS idx_users_specializations_gin
  ON public.users USING gin (specializations);

CREATE INDEX IF NOT EXISTS idx_users_search_trgm
  ON public.users
  USING gin (
    (
      COALESCE(user_id, '') || ' ' ||
      COALESCE(first_name, '') || ' ' ||
      COALESCE(last_name, '') || ' ' ||
      COALESCE(email, '') || ' ' ||
      COALESCE(phone, '') || ' ' ||
      COALESCE(branch_location, '')
    ) extensions.gin_trgm_ops
  );

CREATE INDEX IF NOT EXISTS idx_appointments_branch_name
  ON public.appointments (branch_name);

-- ----------------------------------------------------------------------------
-- 9. Recreate Relational Views (6-Table Schema)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_repair_details
WITH (security_invoker = true) AS
SELECT
  r.ticket_id,
  r.customer_id,
  r.technician_id,
  r.appliance_id,
  r.service_type,
  r.issue_description,
  r.diagnostic_notes,
  r.status,
  r.priority,
  r.estimated_cost_php,
  r.final_cost_php,
  r.scheduled_date,
  r.completed_at,
  r.created_at,
  r.updated_at,
  c.first_name AS customer_first_name,
  c.last_name AS customer_last_name,
  c.email AS customer_email,
  c.phone AS customer_phone,
  c.branch_location AS customer_branch,
  c.address_street AS customer_address_street,
  c.address_barangay AS customer_address_barangay,
  c.address_city AS customer_address_city,
  c.address_province AS customer_address_province,
  c.address_zip_code AS customer_address_zip_code,
  t.first_name AS technician_first_name,
  t.last_name AS technician_last_name,
  t.phone AS technician_phone,
  t.branch_location AS technician_branch,
  a.brand AS appliance_brand,
  a.category AS appliance_category,
  a.model_number AS appliance_model_number,
  a.serial_number AS appliance_serial_number,
  a.registration_status AS appliance_registration_status,
  COALESCE(pay_agg.verified_paid_php, 0.00) AS verified_paid_php,
  COALESCE(pay_agg.pending_paid_php, 0.00) AS pending_paid_php,
  COALESCE(pay_agg.payment_count, 0) AS payment_count,
  a.icon AS appliance_icon,
  r.ticket_source,
  r.is_urgent_safety,
  ap.appointment_id,
  ap.time_slot,
  NULLIF(
    CONCAT_WS(
      ', ',
      NULLIF(TRIM(COALESCE(c.address_street, '')), ''),
      CASE
        WHEN NULLIF(TRIM(COALESCE(c.address_barangay, '')), '') IS NOT NULL
          THEN 'Brgy. ' || TRIM(c.address_barangay)
        ELSE NULL
      END,
      NULLIF(TRIM(COALESCE(c.address_city, '')), ''),
      NULLIF(TRIM(COALESCE(c.address_province, '')), ''),
      NULLIF(TRIM(COALESCE(c.address_zip_code, '')), '')
    ),
    ''
  ) AS service_address,
  ap.appointment_status,
  ap.remarks AS appointment_remarks,
  a.appliance_name,
  a.purchase_date_unknown,
  r.service_fee_php,
  COALESCE(pay_agg.refund_requested_php, 0.00) AS refund_requested_php,
  COALESCE(pay_agg.refunded_php, 0.00) AS refunded_php,
  ap.branch_name AS service_branch,
  ap.branch_region AS branch_region
FROM public.repair r
JOIN public.users c ON c.user_id = r.customer_id
LEFT JOIN public.users t ON t.user_id = r.technician_id
JOIN public.customer_appliances a ON a.appliance_id = r.appliance_id
LEFT JOIN public.appointments ap ON ap.ticket_id = r.ticket_id
LEFT JOIN LATERAL (
  SELECT
    SUM(CASE WHEN p.payment_status IN ('verified', 'refund_requested', 'refunded') THEN p.amount_php ELSE 0 END) AS verified_paid_php,
    SUM(CASE WHEN p.payment_status = 'pending_verification' THEN p.amount_php ELSE 0 END) AS pending_paid_php,
    SUM(CASE WHEN p.payment_status = 'refund_requested' THEN p.refund_amount_php ELSE 0 END) AS refund_requested_php,
    SUM(CASE WHEN p.payment_status = 'refunded' THEN p.refund_amount_php ELSE 0 END) AS refunded_php,
    COUNT(p.payment_id)::INT AS payment_count
  FROM public.payments p
  WHERE p.ticket_id = r.ticket_id
    AND p.payment_status NOT IN ('cancelled', 'awaiting_payment', 'expired')
) pay_agg ON TRUE;

CREATE OR REPLACE VIEW public.v_appointment_details
WITH (security_invoker = true) AS
SELECT
  ap.appointment_id,
  ap.ticket_id,
  r.customer_id,
  r.technician_id,
  r.scheduled_date,
  ap.time_slot,
  NULLIF(
    CONCAT_WS(
      ', ',
      NULLIF(TRIM(COALESCE(c.address_street, '')), ''),
      CASE
        WHEN NULLIF(TRIM(COALESCE(c.address_barangay, '')), '') IS NOT NULL
          THEN 'Brgy. ' || TRIM(c.address_barangay)
        ELSE NULL
      END,
      NULLIF(TRIM(COALESCE(c.address_city, '')), ''),
      NULLIF(TRIM(COALESCE(c.address_province, '')), ''),
      NULLIF(TRIM(COALESCE(c.address_zip_code, '')), '')
    ),
    ''
  ) AS service_address,
  ap.appointment_status,
  ap.remarks,
  ap.created_at,
  ap.updated_at,
  r.service_type,
  r.status AS repair_status,
  r.priority AS repair_priority,
  r.issue_description,
  c.first_name AS customer_first_name,
  c.last_name AS customer_last_name,
  c.phone AS customer_phone,
  c.branch_location AS customer_branch,
  t.first_name AS technician_first_name,
  t.last_name AS technician_last_name,
  a.brand AS appliance_brand,
  a.category AS appliance_category,
  a.model_number AS appliance_model_number,
  a.serial_number AS appliance_serial_number,
  r.ticket_source,
  r.is_urgent_safety,
  r.estimated_cost_php,
  r.final_cost_php,
  a.appliance_name,
  a.purchase_date_unknown,
  r.service_fee_php,
  ap.branch_name,
  ap.branch_region,
  ap.branch_street,
  ap.branch_barangay,
  ap.branch_city,
  ap.branch_province,
  ap.branch_contact_email,
  ap.branch_contact_phone,
  ap.branch_walk_in_days,
  ap.branch_opens_at,
  ap.branch_closes_at
FROM public.appointments ap
JOIN public.repair r ON r.ticket_id = ap.ticket_id
JOIN public.users c ON c.user_id = r.customer_id
LEFT JOIN public.users t ON t.user_id = r.technician_id
JOIN public.customer_appliances a ON a.appliance_id = r.appliance_id;

CREATE OR REPLACE VIEW public.v_payment_details
WITH (security_invoker = true) AS
SELECT
  p.payment_id,
  p.ticket_id,
  p.received_by,
  p.payment_method,
  p.amount_php,
  p.installment_no,
  p.payment_date,
  p.reference_no,
  p.payment_status,
  p.remarks,
  p.created_at,
  r.customer_id,
  r.status AS repair_status,
  r.estimated_cost_php,
  r.final_cost_php,
  c.first_name AS customer_first_name,
  c.last_name AS customer_last_name,
  c.branch_location AS customer_branch,
  rb.first_name AS received_by_first_name,
  rb.last_name AS received_by_last_name,
  a.brand AS appliance_brand,
  a.category AS appliance_category,
  a.model_number AS appliance_model_number,
  p.paymongo_checkout_id,
  p.paymongo_payment_id,
  r.ticket_source,
  r.priority AS repair_priority,
  r.service_type,
  a.appliance_name,
  p.payment_type,
  r.service_fee_php,
  p.refund_amount_php,
  p.refund_reason,
  p.refund_reference_no,
  p.refunded_at,
  p.refunded_by
FROM public.payments p
JOIN public.repair r ON r.ticket_id = p.ticket_id
JOIN public.users c ON c.user_id = r.customer_id
LEFT JOIN public.users rb ON rb.user_id = p.received_by
JOIN public.customer_appliances a ON a.appliance_id = r.appliance_id
WHERE p.payment_status NOT IN ('awaiting_payment', 'expired')
  AND r.status <> 'awaiting_deposit';

GRANT SELECT ON public.v_repair_details TO authenticated;
GRANT SELECT ON public.v_appointment_details TO authenticated;
GRANT SELECT ON public.v_payment_details TO authenticated;
