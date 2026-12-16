-- ============================================================================
-- Migration 009: Consolidate `public.appointments` into `public.repair`
-- and prune redundant/unnecessary columns across core tables.
--
-- Schema reduces from 6 tables to 5 tables:
--   users, appliances, repair, payments, notifications
--
-- Consolidated into `public.repair`:
--   - branch_name, time_slot, remarks
-- Dropped table:
--   - public.appointments (along with v_appointment_details, triggers,
--     and branch_region/street/barangay/city/province/contact_email/
--     contact_phone/walk_in_days/opens_at/closes_at)
-- Dropped columns:
--   - public.repair: service_fee_php, is_urgent_safety
--   - public.appliances: icon, purchase_date_unknown
--   - public.payments: installment_no, refunded_by
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Drop Dependent Views Before Altering Tables
-- ----------------------------------------------------------------------------
DROP VIEW IF EXISTS public.v_payment_details;
DROP VIEW IF EXISTS public.v_appointment_details;
DROP VIEW IF EXISTS public.v_repair_details;

-- ----------------------------------------------------------------------------
-- 2. Drop Triggers & Helper Functions Tied to `public.appointments`
-- ----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_repair_sync_appointment ON public.repair;
DROP FUNCTION IF EXISTS public.sync_repair_and_appointment();

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'appointments'
  ) THEN
    EXECUTE 'DROP TRIGGER IF EXISTS trg_appointments_populate_branch ON public.appointments';
    EXECUTE 'DROP TRIGGER IF EXISTS trg_appointments_updated_at ON public.appointments';
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.populate_appointment_branch_details();

-- ----------------------------------------------------------------------------
-- 3. Add Consolidated Scheduling Columns to `public.repair` & Backfill
-- ----------------------------------------------------------------------------
ALTER TABLE public.repair
  ADD COLUMN IF NOT EXISTS branch_name VARCHAR(100) NOT NULL DEFAULT 'Metro Manila - Central (Makati / Pasig)',
  ADD COLUMN IF NOT EXISTS time_slot VARCHAR(30) NOT NULL DEFAULT '08:00 AM - 10:00 AM',
  ADD COLUMN IF NOT EXISTS remarks TEXT NULL;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'appointments'
  ) THEN
    UPDATE public.repair r
    SET
      branch_name = CASE
        WHEN ap.branch_name IN (
          'Metro Manila - North (Quezon City)',
          'Metro Manila - Central (Makati / Pasig)',
          'Metro Manila - South (Alabang / Paranaque)',
          'CALABARZON Hub (Sta. Rosa, Laguna)',
          'Central Visayas Hub (Cebu City)',
          'Southern Mindanao Hub (Davao City)'
        ) THEN ap.branch_name
        ELSE r.branch_name
      END,
      time_slot = CASE
        WHEN ap.time_slot IN (
          '08:00 AM - 10:00 AM',
          '10:00 AM - 12:00 PM',
          '01:00 PM - 03:00 PM',
          '03:00 PM - 05:00 PM'
        ) THEN ap.time_slot
        ELSE r.time_slot
      END,
      remarks = COALESCE(NULLIF(TRIM(COALESCE(ap.remarks, '')), ''), r.remarks)
    FROM public.appointments ap
    WHERE ap.ticket_id = r.ticket_id;
  END IF;
END $$;

-- Sanitize branch_name from customer profile fallback and enforce valid values before CHECK constraints
UPDATE public.repair r
SET branch_name = CASE
  WHEN r.branch_name IN (
    'Metro Manila - North (Quezon City)',
    'Metro Manila - Central (Makati / Pasig)',
    'Metro Manila - South (Alabang / Paranaque)',
    'CALABARZON Hub (Sta. Rosa, Laguna)',
    'Central Visayas Hub (Cebu City)',
    'Southern Mindanao Hub (Davao City)'
  ) THEN r.branch_name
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
FROM public.users u
WHERE u.user_id = r.customer_id;

UPDATE public.repair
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

UPDATE public.repair
SET time_slot = '08:00 AM - 10:00 AM'
WHERE time_slot IS NULL
   OR time_slot NOT IN (
     '08:00 AM - 10:00 AM',
     '10:00 AM - 12:00 PM',
     '01:00 PM - 03:00 PM',
     '03:00 PM - 05:00 PM'
   );

