-- ============================================================================
-- Spindle Users Normalization & Service Branches Lookup Migration (004)
-- - Ensures normalized attributes on public.users are explicitly present &
--   constrained: password (bcrypt), phone (PH format), user_type_id (FK ->
--   user_types), and atomic 1NF address columns (street, barangay, city,
--   province, zip_code).
-- - Extracts branch metadata into a 3NF lookup table public.service_branches
--   referenced by public.users(branch_location).
-- - Sanitizes existing data before adding CHECK/FK constraints so live
--   deployments migrate cleanly without constraint errors.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Guarantee Normalized Columns on public.users (1NF Atomic Fields)
-- ----------------------------------------------------------------------------
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS password VARCHAR(255),
  ADD COLUMN IF NOT EXISTS phone VARCHAR(25),
  ADD COLUMN IF NOT EXISTS user_type_id VARCHAR(20) REFERENCES public.user_types(user_type_id),
  ADD COLUMN IF NOT EXISTS address_street VARCHAR(150),
  ADD COLUMN IF NOT EXISTS address_barangay VARCHAR(100),
  ADD COLUMN IF NOT EXISTS address_city VARCHAR(100),
  ADD COLUMN IF NOT EXISTS address_province VARCHAR(100),
  ADD COLUMN IF NOT EXISTS address_zip_code VARCHAR(10);

