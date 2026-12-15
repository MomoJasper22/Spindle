-- ============================================================================
-- Spindle Database Schema (Consolidated)
-- Project: Spindle (Philippine Appliance Repair & Field Service CRM)
--
-- Consolidated from migrations 001–009 with dead/superseded code, redundant
-- indexes, and trigger/RPC bugs removed. Retains users.password and
-- hash_password_bcrypt() as required.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Extensions & Private Security Schema
-- ----------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

CREATE SCHEMA IF NOT EXISTS private;
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon;
GRANT USAGE ON SCHEMA private TO authenticated;

-- ----------------------------------------------------------------------------
-- 2. Utility Functions
-- ----------------------------------------------------------------------------

-- Generates alphanumeric IDs like USR-8K4M2P9X, TKT-5R9W3L7Q (guaranteed letters + digits)
CREATE OR REPLACE FUNCTION public.generate_alphanumeric_id(prefix TEXT)
RETURNS VARCHAR(20)
LANGUAGE plpgsql
VOLATILE
SET search_path = public, extensions
AS $$
DECLARE
  chars CONSTANT TEXT := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  digits CONSTANT TEXT := '0123456789';
  letters CONSTANT TEXT := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  clean_prefix TEXT;
  rand_bytes BYTEA;
  suffix TEXT := '';
  i INT;
  idx INT;
  has_digit BOOLEAN := FALSE;
  has_letter BOOLEAN := FALSE;
  ch TEXT;
BEGIN
  clean_prefix := UPPER(REGEXP_REPLACE(COALESCE(prefix, 'ID'), '[^A-Za-z0-9]', '', 'g'));
  IF LENGTH(clean_prefix) = 0 THEN
    clean_prefix := 'ID';
  END IF;
  clean_prefix := LEFT(clean_prefix, 6);

  rand_bytes := gen_random_bytes(10);

  FOR i IN 0..7 LOOP
    idx := (get_byte(rand_bytes, i) % 36) + 1;
    ch := SUBSTR(chars, idx, 1);
    IF ch ~ '[0-9]' THEN
      has_digit := TRUE;
    ELSE
      has_letter := TRUE;
    END IF;
    suffix := suffix || ch;
  END LOOP;

  IF NOT has_digit THEN
    idx := (get_byte(rand_bytes, 8) % 10) + 1;
    suffix := OVERLAY(suffix PLACING SUBSTR(digits, idx, 1) FROM ((get_byte(rand_bytes, 9) % 8) + 1) FOR 1);
  END IF;

  IF NOT has_letter THEN
    idx := (get_byte(rand_bytes, 8) % 26) + 1;
    suffix := OVERLAY(suffix PLACING SUBSTR(letters, idx, 1) FROM ((get_byte(rand_bytes, 9) % 8) + 1) FOR 1);
  END IF;

  RETURN (clean_prefix || '-' || suffix)::VARCHAR(20);
END;
$$;

-- Auto-updated timestamp trigger helper
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

-- Bcrypt password hashing helper (service_role only)
CREATE OR REPLACE FUNCTION public.hash_password_bcrypt(raw_password TEXT)
RETURNS VARCHAR(255)
LANGUAGE sql
VOLATILE
SET search_path = public, extensions
AS $$
  SELECT crypt(raw_password, gen_salt('bf', 10))::VARCHAR(255);
$$;

