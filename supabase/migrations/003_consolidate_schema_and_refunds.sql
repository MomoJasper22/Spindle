-- ============================================================================
-- Spindle Schema Consolidation & Refund Sync Migration (003)
-- - Merges technician_profiles -> users; removes technician_status_logs,
--   availability_status, and max_daily_jobs
-- - Adds is_system_admin & enforces System Admin / Limited Admin protections
-- - Adds 'revenue' admin permission (auto-granted where 'payments' exists)
-- - Merges error_logs -> notifications (system_error type + resolution flow)
-- - Merges payment_checkout_sessions -> payments + non-refundable service_fee_php
--   & synchronized refund workflow across customer, technician, and admin
-- - Adds appliance_name & purchase_date_unknown to customer_appliances +
--   rpc_technician_verify_appliance
-- - Updates views and transactional RPCs
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Merge technician_profiles into users & protect System Admin
-- ----------------------------------------------------------------------------
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS specializations TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  ADD COLUMN IF NOT EXISTS proposed_specializations TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  ADD COLUMN IF NOT EXISTS certification_no VARCHAR(100) NULL,
  ADD COLUMN IF NOT EXISTS is_system_admin BOOLEAN NOT NULL DEFAULT FALSE;

-- Migrate existing technician_profiles columns into users before dropping table
DO $$
BEGIN
  IF to_regclass('public.technician_profiles') IS NOT NULL THEN
    UPDATE public.users u
    SET
      specializations = COALESCE(tp.specializations, '{}'::TEXT[]),
      proposed_specializations = COALESCE(tp.proposed_specializations, '{}'::TEXT[]),
      certification_no = tp.certification_no
    FROM public.technician_profiles tp
    WHERE tp.technician_id = u.user_id;
  END IF;
END $$;

-- Designate earliest full-access admin as primary System Admin (if none marked yet)
DO $$
DECLARE
  v_primary_admin_id VARCHAR(20);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE is_system_admin = TRUE) THEN
    SELECT u.user_id INTO v_primary_admin_id
    FROM public.users u
    WHERE u.user_type_id = 'UTP-ADMIN'
      AND u.admin_permissions IS NULL
    ORDER BY u.is_active DESC, u.created_at ASC, u.user_id ASC
    LIMIT 1;

    IF v_primary_admin_id IS NOT NULL THEN
      UPDATE public.users
      SET is_system_admin = TRUE
      WHERE user_id = v_primary_admin_id;
    END IF;
  END IF;
END $$;

ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS chk_users_admin_permissions_valid;

