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
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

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

-- 3.1b service_branches (3NF branch lookup catalog with 1NF atomic address & hours)
CREATE TABLE public.service_branches (
  branch_id VARCHAR(20) PRIMARY KEY,
  branch_name VARCHAR(100) UNIQUE NOT NULL,
  region VARCHAR(60) NOT NULL,
  walk_in_street VARCHAR(150) NOT NULL,
  walk_in_barangay VARCHAR(100) NOT NULL,
  walk_in_city VARCHAR(100) NOT NULL,
  walk_in_province VARCHAR(100) NOT NULL,
  contact_email VARCHAR(255) NOT NULL DEFAULT 'customersupport@spindle.com',
  contact_phone VARCHAR(25) NOT NULL DEFAULT '09123456789',
  walk_in_days VARCHAR(30) NOT NULL DEFAULT 'Mon-Sat',
  opens_at TIME NOT NULL DEFAULT '08:00:00',
  closes_at TIME NOT NULL DEFAULT '17:00:00',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_service_branches_hours CHECK (opens_at < closes_at)
);

INSERT INTO public.service_branches (
  branch_id,
  branch_name,
  region,
  walk_in_street,
  walk_in_barangay,
  walk_in_city,
  walk_in_province,
  contact_email,
  contact_phone,
  walk_in_days,
  opens_at,
  closes_at
)
VALUES
  ('BRN-MMN', 'Metro Manila - North (Quezon City)', 'Metro Manila', 'Timog Ave.', 'Sacred Heart', 'Quezon City', 'Metro Manila', 'customersupport@spindle.com', '09123456789', 'Mon-Sat', '08:00:00', '17:00:00'),
  ('BRN-MMC', 'Metro Manila - Central (Makati / Pasig)', 'Metro Manila', 'Shaw Blvd.', 'Kapitolyo', 'Pasig City', 'Metro Manila', 'customersupport@spindle.com', '09123456789', 'Mon-Sat', '08:00:00', '17:00:00'),
  ('BRN-MMS', 'Metro Manila - South (Alabang / Paranaque)', 'Metro Manila', 'Alabang-Zapote Rd.', 'Alabang', 'Muntinlupa City', 'Metro Manila', 'customersupport@spindle.com', '09123456789', 'Mon-Sat', '08:00:00', '17:00:00'),
  ('BRN-CAL', 'CALABARZON Hub (Sta. Rosa, Laguna)', 'CALABARZON', 'Sta. Rosa - Tagaytay Rd.', 'Pulong Sta. Cruz', 'Sta. Rosa', 'Laguna', 'customersupport@spindle.com', '09123456789', 'Mon-Sat', '08:00:00', '17:00:00'),
  ('BRN-CEB', 'Central Visayas Hub (Cebu City)', 'Central Visayas', 'Gorordo Ave.', 'Lahug', 'Cebu City', 'Cebu', 'customersupport@spindle.com', '09123456789', 'Mon-Sat', '08:00:00', '17:00:00'),
  ('BRN-DAV', 'Southern Mindanao Hub (Davao City)', 'Davao Region', 'J.P. Laurel Ave.', 'Bajada', 'Davao City', 'Davao del Sur', 'customersupport@spindle.com', '09123456789', 'Mon-Sat', '08:00:00', '17:00:00')
ON CONFLICT (branch_name) DO NOTHING;