-- ----------------------------------------------------------------------------
-- 2. Create 3NF Lookup Table: public.service_branches
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.service_branches (
  branch_id VARCHAR(20) PRIMARY KEY,
  branch_name VARCHAR(100) UNIQUE NOT NULL,
  region VARCHAR(60) NOT NULL,
  walk_in_address TEXT NOT NULL,
  contact_email VARCHAR(255) NOT NULL DEFAULT 'customersupport@spindle.com',
  contact_phone VARCHAR(25) NOT NULL DEFAULT '09123456789',
  walk_in_hours VARCHAR(100) NOT NULL DEFAULT 'Mon-Sat, 8:00 AM - 5:00 PM',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.service_branches (
  branch_id,
  branch_name,
  region,
  walk_in_address,
  contact_email,
  contact_phone,
  walk_in_hours
)
VALUES
  (
    'BRN-MMN',
    'Metro Manila - North (Quezon City)',
    'Metro Manila',
    'Timog Ave., Brgy. Sacred Heart, Quezon City, Metro Manila',
    'customersupport@spindle.com',
    '09123456789',
    'Mon-Sat, 8:00 AM - 5:00 PM'
  ),
  (
    'BRN-MMC',
    'Metro Manila - Central (Makati / Pasig)',
    'Metro Manila',
    'Shaw Blvd., Brgy. Kapitolyo, Pasig City, Metro Manila',
    'customersupport@spindle.com',
    '09123456789',
    'Mon-Sat, 8:00 AM - 5:00 PM'
  ),
  (
    'BRN-MMS',
    'Metro Manila - South (Alabang / Paranaque)',
    'Metro Manila',
    'Alabang-Zapote Rd., Brgy. Alabang, Muntinlupa City, Metro Manila',
    'customersupport@spindle.com',
    '09123456789',
    'Mon-Sat, 8:00 AM - 5:00 PM'
  ),
  (
    'BRN-CAL',
    'CALABARZON Hub (Sta. Rosa, Laguna)',
    'CALABARZON',
    'Sta. Rosa - Tagaytay Rd., Brgy. Pulong Sta. Cruz, Sta. Rosa, Laguna',
    'customersupport@spindle.com',
    '09123456789',
    'Mon-Sat, 8:00 AM - 5:00 PM'
  ),
  (
    'BRN-CEB',
    'Central Visayas Hub (Cebu City)',
    'Central Visayas',
    'Gorordo Ave., Brgy. Lahug, Cebu City, Cebu',
    'customersupport@spindle.com',
    '09123456789',
    'Mon-Sat, 8:00 AM - 5:00 PM'
  ),
  (
    'BRN-DAV',
    'Southern Mindanao Hub (Davao City)',
    'Davao Region',
    'J.P. Laurel Ave., Brgy. Bajada, Davao City, Davao del Sur',
    'customersupport@spindle.com',
    '09123456789',
    'Mon-Sat, 8:00 AM - 5:00 PM'
  )
ON CONFLICT (branch_name) DO UPDATE
SET
  region = EXCLUDED.region,
  walk_in_address = EXCLUDED.walk_in_address,
  contact_email = EXCLUDED.contact_email,
  contact_phone = EXCLUDED.contact_phone,
  walk_in_hours = EXCLUDED.walk_in_hours;

-- Backfill any non-standard branch_location values already in public.users before adding FK
INSERT INTO public.service_branches (
  branch_id,
  branch_name,
  region,
  walk_in_address
)
SELECT
  public.generate_alphanumeric_id('BRN'),
  missing.branch_name,
  'Philippines',
  missing.branch_name
FROM (
  SELECT DISTINCT TRIM(u.branch_location) AS branch_name
  FROM public.users u
  WHERE u.branch_location IS NOT NULL
    AND LENGTH(TRIM(u.branch_location)) > 0
    AND NOT EXISTS (
      SELECT 1
      FROM public.service_branches sb
      WHERE sb.branch_name = TRIM(u.branch_location)
    )
) AS missing
ON CONFLICT (branch_name) DO NOTHING;

ALTER TABLE public.service_branches ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS service_branches_select_public ON public.service_branches;
CREATE POLICY service_branches_select_public
  ON public.service_branches
  FOR SELECT
  TO anon, authenticated
  USING (TRUE);

-- ----------------------------------------------------------------------------
-- 3. Sanitize Existing public.users Rows Before Adding Constraints
-- ----------------------------------------------------------------------------
UPDATE public.users
SET
  email = LOWER(TRIM(email)),
  branch_location = NULLIF(TRIM(branch_location), ''),
  address_street = NULLIF(TRIM(address_street), ''),
  address_barangay = NULLIF(TRIM(address_barangay), ''),
  address_city = NULLIF(TRIM(address_city), ''),
  address_province = NULLIF(TRIM(address_province), ''),
  address_zip_code = NULLIF(TRIM(address_zip_code), ''),
  phone = CASE
    WHEN NULLIF(TRIM(phone), '') IS NULL THEN NULL
    WHEN REGEXP_REPLACE(phone, '\D', '', 'g') ~ '^639\d{9}$' THEN
      '+63 ' || SUBSTR(REGEXP_REPLACE(phone, '\D', '', 'g'), 3, 3) || ' ' ||
      SUBSTR(REGEXP_REPLACE(phone, '\D', '', 'g'), 6, 3) || ' ' ||
      SUBSTR(REGEXP_REPLACE(phone, '\D', '', 'g'), 9, 4)
    WHEN REGEXP_REPLACE(phone, '\D', '', 'g') ~ '^09\d{9}$' THEN
      '+63 ' || SUBSTR(REGEXP_REPLACE(phone, '\D', '', 'g'), 2, 3) || ' ' ||
      SUBSTR(REGEXP_REPLACE(phone, '\D', '', 'g'), 5, 3) || ' ' ||
      SUBSTR(REGEXP_REPLACE(phone, '\D', '', 'g'), 8, 4)
    WHEN REGEXP_REPLACE(phone, '\D', '', 'g') ~ '^632\d{8}$' THEN
      '+63 2 ' || SUBSTR(REGEXP_REPLACE(phone, '\D', '', 'g'), 4, 4) || ' ' ||
      SUBSTR(REGEXP_REPLACE(phone, '\D', '', 'g'), 8, 4)
    ELSE TRIM(phone)
  END;

-- ----------------------------------------------------------------------------
-- 4. Add Normalized Foreign Key & Domain CHECK Constraints on public.users
-- ----------------------------------------------------------------------------
ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS fk_users_branch_location;

ALTER TABLE public.users
  ADD CONSTRAINT fk_users_branch_location
  FOREIGN KEY (branch_location)
  REFERENCES public.service_branches(branch_name)
  ON UPDATE CASCADE
  ON DELETE RESTRICT;

CREATE INDEX IF NOT EXISTS idx_users_branch_location
  ON public.users (branch_location);

ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS chk_users_password_nonempty,
  DROP CONSTRAINT IF EXISTS chk_users_email_normalized,
  DROP CONSTRAINT IF EXISTS chk_users_phone_ph_format,
  DROP CONSTRAINT IF EXISTS chk_users_zip_code_format;

ALTER TABLE public.users
  ADD CONSTRAINT chk_users_password_nonempty
    CHECK (LENGTH(TRIM(password)) > 0),
  ADD CONSTRAINT chk_users_email_normalized
    CHECK (email = LOWER(TRIM(email)) AND POSITION('@' IN email) > 1),
  ADD CONSTRAINT chk_users_phone_ph_format
    CHECK (
      phone IS NULL
      OR phone ~ '^(\+63\s?9\d{2}[\s-]?\d{3}[\s-]?\d{4}|09\d{2}[\s-]?\d{3}[\s-]?\d{4}|\+63\s?2[\s-]?\d{4}[\s-]?\d{4})$'
    ),
  ADD CONSTRAINT chk_users_zip_code_format
    CHECK (address_zip_code IS NULL OR address_zip_code ~ '^\d{4}$');

-- ----------------------------------------------------------------------------
-- 5. Schema Documentation Comments (ERD Clarity)
-- ----------------------------------------------------------------------------
COMMENT ON TABLE public.service_branches IS
  '3NF branch lookup catalog separating hub metadata and walk-in details from public.users.';

COMMENT ON TABLE public.users IS
  'Normalized core account directory (1NF atomic address fields, 3NF FK links to user_types and service_branches).';

COMMENT ON COLUMN public.users.password IS 'Bcrypt password hash synchronized via hash_password_bcrypt().';
COMMENT ON COLUMN public.users.phone IS 'Normalized Philippine mobile or Metro Manila landline number.';
COMMENT ON COLUMN public.users.user_type_id IS '3NF foreign key referencing public.user_types(user_type_id).';
COMMENT ON COLUMN public.users.branch_location IS '3NF foreign key referencing public.service_branches(branch_name).';
COMMENT ON COLUMN public.users.address_street IS '1NF atomic street / house / unit address line.';
COMMENT ON COLUMN public.users.address_barangay IS '1NF atomic barangay name.';
COMMENT ON COLUMN public.users.address_city IS '1NF atomic city or municipality.';
COMMENT ON COLUMN public.users.address_province IS '1NF atomic province or Metro Manila region.';
COMMENT ON COLUMN public.users.address_zip_code IS '1NF atomic 4-digit Philippine postal zip code.';
