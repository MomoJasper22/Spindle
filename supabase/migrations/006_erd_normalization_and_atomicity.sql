-- ============================================================================
-- Migration 006: ERD Normalization, Atomicity Refactor & Domain Integrity
--
-- Applies 1NF / 2NF / 3NF normalization & removes redundant/non-atomic state:
--   1. Drops dependent relational views and changed-signature RPCs first.
--   2. Extracts 1NF junction tables:
--        - public.technician_specializations (replaces users.specializations &
--          users.proposed_specializations arrays)
--        - public.admin_permissions (replaces users.admin_permissions array;
--          0 rows for an active UTP-ADMIN = full-access admin)
--   3. Normalizes public.service_branches walk-in address & hours into atomic
--      columns (walk_in_street, walk_in_barangay, walk_in_city,
--      walk_in_province, walk_in_days, opens_at, closes_at).
--   4. Normalizes public.users (WITHOUT touching first_name, last_name,
--      middle_name, nickname, password, phone, user_type_id, address_*):
--        - branch_location -> branch_id FK referencing service_branches(branch_id)
--        - avatar_position JSONB -> avatar_offset_x, avatar_offset_y, avatar_zoom
--        - drops redundant array/composite columns
--   5. Constrains customer_appliances.category (13 categories CHECK, no lookup
--      table) and adds UNIQUE(appliance_id, customer_id) for composite FK.
--   6. Adds repair.status 'awaiting_deposit' & composite FK
--      (appliance_id, customer_id) -> customer_appliances(appliance_id, customer_id).
--   7. Normalizes public.appointments to strict 1:1 with repair (UNIQUE ticket_id),
--      dropping copied customer_id, technician_id, scheduled_date and
--      composite service_address (visit uses customer's profile address).
--   8. Eliminates payments.booking_draft JSONB & payments.customer_id by making
--      payments.ticket_id NOT NULL; merges session_kind + payment_mode into
--      payment_type ('service_fee' | 'full_payment' | 'balance'); drops
--      redundant payments.service_fee_php.
--   9. Drops redundant booleans notifications.is_read & notifications.resolved in
--      favor of read_at IS NULL and resolved_at IS NULL with partial indexes.
--  10. Recreates security_invoker views, private RBAC helpers, triggers, RLS
--      policies, and transactional/scalability RPCs + new junction/cleanup RPCs.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Drop Dependent Views & Changed-Signature RPCs Before Column Changes
-- ----------------------------------------------------------------------------
DROP VIEW IF EXISTS public.v_payment_details;
DROP VIEW IF EXISTS public.v_appointment_details;
DROP VIEW IF EXISTS public.v_repair_details;

DROP FUNCTION IF EXISTS public.rpc_create_repair_with_appointment(
  VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, DATE, VARCHAR, TEXT, TEXT,
  VARCHAR, BOOLEAN, NUMERIC, NUMERIC, VARCHAR, NUMERIC, VARCHAR, VARCHAR, TEXT, BOOLEAN
);

-- ----------------------------------------------------------------------------
-- 2. New 1NF Junction Tables: technician_specializations & admin_permissions
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.technician_specializations (
  technician_id VARCHAR(20) NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  category VARCHAR(50) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'assigned',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (technician_id, category),
  CONSTRAINT chk_tech_spec_category CHECK (
    category IN (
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
    )
  ),
  CONSTRAINT chk_tech_spec_status CHECK (status IN ('assigned', 'proposed'))
);

CREATE INDEX IF NOT EXISTS idx_tech_specs_category_status
  ON public.technician_specializations (category, status, technician_id);

CREATE TABLE IF NOT EXISTS public.admin_permissions (
  admin_id VARCHAR(20) NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  permission VARCHAR(30) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (admin_id, permission),
  CONSTRAINT chk_admin_permissions_valid CHECK (
    permission IN (
      'dashboard',
      'repairs',
      'payments',
      'revenue',
      'technicians',
      'appliances',
      'users'
    )
  )
);

CREATE INDEX IF NOT EXISTS idx_admin_permissions_permission
  ON public.admin_permissions (permission, admin_id);

-- Backfill technician_specializations from legacy users array columns
DO $$
DECLARE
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
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'specializations'
  ) THEN
    INSERT INTO public.technician_specializations (technician_id, category, status)
    SELECT u.user_id, TRIM(spec), 'assigned'
    FROM public.users u
    CROSS JOIN LATERAL UNNEST(COALESCE(u.specializations, '{}'::TEXT[])) AS spec
    WHERE u.user_type_id = 'UTP-TECH'
      AND TRIM(spec) = ANY(v_valid_cats)
    ON CONFLICT (technician_id, category) DO NOTHING;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'proposed_specializations'
  ) THEN
    INSERT INTO public.technician_specializations (technician_id, category, status)
    SELECT u.user_id, TRIM(spec), 'proposed'
    FROM public.users u
    CROSS JOIN LATERAL UNNEST(COALESCE(u.proposed_specializations, '{}'::TEXT[])) AS spec
    WHERE u.user_type_id = 'UTP-TECH'
      AND TRIM(spec) = ANY(v_valid_cats)
    ON CONFLICT (technician_id, category) DO NOTHING;
  END IF;
END $$;

-- Backfill admin_permissions from legacy users.admin_permissions array
DO $$
DECLARE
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
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'admin_permissions'
  ) THEN
    INSERT INTO public.admin_permissions (admin_id, permission)
    SELECT u.user_id, TRIM(perm)
    FROM public.users u
    CROSS JOIN LATERAL UNNEST(u.admin_permissions) AS perm
    WHERE u.user_type_id = 'UTP-ADMIN'
      AND u.admin_permissions IS NOT NULL
      AND cardinality(u.admin_permissions) > 0
      AND TRIM(perm) = ANY(v_valid_perms)
    ON CONFLICT (admin_id, permission) DO NOTHING;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Private RBAC Helpers Using Normalized public.admin_permissions
-- ----------------------------------------------------------------------------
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
      AND u.user_type_id = 'UTP-ADMIN'
      AND u.is_active = TRUE
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.admin_permissions ap
    WHERE ap.admin_id = COALESCE(p_user_id, private.current_user_id())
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
      AND u.user_type_id = 'UTP-ADMIN'
      AND u.is_active = TRUE
  )
  AND (
    NOT EXISTS (
      SELECT 1
      FROM public.admin_permissions ap
      WHERE ap.admin_id = COALESCE(p_user_id, private.current_user_id())
    )
    OR (
      p_feature IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.admin_permissions ap
        WHERE ap.admin_id = COALESCE(p_user_id, private.current_user_id())
          AND ap.permission = p_feature
      )
    )
  );
$$;

REVOKE EXECUTE ON FUNCTION private.is_full_admin(VARCHAR) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION private.has_admin_permission(TEXT, VARCHAR) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.is_full_admin(VARCHAR) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.has_admin_permission(TEXT, VARCHAR) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. Atomic Columns on public.service_branches
-- ----------------------------------------------------------------------------
ALTER TABLE public.service_branches
  ADD COLUMN IF NOT EXISTS walk_in_street VARCHAR(150),
  ADD COLUMN IF NOT EXISTS walk_in_barangay VARCHAR(100),
  ADD COLUMN IF NOT EXISTS walk_in_city VARCHAR(100),
  ADD COLUMN IF NOT EXISTS walk_in_province VARCHAR(100),
  ADD COLUMN IF NOT EXISTS walk_in_days VARCHAR(30) NOT NULL DEFAULT 'Mon-Sat',
  ADD COLUMN IF NOT EXISTS opens_at TIME NOT NULL DEFAULT '08:00:00',
  ADD COLUMN IF NOT EXISTS closes_at TIME NOT NULL DEFAULT '17:00:00';

UPDATE public.service_branches
SET
  walk_in_street = CASE branch_id
    WHEN 'BRN-MMN' THEN 'Timog Ave.'
    WHEN 'BRN-MMC' THEN 'Shaw Blvd.'
    WHEN 'BRN-MMS' THEN 'Alabang-Zapote Rd.'
    WHEN 'BRN-CAL' THEN 'Sta. Rosa - Tagaytay Rd.'
    WHEN 'BRN-CEB' THEN 'Gorordo Ave.'
    WHEN 'BRN-DAV' THEN 'J.P. Laurel Ave.'
    ELSE COALESCE(NULLIF(TRIM(walk_in_street), ''), 'Main Service Center')
  END,
  walk_in_barangay = CASE branch_id
    WHEN 'BRN-MMN' THEN 'Sacred Heart'
    WHEN 'BRN-MMC' THEN 'Kapitolyo'
    WHEN 'BRN-MMS' THEN 'Alabang'
    WHEN 'BRN-CAL' THEN 'Pulong Sta. Cruz'
    WHEN 'BRN-CEB' THEN 'Lahug'
    WHEN 'BRN-DAV' THEN 'Bajada'
    ELSE COALESCE(NULLIF(TRIM(walk_in_barangay), ''), 'Central')
  END,
  walk_in_city = CASE branch_id
    WHEN 'BRN-MMN' THEN 'Quezon City'
    WHEN 'BRN-MMC' THEN 'Pasig City'
    WHEN 'BRN-MMS' THEN 'Muntinlupa City'
    WHEN 'BRN-CAL' THEN 'Sta. Rosa'
    WHEN 'BRN-CEB' THEN 'Cebu City'
    WHEN 'BRN-DAV' THEN 'Davao City'
    ELSE COALESCE(NULLIF(TRIM(walk_in_city), ''), branch_name)
  END,
  walk_in_province = CASE branch_id
    WHEN 'BRN-MMN' THEN 'Metro Manila'
    WHEN 'BRN-MMC' THEN 'Metro Manila'
    WHEN 'BRN-MMS' THEN 'Metro Manila'
    WHEN 'BRN-CAL' THEN 'Laguna'
    WHEN 'BRN-CEB' THEN 'Cebu'
    WHEN 'BRN-DAV' THEN 'Davao del Sur'
    ELSE COALESCE(NULLIF(TRIM(walk_in_province), ''), region)
  END;

ALTER TABLE public.service_branches
  ALTER COLUMN walk_in_street SET NOT NULL,
  ALTER COLUMN walk_in_barangay SET NOT NULL,
  ALTER COLUMN walk_in_city SET NOT NULL,
  ALTER COLUMN walk_in_province SET NOT NULL;

ALTER TABLE public.service_branches
  DROP CONSTRAINT IF EXISTS chk_service_branches_hours;

ALTER TABLE public.service_branches
  ADD CONSTRAINT chk_service_branches_hours CHECK (opens_at < closes_at);

ALTER TABLE public.service_branches
  DROP COLUMN IF EXISTS walk_in_address,
  DROP COLUMN IF EXISTS walk_in_hours;

-- ----------------------------------------------------------------------------
-- 5. Normalize public.users (Protected identity/address/phone/password intact)
-- ----------------------------------------------------------------------------
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS branch_id VARCHAR(20),
  ADD COLUMN IF NOT EXISTS avatar_offset_x NUMERIC(5,2) NOT NULL DEFAULT 50.00,
  ADD COLUMN IF NOT EXISTS avatar_offset_y NUMERIC(5,2) NOT NULL DEFAULT 50.00,
  ADD COLUMN IF NOT EXISTS avatar_zoom NUMERIC(4,2) NOT NULL DEFAULT 1.00;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'branch_location'
  ) THEN
    UPDATE public.users u
    SET branch_id = sb.branch_id
    FROM public.service_branches sb
    WHERE u.branch_id IS NULL
      AND sb.branch_name = u.branch_location;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'avatar_position'
  ) THEN
    UPDATE public.users
    SET
      avatar_offset_x = CASE
        WHEN jsonb_typeof(avatar_position) = 'object' AND (avatar_position->>'x') ~ '^-?\d+(\.\d+)?$'
          THEN LEAST(100.00, GREATEST(0.00, (avatar_position->>'x')::NUMERIC(5,2)))
        ELSE 50.00
      END,
      avatar_offset_y = CASE
        WHEN jsonb_typeof(avatar_position) = 'object' AND (avatar_position->>'y') ~ '^-?\d+(\.\d+)?$'
          THEN LEAST(100.00, GREATEST(0.00, (avatar_position->>'y')::NUMERIC(5,2)))
        ELSE 50.00
      END,
      avatar_zoom = CASE
        WHEN jsonb_typeof(avatar_position) = 'object' AND (avatar_position->>'zoom') ~ '^-?\d+(\.\d+)?$'
          THEN LEAST(3.00, GREATEST(1.00, (avatar_position->>'zoom')::NUMERIC(4,2)))
        ELSE 1.00
      END;
  END IF;
