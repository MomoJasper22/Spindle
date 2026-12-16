-- ============================================================================
-- Migration 008: Rename `public.customer_appliances` -> `public.appliances`
--
-- Renames the table, its constraints, trigger, and indexes, then refreshes
-- dependent RLS policies, views, and PL/pgSQL RPCs whose bodies reference
-- `public.customer_appliances`.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Drop Dependent Views Before Renaming Table
-- ----------------------------------------------------------------------------
DROP VIEW IF EXISTS public.v_payment_details;
DROP VIEW IF EXISTS public.v_appointment_details;
DROP VIEW IF EXISTS public.v_repair_details;

-- ----------------------------------------------------------------------------
-- 2. Rename Table, Constraints, Trigger, and Indexes
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'customer_appliances'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'appliances'
  ) THEN
    ALTER TABLE public.customer_appliances RENAME TO appliances;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'appliances'
      AND c.conname = 'uq_customer_appliances_id_customer'
  ) THEN
    ALTER TABLE public.appliances
      RENAME CONSTRAINT uq_customer_appliances_id_customer TO uq_appliances_id_customer;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'appliances'
      AND c.conname = 'chk_customer_appliances_category_valid'
  ) THEN
    ALTER TABLE public.appliances
      RENAME CONSTRAINT chk_customer_appliances_category_valid TO chk_appliances_category_valid;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'appliances'
      AND c.conname = 'chk_customer_appliances_icon_valid'
  ) THEN
    ALTER TABLE public.appliances
      RENAME CONSTRAINT chk_customer_appliances_icon_valid TO chk_appliances_icon_valid;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_trigger tg
    JOIN pg_class t ON t.oid = tg.tgrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'appliances'
      AND tg.tgname = 'trg_customer_appliances_updated_at'
  ) THEN
    ALTER TRIGGER trg_customer_appliances_updated_at ON public.appliances
      RENAME TO trg_appliances_updated_at;
  END IF;
END $$;

ALTER INDEX IF EXISTS public.idx_customer_appliances_customer_id
  RENAME TO idx_appliances_customer_id;

ALTER INDEX IF EXISTS public.idx_customer_appliances_status
  RENAME TO idx_appliances_status;

-- ----------------------------------------------------------------------------
-- 3. Refresh RLS Policy Referencing the Renamed Table
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS appliances_select_authorized ON public.appliances;

CREATE POLICY appliances_select_authorized
  ON public.appliances
  FOR SELECT
  TO authenticated
  USING (
    (select private.is_admin())
    OR customer_id = (select private.current_user_id())
    OR (
      (select private.current_user_role()) = 'technician'
      AND EXISTS (
        SELECT 1 FROM public.repair r
        WHERE r.appliance_id = appliances.appliance_id
          AND r.technician_id = (select private.current_user_id())
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 4. Recreate Relational Views Using `public.appliances`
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
JOIN public.appliances a ON a.appliance_id = r.appliance_id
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
JOIN public.appliances a ON a.appliance_id = r.appliance_id;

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
JOIN public.appliances a ON a.appliance_id = r.appliance_id
WHERE p.payment_status NOT IN ('awaiting_payment', 'expired')
  AND r.status <> 'awaiting_deposit';

GRANT SELECT ON public.v_repair_details TO authenticated;
GRANT SELECT ON public.v_appointment_details TO authenticated;
GRANT SELECT ON public.v_payment_details TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Recreate Functions / RPCs Referencing `public.appliances`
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
  FROM public.appliances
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

  v_final_unknown := COALESCE(p_purchase_date_unknown, FALSE) OR (p_purchase_date IS NULL);
  v_final_date := CASE WHEN v_final_unknown THEN NULL ELSE p_purchase_date END;

  UPDATE public.appliances
  SET
    model_number = v_clean_model,
    serial_number = v_clean_serial,
    purchase_date = v_final_date,
    purchase_date_unknown = v_final_unknown,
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
    v_final_date,
    v_final_unknown;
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
  FROM public.appliances ca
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