ALTER TABLE public.users
  ADD CONSTRAINT chk_users_admin_permissions_valid CHECK (
    admin_permissions IS NULL
    OR (
      cardinality(admin_permissions) >= 1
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
  );

-- Auto-grant 'revenue' permission to limited admins who already have 'payments'
UPDATE public.users
SET admin_permissions = ARRAY(
  SELECT DISTINCT perm
  FROM unnest(admin_permissions || ARRAY['revenue']::TEXT[]) AS perm
)
WHERE user_type_id = 'UTP-ADMIN'
  AND admin_permissions IS NOT NULL
  AND 'payments' = ANY(admin_permissions)
  AND NOT ('revenue' = ANY(admin_permissions));

-- Drop technician_status_logs & technician_profiles (and legacy trigger/function)
DROP TRIGGER IF EXISTS trg_technician_profiles_locks ON public.technician_profiles;
DROP FUNCTION IF EXISTS public.enforce_technician_profile_locks();
DROP TABLE IF EXISTS public.technician_status_logs CASCADE;
DROP TABLE IF EXISTS public.technician_profiles CASCADE;

-- Update users field locks & delete protection for System Admin / Limited Admins
CREATE OR REPLACE FUNCTION public.enforce_user_field_locks()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_role VARCHAR(30);
  v_caller_id VARCHAR(20);
  v_caller RECORD;
BEGIN
  -- Allow service_role / migrations (no JWT auth.uid())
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
       OR NEW.admin_permissions IS DISTINCT FROM OLD.admin_permissions
       OR NEW.is_system_admin IS DISTINCT FROM OLD.is_system_admin
       OR NEW.specializations IS DISTINCT FROM OLD.specializations
       OR NEW.proposed_specializations IS DISTINCT FROM OLD.proposed_specializations
       OR NEW.certification_no IS DISTINCT FROM OLD.certification_no THEN
      RAISE EXCEPTION 'Forbidden: customers cannot modify account identity, role, or privileges.';
    END IF;
  END IF;

  IF v_role = 'technician' THEN
    IF NEW.specializations IS DISTINCT FROM OLD.specializations THEN
      RAISE EXCEPTION 'Forbidden: appliance specializations are assigned by an administrator.';
    END IF;

    IF OLD.is_onboarded = TRUE AND (
       NEW.user_id IS DISTINCT FROM OLD.user_id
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
       OR NEW.user_type_id IS DISTINCT FROM OLD.user_type_id
       OR NEW.is_onboarded IS DISTINCT FROM OLD.is_onboarded
       OR NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.admin_permissions IS DISTINCT FROM OLD.admin_permissions
       OR NEW.is_system_admin IS DISTINCT FROM OLD.is_system_admin
       OR NEW.proposed_specializations IS DISTINCT FROM OLD.proposed_specializations
       OR NEW.certification_no IS DISTINCT FROM OLD.certification_no
    ) THEN
      RAISE EXCEPTION 'Forbidden: technicians may only edit their nickname and profile photo.';
    END IF;
  END IF;

  IF v_role = 'admin' THEN
    SELECT u.user_id, u.admin_permissions, u.is_system_admin
    INTO v_caller
    FROM public.users u
    WHERE u.user_id = v_caller_id;

    -- System Admin protection: primary System Admin flag cannot be revoked
    IF OLD.is_system_admin = TRUE AND NEW.is_system_admin = FALSE THEN
      RAISE EXCEPTION 'Forbidden: primary System Admin status cannot be revoked.';
    END IF;

    IF OLD.is_system_admin = TRUE AND v_caller_id <> OLD.user_id AND NOT COALESCE(v_caller.is_system_admin, FALSE) THEN
      IF NEW.is_active IS DISTINCT FROM OLD.is_active
         OR NEW.user_type_id IS DISTINCT FROM OLD.user_type_id
         OR NEW.admin_permissions IS DISTINCT FROM OLD.admin_permissions
         OR NEW.email IS DISTINCT FROM OLD.email
         OR NEW.password IS DISTINCT FROM OLD.password THEN
        RAISE EXCEPTION 'Forbidden: critical fields of the primary System Admin cannot be modified.';
      END IF;
    END IF;

    -- Limited admin restrictions
    IF v_caller.admin_permissions IS NOT NULL THEN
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
           OR NEW.user_type_id IS DISTINCT FROM OLD.user_type_id
           OR NEW.is_onboarded IS DISTINCT FROM OLD.is_onboarded
           OR NEW.is_active IS DISTINCT FROM OLD.is_active
           OR NEW.admin_permissions IS DISTINCT FROM OLD.admin_permissions
           OR NEW.is_system_admin IS DISTINCT FROM OLD.is_system_admin THEN
          RAISE EXCEPTION 'Forbidden: limited administrators may only update their profile photo.';
        END IF;
      ELSE
        IF OLD.is_system_admin = TRUE OR (OLD.user_type_id = 'UTP-ADMIN' AND OLD.admin_permissions IS NULL) THEN
          RAISE EXCEPTION 'Forbidden: limited administrators cannot modify the System Admin or full-access administrators.';
        END IF;

        IF NEW.user_id IS DISTINCT FROM OLD.user_id
           OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
           OR NEW.email IS DISTINCT FROM OLD.email
           OR NEW.password IS DISTINCT FROM OLD.password
           OR NEW.user_type_id IS DISTINCT FROM OLD.user_type_id
           OR NEW.admin_permissions IS DISTINCT FROM OLD.admin_permissions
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
  v_caller_perms TEXT[];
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

  SELECT u.admin_permissions INTO v_caller_perms
  FROM public.users u
  WHERE u.user_id = v_caller_id;

  IF v_caller_perms IS NOT NULL THEN
    RAISE EXCEPTION 'Forbidden: limited administrators cannot delete user accounts.';
  END IF;

  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS trg_users_delete_locks ON public.users;
CREATE TRIGGER trg_users_delete_locks
  BEFORE DELETE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_user_delete_locks();

DROP POLICY IF EXISTS users_insert_admin ON public.users;
CREATE POLICY users_insert_admin
  ON public.users
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (select private.is_admin())
    AND is_system_admin = FALSE
    AND (
      user_type_id <> 'UTP-ADMIN'
      OR EXISTS (
        SELECT 1 FROM public.users caller
        WHERE caller.user_id = (select private.current_user_id())
          AND caller.admin_permissions IS NULL
      )
    )
  );

DROP POLICY IF EXISTS users_delete_admin ON public.users;
CREATE POLICY users_delete_admin
  ON public.users
  FOR DELETE
  TO authenticated
  USING (
    (select private.is_admin())
    AND is_system_admin = FALSE
    AND EXISTS (
      SELECT 1 FROM public.users caller
      WHERE caller.user_id = (select private.current_user_id())
        AND caller.admin_permissions IS NULL
    )
  );

-- ----------------------------------------------------------------------------
-- 2. Merge error_logs into notifications
-- ----------------------------------------------------------------------------
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS error_source VARCHAR(100) NULL,
  ADD COLUMN IF NOT EXISTS error_code VARCHAR(50) NULL,
  ADD COLUMN IF NOT EXISTS error_context JSONB NULL,
  ADD COLUMN IF NOT EXISTS resolved BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_unresolved_errors
  ON public.notifications (recipient_id, type, resolved, created_at DESC)
  WHERE type = 'system_error' AND resolved = FALSE;

-- Migrate historical error_logs into notifications for active full-access admins
DO $$
DECLARE
  v_err RECORD;
  v_admin RECORD;
BEGIN
  IF to_regclass('public.error_logs') IS NOT NULL THEN
    FOR v_err IN
      SELECT *
      FROM public.error_logs
      ORDER BY created_at DESC
    LOOP
      FOR v_admin IN
        SELECT u.user_id
        FROM public.users u
        WHERE u.user_type_id = 'UTP-ADMIN'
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
          is_read,
          read_at,
          error_source,
          error_code,
          error_context,
          resolved,
          resolved_at,
          created_at
        ) VALUES (
          v_admin.user_id,
          v_err.user_id,
          'system_error',
          CASE WHEN v_err.severity = 'critical' THEN 'error' ELSE 'warning' END,
          LEFT('System Error: ' || COALESCE(v_err.source, 'server'), 160),
          COALESCE(v_err.message, 'Unknown error'),
          'system',
          NULL,
          '/admin/notifications?tab=errors',
          COALESCE(v_err.resolved, FALSE),
          v_err.resolved_at,
          LEFT(COALESCE(v_err.source, 'unknown'), 100),
          LEFT(v_err.error_code, 50),
          COALESCE(v_err.context, '{}'::jsonb),
          COALESCE(v_err.resolved, FALSE),
          v_err.resolved_at,
          v_err.created_at
        );
      END LOOP;
    END LOOP;
  END IF;