END $$;

ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS fk_users_branch_id,
  DROP CONSTRAINT IF EXISTS fk_users_branch_location,
  DROP CONSTRAINT IF EXISTS chk_users_avatar_offset_x,
  DROP CONSTRAINT IF EXISTS chk_users_avatar_offset_y,
  DROP CONSTRAINT IF EXISTS chk_users_avatar_zoom,
  DROP CONSTRAINT IF EXISTS chk_users_admin_permissions_valid;

ALTER TABLE public.users
  ADD CONSTRAINT fk_users_branch_id
    FOREIGN KEY (branch_id) REFERENCES public.service_branches(branch_id)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  ADD CONSTRAINT chk_users_avatar_offset_x
    CHECK (avatar_offset_x >= 0 AND avatar_offset_x <= 100),
  ADD CONSTRAINT chk_users_avatar_offset_y
    CHECK (avatar_offset_y >= 0 AND avatar_offset_y <= 100),
  ADD CONSTRAINT chk_users_avatar_zoom
    CHECK (avatar_zoom >= 1 AND avatar_zoom <= 3);

CREATE INDEX IF NOT EXISTS idx_users_branch_id
  ON public.users (branch_id);

DROP INDEX IF EXISTS public.idx_users_branch_location;

-- Drop dependent policies on public.users that reference users.admin_permissions before dropping columns
DROP POLICY IF EXISTS users_insert_admin ON public.users;
DROP POLICY IF EXISTS users_delete_admin ON public.users;

ALTER TABLE public.users
  DROP COLUMN IF EXISTS branch_location,
  DROP COLUMN IF EXISTS avatar_position,
  DROP COLUMN IF EXISTS admin_permissions,
  DROP COLUMN IF EXISTS specializations,
  DROP COLUMN IF EXISTS proposed_specializations;

-- ----------------------------------------------------------------------------
-- 6. Domain CHECK & Composite Key on public.customer_appliances
-- ----------------------------------------------------------------------------
UPDATE public.customer_appliances
SET category = 'Split-Type Aircon'
WHERE category NOT IN (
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
);

ALTER TABLE public.customer_appliances
  DROP CONSTRAINT IF EXISTS chk_customer_appliances_category_valid,
  DROP CONSTRAINT IF EXISTS uq_customer_appliances_id_customer;

ALTER TABLE public.customer_appliances
  ADD CONSTRAINT chk_customer_appliances_category_valid CHECK (
    category IN (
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
    )
  ),
  ADD CONSTRAINT uq_customer_appliances_id_customer UNIQUE (appliance_id, customer_id);

-- ----------------------------------------------------------------------------
-- 7. public.repair Status ('awaiting_deposit') & Composite Ownership FK
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_con RECORD;
BEGIN
  FOR v_con IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'repair'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%status%'
      AND pg_get_constraintdef(c.oid) ILIKE '%pending%'
  LOOP
    EXECUTE FORMAT('ALTER TABLE public.repair DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.repair
  DROP CONSTRAINT IF EXISTS chk_repair_status,
  DROP CONSTRAINT IF EXISTS fk_repair_appliance_owner;

ALTER TABLE public.repair
  ADD CONSTRAINT chk_repair_status CHECK (
    status IN (
      'awaiting_deposit',
      'pending',
      'confirmed',
      'assigned',
      'in_progress',
      'awaiting_payment',
      'completed',
      'cancelled'
    )
  );

UPDATE public.repair r
SET customer_id = a.customer_id
FROM public.customer_appliances a
WHERE r.appliance_id = a.appliance_id
  AND r.customer_id IS DISTINCT FROM a.customer_id;

ALTER TABLE public.repair
  ADD CONSTRAINT fk_repair_appliance_owner
  FOREIGN KEY (appliance_id, customer_id)
  REFERENCES public.customer_appliances(appliance_id, customer_id)
  ON DELETE RESTRICT;

-- ----------------------------------------------------------------------------
-- 8. public.appointments 1:1 Normalization (No Redundant Columns / Address)
-- ----------------------------------------------------------------------------
DELETE FROM public.appointments a
USING (
  SELECT
    appointment_id,
    ROW_NUMBER() OVER (
      PARTITION BY ticket_id
      ORDER BY (appointment_status = 'cancelled') ASC, created_at DESC, appointment_id DESC
    ) AS rn
  FROM public.appointments
) ranked
WHERE a.appointment_id = ranked.appointment_id
  AND ranked.rn > 1;

DROP POLICY IF EXISTS appointments_select_authorized ON public.appointments;
DROP POLICY IF EXISTS appointments_insert_customer_or_admin ON public.appointments;
DROP POLICY IF EXISTS appointments_update_authorized ON public.appointments;
DROP POLICY IF EXISTS appointments_delete_admin ON public.appointments;

DROP INDEX IF EXISTS public.idx_appointments_ticket_id;
DROP INDEX IF EXISTS public.idx_appointments_customer_id;
DROP INDEX IF EXISTS public.idx_appointments_tech_slot;
DROP INDEX IF EXISTS public.idx_appointments_date_status;
DROP INDEX IF EXISTS public.idx_appointments_tech_date_status;

ALTER TABLE public.appointments
  DROP CONSTRAINT IF EXISTS uq_appointments_ticket_id;

ALTER TABLE public.appointments
  DROP COLUMN IF EXISTS customer_id,
  DROP COLUMN IF EXISTS technician_id,
  DROP COLUMN IF EXISTS scheduled_date,
  DROP COLUMN IF EXISTS service_address;

ALTER TABLE public.appointments
  ADD CONSTRAINT uq_appointments_ticket_id UNIQUE (ticket_id);

CREATE INDEX IF NOT EXISTS idx_appointments_status_slot
  ON public.appointments (appointment_status, time_slot);

-- ----------------------------------------------------------------------------
-- 9. public.payments Normalization (ticket_id NOT NULL, payment_type, drop JSONB)
-- ----------------------------------------------------------------------------
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS payment_type VARCHAR(20);

DO $$
DECLARE
  v_has_mode BOOLEAN;
  v_has_kind BOOLEAN;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'payment_mode'
  ) INTO v_has_mode;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'payments' AND column_name = 'session_kind'
  ) INTO v_has_kind;

  IF v_has_mode AND v_has_kind THEN
    UPDATE public.payments
    SET payment_type = CASE
      WHEN payment_mode = 'full_payment' THEN 'full_payment'
      WHEN session_kind = 'booking_deposit' OR payment_mode = 'down_payment' THEN 'service_fee'
      ELSE 'balance'
    END
    WHERE payment_type IS NULL;
  ELSE
    UPDATE public.payments
    SET payment_type = 'balance'
    WHERE payment_type IS NULL;
  END IF;
END $$;

-- Delete orphaned unpaid draft rows without a linked ticket before tightening NOT NULL
DELETE FROM public.payments
WHERE ticket_id IS NULL;

ALTER TABLE public.payments
  ALTER COLUMN ticket_id SET NOT NULL,
  ALTER COLUMN payment_type SET NOT NULL,
  ALTER COLUMN payment_type SET DEFAULT 'balance';

ALTER TABLE public.payments
  DROP CONSTRAINT IF EXISTS chk_payments_payment_type,
  DROP CONSTRAINT IF EXISTS chk_payments_session_kind,
  DROP CONSTRAINT IF EXISTS chk_payments_payment_mode,
  DROP CONSTRAINT IF EXISTS chk_payments_service_fee_nonneg;

ALTER TABLE public.payments
  ADD CONSTRAINT chk_payments_payment_type
  CHECK (payment_type IN ('service_fee', 'full_payment', 'balance'));

DROP POLICY IF EXISTS payments_select_authorized ON public.payments;
DROP INDEX IF EXISTS public.idx_payments_customer_created;

ALTER TABLE public.payments
  DROP COLUMN IF EXISTS customer_id,
  DROP COLUMN IF EXISTS booking_draft,
  DROP COLUMN IF EXISTS session_kind,
  DROP COLUMN IF EXISTS payment_mode,
  DROP COLUMN IF EXISTS service_fee_php;

-- ----------------------------------------------------------------------------
-- 10. public.notifications Timestamp Normalization (read_at & resolved_at)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'is_read'
  ) THEN
    UPDATE public.notifications
    SET read_at = COALESCE(read_at, created_at)
    WHERE is_read = TRUE AND read_at IS NULL;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'notifications' AND column_name = 'resolved'
  ) THEN
    UPDATE public.notifications
    SET resolved_at = COALESCE(resolved_at, created_at)
    WHERE resolved = TRUE AND resolved_at IS NULL;
  END IF;
END $$;

DROP INDEX IF EXISTS public.idx_notifications_recipient_unread;
DROP INDEX IF EXISTS public.idx_notifications_unresolved_errors;

ALTER TABLE public.notifications
  DROP COLUMN IF EXISTS is_read,
  DROP COLUMN IF EXISTS resolved;

CREATE INDEX IF NOT EXISTS idx_notifications_recipient_unread
  ON public.notifications (recipient_id, created_at DESC)
  WHERE read_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_unresolved_errors
  ON public.notifications (recipient_id, created_at DESC)
  WHERE type = 'system_error' AND resolved_at IS NULL;