ALTER TABLE public.repair
  DROP CONSTRAINT IF EXISTS chk_repair_branch_name,
  DROP CONSTRAINT IF EXISTS chk_repair_time_slot;

ALTER TABLE public.repair
  ADD CONSTRAINT chk_repair_branch_name CHECK (
    branch_name IN (
      'Metro Manila - North (Quezon City)',
      'Metro Manila - Central (Makati / Pasig)',
      'Metro Manila - South (Alabang / Paranaque)',
      'CALABARZON Hub (Sta. Rosa, Laguna)',
      'Central Visayas Hub (Cebu City)',
      'Southern Mindanao Hub (Davao City)'
    )
  ),
  ADD CONSTRAINT chk_repair_time_slot CHECK (
    time_slot IN (
      '08:00 AM - 10:00 AM',
      '10:00 AM - 12:00 PM',
      '01:00 PM - 03:00 PM',
      '03:00 PM - 05:00 PM'
    )
  );

-- ----------------------------------------------------------------------------
-- 4. Remove `public.appointments` from Realtime & Drop Table
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'appointments'
  ) THEN
    ALTER PUBLICATION supabase_realtime DROP TABLE public.appointments;
  END IF;
END $$;

DROP TABLE IF EXISTS public.appointments CASCADE;

CREATE INDEX IF NOT EXISTS idx_repair_branch_name ON public.repair (branch_name);
CREATE INDEX IF NOT EXISTS idx_repair_tech_sched_slot
  ON public.repair (technician_id, scheduled_date, time_slot)
  WHERE technician_id IS NOT NULL
    AND status NOT IN ('awaiting_deposit', 'cancelled', 'completed');

-- ----------------------------------------------------------------------------
-- 5. Drop Pruned Columns from `repair`, `appliances`, and `payments`
-- ----------------------------------------------------------------------------
ALTER TABLE public.repair
  DROP COLUMN IF EXISTS service_fee_php,
  DROP COLUMN IF EXISTS is_urgent_safety;

ALTER TABLE public.appliances
  DROP CONSTRAINT IF EXISTS chk_appliances_icon_valid,
  DROP COLUMN IF EXISTS icon,
  DROP COLUMN IF EXISTS purchase_date_unknown;

ALTER TABLE public.payments
  DROP COLUMN IF EXISTS installment_no,
  DROP COLUMN IF EXISTS refunded_by;

-- ----------------------------------------------------------------------------
-- 6. Update `public.notifications` Entity Types
-- ----------------------------------------------------------------------------
UPDATE public.notifications
SET entity_type = 'repair'
WHERE entity_type = 'appointment';

DO $$
DECLARE
  v_constraint RECORD;
BEGIN
  FOR v_constraint IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'notifications'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%entity_type%'
  LOOP
    EXECUTE format('ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS %I', v_constraint.conname);
  END LOOP;
END $$;

ALTER TABLE public.notifications
  ADD CONSTRAINT chk_notifications_entity_type CHECK (
    entity_type IS NULL
    OR entity_type IN ('user', 'appliance', 'repair', 'payment', 'technician', 'system')
  );

-- ----------------------------------------------------------------------------
-- 7. Recreate Relational Views (No `appointments` or Dropped Columns)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE VIEW public.v_repair_details
WITH (security_invoker = true) AS
SELECT
  r.ticket_id,
  r.customer_id,
  r.technician_id,
  r.appliance_id,
  r.service_type,
  r.ticket_source,
  r.issue_description,
  r.diagnostic_notes,
  r.status,
  r.priority,
  r.estimated_cost_php,
  r.final_cost_php,
  r.scheduled_date,
  r.time_slot,
  r.branch_name,
  r.remarks,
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
  t.first_name AS technician_first_name,
  t.last_name AS technician_last_name,
  t.phone AS technician_phone,
  t.branch_location AS technician_branch,
  a.appliance_name,
  a.brand AS appliance_brand,
  a.category AS appliance_category,
  a.model_number AS appliance_model_number,
  a.serial_number AS appliance_serial_number,
  a.purchase_date AS appliance_purchase_date,
  a.registration_status AS appliance_registration_status,
  COALESCE(pay_agg.verified_paid_php, 0.00) AS verified_paid_php,
  COALESCE(pay_agg.pending_paid_php, 0.00) AS pending_paid_php,
  COALESCE(pay_agg.refund_requested_php, 0.00) AS refund_requested_php,
  COALESCE(pay_agg.refunded_php, 0.00) AS refunded_php,
  COALESCE(pay_agg.payment_count, 0) AS payment_count