REVOKE ALL ON FUNCTION public.hash_password_bcrypt(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hash_password_bcrypt(TEXT) TO service_role;

-- ----------------------------------------------------------------------------
-- 3. Core Tables & Seed Lookup Data
-- ----------------------------------------------------------------------------

-- 3.1 user_types
CREATE TABLE public.user_types (
  user_type_id VARCHAR(20) PRIMARY KEY,
  type_name VARCHAR(30) UNIQUE NOT NULL CHECK (type_name IN ('customer', 'technician', 'admin')),
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.user_types (user_type_id, type_name, description)
VALUES
  ('UTP-CUST', 'customer', 'Appliance owner and service customer'),
  ('UTP-TECH', 'technician', 'Certified field service repair technician'),
  ('UTP-ADMIN', 'admin', 'Operations administrator and dispatch manager')
ON CONFLICT (user_type_id) DO NOTHING;

-- 3.2 users (retains password column)
CREATE TABLE public.users (
  user_id VARCHAR(20) PRIMARY KEY DEFAULT public.generate_alphanumeric_id('USR'),
  auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
  first_name VARCHAR(100) NOT NULL,
  last_name VARCHAR(100) NOT NULL,
  middle_name VARCHAR(100) NULL,
  nickname VARCHAR(60) NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  password VARCHAR(255) NOT NULL,
  phone VARCHAR(25),
  user_type_id VARCHAR(20) NOT NULL REFERENCES public.user_types(user_type_id),
  branch_location VARCHAR(100),
  avatar_url TEXT NULL,
  avatar_position JSONB NOT NULL DEFAULT '{"x":50,"y":50,"zoom":1}'::jsonb,
  admin_permissions TEXT[] NULL,
  address_street VARCHAR(150),
  address_barangay VARCHAR(100),
  address_city VARCHAR(100),
  address_province VARCHAR(100),
  address_zip_code VARCHAR(10),
  is_onboarded BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_users_admin_permissions_valid CHECK (
    admin_permissions IS NULL
    OR (
      cardinality(admin_permissions) >= 1
      AND admin_permissions <@ ARRAY[
        'dashboard',
        'repairs',
        'payments',
        'technicians',
        'appliances',
        'users'
      ]::TEXT[]
    )
  )
);

CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 3.3 technician_profiles
CREATE TABLE public.technician_profiles (
  tech_profile_id VARCHAR(20) PRIMARY KEY DEFAULT public.generate_alphanumeric_id('TCP'),
  technician_id VARCHAR(20) UNIQUE NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  specializations TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  proposed_specializations TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  certification_no VARCHAR(100),
  availability_status VARCHAR(30) NOT NULL DEFAULT 'available'
    CONSTRAINT chk_technician_profiles_availability_status
    CHECK (availability_status IN ('available', 'busy', 'lunch', 'off_duty')),
  max_daily_jobs INT NOT NULL DEFAULT 4 CHECK (max_daily_jobs BETWEEN 1 AND 15),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_technician_profiles_updated_at
  BEFORE UPDATE ON public.technician_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 3.4 technician_status_logs
CREATE TABLE public.technician_status_logs (
  log_id VARCHAR(20) PRIMARY KEY DEFAULT public.generate_alphanumeric_id('TSL'),
  technician_id VARCHAR(20) NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  previous_status VARCHAR(30) NULL
    CONSTRAINT chk_tech_status_logs_previous_status
    CHECK (previous_status IS NULL OR previous_status IN ('available', 'busy', 'lunch', 'off_duty')),
  new_status VARCHAR(30) NOT NULL
    CONSTRAINT chk_tech_status_logs_new_status
    CHECK (new_status IN ('available', 'busy', 'lunch', 'off_duty')),
  changed_by VARCHAR(20) NULL REFERENCES public.users(user_id) ON DELETE SET NULL,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.5 customer_appliances
CREATE TABLE public.customer_appliances (
  appliance_id VARCHAR(20) PRIMARY KEY DEFAULT public.generate_alphanumeric_id('APL'),
  customer_id VARCHAR(20) NOT NULL REFERENCES public.users(user_id) ON DELETE RESTRICT,
  brand VARCHAR(50) NOT NULL,
  category VARCHAR(50) NOT NULL,
  icon VARCHAR(50) NULL,
  model_number VARCHAR(100) NOT NULL,
  serial_number VARCHAR(100) UNIQUE NOT NULL,
  purchase_date DATE,
  registration_status VARCHAR(30) NOT NULL DEFAULT 'pending_verification'
    CHECK (registration_status IN ('pending_verification', 'verified', 'cancelled')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_customer_appliances_icon_valid CHECK (
    icon IS NULL
    OR icon IN (
      'split-aircon',
      'window-aircon',
      'refrigerator',
      'washing-machine',
      'top-load-washer',
      'cooking-range',
      'commercial-chiller',
      'microwave-oven',
      'water-dispenser',
      'television',
      'clothes-dryer',
      'electric-fan',
      'water-heater'
    )
  )
);

CREATE TRIGGER trg_customer_appliances_updated_at
  BEFORE UPDATE ON public.customer_appliances
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 3.6 repair
CREATE TABLE public.repair (
  ticket_id VARCHAR(20) PRIMARY KEY DEFAULT public.generate_alphanumeric_id('TKT'),
  customer_id VARCHAR(20) NOT NULL REFERENCES public.users(user_id) ON DELETE RESTRICT,
  technician_id VARCHAR(20) NULL REFERENCES public.users(user_id) ON DELETE SET NULL,
  appliance_id VARCHAR(20) NOT NULL REFERENCES public.customer_appliances(appliance_id) ON DELETE RESTRICT,
  service_type VARCHAR(30) NOT NULL
    CHECK (service_type IN ('diagnostic', 'repair', 'maintenance_cleaning', 'installation')),
  ticket_source VARCHAR(20) NOT NULL DEFAULT 'walk_in'
    CONSTRAINT chk_repair_ticket_source
    CHECK (ticket_source IN ('walk_in', 'phone', 'app')),
  is_urgent_safety BOOLEAN NOT NULL DEFAULT FALSE,
  issue_description TEXT NOT NULL,
  diagnostic_notes TEXT,
  status VARCHAR(30) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'confirmed', 'assigned', 'in_progress', 'awaiting_payment', 'completed', 'cancelled')),
  priority VARCHAR(20) NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  estimated_cost_php NUMERIC(10,2) DEFAULT 0.00 CHECK (estimated_cost_php >= 0),
  final_cost_php NUMERIC(10,2) NULL CHECK (final_cost_php IS NULL OR final_cost_php >= 0),
  scheduled_date DATE NOT NULL,
  completed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_repair_updated_at
  BEFORE UPDATE ON public.repair
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 3.7 appointments
CREATE TABLE public.appointments (
  appointment_id VARCHAR(20) PRIMARY KEY DEFAULT public.generate_alphanumeric_id('APT'),
  ticket_id VARCHAR(20) NOT NULL REFERENCES public.repair(ticket_id) ON DELETE CASCADE,
  customer_id VARCHAR(20) NOT NULL REFERENCES public.users(user_id) ON DELETE RESTRICT,
  technician_id VARCHAR(20) NULL REFERENCES public.users(user_id) ON DELETE SET NULL,
  scheduled_date DATE NOT NULL,
  time_slot VARCHAR(30) NOT NULL
    CHECK (time_slot IN ('08:00 AM - 10:00 AM', '10:00 AM - 12:00 PM', '01:00 PM - 03:00 PM', '03:00 PM - 05:00 PM')),
  service_address TEXT NOT NULL,
  appointment_status VARCHAR(30) NOT NULL DEFAULT 'requested'
    CHECK (appointment_status IN ('requested', 'confirmed', 'rescheduled', 'completed', 'cancelled')),
  remarks TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_appointments_updated_at
  BEFORE UPDATE ON public.appointments
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 3.8 payments
CREATE TABLE public.payments (
  payment_id VARCHAR(20) PRIMARY KEY DEFAULT public.generate_alphanumeric_id('PAY'),
  ticket_id VARCHAR(20) NOT NULL REFERENCES public.repair(ticket_id) ON DELETE RESTRICT,
  received_by VARCHAR(20) NULL REFERENCES public.users(user_id) ON DELETE SET NULL,
  payment_method VARCHAR(60) NOT NULL
    CHECK (payment_method IN ('Cash', 'GCash', 'Maya', 'QR Ph', 'Bank Transfer (BPI / BDO / UnionBank)', 'Credit / Debit Card')),
  amount_php NUMERIC(10,2) NOT NULL CHECK (amount_php > 0),
  installment_no INT NULL CHECK (installment_no IS NULL OR installment_no >= 1),
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  reference_no VARCHAR(100),
  payment_status VARCHAR(30) NOT NULL DEFAULT 'pending_verification'
    CHECK (payment_status IN ('pending_verification', 'verified', 'cancelled')),
  remarks TEXT,
  paymongo_checkout_id VARCHAR(100) NULL,
  paymongo_payment_id VARCHAR(100) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.9 payment_checkout_sessions
CREATE TABLE public.payment_checkout_sessions (
  session_id VARCHAR(20) PRIMARY KEY DEFAULT public.generate_alphanumeric_id('CHK'),
  session_kind VARCHAR(30) NOT NULL CHECK (session_kind IN ('booking_deposit', 'ticket_balance')),
  customer_id VARCHAR(20) NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  ticket_id VARCHAR(20) NULL REFERENCES public.repair(ticket_id) ON DELETE CASCADE,
  appliance_id VARCHAR(20) NULL REFERENCES public.customer_appliances(appliance_id) ON DELETE RESTRICT,
  service_type VARCHAR(30) NULL
    CHECK (service_type IS NULL OR service_type IN ('diagnostic', 'repair', 'maintenance_cleaning', 'installation')),
  ticket_source VARCHAR(20) NOT NULL DEFAULT 'app'
    CONSTRAINT chk_payment_checkout_sessions_ticket_source
    CHECK (ticket_source IN ('walk_in', 'phone', 'app')),
  is_urgent_safety BOOLEAN NOT NULL DEFAULT FALSE,
  priority VARCHAR(20) NULL
    CHECK (priority IS NULL OR priority IN ('low', 'normal', 'high', 'urgent')),
  payment_mode VARCHAR(30) NOT NULL DEFAULT 'down_payment'
    CONSTRAINT chk_payment_checkout_sessions_payment_mode
    CHECK (payment_mode IN ('down_payment', 'full_payment')),
  estimated_service_cost_php NUMERIC(10,2) NULL
    CHECK (estimated_service_cost_php IS NULL OR estimated_service_cost_php >= 0),
  issue_description TEXT NULL,
  scheduled_date DATE NULL,
  time_slot VARCHAR(30) NULL
    CHECK (time_slot IS NULL OR time_slot IN ('08:00 AM - 10:00 AM', '10:00 AM - 12:00 PM', '01:00 PM - 03:00 PM', '03:00 PM - 05:00 PM')),
  service_address TEXT NULL,
  remarks TEXT NULL,
  amount_php NUMERIC(10,2) NOT NULL CHECK (amount_php > 0),
  paymongo_checkout_id VARCHAR(100) UNIQUE NOT NULL,
  paymongo_payment_id VARCHAR(100) NULL,
  checkout_url TEXT NOT NULL,
  status VARCHAR(30) NOT NULL DEFAULT 'awaiting_payment'
    CHECK (status IN ('awaiting_payment', 'completed', 'cancelled', 'expired')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_payment_checkout_sessions_updated_at
  BEFORE UPDATE ON public.payment_checkout_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 3.10 error_logs
CREATE TABLE public.error_logs (
  error_id VARCHAR(20) PRIMARY KEY DEFAULT public.generate_alphanumeric_id('ERR'),
  source VARCHAR(100) NOT NULL,
  severity VARCHAR(20) NOT NULL DEFAULT 'error'
    CHECK (severity IN ('warning', 'error', 'critical')),
  error_code VARCHAR(50) NULL,
  message TEXT NOT NULL,
  context JSONB NOT NULL DEFAULT '{}'::jsonb,
  user_id VARCHAR(20) NULL REFERENCES public.users(user_id) ON DELETE SET NULL,
  resolved BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3.11 notifications
CREATE TABLE public.notifications (
  notification_id VARCHAR(20) PRIMARY KEY DEFAULT public.generate_alphanumeric_id('NTF'),
  recipient_id VARCHAR(20) NOT NULL REFERENCES public.users(user_id) ON DELETE CASCADE,
  actor_id VARCHAR(20) NULL REFERENCES public.users(user_id) ON DELETE SET NULL,
  type VARCHAR(50) NOT NULL,
  severity VARCHAR(20) NOT NULL DEFAULT 'info'
    CHECK (severity IN ('info', 'success', 'warning', 'error')),
  title VARCHAR(160) NOT NULL,
  message TEXT NOT NULL,
  entity_type VARCHAR(30) NULL
    CHECK (entity_type IS NULL OR entity_type IN ('user', 'appliance', 'repair', 'appointment', 'payment', 'technician', 'system')),
  entity_id VARCHAR(20) NULL,
  action_url TEXT NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  read_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 4. Indexes (Non-redundant FK, filter, partial unique, and composite indexes)
-- ----------------------------------------------------------------------------

-- users (auth_user_id and email already have implicit UNIQUE indexes)
CREATE INDEX idx_users_user_type_active ON public.users (user_type_id, is_active);
CREATE INDEX idx_users_branch_location ON public.users (branch_location);

-- technician_profiles (technician_id already has implicit UNIQUE index)
CREATE INDEX idx_technician_profiles_availability ON public.technician_profiles (availability_status);

-- technician_status_logs
CREATE INDEX idx_tech_status_logs_tech_changed ON public.technician_status_logs (technician_id, changed_at DESC);

-- customer_appliances
CREATE INDEX idx_customer_appliances_customer_id ON public.customer_appliances (customer_id);
CREATE INDEX idx_customer_appliances_status ON public.customer_appliances (registration_status);

-- repair
CREATE INDEX idx_repair_customer_id ON public.repair (customer_id, created_at DESC);
CREATE INDEX idx_repair_technician_status ON public.repair (technician_id, status);
CREATE INDEX idx_repair_appliance_id ON public.repair (appliance_id);
CREATE INDEX idx_repair_status_scheduled ON public.repair (status, scheduled_date);
CREATE INDEX idx_repair_scheduled_priority ON public.repair (scheduled_date, priority, status);
CREATE INDEX idx_repair_ticket_source ON public.repair (ticket_source);

-- appointments
CREATE INDEX idx_appointments_ticket_id ON public.appointments (ticket_id);
CREATE INDEX idx_appointments_customer_id ON public.appointments (customer_id, scheduled_date DESC);
CREATE INDEX idx_appointments_tech_slot ON public.appointments (technician_id, scheduled_date, time_slot);
CREATE INDEX idx_appointments_date_status ON public.appointments (scheduled_date, appointment_status);

-- payments
CREATE INDEX idx_payments_ticket_status ON public.payments (ticket_id, payment_status);
CREATE INDEX idx_payments_received_by ON public.payments (received_by);
CREATE INDEX idx_payments_date ON public.payments (payment_date DESC);

CREATE UNIQUE INDEX idx_payments_paymongo_checkout_unique
  ON public.payments (paymongo_checkout_id)
  WHERE paymongo_checkout_id IS NOT NULL;

CREATE UNIQUE INDEX idx_payments_paymongo_payment_unique
  ON public.payments (paymongo_payment_id)
  WHERE paymongo_payment_id IS NOT NULL;

CREATE UNIQUE INDEX idx_payments_ticket_ref_active_unique
  ON public.payments (ticket_id, LOWER(TRIM(reference_no)))
  WHERE payment_status <> 'cancelled'
    AND reference_no IS NOT NULL
    AND BTRIM(reference_no) <> '';

-- payment_checkout_sessions
CREATE INDEX idx_payment_checkout_sessions_customer
  ON public.payment_checkout_sessions (customer_id, created_at DESC);

CREATE INDEX idx_payment_checkout_sessions_ticket_status
  ON public.payment_checkout_sessions (ticket_id, status)
  WHERE ticket_id IS NOT NULL;

-- error_logs
CREATE INDEX idx_error_logs_created ON public.error_logs (created_at DESC);
CREATE INDEX idx_error_logs_unresolved ON public.error_logs (resolved, created_at DESC) WHERE resolved = FALSE;

-- notifications
CREATE INDEX idx_notifications_recipient_unread ON public.notifications (recipient_id, is_read, created_at DESC);
CREATE INDEX idx_notifications_recipient_created ON public.notifications (recipient_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 5. Relational Views (security_invoker = true so caller RLS applies)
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
  apt.appointment_id,
  apt.time_slot,
  apt.service_address,
  apt.appointment_status,
  apt.remarks AS appointment_remarks
FROM public.repair r
JOIN public.users c ON c.user_id = r.customer_id
LEFT JOIN public.users t ON t.user_id = r.technician_id
JOIN public.customer_appliances a ON a.appliance_id = r.appliance_id
LEFT JOIN LATERAL (
  SELECT
    SUM(CASE WHEN p.payment_status = 'verified' THEN p.amount_php ELSE 0 END) AS verified_paid_php,
    SUM(CASE WHEN p.payment_status = 'pending_verification' THEN p.amount_php ELSE 0 END) AS pending_paid_php,
    COUNT(p.payment_id)::INT AS payment_count
  FROM public.payments p
  WHERE p.ticket_id = r.ticket_id AND p.payment_status <> 'cancelled'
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

CREATE OR REPLACE VIEW public.v_appointment_details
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
  r.final_cost_php
FROM public.appointments ap
JOIN public.repair r ON r.ticket_id = ap.ticket_id
JOIN public.users c ON c.user_id = ap.customer_id
LEFT JOIN public.users t ON t.user_id = ap.technician_id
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
  r.service_type
FROM public.payments p
JOIN public.repair r ON r.ticket_id = p.ticket_id
JOIN public.users c ON c.user_id = r.customer_id
LEFT JOIN public.users rb ON rb.user_id = p.received_by
JOIN public.customer_appliances a ON a.appliance_id = r.appliance_id;

-- ----------------------------------------------------------------------------
-- 6. Private RBAC & Ownership Helpers (SECURITY DEFINER, search_path = '')
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION private.current_user_id()
RETURNS VARCHAR(20)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.user_id
  FROM public.users u
  WHERE u.auth_user_id = (select auth.uid())
    AND u.is_active = TRUE
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.current_user_role()
RETURNS VARCHAR(30)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT ut.type_name
  FROM public.users u
  JOIN public.user_types ut ON ut.user_type_id = u.user_type_id
  WHERE u.auth_user_id = (select auth.uid())
    AND u.is_active = TRUE
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.current_user_type_id()
RETURNS VARCHAR(20)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT u.user_type_id
  FROM public.users u
  WHERE u.auth_user_id = (select auth.uid())
    AND u.is_active = TRUE
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION private.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT COALESCE(private.current_user_role() = 'admin', FALSE);
$$;

CREATE OR REPLACE FUNCTION private.can_view_user(p_target_user_id VARCHAR)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN private.current_user_id() IS NULL THEN FALSE
    WHEN private.is_admin() THEN TRUE
    WHEN p_target_user_id = private.current_user_id() THEN TRUE
    WHEN private.current_user_role() = 'technician' THEN EXISTS (
      SELECT 1
      FROM public.repair r
      WHERE r.customer_id = p_target_user_id
        AND r.technician_id = private.current_user_id()
    )
    WHEN private.current_user_role() = 'customer' THEN EXISTS (
      SELECT 1
      FROM public.repair r
      WHERE r.technician_id = p_target_user_id
        AND r.customer_id = private.current_user_id()
    ) OR EXISTS (
      SELECT 1
      FROM public.payments p
      JOIN public.repair r ON r.ticket_id = p.ticket_id
      WHERE p.received_by = p_target_user_id
        AND r.customer_id = private.current_user_id()
    )
    ELSE FALSE
  END;
$$;

CREATE OR REPLACE FUNCTION public.resolve_repair_priority(
  p_appliance_category TEXT,
  p_service_type TEXT,
  p_scheduled_date DATE,
  p_issue_description TEXT,
  p_is_urgent_safety BOOLEAN DEFAULT FALSE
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
  IF COALESCE(p_is_urgent_safety, FALSE) THEN
    RETURN 'urgent';
  END IF;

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

REVOKE ALL ON FUNCTION public.resolve_repair_priority(TEXT, TEXT, DATE, TEXT, BOOLEAN) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_repair_priority(TEXT, TEXT, DATE, TEXT, BOOLEAN) TO authenticated, service_role;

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
BEGIN
  INSERT INTO public.error_logs (
    source,
    severity,
    error_code,
    message,
    context,
    user_id
  ) VALUES (
    LEFT(COALESCE(p_source, 'unknown'), 100),
    'error',
    LEFT(p_error_code, 50),
    COALESCE(p_message, 'Unknown database error'),
    COALESCE(p_context, '{}'::jsonb),
    p_user_id
  );
EXCEPTION WHEN OTHERS THEN
  NULL;
END;
$$;

CREATE OR REPLACE FUNCTION private.create_notification(
  p_recipient_id VARCHAR,
  p_actor_id VARCHAR,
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
BEGIN
  IF p_recipient_id IS NULL OR TRIM(p_recipient_id) = '' THEN
    RETURN;
  END IF;

  INSERT INTO public.notifications (
    recipient_id,
    actor_id,
    type,
    severity,
    title,
    message,
    entity_type,
    entity_id,
    action_url
  ) VALUES (
    p_recipient_id,
    p_actor_id,
    COALESCE(p_type, 'system_alert'),
    CASE WHEN p_severity IN ('info', 'success', 'warning', 'error') THEN p_severity ELSE 'info' END,
    LEFT(COALESCE(p_title, 'Notification'), 160),
    COALESCE(p_message, ''),
    p_entity_type,
    p_entity_id,
    p_action_url
  );
EXCEPTION WHEN OTHERS THEN
  PERFORM private.log_db_error(
    'private.create_notification',
    SQLSTATE,
    SQLERRM,
    jsonb_build_object('recipient_id', p_recipient_id, 'type', p_type, 'entity_id', p_entity_id),
    p_actor_id
  );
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
        u.admin_permissions IS NULL
        OR p_required_feature IS NULL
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

REVOKE EXECUTE ON FUNCTION private.current_user_id() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION private.current_user_role() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION private.current_user_type_id() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION private.is_admin() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION private.can_view_user(VARCHAR) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.log_db_error(TEXT, TEXT, TEXT, JSONB, VARCHAR) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.create_notification(VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, VARCHAR, VARCHAR, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_admins(VARCHAR, TEXT, VARCHAR, VARCHAR, VARCHAR, TEXT, VARCHAR, VARCHAR, TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION private.current_user_id() TO authenticated;
GRANT EXECUTE ON FUNCTION private.current_user_role() TO authenticated;
GRANT EXECUTE ON FUNCTION private.current_user_type_id() TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION private.can_view_user(VARCHAR) TO authenticated;
GRANT EXECUTE ON FUNCTION private.log_db_error(TEXT, TEXT, TEXT, JSONB, VARCHAR) TO service_role;
GRANT EXECUTE ON FUNCTION private.create_notification(VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, VARCHAR, VARCHAR, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION private.notify_admins(VARCHAR, TEXT, VARCHAR, VARCHAR, VARCHAR, TEXT, VARCHAR, VARCHAR, TEXT) TO service_role;

-- ----------------------------------------------------------------------------
-- 7. Field-Lock Guardrail Triggers
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.enforce_user_field_locks()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_role VARCHAR(30);
BEGIN
  -- Allow service_role / migrations (no JWT auth.uid())
  IF (select auth.uid()) IS NULL THEN
    RETURN NEW;
  END IF;

  v_role := private.current_user_role();

  IF v_role = 'customer' THEN
    IF NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.auth_user_id IS DISTINCT FROM OLD.auth_user_id
       OR NEW.email IS DISTINCT FROM OLD.email
       OR NEW.user_type_id IS DISTINCT FROM OLD.user_type_id
       OR NEW.admin_permissions IS DISTINCT FROM OLD.admin_permissions THEN
      RAISE EXCEPTION 'Forbidden: customers cannot modify account identity, role, or admin permissions.';
    END IF;
  END IF;

  IF v_role = 'technician' AND OLD.is_onboarded = TRUE THEN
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
       OR NEW.admin_permissions IS DISTINCT FROM OLD.admin_permissions THEN
      RAISE EXCEPTION 'Forbidden: technicians may only edit their nickname and profile photo.';
    END IF;
  END IF;

  IF v_role = 'admin' AND OLD.user_id = private.current_user_id() THEN
    IF OLD.admin_permissions IS NOT NULL AND (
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
    ) THEN
      RAISE EXCEPTION 'Forbidden: limited administrators may only update their profile photo.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_users_field_locks
  BEFORE UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_user_field_locks();

CREATE OR REPLACE FUNCTION public.enforce_technician_profile_locks()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_role VARCHAR(30);
  v_onboarded BOOLEAN;
BEGIN
  IF (select auth.uid()) IS NULL THEN
    RETURN NEW;
  END IF;

  v_role := private.current_user_role();
  IF v_role <> 'technician' THEN
    RETURN NEW;
  END IF;

  SELECT u.is_onboarded INTO v_onboarded
  FROM public.users u
  WHERE u.user_id = NEW.technician_id;

  IF TG_OP = 'INSERT' THEN
    IF cardinality(NEW.specializations) > 0 THEN
      RAISE EXCEPTION 'Forbidden: appliance specializations are assigned by an administrator.';
    END IF;
    NEW.max_daily_jobs := 4;
    RETURN NEW;
  END IF;

  IF NEW.specializations IS DISTINCT FROM OLD.specializations
     OR NEW.max_daily_jobs IS DISTINCT FROM OLD.max_daily_jobs THEN
    RAISE EXCEPTION 'Forbidden: appliance specializations and max daily jobs are managed by an administrator.';
  END IF;

  IF COALESCE(v_onboarded, FALSE) = TRUE AND (
     NEW.certification_no IS DISTINCT FROM OLD.certification_no
     OR NEW.proposed_specializations IS DISTINCT FROM OLD.proposed_specializations
  ) THEN
    RAISE EXCEPTION 'Forbidden: technician credentials are locked after onboarding. Contact an administrator.';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_technician_profiles_locks
  BEFORE INSERT OR UPDATE ON public.technician_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_technician_profile_locks();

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
    IF NEW.technician_id IS NOT NULL
       OR NEW.scheduled_date IS DISTINCT FROM OLD.scheduled_date
       OR NEW.status IS DISTINCT FROM OLD.status THEN
      UPDATE public.appointments
      SET technician_id = COALESCE(NEW.technician_id, technician_id),
          scheduled_date = NEW.scheduled_date,
          appointment_status = CASE
            WHEN NEW.technician_id IS NOT NULL AND appointment_status = 'requested' THEN 'confirmed'
            WHEN NEW.status = 'confirmed' AND appointment_status = 'requested' THEN 'confirmed'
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
  AFTER UPDATE OF status, scheduled_date, technician_id ON public.repair
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_repair_and_appointment();

-- ----------------------------------------------------------------------------
-- 8. Row-Level Security (RLS)
-- ----------------------------------------------------------------------------

ALTER TABLE public.user_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.technician_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.technician_status_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_appliances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.repair ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_checkout_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.error_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- user_types
CREATE POLICY user_types_select_authenticated
  ON public.user_types
  FOR SELECT
  TO authenticated
  USING (TRUE);

-- users
CREATE POLICY users_select_authorized
  ON public.users
  FOR SELECT
  TO authenticated
  USING ((select private.can_view_user(user_id)));

CREATE POLICY users_insert_admin
  ON public.users
  FOR INSERT
  TO authenticated
  WITH CHECK ((select private.is_admin()));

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
      AND user_type_id = (select private.current_user_type_id())
    )
  );

CREATE POLICY users_delete_admin
  ON public.users
  FOR DELETE
  TO authenticated
  USING ((select private.is_admin()));

-- technician_profiles
CREATE POLICY tech_profiles_select_authorized
  ON public.technician_profiles
  FOR SELECT
  TO authenticated
  USING (
    (select private.is_admin())
    OR technician_id = (select private.current_user_id())
    OR (
      (select private.current_user_role()) = 'customer'
      AND EXISTS (
        SELECT 1 FROM public.repair r
        WHERE r.technician_id = technician_profiles.technician_id
          AND r.customer_id = (select private.current_user_id())
      )
    )
  );

CREATE POLICY tech_profiles_insert_self_or_admin
  ON public.technician_profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (select private.is_admin())
    OR (
      technician_id = (select private.current_user_id())
      AND (select private.current_user_role()) = 'technician'
    )
  );

CREATE POLICY tech_profiles_update_self_or_admin
  ON public.technician_profiles
  FOR UPDATE
  TO authenticated
  USING (
    (select private.is_admin())
    OR (
      technician_id = (select private.current_user_id())
      AND (select private.current_user_role()) = 'technician'
    )
  )
  WITH CHECK (
    (select private.is_admin())
    OR (
      technician_id = (select private.current_user_id())
      AND (select private.current_user_role()) = 'technician'
    )
  );

CREATE POLICY tech_profiles_delete_admin
  ON public.technician_profiles
  FOR DELETE
  TO authenticated
  USING ((select private.is_admin()));

-- technician_status_logs
CREATE POLICY tech_status_logs_select_authorized
  ON public.technician_status_logs
  FOR SELECT
  TO authenticated
  USING (
    (select private.is_admin())
    OR technician_id = (select private.current_user_id())
  );

CREATE POLICY tech_status_logs_insert_authorized
  ON public.technician_status_logs
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (select private.is_admin())
    OR (
      technician_id = (select private.current_user_id())
      AND (select private.current_user_role()) = 'technician'
    )
  );

-- customer_appliances
CREATE POLICY appliances_select_authorized
  ON public.customer_appliances
  FOR SELECT
  TO authenticated
  USING (
    (select private.is_admin())
    OR customer_id = (select private.current_user_id())
    OR (
      (select private.current_user_role()) = 'technician'
      AND EXISTS (
        SELECT 1 FROM public.repair r
        WHERE r.appliance_id = customer_appliances.appliance_id
          AND r.technician_id = (select private.current_user_id())
      )
    )
  );

CREATE POLICY appliances_insert_customer_or_admin
  ON public.customer_appliances
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (select private.is_admin())
    OR (
      customer_id = (select private.current_user_id())
      AND (select private.current_user_role()) = 'customer'
      AND registration_status = 'pending_verification'
    )
  );

CREATE POLICY appliances_update_customer_or_admin
  ON public.customer_appliances
  FOR UPDATE
  TO authenticated
  USING (
    (select private.is_admin())
    OR (
      customer_id = (select private.current_user_id())
      AND (select private.current_user_role()) = 'customer'
    )
  )
  WITH CHECK (
    (select private.is_admin())
    OR (
      customer_id = (select private.current_user_id())
      AND (select private.current_user_role()) = 'customer'
      AND registration_status IN ('pending_verification', 'cancelled')
    )
  );

CREATE POLICY appliances_delete_customer_or_admin
  ON public.customer_appliances
  FOR DELETE
  TO authenticated
  USING (
    (select private.is_admin())
    OR (
      customer_id = (select private.current_user_id())
      AND (select private.current_user_role()) = 'customer'
    )
  );

-- repair
CREATE POLICY repair_select_authorized
  ON public.repair
  FOR SELECT
  TO authenticated
  USING (
    (select private.is_admin())
    OR customer_id = (select private.current_user_id())
    OR technician_id = (select private.current_user_id())
  );

CREATE POLICY repair_insert_customer_or_admin
  ON public.repair
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (select private.is_admin())
    OR (
      customer_id = (select private.current_user_id())
      AND (select private.current_user_role()) = 'customer'
    )
  );

CREATE POLICY repair_update_authorized
  ON public.repair
  FOR UPDATE
  TO authenticated
  USING (
    (select private.is_admin())
    OR (
      customer_id = (select private.current_user_id())
      AND status IN ('pending', 'confirmed')
    )
    OR technician_id = (select private.current_user_id())
  )
  WITH CHECK (
    (select private.is_admin())
    OR (
      customer_id = (select private.current_user_id())
      AND status IN ('pending', 'confirmed', 'cancelled')
    )
    OR technician_id = (select private.current_user_id())
  );

CREATE POLICY repair_delete_admin
  ON public.repair
  FOR DELETE
  TO authenticated
  USING ((select private.is_admin()));

-- appointments
CREATE POLICY appointments_select_authorized
  ON public.appointments
  FOR SELECT
  TO authenticated
  USING (
    (select private.is_admin())
    OR customer_id = (select private.current_user_id())
    OR technician_id = (select private.current_user_id())
  );

CREATE POLICY appointments_insert_customer_or_admin
  ON public.appointments
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (select private.is_admin())
    OR (
      customer_id = (select private.current_user_id())
      AND (select private.current_user_role()) = 'customer'
    )
  );

CREATE POLICY appointments_update_authorized
  ON public.appointments
  FOR UPDATE
  TO authenticated
  USING (
    (select private.is_admin())
    OR customer_id = (select private.current_user_id())
    OR technician_id = (select private.current_user_id())
  )
  WITH CHECK (
    (select private.is_admin())
    OR (
      customer_id = (select private.current_user_id())
      AND appointment_status IN ('requested', 'rescheduled', 'cancelled')
    )
    OR technician_id = (select private.current_user_id())
  );

CREATE POLICY appointments_delete_admin
  ON public.appointments
  FOR DELETE
  TO authenticated
  USING ((select private.is_admin()));

-- payments
CREATE POLICY payments_select_authorized
  ON public.payments
  FOR SELECT
  TO authenticated
  USING (
    (select private.is_admin())
    OR received_by = (select private.current_user_id())
    OR EXISTS (
      SELECT 1 FROM public.repair r
      WHERE r.ticket_id = payments.ticket_id
        AND (r.customer_id = (select private.current_user_id()) OR r.technician_id = (select private.current_user_id()))
    )
  );

CREATE POLICY payments_insert_authorized
  ON public.payments
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (select private.is_admin())
    OR (
      (select private.current_user_role()) = 'customer'
      AND payment_status = 'pending_verification'
      AND EXISTS (
        SELECT 1 FROM public.repair r
        WHERE r.ticket_id = payments.ticket_id
          AND r.customer_id = (select private.current_user_id())
      )
    )
    OR (
      (select private.current_user_role()) = 'technician'
      AND received_by = (select private.current_user_id())
      AND EXISTS (
        SELECT 1 FROM public.repair r
        WHERE r.ticket_id = payments.ticket_id
          AND r.technician_id = (select private.current_user_id())
      )
    )
  );

CREATE POLICY payments_update_admin
  ON public.payments
  FOR UPDATE
  TO authenticated
  USING ((select private.is_admin()))
  WITH CHECK ((select private.is_admin()));

CREATE POLICY payments_delete_admin
  ON public.payments
  FOR DELETE
  TO authenticated
  USING ((select private.is_admin()));

-- payment_checkout_sessions
CREATE POLICY checkout_sessions_select_authorized
  ON public.payment_checkout_sessions
  FOR SELECT
  TO authenticated
  USING (
    (select private.is_admin())
    OR customer_id = (select private.current_user_id())
  );

-- error_logs
CREATE POLICY error_logs_select_admin
  ON public.error_logs
  FOR SELECT
  TO authenticated
  USING ((select private.is_admin()));

CREATE POLICY error_logs_update_admin
  ON public.error_logs
  FOR UPDATE
  TO authenticated
  USING ((select private.is_admin()))
  WITH CHECK ((select private.is_admin()));

-- notifications
CREATE POLICY notifications_select_own
  ON public.notifications
  FOR SELECT
  TO authenticated
  USING (recipient_id = (select private.current_user_id()));

CREATE POLICY notifications_update_own
  ON public.notifications
  FOR UPDATE
  TO authenticated
  USING (recipient_id = (select private.current_user_id()))
  WITH CHECK (recipient_id = (select private.current_user_id()));

CREATE POLICY notifications_delete_own
  ON public.notifications
  FOR DELETE
  TO authenticated
  USING (recipient_id = (select private.current_user_id()));

-- ----------------------------------------------------------------------------
-- 9. Atomic Transactional RPCs (with Row-Level Locking)
-- ----------------------------------------------------------------------------

-- 9.1 rpc_create_repair_with_appointment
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
  v_customer RECORD;
  v_tech_user RECORD;
  v_tech_profile RECORD;
  v_ticket_id VARCHAR(20);
  v_appointment_id VARCHAR(20);
  v_payment_id VARCHAR(20) := NULL;
  v_ticket_source VARCHAR(20);
  v_priority VARCHAR(20);
  v_estimated_cost NUMERIC(10,2);
  v_final_cost NUMERIC(10,2);
  v_repair_status VARCHAR(30) := 'pending';
  v_apt_status VARCHAR(30) := 'requested';
  v_slot_conflict_count INT;
  v_daily_job_count INT;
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

  SELECT appliance_id, customer_id, registration_status, brand, category, model_number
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

    SELECT tp.tech_profile_id, tp.availability_status, tp.max_daily_jobs
    INTO v_tech_profile
    FROM public.technician_profiles tp
    WHERE tp.technician_id = p_technician_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Technician profile for % not found.', p_technician_id;
    END IF;

    IF v_tech_profile.availability_status = 'off_duty' THEN
      RAISE EXCEPTION 'Technician % % is currently off duty.', v_tech_user.first_name, v_tech_user.last_name;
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

    SELECT COUNT(*)::INT
    INTO v_daily_job_count
    FROM public.appointments ap
    WHERE ap.technician_id = p_technician_id
      AND ap.scheduled_date = p_scheduled_date
      AND ap.appointment_status <> 'cancelled';

    IF v_daily_job_count >= v_tech_profile.max_daily_jobs THEN
      RAISE EXCEPTION 'Capacity reached: technician already has % of % daily jobs on %.',
        v_daily_job_count, v_tech_profile.max_daily_jobs, TO_CHAR(p_scheduled_date, 'Mon DD, YYYY');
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
      RAISE EXCEPTION 'Validation error: payment method is required when recording an initial payment.';
    END IF;

    v_clean_ref := NULLIF(TRIM(COALESCE(p_initial_payment_reference_no, '')), '');
    IF p_initial_payment_method <> 'Cash' AND v_clean_ref IS NULL THEN
      RAISE EXCEPTION 'Validation error: reference number is required for non-cash initial payments.';
    END IF;

    v_bill_cap := COALESCE(v_final_cost, v_estimated_cost);
    IF v_bill_cap > 0 AND p_initial_payment_amount > v_bill_cap THEN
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
      remarks
    ) VALUES (
      v_ticket_id,
      v_caller_id,
      p_initial_payment_method,
      p_initial_payment_amount,
      1,
      v_clean_ref,
      CASE WHEN COALESCE(p_verify_initial_payment, FALSE) THEN 'verified' ELSE 'pending_verification' END,
      COALESCE(NULLIF(TRIM(COALESCE(p_initial_payment_remarks, '')), ''), 'Initial payment collected on ticket creation')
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
      'Your %s for %s %s is scheduled on %s (%s).',
      REPLACE(p_service_type, '_', ' '),
      v_appliance.brand,
      v_appliance.model_number,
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
        '%s %s — %s %s on %s (%s).',
        v_customer.first_name,
        v_customer.last_name,
        v_appliance.brand,
        v_appliance.model_number,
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
        '%s %s booked %s for %s %s on %s (%s).',
        v_customer.first_name,
        v_customer.last_name,
        REPLACE(p_service_type, '_', ' '),
        v_appliance.brand,
        v_appliance.model_number,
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

-- 9.2 rpc_assign_technician_and_confirm_slot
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
  v_tech_profile RECORD;
  v_appointment RECORD;
  v_target_date DATE;
  v_target_slot VARCHAR(30);
  v_slot_conflict_count INT;
  v_daily_job_count INT;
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

  SELECT tp.tech_profile_id, tp.availability_status, tp.max_daily_jobs
  INTO v_tech_profile
  FROM public.technician_profiles tp
  WHERE tp.technician_id = p_technician_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Technician profile for % not found.', p_technician_id;
  END IF;

  IF v_tech_profile.availability_status = 'off_duty' THEN
    RAISE EXCEPTION 'Technician % % is currently off duty.', v_tech_user.first_name, v_tech_user.last_name;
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

  SELECT COUNT(*)::INT
  INTO v_daily_job_count
  FROM public.appointments ap
  WHERE ap.technician_id = p_technician_id
    AND ap.scheduled_date = v_target_date
    AND ap.appointment_status <> 'cancelled'
    AND ap.appointment_id <> v_appointment.appointment_id;

  IF v_daily_job_count >= v_tech_profile.max_daily_jobs THEN
    RAISE EXCEPTION 'Capacity reached: technician already has % of % daily jobs on %.',
      v_daily_job_count, v_tech_profile.max_daily_jobs, TO_CHAR(v_target_date, 'Mon DD, YYYY');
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

-- 9.3 rpc_record_and_verify_payment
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

  SELECT r.ticket_id, r.customer_id, r.technician_id, r.status, r.final_cost_php, r.estimated_cost_php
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

  -- Mode A: Verify an existing pending_verification payment (Admin only)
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

    IF v_payment.payment_status = 'cancelled' THEN
      RAISE EXCEPTION 'Cannot verify a cancelled payment.';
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

  -- Mode B: Insert a new payment (Customer, assigned Technician, or Admin)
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
      remarks
    ) VALUES (
      p_ticket_id,
      CASE WHEN v_caller_role IN ('technician', 'admin') THEN v_caller_id ELSE NULL END,
      p_payment_method,
      p_amount_php,
      p_installment_no,
      v_clean_ref,
      v_result_payment_status,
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

-- 9.4 rpc_finalize_paid_booking_checkout (service_role only)
CREATE OR REPLACE FUNCTION public.rpc_finalize_paid_booking_checkout(
  p_session_id VARCHAR(20),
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
  v_session RECORD;
  v_appliance RECORD;
  v_existing_payment_id VARCHAR(20);
  v_existing_ticket_id VARCHAR(20);
  v_existing_appointment_id VARCHAR(20);
  v_ticket_id VARCHAR(20);
  v_appointment_id VARCHAR(20);
  v_payment_id VARCHAR(20);
  v_is_full_payment BOOLEAN;
  v_estimated_cost NUMERIC(10,2);
  v_final_cost NUMERIC(10,2);
  v_payment_remarks TEXT;
  v_resolved_priority VARCHAR(20);
  v_ticket_source VARCHAR(20);
BEGIN
  SELECT *
  INTO v_session
  FROM public.payment_checkout_sessions s
  WHERE s.session_id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Checkout session % not found.', p_session_id;
  END IF;

  IF v_session.session_kind <> 'booking_deposit' THEN
    RAISE EXCEPTION 'Checkout session % is not a booking deposit session.', p_session_id;
  END IF;

  IF v_session.status = 'completed' AND v_session.ticket_id IS NOT NULL THEN
    SELECT ap.appointment_id INTO v_existing_appointment_id
    FROM public.appointments ap
    WHERE ap.ticket_id = v_session.ticket_id
    ORDER BY ap.created_at DESC
    LIMIT 1;

    SELECT p.payment_id INTO v_existing_payment_id
    FROM public.payments p
    WHERE p.ticket_id = v_session.ticket_id
      AND (p.paymongo_checkout_id = v_session.paymongo_checkout_id OR p.paymongo_payment_id = p_paymongo_payment_id)
    LIMIT 1;

    RETURN QUERY SELECT
      v_session.ticket_id,
      v_existing_appointment_id,
      v_existing_payment_id,
      TRUE;
    RETURN;
  END IF;

  SELECT p.payment_id, p.ticket_id INTO v_existing_payment_id, v_existing_ticket_id
  FROM public.payments p
  WHERE p.paymongo_checkout_id = v_session.paymongo_checkout_id
     OR (p_paymongo_payment_id IS NOT NULL AND p.paymongo_payment_id = p_paymongo_payment_id)
  LIMIT 1;

  IF FOUND THEN
    SELECT ap.appointment_id INTO v_existing_appointment_id
    FROM public.appointments ap
    WHERE ap.ticket_id = v_existing_ticket_id
    ORDER BY ap.created_at DESC
    LIMIT 1;

    UPDATE public.payment_checkout_sessions
    SET status = 'completed',
        ticket_id = v_existing_ticket_id,
        paymongo_payment_id = COALESCE(paymongo_payment_id, p_paymongo_payment_id)
    WHERE session_id = p_session_id;

    RETURN QUERY SELECT
      v_existing_ticket_id,
      v_existing_appointment_id,
      v_existing_payment_id,
      TRUE;
    RETURN;
  END IF;

  IF v_session.status IN ('cancelled', 'expired') THEN
    RAISE EXCEPTION 'Checkout session % is % and cannot be finalized.', p_session_id, v_session.status;
  END IF;

  SELECT appliance_id, customer_id, registration_status, brand, category, model_number
  INTO v_appliance
  FROM public.customer_appliances
  WHERE appliance_id = v_session.appliance_id
  FOR UPDATE;

  IF NOT FOUND OR v_appliance.customer_id <> v_session.customer_id THEN
    RAISE EXCEPTION 'Appliance % does not belong to customer %.', v_session.appliance_id, v_session.customer_id;
  END IF;

  IF v_appliance.registration_status = 'cancelled' THEN
    RAISE EXCEPTION 'Cannot place booking for an inactive appliance.';
  END IF;

  v_is_full_payment := (COALESCE(v_session.payment_mode, 'down_payment') = 'full_payment');
  v_estimated_cost := COALESCE(v_session.estimated_service_cost_php, v_session.amount_php);
  v_final_cost := CASE WHEN v_is_full_payment THEN v_session.amount_php ELSE NULL END;
  v_payment_remarks := CASE
    WHEN v_is_full_payment THEN 'Paid in full upfront via PayMongo'
    ELSE 'Down payment via PayMongo (remaining balance due in full after repair)'
  END;

  v_ticket_source := COALESCE(NULLIF(TRIM(COALESCE(v_session.ticket_source, '')), ''), 'app');
  v_resolved_priority := COALESCE(
    NULLIF(TRIM(COALESCE(v_session.priority, '')), ''),
    public.resolve_repair_priority(
      v_appliance.category,
      v_session.service_type,
      v_session.scheduled_date,
      v_session.issue_description,
      COALESCE(v_session.is_urgent_safety, FALSE)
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
    scheduled_date
  ) VALUES (
    v_session.customer_id,
    v_session.appliance_id,
    v_session.service_type,
    v_ticket_source,
    COALESCE(v_session.is_urgent_safety, FALSE),
    TRIM(v_session.issue_description),
    'pending',
    v_resolved_priority,
    v_estimated_cost,
    v_final_cost,
    v_session.scheduled_date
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
    v_session.customer_id,
    v_session.scheduled_date,
    v_session.time_slot,
    TRIM(v_session.service_address),
    'requested',
    NULLIF(TRIM(COALESCE(v_session.remarks, '')), '')
  )
  RETURNING public.appointments.appointment_id INTO v_appointment_id;

  INSERT INTO public.payments (
    ticket_id,
    received_by,
    payment_method,
    amount_php,
    installment_no,
    reference_no,
    payment_status,
    remarks,
    paymongo_checkout_id,
    paymongo_payment_id
  ) VALUES (
    v_ticket_id,
    NULL,
    p_payment_method,
    v_session.amount_php,
    NULL,
    COALESCE(NULLIF(TRIM(COALESCE(p_paymongo_payment_id, '')), ''), v_session.paymongo_checkout_id),
    'verified',
    v_payment_remarks,
    v_session.paymongo_checkout_id,
    p_paymongo_payment_id
  )
  RETURNING public.payments.payment_id INTO v_payment_id;

  UPDATE public.payment_checkout_sessions
  SET status = 'completed',
      ticket_id = v_ticket_id,
      paymongo_payment_id = p_paymongo_payment_id
  WHERE session_id = p_session_id;

  PERFORM private.create_notification(
    v_session.customer_id,
    v_session.customer_id,
    'ticket_created',
    'success',
    FORMAT('Booking Placed (%s)', v_ticket_id),
    FORMAT(
      'Payment of PHP %s confirmed. Your %s %s visit is set for %s (%s).',
      TO_CHAR(v_session.amount_php, 'FM999,999,990.00'),
      v_appliance.brand,
      v_appliance.model_number,
      TO_CHAR(v_session.scheduled_date, 'Mon DD, YYYY'),
      v_session.time_slot
    ),
    'repair',
    v_ticket_id,
    '/customer/bookings/' || v_ticket_id
  );

  PERFORM private.notify_admins(
    v_session.customer_id,
    'repairs',
    'ticket_created',
    CASE WHEN v_resolved_priority = 'urgent' THEN 'warning' ELSE 'info' END,
    FORMAT('New App Booking (%s · %s)', v_ticket_id, UPPER(v_resolved_priority)),
    FORMAT(
      'Paid PHP %s via PayMongo for %s %s on %s (%s). Ready for dispatch.',
      TO_CHAR(v_session.amount_php, 'FM999,999,990.00'),
      v_appliance.brand,
      v_appliance.model_number,
      TO_CHAR(v_session.scheduled_date, 'Mon DD, YYYY'),
      v_session.time_slot
    ),
    'repair',
    v_ticket_id,
    '/admin/repairs?ticket=' || v_ticket_id
  );

  RETURN QUERY SELECT v_ticket_id, v_appointment_id, v_payment_id, FALSE;
END;
$$;

-- 9.5 rpc_finalize_ticket_payment_checkout (service_role only)
CREATE OR REPLACE FUNCTION public.rpc_finalize_ticket_payment_checkout(
  p_session_id VARCHAR(20),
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
  v_session RECORD;
  v_repair RECORD;
  v_existing_payment_id VARCHAR(20);
  v_payment_id VARCHAR(20);
  v_amount NUMERIC(10,2);
  v_verified_total NUMERIC(10,2);
  v_pending_total NUMERIC(10,2);
  v_new_status VARCHAR(30);
BEGIN
  SELECT *
  INTO v_session
  FROM public.payment_checkout_sessions s
  WHERE s.session_id = p_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Checkout session % not found.', p_session_id;
  END IF;

  IF v_session.session_kind <> 'ticket_balance' OR v_session.ticket_id IS NULL THEN
    RAISE EXCEPTION 'Checkout session % is not a ticket balance payment session.', p_session_id;
  END IF;

  SELECT r.ticket_id, r.customer_id, r.technician_id, r.status, r.final_cost_php
  INTO v_repair
  FROM public.repair r
  WHERE r.ticket_id = v_session.ticket_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Ticket % not found.', v_session.ticket_id;
  END IF;

  SELECT p.payment_id
  INTO v_existing_payment_id
  FROM public.payments p
  WHERE p.paymongo_checkout_id = v_session.paymongo_checkout_id
     OR (p_paymongo_payment_id IS NOT NULL AND p.paymongo_payment_id = p_paymongo_payment_id)
  LIMIT 1;

  IF v_session.status = 'completed' OR v_existing_payment_id IS NOT NULL THEN
    SELECT COALESCE(SUM(p.amount_php), 0.00) INTO v_verified_total
    FROM public.payments p
    WHERE p.ticket_id = v_session.ticket_id AND p.payment_status = 'verified';

    IF v_session.status <> 'completed' THEN
      UPDATE public.payment_checkout_sessions
      SET status = 'completed',
          paymongo_payment_id = COALESCE(paymongo_payment_id, p_paymongo_payment_id)
      WHERE session_id = p_session_id;
    END IF;

    RETURN QUERY SELECT
      v_existing_payment_id,
      v_session.ticket_id,
      v_verified_total,
      v_repair.status,
      TRUE;
    RETURN;
  END IF;

  IF v_session.status IN ('cancelled', 'expired') THEN
    RAISE EXCEPTION 'Checkout session % is % and cannot be finalized.', p_session_id, v_session.status;
  END IF;

  v_amount := COALESCE(p_paid_amount_php, v_session.amount_php);

  SELECT
    COALESCE(SUM(CASE WHEN p.payment_status = 'verified' THEN p.amount_php ELSE 0 END), 0.00),
    COALESCE(SUM(CASE WHEN p.payment_status = 'pending_verification' THEN p.amount_php ELSE 0 END), 0.00)
  INTO v_verified_total, v_pending_total
  FROM public.payments p
  WHERE p.ticket_id = v_session.ticket_id
    AND p.payment_status <> 'cancelled';

  IF v_repair.status = 'completed'
     OR v_repair.status = 'cancelled'
     OR (v_repair.final_cost_php IS NOT NULL AND v_repair.final_cost_php > 0 AND (v_verified_total + v_pending_total) >= v_repair.final_cost_php)
     OR (v_repair.final_cost_php IS NOT NULL AND v_repair.final_cost_php > 0 AND (v_verified_total + v_pending_total + v_amount) > v_repair.final_cost_php) THEN
    RAISE EXCEPTION 'Double-payment blocked: ticket % is already settled or covered by existing payments.', v_session.ticket_id;
  END IF;

  INSERT INTO public.payments (
    ticket_id,
    received_by,
    payment_method,
    amount_php,
    installment_no,
    reference_no,
    payment_status,
    remarks,
    paymongo_checkout_id,
    paymongo_payment_id
  ) VALUES (
    v_session.ticket_id,
    NULL,
    p_payment_method,
    v_amount,
    NULL,
    COALESCE(NULLIF(TRIM(COALESCE(p_paymongo_payment_id, '')), ''), v_session.paymongo_checkout_id),
    'verified',
    COALESCE(NULLIF(TRIM(COALESCE(v_session.remarks, '')), ''), 'Online payment via PayMongo'),
    v_session.paymongo_checkout_id,
    p_paymongo_payment_id
  )
  RETURNING public.payments.payment_id INTO v_payment_id;

  UPDATE public.payment_checkout_sessions
  SET status = 'completed',
      paymongo_payment_id = p_paymongo_payment_id
  WHERE session_id = p_session_id;

  SELECT COALESCE(SUM(p.amount_php), 0.00) INTO v_verified_total
  FROM public.payments p
  WHERE p.ticket_id = v_session.ticket_id
    AND p.payment_status = 'verified';

  v_new_status := v_repair.status;

  IF v_repair.final_cost_php IS NOT NULL
     AND v_repair.final_cost_php > 0
     AND v_verified_total >= v_repair.final_cost_php
     AND v_repair.status IN ('in_progress', 'awaiting_payment') THEN
    UPDATE public.repair
    SET status = 'completed',
        completed_at = COALESCE(completed_at, NOW())
    WHERE public.repair.ticket_id = v_session.ticket_id;

    UPDATE public.appointments
    SET appointment_status = 'completed'
    WHERE public.appointments.ticket_id = v_session.ticket_id
      AND public.appointments.appointment_status IN ('requested', 'confirmed', 'rescheduled');

    v_new_status := 'completed';
  END IF;

  PERFORM private.create_notification(
    v_session.customer_id,
    v_session.customer_id,
    'payment_verified',
    'success',
    CASE
      WHEN v_new_status = 'completed' THEN FORMAT('Ticket %s Paid & Completed', v_session.ticket_id)
      ELSE FORMAT('PayMongo Payment Verified (%s)', v_session.ticket_id)
    END,
    FORMAT('Your PayMongo payment of PHP %s was confirmed.', TO_CHAR(v_amount, 'FM999,999,990.00')),
    'payment',
    v_payment_id,
    '/customer/bookings/' || v_session.ticket_id
  );

  IF v_repair.technician_id IS NOT NULL THEN
    PERFORM private.create_notification(
      v_repair.technician_id,
      v_session.customer_id,
      'payment_verified',
      'success',
      FORMAT('Customer Paid via PayMongo (%s)', v_session.ticket_id),
      FORMAT('PHP %s settled online for ticket %s.', TO_CHAR(v_amount, 'FM999,999,990.00'), v_session.ticket_id),
      'payment',
      v_payment_id,
      '/technician/jobs?ticket=' || v_session.ticket_id
    );
  END IF;

  PERFORM private.notify_admins(
    v_session.customer_id,
    'payments',
    'payment_verified',
    'success',
    FORMAT('PayMongo Payment Settled (%s)', v_session.ticket_id),
    FORMAT('PHP %s verified automatically via PayMongo (%s).', TO_CHAR(v_amount, 'FM999,999,990.00'), v_payment_id),
    'payment',
    v_payment_id,
    '/admin/payments'
  );

  RETURN QUERY SELECT v_payment_id, v_session.ticket_id, v_verified_total, v_new_status, FALSE;
END;
$$;

-- 9.6 rpc_mark_notifications_read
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
  SET is_read = TRUE,
      read_at = COALESCE(read_at, NOW())
  WHERE recipient_id = v_caller_id
    AND is_read = FALSE
    AND (p_notification_id IS NULL OR notification_id = p_notification_id);

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.rpc_create_repair_with_appointment(
  VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, DATE, VARCHAR, TEXT, TEXT,
  VARCHAR, BOOLEAN, NUMERIC, NUMERIC, VARCHAR, NUMERIC, VARCHAR, VARCHAR, TEXT, BOOLEAN
) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_assign_technician_and_confirm_slot(VARCHAR, VARCHAR, DATE, VARCHAR) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_record_and_verify_payment(VARCHAR, VARCHAR, VARCHAR, NUMERIC, INT, VARCHAR, TEXT, BOOLEAN) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_mark_notifications_read(VARCHAR) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.rpc_create_repair_with_appointment(
  VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, DATE, VARCHAR, TEXT, TEXT,
  VARCHAR, BOOLEAN, NUMERIC, NUMERIC, VARCHAR, NUMERIC, VARCHAR, VARCHAR, TEXT, BOOLEAN
) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_assign_technician_and_confirm_slot(VARCHAR, VARCHAR, DATE, VARCHAR) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_record_and_verify_payment(VARCHAR, VARCHAR, VARCHAR, NUMERIC, INT, VARCHAR, TEXT, BOOLEAN) TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_mark_notifications_read(VARCHAR) TO authenticated;

REVOKE ALL ON FUNCTION public.rpc_finalize_paid_booking_checkout(VARCHAR, VARCHAR, VARCHAR) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rpc_finalize_ticket_payment_checkout(VARCHAR, VARCHAR, VARCHAR, NUMERIC) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.rpc_finalize_paid_booking_checkout(VARCHAR, VARCHAR, VARCHAR) TO service_role;
GRANT EXECUTE ON FUNCTION public.rpc_finalize_ticket_payment_checkout(VARCHAR, VARCHAR, VARCHAR, NUMERIC) TO service_role;

-- ----------------------------------------------------------------------------
-- 10. Realtime Publication
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.repair;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.appointments;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.payments;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 10. Storage Bucket & Policies (Avatars)
-- ----------------------------------------------------------------------------

INSERT INTO storage.buckets (
  id,
  name,
  public,
  file_size_limit,
  allowed_mime_types
)
VALUES (
  'avatars',
  'avatars',
  TRUE,
  2097152,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = EXCLUDED.public,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE POLICY avatars_public_select
  ON storage.objects
  FOR SELECT
  TO public
  USING (bucket_id = 'avatars');

CREATE POLICY avatars_authenticated_insert
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (select auth.uid())::TEXT
  );

CREATE POLICY avatars_authenticated_update
  ON storage.objects
  FOR UPDATE
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (select auth.uid())::TEXT
  )
  WITH CHECK (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (select auth.uid())::TEXT
  );

CREATE POLICY avatars_authenticated_delete
  ON storage.objects
  FOR DELETE
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (storage.foldername(name))[1] = (select auth.uid())::TEXT
  );