-- ----------------------------------------------------------------------------
-- 11. Notification / Error Helpers, Guardrail Triggers & Sync Trigger
-- ----------------------------------------------------------------------------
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
    WHERE u.user_type_id = 'UTP-ADMIN'
      AND u.is_active = TRUE
      AND NOT EXISTS (
        SELECT 1 FROM public.admin_permissions ap
        WHERE ap.admin_id = u.user_id
      )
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
    WHERE u.user_type_id = 'UTP-ADMIN'
      AND u.is_active = TRUE
      AND u.user_id <> COALESCE(p_actor_id, '')
      AND (
        p_required_feature IS NULL
        OR NOT EXISTS (
          SELECT 1 FROM public.admin_permissions ap
          WHERE ap.admin_id = u.user_id
        )
        OR EXISTS (
          SELECT 1 FROM public.admin_permissions ap
          WHERE ap.admin_id = u.user_id
            AND ap.permission = p_required_feature
        )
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

REVOKE ALL ON FUNCTION private.log_db_error(TEXT, TEXT, TEXT, JSONB, VARCHAR) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_admins(VARCHAR, TEXT, VARCHAR, VARCHAR, VARCHAR, TEXT, VARCHAR, VARCHAR, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION private.log_db_error(TEXT, TEXT, TEXT, JSONB, VARCHAR) TO service_role;
GRANT EXECUTE ON FUNCTION private.notify_admins(VARCHAR, TEXT, VARCHAR, VARCHAR, VARCHAR, TEXT, VARCHAR, VARCHAR, TEXT) TO service_role;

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
       OR NEW.user_type_id IS DISTINCT FROM OLD.user_type_id
       OR NEW.is_system_admin IS DISTINCT FROM OLD.is_system_admin
       OR NEW.certification_no IS DISTINCT FROM OLD.certification_no THEN
      RAISE EXCEPTION 'Forbidden: customers cannot modify account identity, role, or privileges.';
    END IF;
  END IF;

  IF v_role = 'technician' THEN
    IF OLD.is_onboarded = TRUE AND (
       NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
       OR NEW.first_name IS DISTINCT FROM OLD.first_name
       OR NEW.middle_name IS DISTINCT FROM OLD.middle_name
       OR NEW.last_name IS DISTINCT FROM OLD.last_name
       OR NEW.email IS DISTINCT FROM OLD.email
       OR NEW.phone IS DISTINCT FROM OLD.phone
       OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
       OR NEW.address_street IS DISTINCT FROM OLD.address_street
       OR NEW.address_barangay IS DISTINCT FROM OLD.address_barangay
       OR NEW.address_city IS DISTINCT FROM OLD.address_city
       OR NEW.address_province IS DISTINCT FROM OLD.address_province
       OR NEW.address_zip_code IS DISTINCT FROM OLD.address_zip_code
       OR NEW.user_type_id IS DISTINCT FROM OLD.user_type_id
       OR NEW.is_onboarded IS DISTINCT FROM OLD.is_onboarded
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.is_system_admin IS DISTINCT FROM OLD.is_system_admin
       OR NEW.certification_no IS DISTINCT FROM OLD.certification_no
    ) THEN
      RAISE EXCEPTION 'Forbidden: technicians may only edit their nickname and profile photo.';
    END IF;
  END IF;

  IF v_role = 'admin' THEN
    SELECT u.user_id, u.is_system_admin
    INTO v_caller
    FROM public.users u
    WHERE u.user_id = v_caller_id;

    v_caller_is_full := private.is_full_admin(v_caller_id);
    v_target_is_full := (OLD.user_type_id = 'UTP-ADMIN' AND private.is_full_admin(OLD.user_id));

    IF OLD.is_system_admin = TRUE AND NEW.is_system_admin = FALSE THEN
      RAISE EXCEPTION 'Forbidden: primary System Admin status cannot be revoked.';
    END IF;

    IF OLD.is_system_admin = TRUE AND v_caller_id <> OLD.user_id AND NOT COALESCE(v_caller.is_system_admin, FALSE) THEN
      IF NEW.is_active IS DISTINCT FROM OLD.is_active
         OR NEW.user_type_id IS DISTINCT FROM OLD.user_type_id
         OR NEW.email IS DISTINCT FROM OLD.email
         OR NEW.password IS DISTINCT FROM OLD.password THEN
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
           OR NEW.branch_id IS DISTINCT FROM OLD.branch_id
           OR NEW.address_street IS DISTINCT FROM OLD.address_street
           OR NEW.address_barangay IS DISTINCT FROM OLD.address_barangay
           OR NEW.address_city IS DISTINCT FROM OLD.address_city
           OR NEW.address_province IS DISTINCT FROM OLD.address_province
           OR NEW.address_zip_code IS DISTINCT FROM OLD.address_zip_code
           OR NEW.user_type_id IS DISTINCT FROM OLD.user_type_id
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
           OR NEW.user_type_id IS DISTINCT FROM OLD.user_type_id
           OR NEW.is_system_admin IS DISTINCT FROM OLD.is_system_admin
           OR NEW.is_active IS DISTINCT FROM OLD.is_active THEN
          RAISE EXCEPTION 'Forbidden: limited administrators cannot edit critical account, role, email, or status fields.';
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_user_delete_locks()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_caller_id VARCHAR(20);
  v_caller_role VARCHAR(30);
BEGIN
  IF OLD.is_system_admin = TRUE THEN
    RAISE EXCEPTION 'Forbidden: the primary System Admin account cannot be deleted.';
  END IF;

  IF (select auth.uid()) IS NULL THEN
    RETURN OLD;
  END IF;

  v_caller_id := private.current_user_id();
  v_caller_role := private.current_user_role();

  IF v_caller_role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: only full-access administrators can delete user accounts.';
  END IF;

  IF NOT private.is_full_admin(v_caller_id) THEN
    RAISE EXCEPTION 'Forbidden: limited administrators cannot delete user accounts.';
  END IF;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_repair_sync_appointment ON public.repair;

CREATE OR REPLACE FUNCTION public.sync_repair_and_appointment()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'cancelled' AND OLD.status IS DISTINCT FROM 'cancelled' THEN
    UPDATE public.appointments
    SET appointment_status = 'cancelled'
    WHERE ticket_id = NEW.ticket_id
      AND appointment_status <> 'cancelled';
  ELSIF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' THEN
    UPDATE public.appointments
    SET appointment_status = 'completed'
    WHERE ticket_id = NEW.ticket_id
      AND appointment_status IN ('requested', 'confirmed', 'rescheduled');
  ELSIF NEW.status IN ('confirmed', 'assigned', 'in_progress', 'awaiting_payment') THEN
    IF NEW.technician_id IS NOT NULL OR NEW.status IS DISTINCT FROM OLD.status THEN
      UPDATE public.appointments
      SET appointment_status = CASE
            WHEN (NEW.technician_id IS NOT NULL OR NEW.status = 'confirmed') AND appointment_status = 'requested'
              THEN 'confirmed'
            ELSE appointment_status
          END
      WHERE ticket_id = NEW.ticket_id
        AND appointment_status NOT IN ('cancelled', 'completed');
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_repair_sync_appointment
  AFTER UPDATE OF status, technician_id ON public.repair
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_repair_and_appointment();

-- ----------------------------------------------------------------------------
-- 12. RLS Policies (Updated & New Tables)
-- ----------------------------------------------------------------------------
ALTER TABLE public.technician_specializations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_permissions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tech_specs_select_authorized ON public.technician_specializations;
CREATE POLICY tech_specs_select_authorized
  ON public.technician_specializations
  FOR SELECT
  TO authenticated
  USING ((select private.can_view_user(technician_id)));

DROP POLICY IF EXISTS admin_permissions_select_authorized ON public.admin_permissions;
CREATE POLICY admin_permissions_select_authorized
  ON public.admin_permissions
  FOR SELECT
  TO authenticated
  USING (
    (select private.is_admin())
    OR admin_id = (select private.current_user_id())
  );

CREATE POLICY users_insert_admin
  ON public.users
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (select private.is_admin())
    AND is_system_admin = FALSE
    AND (
      user_type_id <> 'UTP-ADMIN'
      OR (select private.is_full_admin())
    )
  );

CREATE POLICY users_delete_admin
  ON public.users
  FOR DELETE
  TO authenticated
  USING (
    (select private.is_admin())
    AND is_system_admin = FALSE
    AND (select private.is_full_admin())
  );

DROP POLICY IF EXISTS repair_select_authorized ON public.repair;
CREATE POLICY repair_select_authorized
  ON public.repair
  FOR SELECT
  TO authenticated
  USING (
    customer_id = (select private.current_user_id())
    OR ((select private.is_admin()) AND status <> 'awaiting_deposit')
    OR (technician_id = (select private.current_user_id()) AND status <> 'awaiting_deposit')
  );

DROP POLICY IF EXISTS repair_update_authorized ON public.repair;
CREATE POLICY repair_update_authorized
  ON public.repair
  FOR UPDATE
  TO authenticated
  USING (
    (select private.is_admin())
    OR (
      customer_id = (select private.current_user_id())
      AND status IN ('awaiting_deposit', 'pending', 'confirmed')
    )
    OR (technician_id = (select private.current_user_id()) AND status <> 'awaiting_deposit')
  )
  WITH CHECK (
    (select private.is_admin())
    OR (
      customer_id = (select private.current_user_id())
      AND status IN ('awaiting_deposit', 'pending', 'confirmed', 'cancelled')
    )
    OR (technician_id = (select private.current_user_id()) AND status <> 'awaiting_deposit')
  );

CREATE POLICY appointments_select_authorized
  ON public.appointments
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.repair r
      WHERE r.ticket_id = appointments.ticket_id
        AND (
          r.customer_id = (select private.current_user_id())
          OR ((select private.is_admin()) AND r.status <> 'awaiting_deposit')
          OR (r.technician_id = (select private.current_user_id()) AND r.status <> 'awaiting_deposit')
        )
    )
  );

CREATE POLICY appointments_insert_customer_or_admin
  ON public.appointments
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (select private.is_admin())
    OR EXISTS (
      SELECT 1 FROM public.repair r
      WHERE r.ticket_id = appointments.ticket_id
        AND r.customer_id = (select private.current_user_id())
        AND (select private.current_user_role()) = 'customer'
    )
  );

CREATE POLICY appointments_update_authorized
  ON public.appointments
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.repair r
      WHERE r.ticket_id = appointments.ticket_id
        AND (
          (select private.is_admin())
          OR r.customer_id = (select private.current_user_id())
          OR r.technician_id = (select private.current_user_id())
        )
    )
  )
  WITH CHECK (
    (select private.is_admin())
    OR EXISTS (
      SELECT 1 FROM public.repair r
      WHERE r.ticket_id = appointments.ticket_id
        AND (
          (
            r.customer_id = (select private.current_user_id())
            AND appointment_status IN ('requested', 'rescheduled', 'cancelled')
          )
          OR r.technician_id = (select private.current_user_id())
        )
    )
  );

CREATE POLICY appointments_delete_admin
  ON public.appointments
  FOR DELETE
  TO authenticated
  USING ((select private.is_admin()));

CREATE POLICY payments_select_authorized
  ON public.payments
  FOR SELECT
  TO authenticated
  USING (
    received_by = (select private.current_user_id())
    OR EXISTS (
      SELECT 1 FROM public.repair r
      WHERE r.ticket_id = payments.ticket_id
        AND (
          r.customer_id = (select private.current_user_id())
          OR ((select private.is_admin()) AND r.status <> 'awaiting_deposit')
          OR (r.technician_id = (select private.current_user_id()) AND r.status <> 'awaiting_deposit')
        )
    )
  );

-- ----------------------------------------------------------------------------
-- 13. Recreate Relational Views (security_invoker = true)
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
  cb.branch_name AS customer_branch,
  c.address_street AS customer_address_street,
  c.address_barangay AS customer_address_barangay,
  c.address_city AS customer_address_city,
  c.address_province AS customer_address_province,
  c.address_zip_code AS customer_address_zip_code,
  t.first_name AS technician_first_name,
  t.last_name AS technician_last_name,
  t.phone AS technician_phone,
  tb.branch_name AS technician_branch,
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
  COALESCE(pay_agg.refunded_php, 0.00) AS refunded_php
FROM public.repair r
JOIN public.users c ON c.user_id = r.customer_id
LEFT JOIN public.service_branches cb ON cb.branch_id = c.branch_id
LEFT JOIN public.users t ON t.user_id = r.technician_id
LEFT JOIN public.service_branches tb ON tb.branch_id = t.branch_id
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
  cb.branch_name AS customer_branch,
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
  r.service_fee_php
FROM public.appointments ap
JOIN public.repair r ON r.ticket_id = ap.ticket_id
JOIN public.users c ON c.user_id = r.customer_id
LEFT JOIN public.service_branches cb ON cb.branch_id = c.branch_id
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
  cb.branch_name AS customer_branch,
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
LEFT JOIN public.service_branches cb ON cb.branch_id = c.branch_id
LEFT JOIN public.users rb ON rb.user_id = p.received_by
JOIN public.customer_appliances a ON a.appliance_id = r.appliance_id
WHERE p.payment_status NOT IN ('awaiting_payment', 'expired')
  AND r.status <> 'awaiting_deposit';

-- ----------------------------------------------------------------------------
-- 14. Updated & New Transactional RPCs
-- ----------------------------------------------------------------------------