FROM public.repair r
JOIN public.users c ON c.user_id = r.customer_id
LEFT JOIN public.users t ON t.user_id = r.technician_id
JOIN public.appliances a ON a.appliance_id = r.appliance_id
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

CREATE OR REPLACE VIEW public.v_payment_details
WITH (security_invoker = true) AS
SELECT
  p.payment_id,
  p.ticket_id,
  p.received_by,
  p.payment_method,
  p.amount_php,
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
  p.refund_amount_php,
  p.refund_reason,
  p.refund_reference_no,
  p.refunded_at
FROM public.payments p
JOIN public.repair r ON r.ticket_id = p.ticket_id
JOIN public.users c ON c.user_id = r.customer_id
LEFT JOIN public.users rb ON rb.user_id = p.received_by
JOIN public.appliances a ON a.appliance_id = r.appliance_id
WHERE p.payment_status NOT IN ('awaiting_payment', 'expired')
  AND r.status <> 'awaiting_deposit';

GRANT SELECT ON public.v_repair_details TO authenticated;
GRANT SELECT ON public.v_payment_details TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. Drop Old-Signature Functions / RPCs & Recreate Updated Versions
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.resolve_repair_priority(TEXT, TEXT, DATE, TEXT, BOOLEAN);
DROP FUNCTION IF EXISTS public.rpc_create_repair_with_appointment(
  VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, DATE, VARCHAR, TEXT,
  VARCHAR, BOOLEAN, NUMERIC, NUMERIC, VARCHAR, NUMERIC, VARCHAR, VARCHAR, TEXT, BOOLEAN, VARCHAR
);
DROP FUNCTION IF EXISTS public.rpc_assign_technician_and_confirm_slot(VARCHAR, VARCHAR, DATE, VARCHAR);
DROP FUNCTION IF EXISTS public.rpc_record_and_verify_payment(VARCHAR, VARCHAR, VARCHAR, NUMERIC, INT, VARCHAR, TEXT, BOOLEAN);
DROP FUNCTION IF EXISTS public.rpc_finalize_paid_booking_checkout(VARCHAR, VARCHAR, VARCHAR);
DROP FUNCTION IF EXISTS public.rpc_technician_verify_appliance(VARCHAR, VARCHAR, VARCHAR, VARCHAR, DATE, BOOLEAN);

-- 8.1 resolve_repair_priority (4 params)
CREATE OR REPLACE FUNCTION public.resolve_repair_priority(
  p_appliance_category TEXT,
  p_service_type TEXT,
  p_scheduled_date DATE,
  p_issue_description TEXT
)
RETURNS VARCHAR(20)
LANGUAGE plpgsql
STABLE
SET search_path = ''
AS $$
DECLARE
  v_today DATE := (NOW() AT TIME ZONE 'Asia/Manila')::DATE;
  v_cat TEXT := COALESCE(TRIM(p_appliance_category), '');
  v_type TEXT := COALESCE(TRIM(p_service_type), '');
  v_issue TEXT := LOWER(COALESCE(p_issue_description, ''));