END $$;

DROP TABLE IF EXISTS public.error_logs CASCADE;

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
      resolved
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
      FALSE
    );
  END LOOP;
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$$;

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
  v_caller_perms TEXT[];
  v_target RECORD;
  v_updated INT := 0;
BEGIN
  v_caller_id := private.current_user_id();
  v_caller_role := private.current_user_role();

  IF v_caller_id IS NULL OR v_caller_role <> 'admin' THEN
    RAISE EXCEPTION 'Forbidden: only administrators can resolve system error alerts.';
  END IF;

  SELECT u.admin_permissions INTO v_caller_perms
  FROM public.users u
  WHERE u.user_id = v_caller_id;

  IF v_caller_perms IS NOT NULL THEN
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
  SET resolved = TRUE,
      resolved_at = COALESCE(resolved_at, NOW()),
      is_read = TRUE,
      read_at = COALESCE(read_at, NOW())
  WHERE type = 'system_error'
    AND resolved = FALSE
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

REVOKE EXECUTE ON FUNCTION public.rpc_resolve_error_notification(VARCHAR) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_resolve_error_notification(VARCHAR) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. Customer Appliances Updates (appliance_name & purchase_date_unknown)
-- ----------------------------------------------------------------------------
ALTER TABLE public.customer_appliances
  ADD COLUMN IF NOT EXISTS appliance_name VARCHAR(120) NULL,
  ADD COLUMN IF NOT EXISTS purchase_date_unknown BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE public.customer_appliances
SET purchase_date_unknown = TRUE
WHERE purchase_date IS NULL
  AND purchase_date_unknown = FALSE;

-- ----------------------------------------------------------------------------
-- 4. Non-Refundable Service Fee & Merge payment_checkout_sessions -> payments
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.resolve_service_fee_php(
  p_service_type TEXT
)
RETURNS NUMERIC(10,2)
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT CASE p_service_type
    WHEN 'diagnostic' THEN 200.00::NUMERIC(10,2)
    WHEN 'repair' THEN 450.00::NUMERIC(10,2)
    WHEN 'maintenance_cleaning' THEN 650.00::NUMERIC(10,2)
    WHEN 'installation' THEN 800.00::NUMERIC(10,2)
    ELSE 450.00::NUMERIC(10,2)
  END;
$$;

ALTER TABLE public.repair
  ADD COLUMN IF NOT EXISTS service_fee_php NUMERIC(10,2) NOT NULL DEFAULT 0.00
    CHECK (service_fee_php >= 0);

UPDATE public.repair
SET service_fee_php = public.resolve_service_fee_php(service_type)
WHERE service_fee_php = 0.00;

-- Drop auto-named inline CHECK constraints on payments before expanding them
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
      AND t.relname = 'payments'
      AND c.contype = 'c'
      AND (
        pg_get_constraintdef(c.oid) ILIKE '%payment_status%'
        OR pg_get_constraintdef(c.oid) ILIKE '%payment_method%'
      )
  LOOP
    EXECUTE format('ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS %I', v_con.conname);
  END LOOP;
END $$;