-- 14.1 rpc_create_repair_with_appointment (no p_service_address, unified payment_type)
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
  p_verify_initial_payment BOOLEAN DEFAULT FALSE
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

  SELECT user_id, first_name, last_name, is_active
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
    SELECT u.user_id, u.first_name, u.last_name, u.is_active, ut.type_name
    INTO v_tech_user
    FROM public.users u
    JOIN public.user_types ut ON ut.user_type_id = u.user_type_id
    WHERE u.user_id = p_technician_id
    FOR UPDATE OF u;

    IF NOT FOUND OR v_tech_user.is_active = FALSE OR v_tech_user.type_name <> 'technician' THEN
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

  INSERT INTO public.appointments (
    ticket_id,
    time_slot,
    appointment_status,
    remarks
  ) VALUES (
    v_ticket_id,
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

-- 14.2 rpc_assign_technician_and_confirm_slot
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

  SELECT u.user_id, u.first_name, u.last_name, u.is_active, ut.type_name
  INTO v_tech_user
  FROM public.users u
  JOIN public.user_types ut ON ut.user_type_id = u.user_type_id
  WHERE u.user_id = p_technician_id
  FOR UPDATE OF u;

  IF NOT FOUND OR v_tech_user.is_active = FALSE OR v_tech_user.type_name <> 'technician' THEN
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
    FORMAT('Job Dispatched: %s (%s)', p_ticket_id, UPPER(v_repair.priority)),
    FORMAT(
      'You are scheduled for %s (%s). Review appliance details and confirm.',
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
      FORMAT('Ticket %s has been reassigned to another technician.', p_ticket_id),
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

-- 14.3 rpc_record_and_verify_payment
CREATE OR REPLACE FUNCTION public.rpc_record_and_verify_payment(
  p_ticket_id VARCHAR(20),
  p_payment_id VARCHAR(20) DEFAULT NULL,
  p_payment_method VARCHAR(60) DEFAULT NULL,
  p_amount_php NUMERIC(10,2) DEFAULT NULL,
  p_installment_no INT DEFAULT NULL,
  p_reference_no VARCHAR(100) DEFAULT NULL,
  p_remarks TEXT DEFAULT NULL,
  p_verify_immediately BOOLEAN DEFAULT FALSE
)
RETURNS TABLE (
  payment_id VARCHAR(20),
  ticket_id VARCHAR(20),
  payment_status VARCHAR(30),
  verified_total_php NUMERIC(10,2),
  repair_status VARCHAR(30)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_caller_id VARCHAR(20);
  v_caller_role VARCHAR(30);
  v_repair RECORD;
  v_payment RECORD;
  v_result_payment_id VARCHAR(20);
  v_result_payment_status VARCHAR(30);
  v_verified_total NUMERIC(10,2);
  v_pending_total NUMERIC(10,2);
  v_new_repair_status VARCHAR(30);
  v_clean_ref VARCHAR(100);
  v_tx_amount NUMERIC(10,2);
BEGIN
  v_caller_id := private.current_user_id();
  v_caller_role := private.current_user_role();

  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: inactive or unauthenticated user.';
  END IF;

  SELECT r.ticket_id, r.customer_id, r.technician_id, r.status, r.service_type, r.final_cost_php, r.estimated_cost_php
  INTO v_repair
  FROM public.repair r
  WHERE r.ticket_id = p_ticket_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Repair ticket % not found.', p_ticket_id;
  END IF;

  IF v_repair.status IN ('cancelled', 'awaiting_deposit') THEN
    RAISE EXCEPTION 'Cannot record or verify payments for a % ticket.', v_repair.status;
  END IF;

  IF p_payment_id IS NOT NULL THEN
    IF v_caller_role <> 'admin' THEN
      RAISE EXCEPTION 'Forbidden: only administrators can verify submitted payments.';
    END IF;

    SELECT p.payment_id, p.ticket_id, p.payment_status, p.amount_php, p.payment_method
    INTO v_payment
    FROM public.payments p
    WHERE p.payment_id = p_payment_id
    FOR UPDATE;

    IF NOT FOUND OR v_payment.ticket_id <> p_ticket_id THEN
      RAISE EXCEPTION 'Payment % not found for ticket %.', p_payment_id, p_ticket_id;
    END IF;

    IF v_payment.payment_status IN ('cancelled', 'expired', 'refunded') THEN
      RAISE EXCEPTION 'Cannot verify a % payment.', v_payment.payment_status;
    END IF;

    IF v_payment.payment_status = 'verified' THEN
      RAISE EXCEPTION 'Payment % is already verified.', p_payment_id;
    END IF;

    UPDATE public.payments
    SET payment_status = 'verified',
        remarks = COALESCE(NULLIF(TRIM(COALESCE(p_remarks, '')), ''), remarks)
    WHERE public.payments.payment_id = p_payment_id;

    v_result_payment_id := p_payment_id;
    v_result_payment_status := 'verified';
    v_tx_amount := v_payment.amount_php;
  ELSE
    IF v_repair.status = 'completed' THEN
      RAISE EXCEPTION 'This repair ticket is already completed and settled.';
    END IF;

    IF p_payment_method IS NULL OR p_amount_php IS NULL OR p_amount_php <= 0 THEN
      RAISE EXCEPTION 'Validation error: payment method and positive amount are required.';
    END IF;

    IF v_caller_role = 'customer' AND v_repair.customer_id <> v_caller_id THEN
      RAISE EXCEPTION 'Forbidden: you can only submit payments for your own repair tickets.';
    ELSIF v_caller_role = 'technician' AND v_repair.technician_id <> v_caller_id THEN
      RAISE EXCEPTION 'Forbidden: technicians can only record payments for assigned repair tickets.';
    ELSIF v_caller_role NOT IN ('customer', 'technician', 'admin') THEN
      RAISE EXCEPTION 'Forbidden: invalid role.';
    END IF;

    IF v_caller_role IN ('customer', 'technician')
       AND (v_repair.final_cost_php IS NULL OR v_repair.final_cost_php <= 0) THEN
      RAISE EXCEPTION 'Final service price must be set before collecting or paying a remaining balance.';
    END IF;

    SELECT
      COALESCE(SUM(CASE WHEN p.payment_status = 'verified' THEN p.amount_php ELSE 0 END), 0.00),
      COALESCE(SUM(CASE WHEN p.payment_status = 'pending_verification' THEN p.amount_php ELSE 0 END), 0.00)
    INTO v_verified_total, v_pending_total
    FROM public.payments p
    WHERE p.ticket_id = p_ticket_id
      AND p.payment_status <> 'cancelled';

    IF v_repair.final_cost_php IS NOT NULL AND v_repair.final_cost_php > 0 THEN
      IF (v_verified_total + v_pending_total) >= v_repair.final_cost_php THEN
        RAISE EXCEPTION 'Double-payment blocked: verified and pending payments already cover the full bill for %.', p_ticket_id;
      END IF;
      IF (v_verified_total + v_pending_total + p_amount_php) > v_repair.final_cost_php THEN
        RAISE EXCEPTION 'Overpayment blocked: amount exceeds remaining unpaid balance of PHP %.',
          TO_CHAR(v_repair.final_cost_php - (v_verified_total + v_pending_total), 'FM999,999,990.00');
      END IF;
    ELSIF v_repair.estimated_cost_php IS NOT NULL AND v_repair.estimated_cost_php > 0 THEN
      IF (v_verified_total + v_pending_total) >= v_repair.estimated_cost_php THEN
        RAISE EXCEPTION 'Double-payment blocked: existing payments already cover the estimated service cost for %.', p_ticket_id;
      END IF;
      IF (v_verified_total + v_pending_total + p_amount_php) > v_repair.estimated_cost_php THEN
        RAISE EXCEPTION 'Overpayment blocked: amount exceeds remaining estimated balance of PHP %.',
          TO_CHAR(v_repair.estimated_cost_php - (v_verified_total + v_pending_total), 'FM999,999,990.00');
      END IF;
    END IF;

    v_clean_ref := NULLIF(TRIM(COALESCE(p_reference_no, '')), '');
    IF v_clean_ref IS NOT NULL AND EXISTS (
      SELECT 1 FROM public.payments p
      WHERE p.ticket_id = p_ticket_id
        AND p.payment_status <> 'cancelled'
        AND p.reference_no IS NOT NULL
        AND LOWER(TRIM(p.reference_no)) = LOWER(v_clean_ref)
    ) THEN
      RAISE EXCEPTION 'Duplicate reference number: % has already been recorded for this ticket.', v_clean_ref;
    END IF;

    IF p_verify_immediately AND v_caller_role = 'admin' THEN
      v_result_payment_status := 'verified';
    ELSE
      v_result_payment_status := 'pending_verification';
    END IF;

    v_tx_amount := p_amount_php;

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
      p_ticket_id,
      CASE WHEN v_caller_role IN ('technician', 'admin') THEN v_caller_id ELSE NULL END,
      p_payment_method,
      p_amount_php,
      p_installment_no,
      v_clean_ref,
      v_result_payment_status,
      'balance',
      NULLIF(TRIM(COALESCE(p_remarks, '')), '')
    )
    RETURNING public.payments.payment_id INTO v_result_payment_id;
  END IF;

  SELECT COALESCE(SUM(p.amount_php), 0.00)
  INTO v_verified_total
  FROM public.payments p
  WHERE p.ticket_id = p_ticket_id
    AND p.payment_status = 'verified';

  v_new_repair_status := v_repair.status;

  IF v_repair.final_cost_php IS NOT NULL
     AND v_repair.final_cost_php > 0
     AND v_verified_total >= v_repair.final_cost_php
     AND v_repair.status IN ('in_progress', 'awaiting_payment') THEN
    UPDATE public.repair
    SET status = 'completed',
        completed_at = COALESCE(completed_at, NOW())
    WHERE public.repair.ticket_id = p_ticket_id;

    UPDATE public.appointments
    SET appointment_status = 'completed'
    WHERE public.appointments.ticket_id = p_ticket_id
      AND public.appointments.appointment_status IN ('requested', 'confirmed', 'rescheduled');

    v_new_repair_status := 'completed';
  END IF;

  IF v_result_payment_status = 'verified' THEN
    PERFORM private.create_notification(
      v_repair.customer_id,
      v_caller_id,
      'payment_verified',
      'success',
      CASE
        WHEN v_new_repair_status = 'completed' THEN FORMAT('Ticket %s Completed & Paid', p_ticket_id)
        ELSE FORMAT('Payment Verified (%s)', v_result_payment_id)
      END,
      FORMAT(
        'Your PHP %s payment for ticket %s has been verified.',
        TO_CHAR(v_tx_amount, 'FM999,999,990.00'),
        p_ticket_id
      ),
      'payment',
      v_result_payment_id,
      '/customer/bookings/' || p_ticket_id
    );

    IF v_repair.technician_id IS NOT NULL THEN
      PERFORM private.create_notification(
        v_repair.technician_id,
        v_caller_id,
        'payment_verified',
        'success',
        FORMAT('Payment Verified (%s)', p_ticket_id),
        FORMAT(
          'Payment %s (PHP %s) for %s was verified.',
          v_result_payment_id,
          TO_CHAR(v_tx_amount, 'FM999,999,990.00'),
          p_ticket_id
        ),
        'payment',
        v_result_payment_id,
        '/technician/jobs?ticket=' || p_ticket_id
      );
    END IF;
  ELSE
    PERFORM private.notify_admins(
      v_caller_id,
      'payments',
      'payment_submitted',
      'warning',
      FORMAT('Payment Needs Verification (%s)', p_ticket_id),
      FORMAT(
        'PHP %s (%s) recorded for ticket %s is awaiting verification.',
        TO_CHAR(v_tx_amount, 'FM999,999,990.00'),
        COALESCE(p_payment_method, 'Payment'),
        p_ticket_id
      ),
      'payment',
      v_result_payment_id,
      '/admin/payments'
    );

    IF v_caller_role = 'technician' THEN
      PERFORM private.create_notification(
        v_repair.customer_id,
        v_caller_id,
        'payment_submitted',
        'info',
        FORMAT('Payment Recorded (%s)', p_ticket_id),
        FORMAT(
          'Your on-site payment of PHP %s has been logged and is being verified.',
          TO_CHAR(v_tx_amount, 'FM999,999,990.00')
        ),
        'payment',
        v_result_payment_id,
        '/customer/payments'
      );
    END IF;
  END IF;

  RETURN QUERY SELECT
    v_result_payment_id,
    p_ticket_id,
    v_result_payment_status,
    v_verified_total,
    v_new_repair_status;
END;
$$;

-- 14.4 rpc_finalize_paid_booking_checkout (transitions awaiting_deposit -> pending)
CREATE OR REPLACE FUNCTION public.rpc_finalize_paid_booking_checkout(
  p_payment_id VARCHAR(20),
  p_paymongo_payment_id VARCHAR(100),
  p_payment_method VARCHAR(60)
)
RETURNS TABLE (
  ticket_id VARCHAR(20),
  appointment_id VARCHAR(20),
  payment_id VARCHAR(20),
  already_finalized BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_payment RECORD;
  v_repair RECORD;
  v_appointment RECORD;
  v_appliance RECORD;
  v_appliance_label TEXT;
  v_is_full_payment BOOLEAN;
  v_service_fee NUMERIC(10,2);
  v_payment_remarks TEXT;
  v_final_cost NUMERIC(10,2);
BEGIN
  SELECT *
  INTO v_payment
  FROM public.payments p
  WHERE p.payment_id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Checkout payment record % not found.', p_payment_id;
  END IF;

  IF v_payment.payment_type NOT IN ('service_fee', 'full_payment') THEN
    RAISE EXCEPTION 'Payment % is not a booking deposit session.', p_payment_id;
  END IF;

  SELECT *
  INTO v_repair
  FROM public.repair r
  WHERE r.ticket_id = v_payment.ticket_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Repair ticket % not found for payment %.', v_payment.ticket_id, p_payment_id;
  END IF;

  SELECT ap.appointment_id, ap.time_slot
  INTO v_appointment
  FROM public.appointments ap
  WHERE ap.ticket_id = v_repair.ticket_id
  FOR UPDATE;

  IF v_payment.payment_status = 'verified' AND v_repair.status <> 'awaiting_deposit' THEN
    RETURN QUERY SELECT
      v_repair.ticket_id,
      v_appointment.appointment_id,
      v_payment.payment_id,
      TRUE;
    RETURN;
  END IF;

  IF v_payment.payment_status IN ('cancelled', 'expired', 'refunded') THEN
    RAISE EXCEPTION 'Checkout session % is % and cannot be finalized.', p_payment_id, v_payment.payment_status;
  END IF;

  SELECT appliance_id, brand, category, appliance_name, registration_status
  INTO v_appliance
  FROM public.customer_appliances
  WHERE appliance_id = v_repair.appliance_id
  FOR UPDATE;

  v_appliance_label := COALESCE(
    NULLIF(TRIM(COALESCE(v_appliance.appliance_name, '')), ''),
    v_appliance.brand || ' ' || v_appliance.category
  );

  v_service_fee := COALESCE(
    NULLIF(v_repair.service_fee_php, 0.00),
    public.resolve_service_fee_php(v_repair.service_type)
  );
  v_is_full_payment := (v_payment.payment_type = 'full_payment');
  v_final_cost := CASE
    WHEN v_is_full_payment THEN COALESCE(v_repair.final_cost_php, v_payment.amount_php)
    ELSE v_repair.final_cost_php
  END;
  v_payment_remarks := CASE
    WHEN v_is_full_payment THEN FORMAT(
      'Paid in full upfront via PayMongo (includes PHP %s non-refundable service fee)',
      TO_CHAR(v_service_fee, 'FM999,999,990.00')
    )
    ELSE FORMAT(
      'Service Fee (Non-Refundable PHP %s) paid via PayMongo (remaining balance due after repair)',
      TO_CHAR(v_service_fee, 'FM999,999,990.00')
    )
  END;

  UPDATE public.repair
  SET
    status = CASE WHEN status = 'awaiting_deposit' THEN 'pending' ELSE status END,
    final_cost_php = v_final_cost,
    service_fee_php = v_service_fee
  WHERE public.repair.ticket_id = v_repair.ticket_id;

  UPDATE public.payments
  SET
    payment_method = p_payment_method,
    payment_status = 'verified',
    payment_date = (NOW() AT TIME ZONE 'Asia/Manila')::DATE,
    reference_no = COALESCE(NULLIF(TRIM(COALESCE(p_paymongo_payment_id, '')), ''), v_payment.paymongo_checkout_id),
    paymongo_payment_id = p_paymongo_payment_id,
    remarks = v_payment_remarks
  WHERE public.payments.payment_id = p_payment_id;

  PERFORM private.create_notification(
    v_repair.customer_id,
    v_repair.customer_id,
    'ticket_created',
    'success',
    FORMAT('Booking Placed (%s)', v_repair.ticket_id),
    FORMAT(
      'Payment of PHP %s confirmed. Your %s visit is set for %s (%s).',
      TO_CHAR(v_payment.amount_php, 'FM999,999,990.00'),
      v_appliance_label,
      TO_CHAR(v_repair.scheduled_date, 'Mon DD, YYYY'),
      COALESCE(v_appointment.time_slot, 'Scheduled slot')
    ),
    'repair',
    v_repair.ticket_id,
    '/customer/bookings/' || v_repair.ticket_id
  );

  PERFORM private.notify_admins(
    v_repair.customer_id,
    'repairs',
    'ticket_created',
    CASE WHEN v_repair.priority = 'urgent' THEN 'warning' ELSE 'info' END,
    FORMAT('New App Booking (%s · %s)', v_repair.ticket_id, UPPER(v_repair.priority)),
    FORMAT(
      'Paid PHP %s via PayMongo for %s on %s (%s). Ready for dispatch.',
      TO_CHAR(v_payment.amount_php, 'FM999,999,990.00'),
      v_appliance_label,
      TO_CHAR(v_repair.scheduled_date, 'Mon DD, YYYY'),
      COALESCE(v_appointment.time_slot, 'Scheduled slot')
    ),
    'repair',
    v_repair.ticket_id,
    '/admin/repairs?ticket=' || v_repair.ticket_id
  );

  RETURN QUERY SELECT v_repair.ticket_id, v_appointment.appointment_id, p_payment_id, FALSE;
END;
$$;

-- 14.5 rpc_finalize_ticket_payment_checkout
CREATE OR REPLACE FUNCTION public.rpc_finalize_ticket_payment_checkout(
  p_payment_id VARCHAR(20),
  p_paymongo_payment_id VARCHAR(100),
  p_payment_method VARCHAR(60),
  p_paid_amount_php NUMERIC(10,2) DEFAULT NULL
)
RETURNS TABLE (
  payment_id VARCHAR(20),
  ticket_id VARCHAR(20),
  verified_total_php NUMERIC(10,2),
  repair_status VARCHAR(30),
  already_finalized BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_payment RECORD;
  v_repair RECORD;
  v_amount NUMERIC(10,2);
  v_verified_total NUMERIC(10,2);
  v_pending_total NUMERIC(10,2);
  v_new_status VARCHAR(30);
BEGIN
  SELECT *
  INTO v_payment
  FROM public.payments p
  WHERE p.payment_id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Checkout payment record % not found.', p_payment_id;
  END IF;

  IF v_payment.payment_type <> 'balance' THEN
    RAISE EXCEPTION 'Payment % is not a ticket balance payment session.', p_payment_id;
  END IF;

  SELECT r.ticket_id, r.customer_id, r.technician_id, r.status, r.service_type, r.final_cost_php, r.service_fee_php
  INTO v_repair
  FROM public.repair r
  WHERE r.ticket_id = v_payment.ticket_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ticket % not found.', v_payment.ticket_id;
  END IF;

  IF v_payment.payment_status = 'verified' THEN
    SELECT COALESCE(SUM(p.amount_php), 0.00) INTO v_verified_total
    FROM public.payments p
    WHERE p.ticket_id = v_payment.ticket_id
      AND p.payment_status IN ('verified', 'refund_requested', 'refunded');

    RETURN QUERY SELECT
      v_payment.payment_id,
      v_payment.ticket_id,
      v_verified_total,
      v_repair.status,
      TRUE;
    RETURN;
  END IF;

  IF v_payment.payment_status IN ('cancelled', 'expired', 'refunded') THEN
    RAISE EXCEPTION 'Payment session % is % and cannot be finalized.', p_payment_id, v_payment.payment_status;
  END IF;

  v_amount := COALESCE(p_paid_amount_php, v_payment.amount_php);

  SELECT
    COALESCE(SUM(CASE WHEN p.payment_status IN ('verified', 'refund_requested') THEN p.amount_php ELSE 0 END), 0.00),
    COALESCE(SUM(CASE WHEN p.payment_status = 'pending_verification' THEN p.amount_php ELSE 0 END), 0.00)
  INTO v_verified_total, v_pending_total
  FROM public.payments p
  WHERE p.ticket_id = v_payment.ticket_id
    AND p.payment_id <> p_payment_id
    AND p.payment_status NOT IN ('cancelled', 'awaiting_payment', 'expired', 'refunded');

  IF v_repair.status IN ('awaiting_deposit', 'completed', 'cancelled')
     OR (v_repair.final_cost_php IS NOT NULL AND v_repair.final_cost_php > 0 AND (v_verified_total + v_pending_total) >= v_repair.final_cost_php)
     OR (v_repair.final_cost_php IS NOT NULL AND v_repair.final_cost_php > 0 AND (v_verified_total + v_pending_total + v_amount) > v_repair.final_cost_php) THEN
    RAISE EXCEPTION 'Double-payment blocked: ticket % is already settled or covered by existing payments.', v_payment.ticket_id;
  END IF;

  UPDATE public.payments
  SET
    payment_method = p_payment_method,
    amount_php = v_amount,
    payment_status = 'verified',
    payment_date = (NOW() AT TIME ZONE 'Asia/Manila')::DATE,
    reference_no = COALESCE(NULLIF(TRIM(COALESCE(p_paymongo_payment_id, '')), ''), v_payment.paymongo_checkout_id),
    paymongo_payment_id = p_paymongo_payment_id,
    remarks = COALESCE(NULLIF(TRIM(COALESCE(v_payment.remarks, '')), ''), 'Balance payment via PayMongo')
  WHERE public.payments.payment_id = p_payment_id;

  SELECT COALESCE(SUM(p.amount_php), 0.00) INTO v_verified_total
  FROM public.payments p
  WHERE p.ticket_id = v_payment.ticket_id
    AND p.payment_status = 'verified';

  v_new_status := v_repair.status;

  IF v_repair.final_cost_php IS NOT NULL
     AND v_repair.final_cost_php > 0
     AND v_verified_total >= v_repair.final_cost_php
     AND v_repair.status IN ('in_progress', 'awaiting_payment') THEN
    UPDATE public.repair
    SET status = 'completed',
        completed_at = COALESCE(completed_at, NOW())
    WHERE public.repair.ticket_id = v_payment.ticket_id;

    UPDATE public.appointments
    SET appointment_status = 'completed'
    WHERE public.appointments.ticket_id = v_payment.ticket_id
      AND public.appointments.appointment_status IN ('requested', 'confirmed', 'rescheduled');

    v_new_status := 'completed';
  END IF;

  PERFORM private.create_notification(
    v_repair.customer_id,
    v_repair.customer_id,
    'payment_verified',
    'success',
    CASE
      WHEN v_new_status = 'completed' THEN FORMAT('Ticket %s Paid & Completed', v_payment.ticket_id)
      ELSE FORMAT('PayMongo Payment Verified (%s)', v_payment.ticket_id)
    END,
    FORMAT('Your PayMongo payment of PHP %s was confirmed.', TO_CHAR(v_amount, 'FM999,999,990.00')),
    'payment',
    p_payment_id,
    '/customer/bookings/' || v_payment.ticket_id
  );

  IF v_repair.technician_id IS NOT NULL THEN
    PERFORM private.create_notification(
      v_repair.technician_id,
      v_repair.customer_id,
      'payment_verified',
      'success',
      FORMAT('Customer Paid via PayMongo (%s)', v_payment.ticket_id),
      FORMAT('PHP %s settled online for ticket %s.', TO_CHAR(v_amount, 'FM999,999,990.00'), v_payment.ticket_id),
      'payment',
      p_payment_id,
      '/technician/jobs?ticket=' || v_payment.ticket_id
    );
  END IF;

  PERFORM private.notify_admins(
    v_repair.customer_id,
    'payments',
    'payment_verified',
    'success',
    FORMAT('PayMongo Payment Settled (%s)', v_payment.ticket_id),
    FORMAT('PHP %s verified automatically via PayMongo (%s).', TO_CHAR(v_amount, 'FM999,999,990.00'), p_payment_id),
    'payment',
    p_payment_id,
    '/admin/payments'
  );

  RETURN QUERY SELECT p_payment_id, v_payment.ticket_id, v_verified_total, v_new_status, FALSE;
END;
$$;

-- 14.6 rpc_cleanup_unpaid_booking_checkout (service_role only: hard-delete unpaid drafts)
CREATE OR REPLACE FUNCTION public.rpc_cleanup_unpaid_booking_checkout(
  p_payment_id VARCHAR(20)
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_payment RECORD;
  v_repair RECORD;
  v_has_other_settled BOOLEAN;
BEGIN
  SELECT p.payment_id, p.ticket_id, p.payment_status, p.payment_type
  INTO v_payment
  FROM public.payments p
  WHERE p.payment_id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  SELECT r.ticket_id, r.status
  INTO v_repair
  FROM public.repair r
  WHERE r.ticket_id = v_payment.ticket_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  IF v_repair.status <> 'awaiting_deposit' THEN
    RETURN FALSE;
  END IF;

  IF v_payment.payment_status NOT IN ('awaiting_payment', 'cancelled', 'expired') THEN
    RETURN FALSE;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.payments p2
    WHERE p2.ticket_id = v_repair.ticket_id
      AND p2.payment_status IN ('verified', 'pending_verification', 'refund_requested', 'refunded')
  ) INTO v_has_other_settled;

  IF v_has_other_settled THEN
    RETURN FALSE;
  END IF;

  DELETE FROM public.payments WHERE ticket_id = v_repair.ticket_id;
  DELETE FROM public.repair WHERE ticket_id = v_repair.ticket_id;
  RETURN TRUE;
END;
$$;

-- 14.7 rpc_mark_notifications_read (uses read_at IS NULL)
CREATE OR REPLACE FUNCTION public.rpc_mark_notifications_read(
  p_notification_id VARCHAR(20) DEFAULT NULL
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_caller_id VARCHAR(20);
  v_updated INT := 0;
BEGIN
  v_caller_id := private.current_user_id();
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: inactive or unauthenticated user.';
  END IF;

  UPDATE public.notifications
  SET read_at = NOW()
  WHERE recipient_id = v_caller_id
    AND read_at IS NULL
    AND (p_notification_id IS NULL OR notification_id = p_notification_id);

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

-- 14.8 rpc_resolve_error_notification (uses resolved_at IS NULL & private.is_full_admin)
CREATE OR REPLACE FUNCTION public.rpc_resolve_error_notification(
  p_notification_id VARCHAR(20)
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_caller_id VARCHAR(20);
  v_caller_role VARCHAR(30);
  v_target RECORD;
  v_updated INT := 0;
BEGIN
  v_caller_id := private.current_user_id();
  v_caller_role := private.current_user_role();

  IF v_caller_id IS NULL OR v_caller_role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: only administrators can resolve system error alerts.';
  END IF;

  IF NOT private.is_full_admin(v_caller_id) THEN
    RAISE EXCEPTION 'Forbidden: only full-access administrators can resolve system error alerts.';
  END IF;

  SELECT n.notification_id, n.recipient_id, n.type, n.error_source, n.error_code, n.message, n.created_at
  INTO v_target
  FROM public.notifications n
  WHERE n.notification_id = p_notification_id
    AND n.recipient_id = v_caller_id
    AND n.type = 'system_error';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'System error notification % not found.', p_notification_id;
  END IF;

  UPDATE public.notifications
  SET resolved_at = COALESCE(resolved_at, NOW()),
      read_at = COALESCE(read_at, NOW())
  WHERE type = 'system_error'
    AND resolved_at IS NULL
    AND (
      notification_id = p_notification_id
      OR (
        COALESCE(error_source, '') = COALESCE(v_target.error_source, '')
        AND COALESCE(error_code, '') = COALESCE(v_target.error_code, '')
        AND message = v_target.message
        AND ABS(EXTRACT(EPOCH FROM (created_at - v_target.created_at))) <= 5
      )
    );

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

-- 14.9 rpc_request_ticket_refund (no payments.service_fee_php write)
CREATE OR REPLACE FUNCTION public.rpc_request_ticket_refund(
  p_ticket_id VARCHAR(20),
  p_reason TEXT DEFAULT 'Ticket cancelled by customer'
)
RETURNS TABLE (
  payment_id VARCHAR(20),
  ticket_id VARCHAR(20),
  refundable_amount_php NUMERIC(10,2),
  service_fee_php NUMERIC(10,2),
  payment_status VARCHAR(30)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_caller_id VARCHAR(20);
  v_caller_role VARCHAR(30);
  v_repair RECORD;
  v_target_payment RECORD;
  v_verified_total NUMERIC(10,2);
  v_service_fee NUMERIC(10,2);
  v_refundable NUMERIC(10,2);
  v_clean_reason TEXT;
BEGIN
  v_caller_id := private.current_user_id();
  v_caller_role := private.current_user_role();

  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: inactive or unauthenticated user.';
  END IF;

  SELECT r.ticket_id, r.customer_id, r.technician_id, r.status, r.service_type, r.service_fee_php
  INTO v_repair
  FROM public.repair r
  WHERE r.ticket_id = p_ticket_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Repair ticket % not found.', p_ticket_id;
  END IF;

  IF v_caller_role = 'customer' AND v_repair.customer_id <> v_caller_id THEN
    RAISE EXCEPTION 'Forbidden: you can only request refunds for your own tickets.';
  ELSIF v_caller_role NOT IN ('customer', 'admin') THEN
    RAISE EXCEPTION 'Forbidden: only customers or administrators can initiate a refund request.';
  END IF;

  IF v_repair.status <> 'cancelled' THEN
    RAISE EXCEPTION 'Refunds can only be requested after the repair ticket is cancelled.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.payments p
    WHERE p.ticket_id = p_ticket_id
      AND p.payment_status IN ('refund_requested', 'refunded')
  ) THEN
    RAISE EXCEPTION 'A refund request or completed refund already exists for ticket %.', p_ticket_id;
  END IF;

  SELECT COALESCE(SUM(p.amount_php), 0.00)
  INTO v_verified_total
  FROM public.payments p
  WHERE p.ticket_id = p_ticket_id
    AND p.payment_status = 'verified';

  v_service_fee := COALESCE(NULLIF(v_repair.service_fee_php, 0.00), public.resolve_service_fee_php(v_repair.service_type));
  v_refundable := ROUND(GREATEST(0.00, v_verified_total - v_service_fee), 2);

  IF v_refundable <= 0 THEN
    RAISE EXCEPTION 'No refundable balance remains: the non-refundable service fee of PHP % covers your verified payment total.',
      TO_CHAR(v_service_fee, 'FM999,999,990.00');
  END IF;

  SELECT p.payment_id, p.paymongo_payment_id, p.amount_php
  INTO v_target_payment
  FROM public.payments p
  WHERE p.ticket_id = p_ticket_id
    AND p.payment_status = 'verified'
  ORDER BY (p.paymongo_payment_id IS NOT NULL) DESC, p.amount_php DESC, p.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No verified payment record found to attach refund for ticket %.', p_ticket_id;
  END IF;

  v_clean_reason := COALESCE(NULLIF(TRIM(COALESCE(p_reason, '')), ''), 'Ticket cancelled; refund requested minus non-refundable service fee');

  UPDATE public.payments
  SET
    payment_status = 'refund_requested',
    refund_amount_php = v_refundable,
    refund_reason = v_clean_reason
  WHERE public.payments.payment_id = v_target_payment.payment_id;

  PERFORM private.notify_admins(
    v_caller_id,
    'payments',
    'refund_requested',
    'warning',
    FORMAT('Refund Requested (%s)', p_ticket_id),
    FORMAT(
      'PHP %s refundable (PHP %s non-refundable service fee retained) for cancelled ticket %s.',
      TO_CHAR(v_refundable, 'FM999,999,990.00'),
      TO_CHAR(v_service_fee, 'FM999,999,990.00'),
      p_ticket_id
    ),
    'payment',
    v_target_payment.payment_id,
    '/admin/payments'
  );

  IF v_caller_role = 'admin' THEN
    PERFORM private.create_notification(
      v_repair.customer_id,
      v_caller_id,
      'refund_requested',
      'info',
      FORMAT('Refund Initiated (%s)', p_ticket_id),
      FORMAT(
        'A refund request for PHP %s has been opened (PHP %s non-refundable service fee retained).',
        TO_CHAR(v_refundable, 'FM999,999,990.00'),
        TO_CHAR(v_service_fee, 'FM999,999,990.00')
      ),
      'payment',
      v_target_payment.payment_id,
      '/customer/payments'
    );
  END IF;

  RETURN QUERY SELECT
    v_target_payment.payment_id,
    p_ticket_id,
    v_refundable,
    v_service_fee,
    'refund_requested'::VARCHAR(30);
END;
$$;

-- 14.10 rpc_process_ticket_refund (no payments.service_fee_php write)
CREATE OR REPLACE FUNCTION public.rpc_process_ticket_refund(
  p_payment_id VARCHAR(20),
  p_refund_reference_no VARCHAR(100),
  p_remarks TEXT DEFAULT NULL
)
RETURNS TABLE (
  payment_id VARCHAR(20),
  ticket_id VARCHAR(20),
  refund_amount_php NUMERIC(10,2),
  payment_status VARCHAR(30)
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_caller_id VARCHAR(20);
  v_caller_role VARCHAR(30);
  v_payment RECORD;
  v_repair RECORD;
  v_verified_total NUMERIC(10,2);
  v_service_fee NUMERIC(10,2);
  v_refundable NUMERIC(10,2);
  v_clean_ref VARCHAR(100);
  v_clean_remarks TEXT;
BEGIN
  v_caller_id := private.current_user_id();
  v_caller_role := private.current_user_role();

  IF v_caller_id IS NULL OR v_caller_role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: only administrators can process refunds.';
  END IF;

  SELECT *
  INTO v_payment
  FROM public.payments p
  WHERE p.payment_id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND OR v_payment.ticket_id IS NULL THEN
    RAISE EXCEPTION 'Payment % not found for a repair ticket.', p_payment_id;
  END IF;

  IF v_payment.payment_status = 'refunded' THEN
    RAISE EXCEPTION 'Payment % has already been refunded.', p_payment_id;
  END IF;

  IF v_payment.payment_status NOT IN ('refund_requested', 'verified') THEN
    RAISE EXCEPTION 'Only refund_requested or verified payments can be refunded (current: %).', v_payment.payment_status;
  END IF;

  SELECT r.ticket_id, r.customer_id, r.technician_id, r.status, r.service_type, r.service_fee_php
  INTO v_repair
  FROM public.repair r
  WHERE r.ticket_id = v_payment.ticket_id
  FOR UPDATE;

  IF NOT FOUND OR v_repair.status <> 'cancelled' THEN
    RAISE EXCEPTION 'Refund processing requires the linked repair ticket to be cancelled first.';
  END IF;

  SELECT COALESCE(SUM(p.amount_php), 0.00)
  INTO v_verified_total
  FROM public.payments p
  WHERE p.ticket_id = v_payment.ticket_id
    AND p.payment_status IN ('verified', 'refund_requested');

  v_service_fee := COALESCE(NULLIF(v_repair.service_fee_php, 0.00), public.resolve_service_fee_php(v_repair.service_type));
  v_refundable := CASE
    WHEN v_payment.payment_status = 'refund_requested' AND v_payment.refund_amount_php > 0
      THEN v_payment.refund_amount_php
    ELSE ROUND(GREATEST(0.00, v_verified_total - v_service_fee), 2)
  END;

  IF v_refundable <= 0 THEN
    RAISE EXCEPTION 'No refundable balance remains above the non-refundable service fee of PHP %.',
      TO_CHAR(v_service_fee, 'FM999,999,990.00');
  END IF;

  v_clean_ref := NULLIF(TRIM(COALESCE(p_refund_reference_no, '')), '');
  IF v_clean_ref IS NULL THEN
    RAISE EXCEPTION 'Validation error: a refund reference number is required.';
  END IF;

  v_clean_remarks := COALESCE(
    NULLIF(TRIM(COALESCE(p_remarks, '')), ''),
    FORMAT(
      'Refunded PHP %s (Ref: %s; PHP %s non-refundable service fee retained)',
      TO_CHAR(v_refundable, 'FM999,999,990.00'),
      v_clean_ref,
      TO_CHAR(v_service_fee, 'FM999,999,990.00')
    )
  );

  UPDATE public.payments
  SET
    payment_status = 'refunded',
    refund_amount_php = v_refundable,
    refund_reference_no = v_clean_ref,
    refunded_at = NOW(),
    refunded_by = v_caller_id,
    remarks = v_clean_remarks
  WHERE public.payments.payment_id = p_payment_id;

  PERFORM private.create_notification(
    v_repair.customer_id,
    v_caller_id,
    'payment_refunded',
    'success',
    FORMAT('Refund Processed (%s)', v_payment.ticket_id),
    FORMAT(
      'PHP %s has been refunded (Ref: %s). PHP %s non-refundable service fee was retained.',
      TO_CHAR(v_refundable, 'FM999,999,990.00'),
      v_clean_ref,
      TO_CHAR(v_service_fee, 'FM999,999,990.00')
    ),
    'payment',
    p_payment_id,
    '/customer/payments'
  );

  IF v_repair.technician_id IS NOT NULL THEN
    PERFORM private.create_notification(
      v_repair.technician_id,
      v_caller_id,
      'payment_refunded',
      'info',
      FORMAT('Cancelled Job Refunded (%s)', v_payment.ticket_id),
      FORMAT('Refund of PHP %s processed for cancelled ticket %s.', TO_CHAR(v_refundable, 'FM999,999,990.00'), v_payment.ticket_id),
      'payment',
      p_payment_id,
      '/technician/jobs?ticket=' || v_payment.ticket_id
    );
  END IF;

  PERFORM private.notify_admins(
    v_caller_id,
    'payments',
    'payment_refunded',
    'info',
    FORMAT('Refund Completed (%s)', v_payment.ticket_id),
    FORMAT(
      'PHP %s refunded for %s (Ref: %s).',
      TO_CHAR(v_refundable, 'FM999,999,990.00'),
      v_payment.ticket_id,
      v_clean_ref
    ),
    'payment',
    p_payment_id,
    '/admin/payments'
  );

  RETURN QUERY SELECT
    p_payment_id,
    v_payment.ticket_id,
    v_refundable,
    'refunded'::VARCHAR(30);
END;
$$;

-- 14.11 rpc_admin_dashboard_summary (uses private.has_admin_permission & excludes awaiting_deposit)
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
  WHERE u.user_type_id = 'UTP-TECH'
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

-- 14.12 rpc_admin_revenue_breakdown (uses private.has_admin_permission)
CREATE OR REPLACE FUNCTION public.rpc_admin_revenue_breakdown(
  p_date_from DATE DEFAULT NULL,
  p_date_to DATE DEFAULT NULL,
  p_granularity TEXT DEFAULT 'months',
  p_payment_methods TEXT[] DEFAULT NULL,
  p_service_types TEXT[] DEFAULT NULL,
  p_sort_by TEXT DEFAULT 'period',
  p_sort_dir TEXT DEFAULT 'desc',
  p_page INT DEFAULT 1,
  p_page_size INT DEFAULT 10
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_id VARCHAR(20);
  v_granularity TEXT;
  v_sort_by TEXT;
  v_sort_dir TEXT;
  v_page INT;
  v_page_size INT;
  v_offset INT;
  v_kpis JSONB;
  v_total_count INT := 0;
  v_rows JSONB := '[]'::JSONB;
BEGIN
  v_caller_id := private.current_user_id();
  IF v_caller_id IS NULL OR NOT private.has_admin_permission('revenue', v_caller_id) THEN
    RAISE EXCEPTION 'Unauthorized: Revenue Analytics admin access required.';
  END IF;

  IF p_date_from IS NULL AND p_date_to IS NULL THEN
    RETURN JSONB_BUILD_OBJECT(
      'kpis', JSONB_BUILD_OBJECT(
        'gross_collected_php', 0,
        'non_refundable_service_fees_php', 0,
        'refunded_php', 0,
        'pending_verification_php', 0,
        'net_revenue_php', 0,
        'settled_count', 0,
        'refunded_count', 0,
        'pending_count', 0
      ),
      'total_count', 0,
      'rows', '[]'::JSONB
    );
  END IF;

  v_granularity := CASE LOWER(COALESCE(p_granularity, 'months'))
    WHEN 'day' THEN 'days'
    WHEN 'days' THEN 'days'
    WHEN 'week' THEN 'weeks'
    WHEN 'weeks' THEN 'weeks'
    WHEN 'year' THEN 'years'
    WHEN 'years' THEN 'years'
    ELSE 'months'
  END;

  v_sort_by := LOWER(COALESCE(p_sort_by, 'period'));
  IF v_sort_by NOT IN ('period', 'payment_method', 'service_type', 'tx_count', 'gross_php', 'service_fee_php', 'refunded_php', 'net_php') THEN
    v_sort_by := 'period';
  END IF;

  v_sort_dir := CASE WHEN LOWER(COALESCE(p_sort_dir, 'desc')) = 'asc' THEN 'asc' ELSE 'desc' END;
  v_page := GREATEST(1, COALESCE(p_page, 1));
  v_page_size := LEAST(50, GREATEST(1, COALESCE(p_page_size, 10)));
  v_offset := (v_page - 1) * v_page_size;

  WITH filtered AS (
    SELECT
      vp.payment_id,
      vp.ticket_id,
      vp.payment_date,
      vp.payment_status,
      COALESCE(NULLIF(vp.payment_method, ''), 'Online') AS payment_method,
      COALESCE(NULLIF(vp.service_type, ''), 'repair') AS service_type,
      COALESCE(vp.amount_php, 0.00) AS amount_php,
      COALESCE(vp.service_fee_php, 0.00) AS ticket_service_fee_php,
      COALESCE(vp.refund_amount_php, 0.00) AS refund_amount_php,
      vp.installment_no,
      vp.created_at,
      CASE v_granularity
        WHEN 'days' THEN TO_CHAR(vp.payment_date, 'YYYY-MM-DD')
        WHEN 'weeks' THEN TO_CHAR(DATE_TRUNC('week', vp.payment_date)::DATE, 'YYYY-MM-DD')
        WHEN 'years' THEN TO_CHAR(vp.payment_date, 'YYYY')
        ELSE TO_CHAR(vp.payment_date, 'YYYY-MM')
      END AS period_key
    FROM public.v_payment_details vp
    WHERE vp.payment_status <> 'cancelled'
      AND (p_date_from IS NULL OR vp.payment_date >= p_date_from)
      AND (p_date_to IS NULL OR vp.payment_date <= p_date_to)
      AND (p_payment_methods IS NULL OR cardinality(p_payment_methods) = 0 OR vp.payment_method = ANY(p_payment_methods))
      AND (p_service_types IS NULL OR cardinality(p_service_types) = 0 OR vp.service_type = ANY(p_service_types))
  ),
  ranked AS (
    SELECT
      f.*,
      ROW_NUMBER() OVER (
        PARTITION BY f.ticket_id
        ORDER BY
          (f.payment_status IN ('verified', 'refund_requested', 'refunded')) DESC,
          f.installment_no ASC,
          f.created_at ASC,
          f.payment_id ASC
      ) AS ticket_rn
    FROM filtered f
  ),
  with_attributed_fee AS (
    SELECT
      r.*,
      CASE
        WHEN r.payment_status IN ('verified', 'refund_requested', 'refunded') AND r.ticket_rn = 1
          THEN LEAST(r.amount_php, r.ticket_service_fee_php)
        ELSE 0.00
      END AS attributed_fee_php
    FROM ranked r
  ),
  ticket_fee_totals AS (
    SELECT
      f.ticket_id,
      LEAST(
        COALESCE(SUM(CASE WHEN f.payment_status IN ('verified', 'refund_requested', 'refunded') THEN f.amount_php ELSE 0.00 END), 0.00),
        COALESCE(MAX(f.ticket_service_fee_php), 0.00)
      ) AS fee_php
    FROM filtered f
    GROUP BY f.ticket_id
  ),
  kpi_agg AS (
    SELECT
      COALESCE(SUM(CASE WHEN payment_status IN ('verified', 'refund_requested', 'refunded') THEN amount_php ELSE 0.00 END), 0.00) AS gross_collected_php,
      COALESCE(SUM(CASE WHEN payment_status = 'refunded' THEN refund_amount_php ELSE 0.00 END), 0.00) AS refunded_php,
      COALESCE(SUM(CASE WHEN payment_status = 'pending_verification' THEN amount_php ELSE 0.00 END), 0.00) AS pending_verification_php,
      COUNT(*) FILTER (WHERE payment_status IN ('verified', 'refund_requested', 'refunded'))::INT AS settled_count,
      COUNT(*) FILTER (WHERE payment_status = 'refunded')::INT AS refunded_count,
      COUNT(*) FILTER (WHERE payment_status = 'pending_verification')::INT AS pending_count
    FROM filtered
  ),
  grouped AS (
    SELECT
      w.period_key,
      w.payment_method,
      w.service_type,
      COUNT(*)::INT AS tx_count,
      COUNT(*) FILTER (WHERE w.payment_status IN ('verified', 'refund_requested', 'refunded'))::INT AS verified_count,
      COUNT(*) FILTER (WHERE w.payment_status = 'refunded')::INT AS refund_count,
      COUNT(*) FILTER (WHERE w.payment_status = 'pending_verification')::INT AS pending_count,
      COALESCE(SUM(CASE WHEN w.payment_status IN ('verified', 'refund_requested', 'refunded') THEN w.amount_php ELSE 0.00 END), 0.00) AS gross_php,
      COALESCE(SUM(w.attributed_fee_php), 0.00) AS service_fee_php,
      COALESCE(SUM(CASE WHEN w.payment_status = 'refunded' THEN w.refund_amount_php ELSE 0.00 END), 0.00) AS refunded_php,
      COALESCE(SUM(CASE WHEN w.payment_status = 'pending_verification' THEN w.amount_php ELSE 0.00 END), 0.00) AS pending_php,
      GREATEST(
        0.00,
        COALESCE(SUM(CASE WHEN w.payment_status IN ('verified', 'refund_requested', 'refunded') THEN w.amount_php ELSE 0.00 END), 0.00)
        - COALESCE(SUM(CASE WHEN w.payment_status = 'refunded' THEN w.refund_amount_php ELSE 0.00 END), 0.00)
      ) AS net_php
    FROM with_attributed_fee w
    GROUP BY w.period_key, w.payment_method, w.service_type
  ),
  ordered AS (
    SELECT *
    FROM grouped
    ORDER BY
      CASE WHEN v_sort_by = 'period' AND v_sort_dir = 'asc' THEN period_key END ASC,
      CASE WHEN v_sort_by = 'period' AND v_sort_dir = 'desc' THEN period_key END DESC,
      CASE WHEN v_sort_by = 'payment_method' AND v_sort_dir = 'asc' THEN payment_method END ASC,
      CASE WHEN v_sort_by = 'payment_method' AND v_sort_dir = 'desc' THEN payment_method END DESC,
      CASE WHEN v_sort_by = 'service_type' AND v_sort_dir = 'asc' THEN service_type END ASC,
      CASE WHEN v_sort_by = 'service_type' AND v_sort_dir = 'desc' THEN service_type END DESC,
      CASE WHEN v_sort_by = 'tx_count' AND v_sort_dir = 'asc' THEN tx_count END ASC,
      CASE WHEN v_sort_by = 'tx_count' AND v_sort_dir = 'desc' THEN tx_count END DESC,
      CASE WHEN v_sort_by = 'gross_php' AND v_sort_dir = 'asc' THEN gross_php END ASC,
      CASE WHEN v_sort_by = 'gross_php' AND v_sort_dir = 'desc' THEN gross_php END DESC,
      CASE WHEN v_sort_by = 'service_fee_php' AND v_sort_dir = 'asc' THEN service_fee_php END ASC,
      CASE WHEN v_sort_by = 'service_fee_php' AND v_sort_dir = 'desc' THEN service_fee_php END DESC,
      CASE WHEN v_sort_by = 'refunded_php' AND v_sort_dir = 'asc' THEN refunded_php END ASC,
      CASE WHEN v_sort_by = 'refunded_php' AND v_sort_dir = 'desc' THEN refunded_php END DESC,
      CASE WHEN v_sort_by = 'net_php' AND v_sort_dir = 'asc' THEN net_php END ASC,
      CASE WHEN v_sort_by = 'net_php' AND v_sort_dir = 'desc' THEN net_php END DESC,
      period_key DESC,
      net_php DESC,
      payment_method ASC,
      service_type ASC
  ),
  paged AS (
    SELECT * FROM ordered
    LIMIT v_page_size OFFSET v_offset
  )
  SELECT
    (
      SELECT JSONB_BUILD_OBJECT(
        'gross_collected_php', k.gross_collected_php,
        'non_refundable_service_fees_php', COALESCE((SELECT SUM(fee_php) FROM ticket_fee_totals), 0.00),
        'refunded_php', k.refunded_php,
        'pending_verification_php', k.pending_verification_php,
        'net_revenue_php', GREATEST(0.00, k.gross_collected_php - k.refunded_php),
        'settled_count', k.settled_count,
        'refunded_count', k.refunded_count,
        'pending_count', k.pending_count
      )
      FROM kpi_agg k
    ),
    COALESCE((SELECT COUNT(*)::INT FROM grouped), 0),
    COALESCE((SELECT JSONB_AGG(ROW_TO_JSON(p)) FROM paged p), '[]'::JSONB)
  INTO v_kpis, v_total_count, v_rows;

  RETURN JSONB_BUILD_OBJECT(
    'kpis', v_kpis,
    'total_count', v_total_count,
    'rows', v_rows
  );
END;
$$;

-- 14.13 rpc_set_admin_permissions
CREATE OR REPLACE FUNCTION public.rpc_set_admin_permissions(
  p_admin_id VARCHAR(20),
  p_permissions TEXT[] DEFAULT NULL
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_caller_id VARCHAR(20);
  v_target RECORD;
  v_valid_perms CONSTANT TEXT[] := ARRAY[
    'dashboard',
    'repairs',
    'payments',
    'revenue',
    'technicians',
    'appliances',
    'users'
  ];
  v_clean TEXT[];
  v_count INT := 0;
BEGIN
  IF (select auth.uid()) IS NOT NULL THEN
    v_caller_id := private.current_user_id();
    IF v_caller_id IS NULL OR NOT private.is_full_admin(v_caller_id) THEN
      RAISE EXCEPTION 'Forbidden: only full-access administrators can update admin permissions.';
    END IF;
  END IF;

  SELECT user_id, user_type_id, is_system_admin
  INTO v_target
  FROM public.users
  WHERE user_id = p_admin_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User % not found.', p_admin_id;
  END IF;

  IF v_target.user_type_id <> 'UTP-ADMIN' THEN
    DELETE FROM public.admin_permissions WHERE admin_id = p_admin_id;
    RETURN 0;
  END IF;

  v_clean := ARRAY(
    SELECT DISTINCT TRIM(perm)
    FROM UNNEST(COALESCE(p_permissions, '{}'::TEXT[])) AS perm
    WHERE LENGTH(TRIM(perm)) > 0
  );

  IF v_target.is_system_admin = TRUE AND cardinality(v_clean) > 0 THEN
    RAISE EXCEPTION 'Forbidden: the primary System Admin privileges cannot be restricted.';
  END IF;

  IF EXISTS (
    SELECT 1 FROM UNNEST(v_clean) AS p
    WHERE NOT (p = ANY(v_valid_perms))
  ) THEN
    RAISE EXCEPTION 'Validation error: invalid admin permission key supplied.';
  END IF;

  DELETE FROM public.admin_permissions WHERE admin_id = p_admin_id;

  IF cardinality(v_clean) > 0 THEN
    INSERT INTO public.admin_permissions (admin_id, permission)
    SELECT p_admin_id, perm
    FROM UNNEST(v_clean) AS perm
    ON CONFLICT (admin_id, permission) DO NOTHING;
    v_count := cardinality(v_clean);
  END IF;

  RETURN v_count;
END;
$$;

-- 14.14 rpc_set_technician_specializations
CREATE OR REPLACE FUNCTION public.rpc_set_technician_specializations(
  p_technician_id VARCHAR(20),
  p_assigned TEXT[] DEFAULT NULL,
  p_proposed TEXT[] DEFAULT NULL
)
RETURNS INT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_caller_id VARCHAR(20);
  v_caller_role VARCHAR(30);
  v_target RECORD;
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
  v_assigned_clean TEXT[];
  v_proposed_clean TEXT[];
  v_total INT := 0;
BEGIN
  SELECT user_id, user_type_id, is_onboarded
  INTO v_target
  FROM public.users
  WHERE user_id = p_technician_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User % not found.', p_technician_id;
  END IF;

  IF (select auth.uid()) IS NOT NULL THEN
    v_caller_id := private.current_user_id();
    v_caller_role := private.current_user_role();

    IF v_caller_id IS NULL THEN
      RAISE EXCEPTION 'Unauthorized: inactive or unauthenticated user.';
    END IF;

    IF v_caller_role = 'admin' THEN
      IF NOT private.has_admin_permission('technicians', v_caller_id)
         AND NOT private.has_admin_permission('users', v_caller_id) THEN
        RAISE EXCEPTION 'Forbidden: you do not have permission to update technician specializations.';
      END IF;
    ELSIF v_caller_role = 'technician' AND v_caller_id = p_technician_id THEN
      IF v_target.is_onboarded = TRUE OR p_assigned IS NOT NULL THEN
        RAISE EXCEPTION 'Forbidden: appliance specializations are assigned by an administrator.';
      END IF;
    ELSE
      RAISE EXCEPTION 'Forbidden: you cannot modify technician specializations.';
    END IF;
  END IF;

  IF v_target.user_type_id <> 'UTP-TECH' THEN
    DELETE FROM public.technician_specializations WHERE technician_id = p_technician_id;
    RETURN 0;
  END IF;

  IF p_assigned IS NOT NULL THEN
    v_assigned_clean := ARRAY(
      SELECT DISTINCT TRIM(c)
      FROM UNNEST(p_assigned) AS c
      WHERE LENGTH(TRIM(c)) > 0
    );

    IF EXISTS (
      SELECT 1 FROM UNNEST(v_assigned_clean) AS c
      WHERE NOT (c = ANY(v_valid_cats))
    ) THEN
      RAISE EXCEPTION 'Validation error: invalid appliance specialization category.';
    END IF;

    DELETE FROM public.technician_specializations
    WHERE technician_id = p_technician_id
      AND status = 'assigned';

    IF cardinality(v_assigned_clean) > 0 THEN
      INSERT INTO public.technician_specializations (technician_id, category, status)
      SELECT p_technician_id, c, 'assigned'
      FROM UNNEST(v_assigned_clean) AS c
      ON CONFLICT (technician_id, category) DO UPDATE
      SET status = 'assigned';
    END IF;
  END IF;

  IF p_proposed IS NOT NULL THEN
    v_proposed_clean := ARRAY(
      SELECT DISTINCT TRIM(c)
      FROM UNNEST(p_proposed) AS c
      WHERE LENGTH(TRIM(c)) > 0
    );

    IF EXISTS (
      SELECT 1 FROM UNNEST(v_proposed_clean) AS c
      WHERE NOT (c = ANY(v_valid_cats))
    ) THEN
      RAISE EXCEPTION 'Validation error: invalid proposed specialization category.';
    END IF;

    DELETE FROM public.technician_specializations
    WHERE technician_id = p_technician_id
      AND status = 'proposed';

    IF cardinality(v_proposed_clean) > 0 THEN
      INSERT INTO public.technician_specializations (technician_id, category, status)
      SELECT p_technician_id, c, 'proposed'
      FROM UNNEST(v_proposed_clean) AS c
      ON CONFLICT (technician_id, category) DO NOTHING;
    END IF;
  END IF;

  SELECT COUNT(*)::INT INTO v_total
  FROM public.technician_specializations
  WHERE technician_id = p_technician_id;

  RETURN v_total;
END;
$$;

-- ----------------------------------------------------------------------------
-- 15. Function Privileges
-- ----------------------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.rpc_create_repair_with_appointment(
  VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, DATE, VARCHAR, TEXT,
  VARCHAR, BOOLEAN, NUMERIC, NUMERIC, VARCHAR, NUMERIC, VARCHAR, VARCHAR, TEXT, BOOLEAN
) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_assign_technician_and_confirm_slot(VARCHAR, VARCHAR, DATE, VARCHAR) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_record_and_verify_payment(VARCHAR, VARCHAR, VARCHAR, NUMERIC, INT, VARCHAR, TEXT, BOOLEAN) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_mark_notifications_read(VARCHAR) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_resolve_error_notification(VARCHAR) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_request_ticket_refund(VARCHAR, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_process_ticket_refund(VARCHAR, VARCHAR, TEXT) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_admin_dashboard_summary() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_admin_revenue_breakdown(
  DATE, DATE, TEXT, TEXT[], TEXT[], TEXT, TEXT, INT, INT
) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_set_admin_permissions(VARCHAR, TEXT[]) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_set_technician_specializations(VARCHAR, TEXT[], TEXT[]) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.rpc_create_repair_with_appointment(
  VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, DATE, VARCHAR, TEXT,
  VARCHAR, BOOLEAN, NUMERIC, NUMERIC, VARCHAR, NUMERIC, VARCHAR, VARCHAR, TEXT, BOOLEAN
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_assign_technician_and_confirm_slot(VARCHAR, VARCHAR, DATE, VARCHAR) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_record_and_verify_payment(VARCHAR, VARCHAR, VARCHAR, NUMERIC, INT, VARCHAR, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_mark_notifications_read(VARCHAR) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_resolve_error_notification(VARCHAR) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_request_ticket_refund(VARCHAR, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_process_ticket_refund(VARCHAR, VARCHAR, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_dashboard_summary() TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_revenue_breakdown(
  DATE, DATE, TEXT, TEXT[], TEXT[], TEXT, TEXT, INT, INT
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_set_admin_permissions(VARCHAR, TEXT[]) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rpc_set_technician_specializations(VARCHAR, TEXT[], TEXT[]) TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.rpc_finalize_paid_booking_checkout(VARCHAR, VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_finalize_ticket_payment_checkout(VARCHAR, VARCHAR, VARCHAR, NUMERIC) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_cleanup_unpaid_booking_checkout(VARCHAR) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.rpc_finalize_paid_booking_checkout(VARCHAR, VARCHAR, VARCHAR) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_finalize_ticket_payment_checkout(VARCHAR, VARCHAR, VARCHAR, NUMERIC) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_cleanup_unpaid_booking_checkout(VARCHAR) TO service_role;

COMMENT ON TABLE public.technician_specializations IS
  '1NF junction table storing assigned and proposed appliance specializations per technician.';
COMMENT ON TABLE public.admin_permissions IS
  '1NF junction table storing scoped admin feature permissions; 0 rows for an active admin denotes full access.';