BEGIN
  IF v_issue ~ '(spark|burn|smoke|shock|fire|gas leak|short circuit|flood|major leak|electrical smell)' THEN
    RETURN 'urgent';
  END IF;

  IF v_cat = 'Commercial Chiller / Freezer' AND v_type IN ('repair', 'diagnostic') THEN
    RETURN 'urgent';
  END IF;

  IF v_type = 'repair'
     AND p_scheduled_date <= v_today
     AND v_cat IN (
       'Inverter Refrigerator',
       'Commercial Chiller / Freezer',
       'Split-Type Aircon',
       'Window-Type Aircon',
       'Water Heater'
     ) THEN
    RETURN 'urgent';
  END IF;

  IF v_type IN ('repair', 'diagnostic')
     AND v_cat IN (
       'Inverter Refrigerator',
       'Split-Type Aircon',
       'Window-Type Aircon',
       'Front-Load Washing Machine',
       'Top-Load Washing Machine',
       'Gas / Induction Range',
       'Water Heater',
       'Commercial Chiller / Freezer'
     )
     AND p_scheduled_date <= (v_today + INTERVAL '2 days')::DATE THEN
    RETURN 'high';
  END IF;

  IF v_type = 'maintenance_cleaning'
     OR (v_type = 'diagnostic' AND p_scheduled_date >= (v_today + INTERVAL '4 days')::DATE) THEN
    RETURN 'low';
  END IF;

  RETURN 'normal';
END;
$$;