-- 3.2 users (retains protected identity/password/phone/user_type_id/address_* + atomic avatar & branch_id FK)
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
  branch_id VARCHAR(20) CONSTRAINT fk_users_branch_id REFERENCES public.service_branches(branch_id) ON UPDATE CASCADE ON DELETE RESTRICT,
  avatar_url TEXT NULL,
  avatar_offset_x NUMERIC(5,2) NOT NULL DEFAULT 50.00,
  avatar_offset_y NUMERIC(5,2) NOT NULL DEFAULT 50.00,
  avatar_zoom NUMERIC(4,2) NOT NULL DEFAULT 1.00,
  certification_no VARCHAR(100) NULL,
  is_system_admin BOOLEAN NOT NULL DEFAULT FALSE,
  address_street VARCHAR(150),
  address_barangay VARCHAR(100),
  address_city VARCHAR(100),
  address_province VARCHAR(100),
  address_zip_code VARCHAR(10),
  is_onboarded BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT chk_users_password_nonempty CHECK (LENGTH(TRIM(password)) > 0),
  CONSTRAINT chk_users_email_normalized CHECK (email = LOWER(TRIM(email)) AND POSITION('@' IN email) > 1),
  CONSTRAINT chk_users_phone_ph_format CHECK (
    phone IS NULL
    OR phone ~ '^(\+63\s?9\d{2}[\s-]?\d{3}[\s-]?\d{4}|09\d{2}[\s-]?\d{3}[\s-]?\d{4}|\+63\s?2[\s-]?\d{4}[\s-]?\d{4})$'
  ),
  CONSTRAINT chk_users_zip_code_format CHECK (address_zip_code IS NULL OR address_zip_code ~ '^\d{4}$'),
  CONSTRAINT chk_users_avatar_offset_x CHECK (avatar_offset_x >= 0 AND avatar_offset_x <= 100),
  CONSTRAINT chk_users_avatar_offset_y CHECK (avatar_offset_y >= 0 AND avatar_offset_y <= 100),
  CONSTRAINT chk_users_avatar_zoom CHECK (avatar_zoom >= 1 AND avatar_zoom <= 3)
);

CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 3.2b technician_specializations (1NF junction table)
CREATE TABLE public.technician_specializations (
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

-- 3.2c admin_permissions (1NF junction table; 0 rows = full admin)
CREATE TABLE public.admin_permissions (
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

-- 3.3 customer_appliances
CREATE TABLE public.customer_appliances (
  appliance_id VARCHAR(20) PRIMARY KEY DEFAULT public.generate_alphanumeric_id('APL'),
  customer_id VARCHAR(20) NOT NULL REFERENCES public.users(user_id) ON DELETE RESTRICT,
  appliance_name VARCHAR(120) NULL,
  brand VARCHAR(50) NOT NULL,
  category VARCHAR(50) NOT NULL,
  icon VARCHAR(50) NULL,
  model_number VARCHAR(100) NOT NULL,
  serial_number VARCHAR(100) UNIQUE NOT NULL,
  purchase_date DATE,
  purchase_date_unknown BOOLEAN NOT NULL DEFAULT FALSE,
  registration_status VARCHAR(30) NOT NULL DEFAULT 'pending_verification'
    CHECK (registration_status IN ('pending_verification', 'verified', 'cancelled')),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_customer_appliances_id_customer UNIQUE (appliance_id, customer_id),
  CONSTRAINT chk_customer_appliances_category_valid CHECK (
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
    CONSTRAINT chk_repair_status
    CHECK (status IN ('awaiting_deposit', 'pending', 'confirmed', 'assigned', 'in_progress', 'awaiting_payment', 'completed', 'cancelled')),
  priority VARCHAR(20) NOT NULL DEFAULT 'normal'
    CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  estimated_cost_php NUMERIC(10,2) DEFAULT 0.00 CHECK (estimated_cost_php >= 0),
  final_cost_php NUMERIC(10,2) NULL CHECK (final_cost_php IS NULL OR final_cost_php >= 0),
  service_fee_php NUMERIC(10,2) NOT NULL DEFAULT 0.00 CHECK (service_fee_php >= 0),
  scheduled_date DATE NOT NULL,
  completed_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT fk_repair_appliance_owner
    FOREIGN KEY (appliance_id, customer_id)
    REFERENCES public.customer_appliances(appliance_id, customer_id)
    ON DELETE RESTRICT
);

CREATE TRIGGER trg_repair_updated_at
  BEFORE UPDATE ON public.repair
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 3.7 appointments (strict 1:1 with repair; customer_id, technician_id, scheduled_date, and address read from repair/users)
CREATE TABLE public.appointments (
  appointment_id VARCHAR(20) PRIMARY KEY DEFAULT public.generate_alphanumeric_id('APT'),
  ticket_id VARCHAR(20) NOT NULL REFERENCES public.repair(ticket_id) ON DELETE CASCADE,
  time_slot VARCHAR(30) NOT NULL
    CHECK (time_slot IN ('08:00 AM - 10:00 AM', '10:00 AM - 12:00 PM', '01:00 PM - 03:00 PM', '03:00 PM - 05:00 PM')),
  appointment_status VARCHAR(30) NOT NULL DEFAULT 'requested'
    CHECK (appointment_status IN ('requested', 'confirmed', 'rescheduled', 'completed', 'cancelled')),
  remarks TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT uq_appointments_ticket_id UNIQUE (ticket_id)
);

CREATE TRIGGER trg_appointments_updated_at
  BEFORE UPDATE ON public.appointments
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 3.8 payments (always linked to a repair ticket; online vs manual derived from paymongo_checkout_id IS NULL)
CREATE TABLE public.payments (
  payment_id VARCHAR(20) PRIMARY KEY DEFAULT public.generate_alphanumeric_id('PAY'),
  ticket_id VARCHAR(20) NOT NULL REFERENCES public.repair(ticket_id) ON DELETE RESTRICT,
  received_by VARCHAR(20) NULL REFERENCES public.users(user_id) ON DELETE SET NULL,
  payment_method VARCHAR(60) NULL
    CONSTRAINT chk_payments_payment_method
    CHECK (payment_method IS NULL OR payment_method IN ('Cash', 'GCash', 'Maya', 'QR Ph', 'Bank Transfer (BPI / BDO / UnionBank)', 'Credit / Debit Card')),
  amount_php NUMERIC(10,2) NOT NULL CHECK (amount_php > 0),
  installment_no INT NULL CHECK (installment_no IS NULL OR installment_no >= 1),
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  reference_no VARCHAR(100),
  payment_status VARCHAR(30) NOT NULL DEFAULT 'pending_verification'
    CONSTRAINT chk_payments_payment_status
    CHECK (payment_status IN ('awaiting_payment', 'pending_verification', 'verified', 'cancelled', 'expired', 'refund_requested', 'refunded')),
  payment_type VARCHAR(20) NOT NULL DEFAULT 'balance'
    CONSTRAINT chk_payments_payment_type
    CHECK (payment_type IN ('service_fee', 'full_payment', 'balance')),
  remarks TEXT,
  paymongo_checkout_id VARCHAR(100) NULL,
  paymongo_payment_id VARCHAR(100) NULL,
  checkout_url TEXT NULL,
  refund_amount_php NUMERIC(10,2) NOT NULL DEFAULT 0.00
    CONSTRAINT chk_payments_refund_amount_nonneg CHECK (refund_amount_php >= 0),
  refund_reason TEXT NULL,
  refund_reference_no VARCHAR(100) NULL,
  refunded_at TIMESTAMPTZ NULL,
  refunded_by VARCHAR(20) NULL REFERENCES public.users(user_id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_payments_updated_at
  BEFORE UPDATE ON public.payments
  FOR EACH ROW
  EXECUTE FUNCTION public.set_updated_at();

-- 3.9 notifications (includes system_error alerts; read_at/resolved_at timestamps replace redundant booleans)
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
  read_at TIMESTAMPTZ NULL,
  error_source VARCHAR(100) NULL,
  error_code VARCHAR(50) NULL,
  error_context JSONB NULL,
  resolved_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ----------------------------------------------------------------------------
-- 4. Indexes (Non-redundant FK, filter, partial unique, and composite indexes)
-- ----------------------------------------------------------------------------

-- users (auth_user_id and email already have implicit UNIQUE indexes)
CREATE INDEX idx_users_user_type_active ON public.users (user_type_id, is_active);
CREATE INDEX idx_users_type_active_created ON public.users (user_type_id, is_active, created_at DESC);
CREATE INDEX idx_users_branch_id ON public.users (branch_id);
CREATE INDEX idx_users_search_trgm
  ON public.users
  USING gin (
    (
      COALESCE(user_id, '') || ' ' ||
      COALESCE(first_name, '') || ' ' ||
      COALESCE(last_name, '') || ' ' ||
      COALESCE(email, '') || ' ' ||
      COALESCE(phone, '')
    ) extensions.gin_trgm_ops
  );

-- junction tables
CREATE INDEX idx_tech_specs_category_status ON public.technician_specializations (category, status, technician_id);
CREATE INDEX idx_admin_permissions_permission ON public.admin_permissions (permission, admin_id);

-- customer_appliances
CREATE INDEX idx_customer_appliances_customer_id ON public.customer_appliances (customer_id);
CREATE INDEX idx_customer_appliances_status ON public.customer_appliances (registration_status);
CREATE INDEX idx_appliances_status_cat_created ON public.customer_appliances (registration_status, category, created_at DESC);
CREATE INDEX idx_appliances_search_trgm
  ON public.customer_appliances
  USING gin (
    (
      COALESCE(appliance_id, '') || ' ' ||
      COALESCE(appliance_name, '') || ' ' ||
      COALESCE(brand, '') || ' ' ||
      COALESCE(model_number, '') || ' ' ||
      COALESCE(serial_number, '')
    ) extensions.gin_trgm_ops
  );

-- repair
CREATE INDEX idx_repair_customer_id ON public.repair (customer_id, created_at DESC);
CREATE INDEX idx_repair_technician_status ON public.repair (technician_id, status);
CREATE INDEX idx_repair_appliance_id ON public.repair (appliance_id);
CREATE INDEX idx_repair_status_scheduled ON public.repair (status, scheduled_date);
CREATE INDEX idx_repair_scheduled_priority ON public.repair (scheduled_date, priority, status);
CREATE INDEX idx_repair_sched_status_prio ON public.repair (scheduled_date DESC, status, priority);
CREATE INDEX idx_repair_tech_sched_status ON public.repair (technician_id, scheduled_date, status);
CREATE INDEX idx_repair_ticket_source ON public.repair (ticket_source);
CREATE INDEX idx_repair_source_created ON public.repair (ticket_source, created_at DESC);
CREATE INDEX idx_repair_search_trgm
  ON public.repair
  USING gin (
    (
      COALESCE(ticket_id, '') || ' ' ||
      COALESCE(issue_description, '')
    ) extensions.gin_trgm_ops
  );

-- appointments (uq_appointments_ticket_id provides unique index on ticket_id)
CREATE INDEX idx_appointments_status_slot ON public.appointments (appointment_status, time_slot);

-- payments
CREATE INDEX idx_payments_ticket_status ON public.payments (ticket_id, payment_status);
CREATE INDEX idx_payments_received_by ON public.payments (received_by);
CREATE INDEX idx_payments_date ON public.payments (payment_date DESC);
CREATE INDEX idx_payments_date_status_method ON public.payments (payment_date DESC, payment_status, payment_method);
CREATE INDEX idx_payments_search_trgm
  ON public.payments
  USING gin (
    (
      COALESCE(payment_id, '') || ' ' ||
      COALESCE(ticket_id, '') || ' ' ||
      COALESCE(reference_no, '')
    ) extensions.gin_trgm_ops
  );

CREATE UNIQUE INDEX idx_payments_paymongo_checkout_unique
  ON public.payments (paymongo_checkout_id)
  WHERE paymongo_checkout_id IS NOT NULL;

CREATE UNIQUE INDEX idx_payments_paymongo_payment_unique
  ON public.payments (paymongo_payment_id)
  WHERE paymongo_payment_id IS NOT NULL;

CREATE UNIQUE INDEX idx_payments_ticket_ref_active_unique
  ON public.payments (ticket_id, LOWER(TRIM(reference_no)))
  WHERE payment_status NOT IN ('cancelled', 'expired', 'awaiting_payment')
    AND reference_no IS NOT NULL
    AND BTRIM(reference_no) <> '';

-- notifications
CREATE INDEX idx_notifications_recipient_unread
  ON public.notifications (recipient_id, created_at DESC)
  WHERE read_at IS NULL;
CREATE INDEX idx_notifications_recipient_created ON public.notifications (recipient_id, created_at DESC);
CREATE INDEX idx_notifications_unresolved_errors
  ON public.notifications (recipient_id, created_at DESC)
  WHERE type = 'system_error' AND resolved_at IS NULL;

-- ----------------------------------------------------------------------------
-- 5. Relational Views (security_invoker = true so caller RLS applies)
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

REVOKE EXECUTE ON FUNCTION private.current_user_id() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION private.current_user_role() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION private.current_user_type_id() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION private.is_admin() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION private.is_full_admin(VARCHAR) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION private.has_admin_permission(TEXT, VARCHAR) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION private.can_view_user(VARCHAR) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION private.log_db_error(TEXT, TEXT, TEXT, JSONB, VARCHAR) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.create_notification(VARCHAR, VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, VARCHAR, VARCHAR, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.notify_admins(VARCHAR, TEXT, VARCHAR, VARCHAR, VARCHAR, TEXT, VARCHAR, VARCHAR, TEXT) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION private.current_user_id() TO authenticated;
GRANT EXECUTE ON FUNCTION private.current_user_role() TO authenticated;
GRANT EXECUTE ON FUNCTION private.current_user_type_id() TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION private.is_full_admin(VARCHAR) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION private.has_admin_permission(TEXT, VARCHAR) TO authenticated, service_role;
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
  v_caller_id VARCHAR(20);
  v_caller RECORD;
  v_caller_is_full BOOLEAN;
  v_target_is_full BOOLEAN;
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

CREATE TRIGGER trg_users_field_locks
  BEFORE UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_user_field_locks();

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

CREATE TRIGGER trg_users_delete_locks
  BEFORE DELETE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_user_delete_locks();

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
-- 8. Row-Level Security (RLS)
-- ----------------------------------------------------------------------------

ALTER TABLE public.user_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.technician_specializations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_appliances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.repair ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- user_types
CREATE POLICY user_types_select_authenticated
  ON public.user_types
  FOR SELECT
  TO authenticated
  USING (TRUE);

-- service_branches
CREATE POLICY service_branches_select_public
  ON public.service_branches
  FOR SELECT
  TO anon, authenticated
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
  WITH CHECK (
    (select private.is_admin())
    AND is_system_admin = FALSE
    AND (
      user_type_id <> 'UTP-ADMIN'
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
      AND user_type_id = (select private.current_user_type_id())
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

-- technician_specializations
CREATE POLICY tech_specs_select_authorized
  ON public.technician_specializations
  FOR SELECT
  TO authenticated
  USING ((select private.can_view_user(technician_id)));

-- admin_permissions
CREATE POLICY admin_permissions_select_authorized
  ON public.admin_permissions
  FOR SELECT
  TO authenticated
  USING (
    (select private.is_admin())
    OR admin_id = (select private.current_user_id())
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
    customer_id = (select private.current_user_id())
    OR ((select private.is_admin()) AND status <> 'awaiting_deposit')
    OR (technician_id = (select private.current_user_id()) AND status <> 'awaiting_deposit')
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

CREATE POLICY repair_delete_admin
  ON public.repair
  FOR DELETE
  TO authenticated
  USING ((select private.is_admin()));

-- appointments (authorized via linked repair row)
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

-- payments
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
  v_service_fee NUMERIC(10,2);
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

-- 9.4 rpc_finalize_paid_booking_checkout (service_role only, transitions awaiting_deposit -> pending)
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

-- 9.5 rpc_finalize_ticket_payment_checkout (service_role only, unified payments)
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

-- 9.5b rpc_cleanup_unpaid_booking_checkout (service_role only)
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
  SET read_at = NOW()
  WHERE recipient_id = v_caller_id
    AND read_at IS NULL
    AND (p_notification_id IS NULL OR notification_id = p_notification_id);

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$$;

-- 9.7 rpc_resolve_error_notification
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

-- 9.8 rpc_technician_verify_appliance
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

-- 9.9 rpc_request_ticket_refund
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

-- 9.10 rpc_process_ticket_refund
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

-- 9.13 rpc_set_admin_permissions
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

-- 9.14 rpc_set_technician_specializations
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

REVOKE EXECUTE ON FUNCTION public.rpc_create_repair_with_appointment(
  VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT, DATE, VARCHAR, TEXT,
  VARCHAR, BOOLEAN, NUMERIC, NUMERIC, VARCHAR, NUMERIC, VARCHAR, VARCHAR, TEXT, BOOLEAN
) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_assign_technician_and_confirm_slot(VARCHAR, VARCHAR, DATE, VARCHAR) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_record_and_verify_payment(VARCHAR, VARCHAR, VARCHAR, NUMERIC, INT, VARCHAR, TEXT, BOOLEAN) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_mark_notifications_read(VARCHAR) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_resolve_error_notification(VARCHAR) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_technician_verify_appliance(VARCHAR, VARCHAR, VARCHAR, VARCHAR, DATE, BOOLEAN) FROM PUBLIC, anon;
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
GRANT EXECUTE ON FUNCTION public.rpc_technician_verify_appliance(VARCHAR, VARCHAR, VARCHAR, VARCHAR, DATE, BOOLEAN) TO authenticated;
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