ALTER TABLE public.payments
  ALTER COLUMN ticket_id DROP NOT NULL,
  ALTER COLUMN payment_method DROP NOT NULL;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS customer_id VARCHAR(20) NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS session_kind VARCHAR(30) NOT NULL DEFAULT 'ticket_payment',
  ADD COLUMN IF NOT EXISTS payment_mode VARCHAR(30) NOT NULL DEFAULT 'installment',
  ADD COLUMN IF NOT EXISTS checkout_url TEXT NULL,
  ADD COLUMN IF NOT EXISTS booking_draft JSONB NULL,
  ADD COLUMN IF NOT EXISTS service_fee_php NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS refund_amount_php NUMERIC(10,2) NOT NULL DEFAULT 0.00,
  ADD COLUMN IF NOT EXISTS refund_reason TEXT NULL,
  ADD COLUMN IF NOT EXISTS refund_reference_no VARCHAR(100) NULL,
  ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS refunded_by VARCHAR(20) NULL REFERENCES public.users(user_id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE public.payments
  DROP CONSTRAINT IF EXISTS chk_payments_payment_method,
  DROP CONSTRAINT IF EXISTS chk_payments_payment_status,
  DROP CONSTRAINT IF EXISTS chk_payments_session_kind,
  DROP CONSTRAINT IF EXISTS chk_payments_payment_mode,
  DROP CONSTRAINT IF EXISTS chk_payments_service_fee_nonneg,
  DROP CONSTRAINT IF EXISTS chk_payments_refund_amount_nonneg;

ALTER TABLE public.payments
  ADD CONSTRAINT chk_payments_payment_method CHECK (
    payment_method IS NULL
    OR payment_method IN (
      'Cash',
      'GCash',
      'Maya',
      'QR Ph',
      'Bank Transfer (BPI / BDO / UnionBank)',
      'Credit / Debit Card'
    )
  ),
  ADD CONSTRAINT chk_payments_payment_status CHECK (
    payment_status IN (
      'awaiting_payment',
      'pending_verification',
      'verified',
      'cancelled',
      'expired',
      'refund_requested',
      'refunded'
    )
  ),
  ADD CONSTRAINT chk_payments_session_kind CHECK (
    session_kind IN ('ticket_payment', 'booking_deposit', 'ticket_balance')
  ),
  ADD CONSTRAINT chk_payments_payment_mode CHECK (
    payment_mode IN ('installment', 'down_payment', 'full_payment')
  ),
  ADD CONSTRAINT chk_payments_service_fee_nonneg CHECK (service_fee_php >= 0),
  ADD CONSTRAINT chk_payments_refund_amount_nonneg CHECK (refund_amount_php >= 0);

DROP TRIGGER IF EXISTS trg_payments_updated_at ON public.payments;
CREATE TRIGGER trg_payments_updated_at
  BEFORE UPDATE ON public.payments
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- Backfill customer_id & service_fee_php for existing payments
UPDATE public.payments p
SET
  customer_id = r.customer_id,
  service_fee_php = CASE
    WHEN p.service_fee_php = 0.00 AND r.service_fee_php > 0 THEN r.service_fee_php
    ELSE p.service_fee_php
  END
FROM public.repair r
WHERE p.ticket_id = r.ticket_id
  AND (p.customer_id IS NULL OR p.service_fee_php = 0.00);

-- Merge payment_checkout_sessions into payments cleanly without duplicates
DO $$
BEGIN
  IF to_regclass('public.payment_checkout_sessions') IS NOT NULL THEN
    -- Update matching completed payment rows with session metadata
    UPDATE public.payments p
    SET
      customer_id = COALESCE(p.customer_id, s.customer_id),
      session_kind = s.session_kind,
      payment_mode = COALESCE(s.payment_mode, p.payment_mode),
      checkout_url = COALESCE(p.checkout_url, s.checkout_url),
      service_fee_php = COALESCE(
        NULLIF(p.service_fee_php, 0.00),
        CASE WHEN s.service_type IS NOT NULL THEN public.resolve_service_fee_php(s.service_type) ELSE 0.00 END
      )
    FROM public.payment_checkout_sessions s
    WHERE p.paymongo_checkout_id = s.paymongo_checkout_id;

    -- Insert remaining unresolved/cancelled/expired checkout sessions into payments
    INSERT INTO public.payments (
      payment_id,
      ticket_id,
      customer_id,
      received_by,
      payment_method,
      amount_php,
      installment_no,
      payment_date,
      reference_no,
      payment_status,
      remarks,
      paymongo_checkout_id,
      paymongo_payment_id,
      session_kind,
      payment_mode,
      checkout_url,
      booking_draft,
      service_fee_php,
      created_at,
      updated_at
    )
    SELECT
      s.session_id,
      s.ticket_id,
      s.customer_id,
      NULL,
      NULL,
      s.amount_php,
      NULL,
      COALESCE((s.created_at AT TIME ZONE 'Asia/Manila')::DATE, CURRENT_DATE),
      s.paymongo_checkout_id,
      CASE
        WHEN s.status = 'completed' THEN 'verified'
        ELSE s.status
      END,
      s.remarks,
      s.paymongo_checkout_id,
      s.paymongo_payment_id,
      s.session_kind,
      COALESCE(s.payment_mode, 'down_payment'),
      s.checkout_url,
      CASE
        WHEN s.session_kind = 'booking_deposit' THEN jsonb_build_object(
          'appliance_id', s.appliance_id,
          'service_type', s.service_type,
          'ticket_source', COALESCE(s.ticket_source, 'app'),
          'is_urgent_safety', COALESCE(s.is_urgent_safety, FALSE),
          'priority', s.priority,
          'estimated_service_cost_php', s.estimated_service_cost_php,
          'issue_description', s.issue_description,
          'scheduled_date', s.scheduled_date,
          'time_slot', s.time_slot,
          'service_address', s.service_address,
          'remarks', s.remarks
        )
        ELSE NULL
      END,
      CASE WHEN s.service_type IS NOT NULL THEN public.resolve_service_fee_php(s.service_type) ELSE 0.00 END,
      s.created_at,
      s.updated_at
    FROM public.payment_checkout_sessions s
    WHERE NOT EXISTS (
      SELECT 1 FROM public.payments p
      WHERE p.paymongo_checkout_id = s.paymongo_checkout_id
         OR p.payment_id = s.session_id
    );
  END IF;
END $$;

DROP TABLE IF EXISTS public.payment_checkout_sessions CASCADE;

CREATE INDEX IF NOT EXISTS idx_payments_customer_created
  ON public.payments (customer_id, created_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_payments_paymongo_checkout_unique
  ON public.payments (paymongo_checkout_id)
  WHERE paymongo_checkout_id IS NOT NULL;

DROP INDEX IF EXISTS public.idx_payments_ticket_ref_active_unique;
CREATE UNIQUE INDEX idx_payments_ticket_ref_active_unique
  ON public.payments (ticket_id, LOWER(TRIM(reference_no)))
  WHERE payment_status NOT IN ('cancelled', 'expired', 'awaiting_payment')
    AND reference_no IS NOT NULL
    AND BTRIM(reference_no) <> '';

DROP POLICY IF EXISTS payments_select_authorized ON public.payments;
CREATE POLICY payments_select_authorized
  ON public.payments
  FOR SELECT
  TO authenticated
  USING (
    (select private.is_admin())
    OR customer_id = (select private.current_user_id())
    OR received_by = (select private.current_user_id())
    OR EXISTS (
      SELECT 1 FROM public.repair r
      WHERE r.ticket_id = payments.ticket_id
        AND (
          r.customer_id = (select private.current_user_id())
          OR r.technician_id = (select private.current_user_id())
        )
    )
  );

-- ----------------------------------------------------------------------------
-- 5. Updated Views (including appliance_name, service_fee_php & refunds)
-- ----------------------------------------------------------------------------
DROP VIEW IF EXISTS public.v_repair_details;
CREATE VIEW public.v_repair_details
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
  apt.appointment_id,
  apt.time_slot,
  apt.service_address,
  apt.appointment_status,
  apt.remarks AS appointment_remarks,
  a.appliance_name,
  a.purchase_date_unknown,
  r.service_fee_php,
  COALESCE(pay_agg.refund_requested_php, 0.00) AS refund_requested_php,
  COALESCE(pay_agg.refunded_php, 0.00) AS refunded_php
FROM public.repair r
JOIN public.users c ON c.user_id = r.customer_id
LEFT JOIN public.users t ON t.user_id = r.technician_id
JOIN public.customer_appliances a ON a.appliance_id = r.appliance_id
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
) pay_agg ON TRUE
LEFT JOIN LATERAL (
  SELECT
    ap.appointment_id,
    ap.time_slot,
    ap.service_address,
    ap.appointment_status,
    ap.remarks
  FROM public.appointments ap
  WHERE ap.ticket_id = r.ticket_id
  ORDER BY (ap.appointment_status = 'cancelled') ASC, ap.created_at DESC
  LIMIT 1
) apt ON TRUE;

DROP VIEW IF EXISTS public.v_appointment_details;
CREATE VIEW public.v_appointment_details
WITH (security_invoker = true) AS
SELECT
  ap.appointment_id,
  ap.ticket_id,
  ap.customer_id,
  ap.technician_id,
  ap.scheduled_date,
  ap.time_slot,
  ap.service_address,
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
  r.service_fee_php
FROM public.appointments ap
JOIN public.repair r ON r.ticket_id = ap.ticket_id
JOIN public.users c ON c.user_id = ap.customer_id
LEFT JOIN public.users t ON t.user_id = ap.technician_id
JOIN public.customer_appliances a ON a.appliance_id = r.appliance_id;

DROP VIEW IF EXISTS public.v_payment_details;
CREATE VIEW public.v_payment_details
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
  COALESCE(p.customer_id, r.customer_id) AS customer_id,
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
  p.session_kind,
  p.payment_mode,
  COALESCE(NULLIF(p.service_fee_php, 0.00), r.service_fee_php, 0.00) AS service_fee_php,
  p.refund_amount_php,
  p.refund_reason,
  p.refund_reference_no,
  p.refunded_at,
  p.refunded_by
FROM public.payments p
JOIN public.repair r ON r.ticket_id = p.ticket_id
JOIN public.users c ON c.user_id = COALESCE(p.customer_id, r.customer_id)
LEFT JOIN public.users rb ON rb.user_id = p.received_by
JOIN public.customer_appliances a ON a.appliance_id = r.appliance_id
WHERE p.ticket_id IS NOT NULL
  AND p.payment_status NOT IN ('awaiting_payment', 'expired');

-- ----------------------------------------------------------------------------
-- 6. Updated & New Transactional RPCs
-- ----------------------------------------------------------------------------

-- 6.1 rpc_create_repair_with_appointment
CREATE OR REPLACE FUNCTION public.rpc_create_repair_with_appointment(
  p_customer_id VARCHAR(20),
  p_appliance_id VARCHAR(20),
  p_service_type VARCHAR(30),
  p_priority VARCHAR(20) DEFAULT NULL,
  p_issue_description TEXT DEFAULT '',
  p_scheduled_date DATE DEFAULT CURRENT_DATE,
  p_time_slot VARCHAR(30) DEFAULT '08:00 AM - 10:00 AM',
  p_service_address TEXT DEFAULT '',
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
    WHERE ap.technician_id = p_technician_id
      AND ap.scheduled_date = p_scheduled_date
      AND ap.appointment_status NOT IN ('cancelled', 'completed')
    ORDER BY ap.appointment_id
    FOR UPDATE;

    SELECT COUNT(*)::INT
    INTO v_slot_conflict_count
    FROM public.appointments ap
    WHERE ap.technician_id = p_technician_id
      AND ap.scheduled_date = p_scheduled_date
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
    customer_id,
    technician_id,
    scheduled_date,
    time_slot,
    service_address,
    appointment_status,
    remarks
  ) VALUES (
    v_ticket_id,
    p_customer_id,
    NULLIF(TRIM(COALESCE(p_technician_id, '')), ''),
    p_scheduled_date,
    p_time_slot,
    TRIM(p_service_address),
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
      customer_id,
      received_by,
      payment_method,
      amount_php,
      installment_no,
      reference_no,
      payment_status,
      session_kind,
      payment_mode,
      service_fee_php,
      remarks
    ) VALUES (
      v_ticket_id,
      p_customer_id,
      v_caller_id,
      p_initial_payment_method,
      p_initial_payment_amount,
      1,
      v_clean_ref,
      CASE WHEN COALESCE(p_verify_initial_payment, FALSE) THEN 'verified' ELSE 'pending_verification' END,
      'ticket_payment',
      CASE WHEN v_bill_cap IS NOT NULL AND p_initial_payment_amount >= v_bill_cap THEN 'full_payment' ELSE 'down_payment' END,
      v_service_fee,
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

-- 6.2 rpc_assign_technician_and_confirm_slot (drops availability/max_daily_jobs checks)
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

  IF v_repair.status IN ('completed', 'cancelled') THEN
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

  SELECT ap.appointment_id, ap.scheduled_date, ap.time_slot, ap.appointment_status
  INTO v_appointment
  FROM public.appointments ap
  WHERE ap.ticket_id = p_ticket_id
    AND ap.appointment_status <> 'cancelled'
  ORDER BY ap.created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No active appointment found for ticket %.', p_ticket_id;
  END IF;

  v_target_date := COALESCE(p_scheduled_date, v_appointment.scheduled_date);
  v_target_slot := COALESCE(p_time_slot, v_appointment.time_slot);

  PERFORM 1
  FROM public.appointments ap
  WHERE ap.technician_id = p_technician_id
    AND ap.scheduled_date = v_target_date
    AND ap.appointment_status NOT IN ('cancelled', 'completed')
  ORDER BY ap.appointment_id
  FOR UPDATE;

  SELECT COUNT(*)::INT
  INTO v_slot_conflict_count
  FROM public.appointments ap
  WHERE ap.technician_id = p_technician_id
    AND ap.scheduled_date = v_target_date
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
  SET technician_id = p_technician_id,
      scheduled_date = v_target_date,
      time_slot = v_target_slot,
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

-- 6.3 rpc_record_and_verify_payment (sets customer_id, session_kind & service_fee_php)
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
  v_service_fee NUMERIC(10,2);
BEGIN
  v_caller_id := private.current_user_id();
  v_caller_role := private.current_user_role();

  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: inactive or unauthenticated user.';
  END IF;

  SELECT r.ticket_id, r.customer_id, r.technician_id, r.status, r.service_type, r.final_cost_php, r.estimated_cost_php, r.service_fee_php
  INTO v_repair
  FROM public.repair r
  WHERE r.ticket_id = p_ticket_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Repair ticket % not found.', p_ticket_id;
  END IF;

  IF v_repair.status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot record or verify payments for a cancelled ticket.';
  END IF;

  v_service_fee := COALESCE(NULLIF(v_repair.service_fee_php, 0.00), public.resolve_service_fee_php(v_repair.service_type));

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
      COALESCE(SUM(CASE WHEN p.payment_status IN ('verified', 'refund_requested') THEN p.amount_php ELSE 0 END), 0.00),
      COALESCE(SUM(CASE WHEN p.payment_status = 'pending_verification' THEN p.amount_php ELSE 0 END), 0.00)
    INTO v_verified_total, v_pending_total
    FROM public.payments p
    WHERE p.ticket_id = p_ticket_id
      AND p.payment_status NOT IN ('cancelled', 'awaiting_payment', 'expired', 'refunded');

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
        AND p.payment_status NOT IN ('cancelled', 'expired')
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
      customer_id,
      received_by,
      payment_method,
      amount_php,
      installment_no,
      reference_no,
      payment_status,
      session_kind,
      payment_mode,
      service_fee_php,
      remarks
    ) VALUES (
      p_ticket_id,
      v_repair.customer_id,
      CASE WHEN v_caller_role IN ('technician', 'admin') THEN v_caller_id ELSE NULL END,
      p_payment_method,
      p_amount_php,
      p_installment_no,
      v_clean_ref,
      v_result_payment_status,
      'ticket_payment',
      'installment',
      v_service_fee,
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

-- 6.4 rpc_finalize_paid_booking_checkout (uses unified payments table)
DROP FUNCTION IF EXISTS public.rpc_finalize_paid_booking_checkout(VARCHAR, VARCHAR, VARCHAR);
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
  v_draft JSONB;
  v_appliance RECORD;
  v_appliance_label TEXT;
  v_existing_appointment_id VARCHAR(20);
  v_ticket_id VARCHAR(20);
  v_appointment_id VARCHAR(20);
  v_is_full_payment BOOLEAN;
  v_service_type VARCHAR(30);
  v_appliance_id VARCHAR(20);
  v_scheduled_date DATE;
  v_time_slot VARCHAR(30);
  v_service_address TEXT;
  v_issue_description TEXT;
  v_draft_remarks TEXT;
  v_estimated_cost NUMERIC(10,2);
  v_final_cost NUMERIC(10,2);
  v_service_fee NUMERIC(10,2);
  v_payment_remarks TEXT;
  v_resolved_priority VARCHAR(20);
  v_ticket_source VARCHAR(20);
  v_is_urgent_safety BOOLEAN;
BEGIN
  SELECT *
  INTO v_payment
  FROM public.payments p
  WHERE p.payment_id = p_payment_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Checkout payment record % not found.', p_payment_id;
  END IF;

  IF v_payment.session_kind <> 'booking_deposit' THEN
    RAISE EXCEPTION 'Payment % is not a booking deposit session.', p_payment_id;
  END IF;

  IF v_payment.payment_status = 'verified' AND v_payment.ticket_id IS NOT NULL THEN
    SELECT ap.appointment_id INTO v_existing_appointment_id
    FROM public.appointments ap
    WHERE ap.ticket_id = v_payment.ticket_id
    ORDER BY ap.created_at DESC
    LIMIT 1;

    RETURN QUERY SELECT
      v_payment.ticket_id,
      v_existing_appointment_id,
      v_payment.payment_id,
      TRUE;
    RETURN;
  END IF;

  IF v_payment.payment_status IN ('cancelled', 'expired') THEN
    RAISE EXCEPTION 'Checkout session % is % and cannot be finalized.', p_payment_id, v_payment.payment_status;
  END IF;

  v_draft := COALESCE(v_payment.booking_draft, '{}'::jsonb);
  v_appliance_id := v_draft->>'appliance_id';
  v_service_type := v_draft->>'service_type';
  v_scheduled_date := (v_draft->>'scheduled_date')::DATE;
  v_time_slot := v_draft->>'time_slot';
  v_service_address := COALESCE(v_draft->>'service_address', '');
  v_issue_description := COALESCE(v_draft->>'issue_description', '');
  v_draft_remarks := v_draft->>'remarks';
  v_ticket_source := COALESCE(NULLIF(TRIM(COALESCE(v_draft->>'ticket_source', '')), ''), 'app');
  v_is_urgent_safety := COALESCE((v_draft->>'is_urgent_safety')::BOOLEAN, FALSE);

  SELECT appliance_id, customer_id, registration_status, brand, category, model_number, appliance_name
  INTO v_appliance
  FROM public.customer_appliances
  WHERE appliance_id = v_appliance_id
  FOR UPDATE;

  IF NOT FOUND OR v_appliance.customer_id <> v_payment.customer_id THEN
    RAISE EXCEPTION 'Appliance % does not belong to customer %.', v_appliance_id, v_payment.customer_id;
  END IF;

  IF v_appliance.registration_status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot place booking for an inactive appliance.';
  END IF;

  v_appliance_label := COALESCE(
    NULLIF(TRIM(COALESCE(v_appliance.appliance_name, '')), ''),
    v_appliance.brand || ' ' || v_appliance.category
  );

  v_service_fee := COALESCE(
    NULLIF(v_payment.service_fee_php, 0.00),
    public.resolve_service_fee_php(v_service_type)
  );
  v_is_full_payment := (COALESCE(v_payment.payment_mode, 'down_payment') = 'full_payment');
  v_estimated_cost := COALESCE(
    NULLIF((v_draft->>'estimated_service_cost_php')::NUMERIC(10,2), NULL),
    v_payment.amount_php
  );
  v_final_cost := CASE WHEN v_is_full_payment THEN v_payment.amount_php ELSE NULL END;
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

  v_resolved_priority := COALESCE(
    NULLIF(TRIM(COALESCE(v_draft->>'priority', '')), ''),
    public.resolve_repair_priority(
      v_appliance.category,
      v_service_type,
      v_scheduled_date,
      v_issue_description,
      v_is_urgent_safety
    )
  );

  INSERT INTO public.repair (
    customer_id,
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
    v_payment.customer_id,
    v_appliance_id,
    v_service_type,
    v_ticket_source,
    v_is_urgent_safety,
    TRIM(v_issue_description),
    'pending',
    v_resolved_priority,
    v_estimated_cost,
    v_final_cost,
    v_service_fee,
    v_scheduled_date
  )
  RETURNING public.repair.ticket_id INTO v_ticket_id;

  INSERT INTO public.appointments (
    ticket_id,
    customer_id,
    scheduled_date,
    time_slot,
    service_address,
    appointment_status,
    remarks
  ) VALUES (
    v_ticket_id,
    v_payment.customer_id,
    v_scheduled_date,
    v_time_slot,
    TRIM(v_service_address),
    'requested',
    NULLIF(TRIM(COALESCE(v_draft_remarks, '')), '')
  )
  RETURNING public.appointments.appointment_id INTO v_appointment_id;

  UPDATE public.payments
  SET
    ticket_id = v_ticket_id,
    payment_method = p_payment_method,
    payment_status = 'verified',
    payment_date = (NOW() AT TIME ZONE 'Asia/Manila')::DATE,
    reference_no = COALESCE(NULLIF(TRIM(COALESCE(p_paymongo_payment_id, '')), ''), v_payment.paymongo_checkout_id),
    paymongo_payment_id = p_paymongo_payment_id,
    service_fee_php = v_service_fee,
    remarks = v_payment_remarks
  WHERE public.payments.payment_id = p_payment_id;

  PERFORM private.create_notification(
    v_payment.customer_id,
    v_payment.customer_id,
    'ticket_created',
    'success',
    FORMAT('Booking Placed (%s)', v_ticket_id),
    FORMAT(
      'Payment of PHP %s confirmed. Your %s visit is set for %s (%s).',
      TO_CHAR(v_payment.amount_php, 'FM999,999,990.00'),
      v_appliance_label,
      TO_CHAR(v_scheduled_date, 'Mon DD, YYYY'),
      v_time_slot
    ),
    'repair',
    v_ticket_id,
    '/customer/bookings/' || v_ticket_id
  );

  PERFORM private.notify_admins(
    v_payment.customer_id,
    'repairs',
    'ticket_created',
    CASE WHEN v_resolved_priority = 'urgent' THEN 'warning' ELSE 'info' END,
    FORMAT('New App Booking (%s · %s)', v_ticket_id, UPPER(v_resolved_priority)),
    FORMAT(
      'Paid PHP %s via PayMongo for %s on %s (%s). Ready for dispatch.',
      TO_CHAR(v_payment.amount_php, 'FM999,999,990.00'),
      v_appliance_label,
      TO_CHAR(v_scheduled_date, 'Mon DD, YYYY'),
      v_time_slot
    ),
    'repair',
    v_ticket_id,
    '/admin/repairs?ticket=' || v_ticket_id
  );

  RETURN QUERY SELECT v_ticket_id, v_appointment_id, p_payment_id, FALSE;
END;
$$;

-- 6.5 rpc_finalize_ticket_payment_checkout (uses unified payments table)
DROP FUNCTION IF EXISTS public.rpc_finalize_ticket_payment_checkout(VARCHAR, VARCHAR, VARCHAR, NUMERIC);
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

  IF v_payment.session_kind <> 'ticket_balance' OR v_payment.ticket_id IS NULL THEN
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

  IF v_repair.status = 'completed'
     OR v_repair.status = 'cancelled'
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
    service_fee_php = COALESCE(NULLIF(v_repair.service_fee_php, 0.00), public.resolve_service_fee_php(v_repair.service_type)),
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

-- 6.6 rpc_technician_verify_appliance (technician verifies appliance after visit)
CREATE OR REPLACE FUNCTION public.rpc_technician_verify_appliance(
  p_ticket_id VARCHAR(20),
  p_appliance_id VARCHAR(20),
  p_model_number VARCHAR(100),
  p_serial_number VARCHAR(100),
  p_purchase_date DATE DEFAULT NULL,
  p_purchase_date_unknown BOOLEAN DEFAULT FALSE
)
RETURNS TABLE (
  appliance_id VARCHAR(20),
  registration_status VARCHAR(30),
  model_number VARCHAR(100),
  serial_number VARCHAR(100),
  purchase_date DATE,
  purchase_date_unknown BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_caller_id VARCHAR(20);
  v_caller_role VARCHAR(30);
  v_repair RECORD;
  v_appliance RECORD;
  v_clean_model VARCHAR(100);
  v_clean_serial VARCHAR(100);
  v_final_date DATE;
  v_final_unknown BOOLEAN;
  v_appliance_label TEXT;
BEGIN
  v_caller_id := private.current_user_id();
  v_caller_role := private.current_user_role();

  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: inactive or unauthenticated user.';
  END IF;

  IF v_caller_role NOT IN ('technician', 'admin') THEN
    RAISE EXCEPTION 'Forbidden: only technicians or administrators can verify appliances.';
  END IF;

  SELECT r.ticket_id, r.customer_id, r.technician_id, r.appliance_id, r.status
  INTO v_repair
  FROM public.repair r
  WHERE r.ticket_id = p_ticket_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Repair ticket % not found.', p_ticket_id;
  END IF;

  IF v_repair.appliance_id <> p_appliance_id THEN
    RAISE EXCEPTION 'Appliance % does not belong to ticket %.', p_appliance_id, p_ticket_id;
  END IF;

  IF v_caller_role = 'technician' THEN
    IF v_repair.technician_id <> v_caller_id THEN
      RAISE EXCEPTION 'Forbidden: you are not assigned to ticket %.', p_ticket_id;
    END IF;
    IF v_repair.status NOT IN ('in_progress', 'awaiting_payment', 'completed') THEN
      RAISE EXCEPTION 'Start the repair visit before verifying the customer appliance.';
    END IF;
  END IF;

  SELECT a.appliance_id, a.customer_id, a.brand, a.category, a.appliance_name, a.registration_status
  INTO v_appliance
  FROM public.customer_appliances a
  WHERE a.appliance_id = p_appliance_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Appliance % not found.', p_appliance_id;
  END IF;

  IF v_appliance.registration_status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot verify a cancelled appliance registration.';
  END IF;

  v_clean_model := NULLIF(TRIM(COALESCE(p_model_number, '')), '');
  v_clean_serial := NULLIF(TRIM(COALESCE(p_serial_number, '')), '');

  IF v_clean_model IS NULL OR v_clean_serial IS NULL THEN
    RAISE EXCEPTION 'Validation error: Model Number and Serial Number are required for verification.';
  END IF;

  v_final_unknown := COALESCE(p_purchase_date_unknown, FALSE) OR (p_purchase_date IS NULL);
  v_final_date := CASE WHEN v_final_unknown THEN NULL ELSE p_purchase_date END;

  UPDATE public.customer_appliances
  SET
    model_number = v_clean_model,
    serial_number = v_clean_serial,
    purchase_date = v_final_date,
    purchase_date_unknown = v_final_unknown,
    registration_status = 'verified'
  WHERE public.customer_appliances.appliance_id = p_appliance_id;

  v_appliance_label := COALESCE(
    NULLIF(TRIM(COALESCE(v_appliance.appliance_name, '')), ''),
    v_appliance.brand || ' ' || v_appliance.category
  );

  PERFORM private.create_notification(
    v_appliance.customer_id,
    v_caller_id,
    'appliance_verified',
    'success',
    FORMAT('Appliance Verified (%s)', v_appliance_label),
    FORMAT(
      '%s (Model %s, Serial %s) has been verified after your service visit.',
      v_appliance_label,
      v_clean_model,
      v_clean_serial
    ),
    'appliance',
    p_appliance_id,
    '/customer/appliances'
  );

  PERFORM private.notify_admins(
    v_caller_id,
    'appliances',
    'appliance_verified',
    'info',
    FORMAT('Appliance Verified (%s)', p_appliance_id),
    FORMAT(
      '%s updated & verified during ticket %s (Model %s · Serial %s).',
      v_appliance_label,
      p_ticket_id,
      v_clean_model,
      v_clean_serial
    ),
    'appliance',
    p_appliance_id,
    '/admin/appliances'
  );

  RETURN QUERY SELECT
    p_appliance_id,
    'verified'::VARCHAR(30),
    v_clean_model,
    v_clean_serial,
    v_final_date,
    v_final_unknown;
END;
$$;

-- 6.7 rpc_request_ticket_refund (customer or admin requests refund of refundable remainder)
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
    service_fee_php = v_service_fee,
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

-- 6.8 rpc_process_ticket_refund (admin finalizes refund and syncs all portals)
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
    service_fee_php = v_service_fee,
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

-- Grants for updated / new RPCs
REVOKE EXECUTE ON FUNCTION public.rpc_technician_verify_appliance(VARCHAR, VARCHAR, VARCHAR, VARCHAR, DATE, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_technician_verify_appliance(VARCHAR, VARCHAR, VARCHAR, VARCHAR, DATE, BOOLEAN) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.rpc_request_ticket_refund(VARCHAR, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_request_ticket_refund(VARCHAR, TEXT) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.rpc_process_ticket_refund(VARCHAR, VARCHAR, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_process_ticket_refund(VARCHAR, VARCHAR, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.rpc_finalize_paid_booking_checkout(VARCHAR, VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_finalize_ticket_payment_checkout(VARCHAR, VARCHAR, VARCHAR, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_finalize_paid_booking_checkout(VARCHAR, VARCHAR, VARCHAR) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_finalize_ticket_payment_checkout(VARCHAR, VARCHAR, VARCHAR, NUMERIC) TO service_role;