-- 8.2 rpc_create_repair_with_appointment (18 params, inserts directly into repair)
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
  v_payment_id VARCHAR(20) := NULL;
  v_ticket_source VARCHAR(20);
  v_priority VARCHAR(20);
  v_estimated_cost NUMERIC(10,2);
  v_final_cost NUMERIC(10,2);
  v_service_fee NUMERIC(10,2);
  v_repair_status VARCHAR(30) := 'pending';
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
  FROM public.appliances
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
      p_issue_description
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

  v_branch_name := COALESCE(
    NULLIF(TRIM(COALESCE(p_branch_name, '')), ''),
    NULLIF(TRIM(COALESCE(v_customer.branch_location, '')), ''),
    'Metro Manila - Central (Makati / Pasig)'
  );
  IF v_branch_name NOT IN (
    'Metro Manila - North (Quezon City)',
    'Metro Manila - Central (Makati / Pasig)',
    'Metro Manila - South (Alabang / Paranaque)',
    'CALABARZON Hub (Sta. Rosa, Laguna)',
    'Central Visayas Hub (Cebu City)',
    'Southern Mindanao Hub (Davao City)'
  ) THEN
    v_branch_name := 'Metro Manila - Central (Makati / Pasig)';
  END IF;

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
    FROM public.repair r
    WHERE r.technician_id = p_technician_id
      AND r.scheduled_date = p_scheduled_date
      AND r.status NOT IN ('awaiting_deposit', 'cancelled', 'completed')
    ORDER BY r.ticket_id
    FOR UPDATE;

    SELECT COUNT(*)::INT
    INTO v_slot_conflict_count
    FROM public.repair r
    WHERE r.technician_id = p_technician_id
      AND r.scheduled_date = p_scheduled_date
      AND r.time_slot = p_time_slot
      AND r.status NOT IN ('awaiting_deposit', 'cancelled', 'completed');

    IF v_slot_conflict_count > 0 THEN
      RAISE EXCEPTION 'Double-booking conflict: technician already has a scheduled visit on % (%).',
        TO_CHAR(p_scheduled_date, 'Mon DD, YYYY'), p_time_slot;
    END IF;

    v_repair_status := 'assigned';
  END IF;

  INSERT INTO public.repair (
    customer_id,
    technician_id,
    appliance_id,
    service_type,
    ticket_source,
    issue_description,
    status,
    priority,
    estimated_cost_php,
    final_cost_php,
    scheduled_date,
    branch_name,
    time_slot,
    remarks
  ) VALUES (
    p_customer_id,
    NULLIF(TRIM(COALESCE(p_technician_id, '')), ''),
    p_appliance_id,
    p_service_type,
    v_ticket_source,
    TRIM(p_issue_description),
    v_repair_status,
    v_priority,
    v_estimated_cost,
    v_final_cost,
    p_scheduled_date,
    v_branch_name,
    p_time_slot,
    NULLIF(TRIM(COALESCE(p_remarks, '')), '')
  )
  RETURNING public.repair.ticket_id INTO v_ticket_id;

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
      reference_no,
      payment_status,
      payment_type,
      remarks
    ) VALUES (
      v_ticket_id,
      v_caller_id,
      p_initial_payment_method,
      p_initial_payment_amount,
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

  RETURN QUERY SELECT v_ticket_id, v_payment_id;
END;
$$;

-- 8.3 rpc_assign_technician_and_confirm_slot
CREATE OR REPLACE FUNCTION public.rpc_assign_technician_and_confirm_slot(
  p_ticket_id VARCHAR(20),
  p_technician_id VARCHAR(20),
  p_scheduled_date DATE DEFAULT NULL,
  p_time_slot VARCHAR(30) DEFAULT NULL
)
RETURNS TABLE (
  ticket_id VARCHAR(20),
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

  SELECT r.ticket_id, r.customer_id, r.technician_id, r.status, r.priority, r.scheduled_date, r.time_slot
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

  v_target_date := COALESCE(p_scheduled_date, v_repair.scheduled_date);
  v_target_slot := COALESCE(p_time_slot, v_repair.time_slot);

  PERFORM 1
  FROM public.repair r
  WHERE r.technician_id = p_technician_id
    AND r.scheduled_date = v_target_date
    AND r.status NOT IN ('awaiting_deposit', 'cancelled', 'completed')
  ORDER BY r.ticket_id
  FOR UPDATE;

  SELECT COUNT(*)::INT
  INTO v_slot_conflict_count
  FROM public.repair r
  WHERE r.technician_id = p_technician_id
    AND r.scheduled_date = v_target_date
    AND r.time_slot = v_target_slot
    AND r.status NOT IN ('awaiting_deposit', 'cancelled', 'completed')
    AND r.ticket_id <> p_ticket_id;

  IF v_slot_conflict_count > 0 THEN
    RAISE EXCEPTION 'Double-booking conflict: technician already has a scheduled visit on % (%).',
      TO_CHAR(v_target_date, 'Mon DD, YYYY'), v_target_slot;
  END IF;

  UPDATE public.repair
  SET technician_id = p_technician_id,
      scheduled_date = v_target_date,
      time_slot = v_target_slot,
      status = CASE
        WHEN status IN ('pending', 'confirmed') THEN 'assigned'
        ELSE status
      END
  WHERE public.repair.ticket_id = p_ticket_id;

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
    p_technician_id,
    v_target_date,
    v_target_slot;
END;
$$;

-- 8.4 rpc_record_and_verify_payment (7 params, without p_installment_no)
CREATE OR REPLACE FUNCTION public.rpc_record_and_verify_payment(
  p_ticket_id VARCHAR(20),
  p_payment_id VARCHAR(20) DEFAULT NULL,
  p_payment_method VARCHAR(60) DEFAULT NULL,
  p_amount_php NUMERIC(10,2) DEFAULT NULL,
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
      reference_no,
      payment_status,
      payment_type,
      remarks
    ) VALUES (
      p_ticket_id,
      CASE WHEN v_caller_role IN ('technician', 'admin') THEN v_caller_id ELSE NULL END,
      p_payment_method,
      p_amount_php,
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

-- 8.5 rpc_finalize_paid_booking_checkout
CREATE OR REPLACE FUNCTION public.rpc_finalize_paid_booking_checkout(
  p_payment_id VARCHAR(20),
  p_paymongo_payment_id VARCHAR(100),
  p_payment_method VARCHAR(60)
)
RETURNS TABLE (
  ticket_id VARCHAR(20),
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

  IF v_payment.payment_status = 'verified' AND v_repair.status <> 'awaiting_deposit' THEN
    RETURN QUERY SELECT
      v_repair.ticket_id,
      v_payment.payment_id,
      TRUE;
    RETURN;
  END IF;

  IF v_payment.payment_status IN ('cancelled', 'expired', 'refunded') THEN
    RAISE EXCEPTION 'Checkout session % is % and cannot be finalized.', p_payment_id, v_payment.payment_status;
  END IF;

  SELECT appliance_id, brand, category, appliance_name, registration_status
  INTO v_appliance
  FROM public.appliances
  WHERE appliance_id = v_repair.appliance_id
  FOR UPDATE;

  v_appliance_label := COALESCE(
    NULLIF(TRIM(COALESCE(v_appliance.appliance_name, '')), ''),
    v_appliance.brand || ' ' || v_appliance.category
  );

  v_service_fee := public.resolve_service_fee_php(v_repair.service_type);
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
    final_cost_php = v_final_cost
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
      COALESCE(v_repair.time_slot, 'Scheduled slot')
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
      COALESCE(v_repair.time_slot, 'Scheduled slot')
    ),
    'repair',
    v_repair.ticket_id,
    '/admin/repairs?ticket=' || v_repair.ticket_id
  );

  RETURN QUERY SELECT v_repair.ticket_id, p_payment_id, FALSE;
END;
$$;

-- 8.6 rpc_finalize_ticket_payment_checkout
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

  SELECT r.ticket_id, r.customer_id, r.technician_id, r.status, r.service_type, r.final_cost_php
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

-- 8.7 rpc_technician_verify_appliance (5 params, without p_purchase_date_unknown)
CREATE OR REPLACE FUNCTION public.rpc_technician_verify_appliance(
  p_ticket_id VARCHAR(20),
  p_appliance_id VARCHAR(20),
  p_model_number VARCHAR(100),
  p_serial_number VARCHAR(100),
  p_purchase_date DATE DEFAULT NULL
)
RETURNS TABLE (
  appliance_id VARCHAR(20),
  registration_status VARCHAR(30),
  model_number VARCHAR(100),
  serial_number VARCHAR(100),
  purchase_date DATE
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
  FROM public.appliances a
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

  UPDATE public.appliances
  SET
    model_number = v_clean_model,
    serial_number = v_clean_serial,
    purchase_date = p_purchase_date,
    registration_status = 'verified'
  WHERE public.appliances.appliance_id = p_appliance_id;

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
    p_purchase_date;
END;
$$;

-- 8.8 rpc_request_ticket_refund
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

  SELECT r.ticket_id, r.customer_id, r.technician_id, r.status, r.service_type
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

  v_service_fee := public.resolve_service_fee_php(v_repair.service_type);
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

-- 8.9 rpc_process_ticket_refund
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

  SELECT r.ticket_id, r.customer_id, r.technician_id, r.status, r.service_type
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

  v_service_fee := public.resolve_service_fee_php(v_repair.service_type);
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

-- 8.10 rpc_admin_revenue_breakdown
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
      public.resolve_service_fee_php(COALESCE(NULLIF(vp.service_type, ''), 'repair')) AS ticket_service_fee_php,
      COALESCE(vp.refund_amount_php, 0.00) AS refund_amount_php,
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

-- ----------------------------------------------------------------------------
-- 9. Re-grant Permissions on Recreated Functions
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.resolve_repair_priority(TEXT, TEXT, DATE, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_repair_priority(TEXT, TEXT, DATE, TEXT) TO authenticated, service_role;

REVOKE EXECUTE ON FUNCTION public.rpc_create_repair_with_appointment(
  VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, DATE, VARCHAR, TEXT,
  VARCHAR, NUMERIC, NUMERIC, VARCHAR, NUMERIC, VARCHAR, VARCHAR, TEXT, BOOLEAN, VARCHAR
) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_assign_technician_and_confirm_slot(VARCHAR, VARCHAR, DATE, VARCHAR) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_record_and_verify_payment(VARCHAR, VARCHAR, VARCHAR, NUMERIC, VARCHAR, TEXT, BOOLEAN) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_technician_verify_appliance(VARCHAR, VARCHAR, VARCHAR, VARCHAR, DATE) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.rpc_create_repair_with_appointment(
  VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, DATE, VARCHAR, TEXT,
  VARCHAR, NUMERIC, NUMERIC, VARCHAR, NUMERIC, VARCHAR, VARCHAR, TEXT, BOOLEAN, VARCHAR
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_assign_technician_and_confirm_slot(VARCHAR, VARCHAR, DATE, VARCHAR) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_record_and_verify_payment(VARCHAR, VARCHAR, VARCHAR, NUMERIC, VARCHAR, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_technician_verify_appliance(VARCHAR, VARCHAR, VARCHAR, VARCHAR, DATE) TO authenticated;

REVOKE ALL ON FUNCTION public.rpc_finalize_paid_booking_checkout(VARCHAR, VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_finalize_paid_booking_checkout(VARCHAR, VARCHAR, VARCHAR) TO service_role;
