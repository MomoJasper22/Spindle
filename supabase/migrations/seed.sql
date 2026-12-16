BEGIN;
DO $$
DECLARE
  v_customer_pw_hash TEXT := public.hash_password_bcrypt('@Customer123');
  v_tech_pw_hash TEXT := public.hash_password_bcrypt('@Technician123');
  v_admin_pw_hash TEXT := public.hash_password_bcrypt('@Admin123');
  v_sysadmin_pw_hash TEXT := public.hash_password_bcrypt('@Systemadmin123');
v_branches TEXT [] := ARRAY [
    'Metro Manila - North (Quezon City)',
    'Metro Manila - Central (Makati / Pasig)',
    'Metro Manila - South (Alabang / Paranaque)',
    'CALABARZON Hub (Sta. Rosa, Laguna)',
    'Central Visayas Hub (Cebu City)',
    'Southern Mindanao Hub (Davao City)'
  ];
v_streets TEXT [] := ARRAY [
    '142 Katipunan Ave',
    '88 Ayala Ave',
    '315 Alabang-Zapote Rd',
    '24 Nuvali Blvd',
    '510 Osmena Blvd',
    '79 J.P. Laurel Ave'
  ];
v_barangays TEXT [] := ARRAY [
    'Loyola Heights',
    'San Lorenzo',
    'Ayala Alabang',
    'Don Jose',
    'Capitol Site',
    'Bajada'
  ];
v_cities TEXT [] := ARRAY [
    'Quezon City',
    'Makati City',
    'Muntinlupa City',
    'Sta. Rosa',
    'Cebu City',
    'Davao City'
  ];
v_provinces TEXT [] := ARRAY [
    'Metro Manila',
    'Metro Manila',
    'Metro Manila',
    'Laguna',
    'Cebu',
    'Davao del Sur'
  ];
v_zips TEXT [] := ARRAY ['1108', '1223', '1780', '4026', '6000', '8000'];
v_first_names TEXT [] := ARRAY [
    'Mateo', 'Camille', 'Rafael', 'Bianca', 'Lorenzo', 'Katrina', 'Gabriel', 'trisha',
    'Paolo', 'Clarisse', 'Marco', 'Andrea', 'Enzo', 'Sophia', 'Miguel', 'Cheska',
    'Diego', 'Patricia', 'Nathan', 'Bea'
  ];
v_last_names TEXT [] := ARRAY [
    'Santos', 'Reyes', 'Cruz', 'Bautista', 'Ocampo', 'Garcia', 'Mendoza', 'Torres',
    'Villanueva', 'Ramos', 'Aquino', 'Navarro', 'Salazar', 'Castillo', 'Dela Cruz'
  ];
v_categories TEXT [] := ARRAY [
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
v_brands TEXT [] := ARRAY [
    'Daikin', 'LG', 'Samsung', 'Panasonic', 'Carrier', 'Kolin',
    'Condura', 'Whirlpool', 'Haier', 'Sharp', 'Midea', 'Toshiba', 'Fujidenzo'
  ];
v_service_types TEXT [] := ARRAY ['diagnostic', 'repair', 'maintenance_cleaning', 'installation'];
v_sources TEXT [] := ARRAY ['app', 'walk_in', 'phone'];
v_slots TEXT [] := ARRAY [
    '08:00 AM - 10:00 AM',
    '10:00 AM - 12:00 PM',
    '01:00 PM - 03:00 PM',
    '03:00 PM - 05:00 PM'
  ];
v_issues TEXT [] := ARRAY [
    'Unit powers on but fails to cool room after 30 minutes of operation.',
    'Abnormal compressor vibration and rattling noise during high cycle.',
    'Error code blinking on digital panel; water dripping from indoor housing.',
    'Routine preventive deep cleaning, coil flushing, and refrigerant pressure check.',
    'New unit bracket mounting, drainage piping, and electrical load verification.',
    'Intermittent power shutdown and burnt electrical smell near terminal block.',
    'Drum fails to spin properly during rinse cycle with drainage delay.',
    'Inconsistent thermostat temperature causing frost buildup on evaporator.'
  ];
v_online_methods TEXT [] := ARRAY ['GCash', 'Maya', 'QR Ph', 'Credit / Debit Card'];
v_manual_methods TEXT [] := ARRAY ['Cash', 'GCash', 'Maya', 'QR Ph', 'Bank Transfer (BPI / BDO / UnionBank)'];
i INT;
v_idx INT;
v_branch_idx INT;
v_user_id VARCHAR(20);
v_user_type VARCHAR(20);
v_admin_perms TEXT [];
v_specs TEXT [];
v_proposed_specs TEXT [];
v_cert_no VARCHAR(100);
v_first VARCHAR(100);
v_last VARCHAR(100);
v_email VARCHAR(255);
v_email_local TEXT;
v_email_domain TEXT;
v_row_pw_hash TEXT;
v_is_sys_admin BOOLEAN;
v_main_admin_id VARCHAR(20);
v_full_admin_id VARCHAR(20) := 'USR-0117SEED';
v_instance_id UUID;
v_auth_uid UUID;
v_apl_id VARCHAR(20);
v_cust_id VARCHAR(20);
v_cat VARCHAR(50);
v_brand VARCHAR(50);
v_reg_status VARCHAR(30);
v_purchase_date DATE;
v_tkt_id VARCHAR(20);
v_tech_id VARCHAR(20);
v_srv_type VARCHAR(30);
v_src VARCHAR(20);
v_status VARCHAR(30);
v_priority VARCHAR(20);
v_issue TEXT;
v_sched_date DATE;
v_slot VARCHAR(30);
v_branch VARCHAR(100);
v_fee NUMERIC(10, 2);
v_est_cost NUMERIC(10, 2);
v_final_cost NUMERIC(10, 2);
v_completed_at TIMESTAMPTZ;
v_tkt_created TIMESTAMPTZ;
v_pay_seq INT := 0;
v_pay_id VARCHAR(20);
v_is_online BOOLEAN;
v_pay_method VARCHAR(60);
v_pay_date DATE;
v_receiver VARCHAR(20);
v_balance NUMERIC(10, 2);
v_refund_amt NUMERIC(10, 2);
v_ntf_id VARCHAR(20);
v_ntf_recipient VARCHAR(20);
v_ntf_type VARCHAR(50);
v_ntf_severity VARCHAR(20);
v_ntf_entity_type VARCHAR(30);
v_ntf_entity_id VARCHAR(20);
v_ntf_read_at TIMESTAMPTZ;
v_ntf_resolved_at TIMESTAMPTZ;
BEGIN
SELECT au.instance_id
INTO v_instance_id
FROM auth.users au
LIMIT 1;

IF v_instance_id IS NULL THEN
  v_instance_id := '00000000-0000-0000-0000-000000000000'::UUID;
END IF;

SELECT u.user_id
INTO v_main_admin_id
FROM public.users u
WHERE u.email = 'systemadmin@spindle.com'
LIMIT 1;

IF v_main_admin_id IS NULL THEN
  v_main_admin_id := 'USR-0116SEED';
END IF;

-- --------------------------------------------------------------------------
-- 1. Seed 120 Users in both auth.users (+ auth.identities) and public.users
--    (95 customers, 20 technicians, 5 admins)
-- --------------------------------------------------------------------------
FOR i IN 1..120 LOOP
v_user_id := 'USR-' || LPAD(i::TEXT, 4, '0') || 'SEED';
v_branch_idx := 1 + ((i - 1) % 6);
v_first := INITCAP(
    v_first_names [1 + ((i - 1) % array_length(v_first_names, 1))]
);
v_last := v_last_names [1 + (((i - 1) / 3) % array_length(v_last_names, 1))];
IF i <= 95 THEN
  v_user_type := 'customer';
  v_admin_perms := NULL;
  v_specs := '{}'::TEXT [];
  v_proposed_specs := '{}'::TEXT [];
  v_cert_no := NULL;
  v_is_sys_admin := FALSE;
  v_row_pw_hash := v_customer_pw_hash;
  v_email_local := REGEXP_REPLACE(LOWER(v_first || v_last), '[^a-z0-9]', '', 'g');
  v_email_domain := 'gmail.com';
  v_email := v_email_local || '@' || v_email_domain;
ELSIF i <= 115 THEN
  v_user_type := 'technician';
  v_admin_perms := NULL;
  v_specs := ARRAY [
        v_categories[1 + ((i - 96) % 13)],
v_categories [1 + ((i - 93) % 13)],
v_categories [1 + ((i - 90) % 13)] ];
  -- Give 4 technicians pending specialization proposals for admin review testing
  IF i IN (96, 97, 98, 99) THEN v_proposed_specs := ARRAY [
          v_categories[1 + ((i - 96) % 13)],
v_categories [1 + ((i - 93) % 13)],
v_categories [1 + ((i - 90) % 13)],
v_categories [1 + ((i - 87) % 13)] ];
  ELSE v_proposed_specs := '{}'::TEXT [];
  END IF;
  v_cert_no := 'TESDA-RAC-' || LPAD(i::TEXT, 4, '0');
  v_is_sys_admin := FALSE;
  v_row_pw_hash := v_tech_pw_hash;
  v_email_local := REGEXP_REPLACE(LOWER(v_first || v_last), '[^a-z0-9]', '', 'g');
  v_email_domain := 'spindle.com';
  v_email := v_email_local || '@' || v_email_domain;
ELSE
  v_user_type := 'admin';
  v_specs := '{}'::TEXT [];
  v_proposed_specs := '{}'::TEXT [];
  v_cert_no := NULL;
  IF i = 116 THEN
    v_first := 'System';
    v_last := 'Admin';
    v_admin_perms := NULL;
    v_is_sys_admin := TRUE;
    v_row_pw_hash := v_sysadmin_pw_hash;
    v_email := 'systemadmin@spindle.com';

    -- If systemadmin@spindle.com already exists under a pre-existing user_id, update its auth + profile password
    IF v_main_admin_id <> v_user_id THEN
      SELECT u.auth_user_id
      INTO v_auth_uid
      FROM public.users u
      WHERE u.user_id = v_main_admin_id;

      IF v_auth_uid IS NOT NULL THEN
        UPDATE auth.users
        SET
          encrypted_password = v_sysadmin_pw_hash,
          email_confirmed_at = COALESCE(email_confirmed_at, NOW()),
          updated_at = NOW()
        WHERE id = v_auth_uid;
      END IF;

      UPDATE public.users
      SET
        password = v_sysadmin_pw_hash,
        is_system_admin = TRUE,
        admin_permissions = NULL,
        updated_at = NOW()
      WHERE user_id = v_main_admin_id;

      CONTINUE;
    END IF;
  ELSE
    v_is_sys_admin := FALSE;
    v_row_pw_hash := v_admin_pw_hash;
    v_email_local := REGEXP_REPLACE(LOWER(v_first || v_last), '[^a-z0-9]', '', 'g');
    v_email_domain := 'spindle.com';
    v_email := v_email_local || '@' || v_email_domain;
    -- 1 full-access regular admin (NULL), 3 limited-access admins
    IF i = 117 THEN v_admin_perms := NULL;
    ELSIF i = 118 THEN v_admin_perms := ARRAY ['dashboard', 'repairs', 'technicians', 'appliances'];
    ELSIF i = 119 THEN v_admin_perms := ARRAY ['dashboard', 'payments', 'revenue'];
    ELSE v_admin_perms := ARRAY ['dashboard', 'repairs', 'users'];
    END IF;
  END IF;
END IF;

-- Guard against email collision with any pre-existing non-seed accounts in public.users or auth.users
IF i <> 116 AND (
  EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.email = v_email
      AND u.user_id <> v_user_id
  )
  OR EXISTS (
    SELECT 1
    FROM auth.users au
    WHERE LOWER(au.email) = v_email
      AND au.deleted_at IS NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.users u2
        WHERE u2.auth_user_id = au.id
          AND u2.user_id = v_user_id
      )
  )
) THEN
  v_email := v_email_local || i::TEXT || '@' || v_email_domain;
END IF;

-- Resolve or create auth.users UUID so seeded users appear in Supabase Auth & can log in
SELECT u.auth_user_id
INTO v_auth_uid
FROM public.users u
WHERE u.user_id = v_user_id;

IF v_auth_uid IS NULL THEN
  SELECT au.id
  INTO v_auth_uid
  FROM auth.users au
  WHERE LOWER(au.email) = v_email
    AND au.deleted_at IS NULL
  LIMIT 1;
END IF;

IF v_auth_uid IS NULL THEN
  v_auth_uid := ('00000000-0000-4000-8000-' || LPAD(i::TEXT, 12, '0'))::UUID;
  IF EXISTS (SELECT 1 FROM auth.users au WHERE au.id = v_auth_uid) THEN
    v_auth_uid := gen_random_uuid();
  END IF;

  INSERT INTO auth.users (
    instance_id,
    id,
    aud,
    role,
    email,
    encrypted_password,
    email_confirmed_at,
    confirmation_token,
    recovery_token,
    email_change_token_new,
    email_change,
    raw_app_meta_data,
    raw_user_meta_data,
    created_at,
    updated_at
  ) VALUES (
    v_instance_id,
    v_auth_uid,
    'authenticated',
    'authenticated',
    v_email,
    v_row_pw_hash,
    NOW(),
    '',
    '',
    '',
    '',
    jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email')),
    jsonb_build_object('first_name', v_first, 'last_name', v_last, 'user_type', v_user_type),
    NOW(),
    NOW()
  );
ELSE
  UPDATE auth.users
  SET
    email = v_email,
    encrypted_password = v_row_pw_hash,
    email_confirmed_at = COALESCE(email_confirmed_at, NOW()),
    raw_user_meta_data = jsonb_build_object('first_name', v_first, 'last_name', v_last, 'user_type', v_user_type),
    updated_at = NOW()
  WHERE id = v_auth_uid;
END IF;

IF EXISTS (
  SELECT 1
  FROM auth.identities ai
  WHERE ai.user_id = v_auth_uid
    AND ai.provider = 'email'
) THEN
  UPDATE auth.identities
  SET
    identity_data = jsonb_build_object(
      'sub', v_auth_uid::TEXT,
      'email', v_email,
      'email_verified', TRUE,
      'phone_verified', FALSE
    ),
    updated_at = NOW()
  WHERE user_id = v_auth_uid
    AND provider = 'email';
ELSE
  INSERT INTO auth.identities (
    id,
    user_id,
    identity_data,
    provider,
    provider_id,
    last_sign_in_at,
    created_at,
    updated_at
  ) VALUES (
    gen_random_uuid(),
    v_auth_uid,
    jsonb_build_object(
      'sub', v_auth_uid::TEXT,
      'email', v_email,
      'email_verified', TRUE,
      'phone_verified', FALSE
    ),
    'email',
    v_auth_uid::TEXT,
    NOW(),
    NOW(),
    NOW()
  );
END IF;

INSERT INTO public.users (
        user_id,
        auth_user_id,
        first_name,
        last_name,
        middle_name,
        nickname,
        email,
        password,
        phone,
        user_type,
        branch_location,
        specializations,
        proposed_specializations,
        admin_permissions,
        certification_no,
        is_system_admin,
        address_street,
        address_barangay,
        address_city,
        address_province,
        address_zip_code,
        is_onboarded,
        is_active,
        created_at
    )
VALUES (
        v_user_id,
        v_auth_uid,
        v_first,
        v_last,
        CASE
            WHEN i = 116 THEN NULL
            WHEN i % 3 = 0 THEN 'Bautista'
            ELSE NULL
        END,
        CASE
            WHEN i = 116 THEN 'SysAdmin'
            WHEN i % 2 = 0 THEN v_first
            ELSE NULL
        END,
        v_email,
        v_row_pw_hash,
        '+63 917 ' || LPAD((100 + i)::TEXT, 3, '0') || ' ' || LPAD((1000 + i)::TEXT, 4, '0'),
        v_user_type,
        v_branches [v_branch_idx],
        v_specs,
        v_proposed_specs,
        v_admin_perms,
        v_cert_no,
        v_is_sys_admin,
        v_streets [v_branch_idx] || ', Unit ' || i,
        v_barangays [v_branch_idx],
        v_cities [v_branch_idx],
        v_provinces [v_branch_idx],
        v_zips [v_branch_idx],
        CASE
            WHEN i IN (94, 95, 114, 115) THEN FALSE
            ELSE TRUE
        END,
        CASE
            WHEN i IN (93, 113) THEN FALSE
            ELSE TRUE
        END,
        NOW() - ((180 - (i % 150)) * INTERVAL '1 day')
    ) ON CONFLICT (user_id) DO UPDATE SET
        auth_user_id = COALESCE(public.users.auth_user_id, EXCLUDED.auth_user_id),
        first_name = EXCLUDED.first_name,
        last_name = EXCLUDED.last_name,
        middle_name = EXCLUDED.middle_name,
        nickname = EXCLUDED.nickname,
        email = EXCLUDED.email,
        password = EXCLUDED.password,
        user_type = EXCLUDED.user_type,
        admin_permissions = EXCLUDED.admin_permissions,
        is_system_admin = EXCLUDED.is_system_admin,
        updated_at = NOW();
END LOOP;
-- --------------------------------------------------------------------------
-- 2. Seed 140 Appliances across the 95 seeded customers
-- --------------------------------------------------------------------------
FOR i IN 1..140 LOOP v_apl_id := 'APL-' || LPAD(i::TEXT, 4, '0') || 'SEED';
v_cust_id := 'USR-' || LPAD((1 + ((i - 1) % 95))::TEXT, 4, '0') || 'SEED';
v_cat := v_categories [1 + ((i - 1) % 13)];
v_brand := v_brands [1 + ((i - 1) % 13)];
IF i <= 105 THEN v_reg_status := 'verified';
ELSIF i <= 128 THEN v_reg_status := 'pending_verification';
ELSE v_reg_status := 'cancelled';
END IF;
v_purchase_date := CASE
    WHEN i % 7 = 0 THEN NULL
    ELSE CURRENT_DATE - (120 + (i * 11))
END;
INSERT INTO public.appliances (
        appliance_id,
        customer_id,
        appliance_name,
        brand,
        category,
        model_number,
        serial_number,
        purchase_date,
        registration_status,
        notes,
        created_at
    )
VALUES (
        v_apl_id,
        v_cust_id,
        CASE
            WHEN i % 6 = 0 THEN NULL
            ELSE v_brand || ' ' || SPLIT_PART(v_cat, ' ', 1) || ' #' || i
        END,
        v_brand,
        v_cat,
        UPPER(LEFT(v_brand, 3)) || '-' || (2020 + (i % 6)) || '-' || LPAD(i::TEXT, 3, '0'),
        'SN-SPDL-SEED-' || LPAD(i::TEXT, 5, '0'),
        v_purchase_date,
        v_reg_status,
        CASE
            WHEN i % 4 = 0 THEN 'Installed with dedicated surge protector.'
            ELSE NULL
        END,
        NOW() - ((175 - (i % 140)) * INTERVAL '1 day')
    ) ON CONFLICT (appliance_id) DO NOTHING;
END LOOP;
-- --------------------------------------------------------------------------
-- 3. Seed 240 Repair Tickets (and 315 corresponding Payment records)
-- --------------------------------------------------------------------------
FOR i IN 1..240 LOOP v_tkt_id := 'TKT-' || LPAD(i::TEXT, 4, '0') || 'SEED';
-- Pick from verified appliances (1..105) for first 210 tickets, pending (106..128) for rest
IF i <= 210 THEN v_idx := 1 + ((i - 1) % 105);
ELSE v_idx := 106 + ((i - 211) % 22);
END IF;
SELECT a.appliance_id,
    a.customer_id,
    a.category,
    u.branch_location INTO v_apl_id,
    v_cust_id,
    v_cat,
    v_branch
FROM public.appliances a
    JOIN public.users u ON u.user_id = a.customer_id
WHERE a.appliance_id = 'APL-' || LPAD(v_idx::TEXT, 4, '0') || 'SEED';
v_srv_type := v_service_types [1 + ((i - 1) % 4)];
v_src := v_sources [1 + ((i - 1) % 3)];
v_slot := v_slots [1 + ((i - 1) % 4)];
v_issue := v_issues [1 + ((i - 1) % array_length(v_issues, 1))];
v_fee := public.resolve_service_fee_php(v_srv_type);
v_est_cost := v_fee + 400.00 + ((i % 7) * 350.00);
IF i <= 100 THEN v_status := 'completed';
v_tech_id := 'USR-' || LPAD((96 + ((i - 1) % 20))::TEXT, 4, '0') || 'SEED';
v_sched_date := CURRENT_DATE - (150 - ((i - 1) % 148));
v_final_cost := v_fee + 500.00 + ((i % 8) * 350.00);
v_completed_at := (v_sched_date::TIMESTAMPTZ + INTERVAL '14 hours');
ELSIF i <= 125 THEN v_status := 'awaiting_payment';
v_tech_id := 'USR-' || LPAD((96 + ((i - 1) % 20))::TEXT, 4, '0') || 'SEED';
v_sched_date := CURRENT_DATE - 3 + ((i - 101) / 6);
v_final_cost := v_fee + 650.00 + ((i % 5) * 300.00);
v_completed_at := NULL;
ELSIF i <= 155 THEN v_status := 'in_progress';
v_tech_id := 'USR-' || LPAD((96 + ((i - 1) % 20))::TEXT, 4, '0') || 'SEED';
v_sched_date := CURRENT_DATE - 2 + ((i - 126) / 6);
v_final_cost := v_est_cost;
v_completed_at := NULL;
ELSIF i <= 185 THEN v_status := 'assigned';
v_tech_id := 'USR-' || LPAD((96 + ((i - 1) % 20))::TEXT, 4, '0') || 'SEED';
v_sched_date := CURRENT_DATE + ((i - 156) / 6);
v_final_cost := NULL;
v_completed_at := NULL;
ELSIF i <= 205 THEN v_status := 'confirmed';
v_tech_id := NULL;
v_sched_date := CURRENT_DATE + 1 + ((i - 186) / 5);
v_final_cost := NULL;
v_completed_at := NULL;
ELSIF i <= 220 THEN v_status := 'pending';
v_tech_id := NULL;
v_sched_date := CURRENT_DATE + 2 + ((i - 206) / 4);
v_final_cost := NULL;
v_completed_at := NULL;
ELSE v_status := 'cancelled';
v_tech_id := CASE
    WHEN i % 2 = 0 THEN 'USR-' || LPAD((96 + ((i - 1) % 20))::TEXT, 4, '0') || 'SEED'
    ELSE NULL
END;
v_sched_date := CURRENT_DATE - (10 + ((i - 221) * 5));
v_final_cost := NULL;
v_completed_at := NULL;
END IF;
v_tkt_created := LEAST(
    NOW() - INTERVAL '1 hour',
    (v_sched_date::TIMESTAMPTZ - INTERVAL '2 days')
);
v_priority := public.resolve_repair_priority(v_cat, v_srv_type, v_sched_date, v_issue);
INSERT INTO public.repair (
        ticket_id,
        customer_id,
        technician_id,
        appliance_id,
        service_type,
        ticket_source,
        issue_description,
        diagnostic_notes,
        status,
        priority,
        estimated_cost_php,
        final_cost_php,
        scheduled_date,
        branch_name,
        time_slot,
        remarks,
        completed_at,
        created_at
    )
VALUES (
        v_tkt_id,
        v_cust_id,
        v_tech_id,
        v_apl_id,
        v_srv_type,
        v_src,
        v_issue,
        CASE
            WHEN v_status IN ('in_progress', 'awaiting_payment', 'completed') THEN 'Checked thermistor, capacitor, and board voltage; parts replaced/cleaned per SOP.'
            ELSE NULL
        END,
        v_status,
        v_priority,
        v_est_cost,
        v_final_cost,
        v_sched_date,
        v_branch,
        v_slot,
        CASE
            WHEN v_status = 'cancelled' THEN 'Cancelled per customer schedule request.'
            ELSE NULL
        END,
        v_completed_at,
        v_tkt_created
    ) ON CONFLICT (ticket_id) DO NOTHING;
-- Skip creating duplicate payments if this ticket was already seeded
IF EXISTS (
    SELECT 1
    FROM public.payments p
    WHERE p.ticket_id = v_tkt_id
) THEN CONTINUE;
END IF;
-- ------------------------------------------------------------------------
-- 4. Seed Payments for this ticket (315 rows total across 240 tickets)
-- ------------------------------------------------------------------------
v_pay_date := LEAST(CURRENT_DATE, v_sched_date);
IF i <= 50 THEN -- Completed (Pay in Full upfront): 50 rows
v_pay_seq := v_pay_seq + 1;
v_is_online := (v_pay_seq % 2 = 1);
v_pay_method := CASE
    WHEN v_is_online THEN v_online_methods [1 + (v_pay_seq % 4)]
    ELSE v_manual_methods [1 + (v_pay_seq % 5)]
END;
v_receiver := CASE
    WHEN v_is_online THEN NULL
    WHEN v_pay_seq % 2 = 0 THEN v_main_admin_id
    ELSE v_full_admin_id
END;
INSERT INTO public.payments (
        payment_id,
        ticket_id,
        received_by,
        payment_method,
        amount_php,
        payment_date,
        reference_no,
        payment_status,
        payment_type,
        remarks,
        paymongo_checkout_id,
        paymongo_payment_id,
        checkout_url,
        created_at
    )
VALUES (
        'PAY-' || LPAD(v_pay_seq::TEXT, 4, '0') || 'SEED',
        v_tkt_id,
        v_receiver,
        v_pay_method,
        v_final_cost,
        v_pay_date,
        'SPDL-REF-' || LPAD(v_pay_seq::TEXT, 6, '0'),
        'verified',
        'full_payment',
        'Paid in full (includes non-refundable service fee).',
        CASE
            WHEN v_is_online THEN 'cs_seed_' || LPAD(v_pay_seq::TEXT, 6, '0')
            ELSE NULL
        END,
        CASE
            WHEN v_is_online THEN 'pay_seed_' || LPAD(v_pay_seq::TEXT, 6, '0')
            ELSE NULL
        END,
        CASE
            WHEN v_is_online THEN 'https://checkout.paymongo.com/cs_seed_' || LPAD(v_pay_seq::TEXT, 6, '0')
            ELSE NULL
        END,
        v_tkt_created + INTERVAL '15 minutes'
    );
ELSIF i <= 100 THEN -- Completed (Deposit + Final Balance): 50 * 2 = 100 rows
v_pay_seq := v_pay_seq + 1;
v_is_online := (v_pay_seq % 2 = 1);
v_pay_method := CASE
    WHEN v_is_online THEN v_online_methods [1 + (v_pay_seq % 4)]
    ELSE v_manual_methods [1 + (v_pay_seq % 5)]
END;
v_receiver := CASE
    WHEN v_is_online THEN NULL
    WHEN v_pay_seq % 2 = 0 THEN v_main_admin_id
    ELSE v_full_admin_id
END;
INSERT INTO public.payments (
        payment_id,
        ticket_id,
        received_by,
        payment_method,
        amount_php,
        payment_date,
        reference_no,
        payment_status,
        payment_type,
        remarks,
        paymongo_checkout_id,
        paymongo_payment_id,
        checkout_url,
        created_at
    )
VALUES (
        'PAY-' || LPAD(v_pay_seq::TEXT, 4, '0') || 'SEED',
        v_tkt_id,
        v_receiver,
        v_pay_method,
        v_fee,
        v_pay_date,
        'SPDL-REF-' || LPAD(v_pay_seq::TEXT, 6, '0'),
        'verified',
        'service_fee',
        'Initial non-refundable booking service fee.',
        CASE
            WHEN v_is_online THEN 'cs_seed_' || LPAD(v_pay_seq::TEXT, 6, '0')
            ELSE NULL
        END,
        CASE
            WHEN v_is_online THEN 'pay_seed_' || LPAD(v_pay_seq::TEXT, 6, '0')
            ELSE NULL
        END,
        CASE
            WHEN v_is_online THEN 'https://checkout.paymongo.com/cs_seed_' || LPAD(v_pay_seq::TEXT, 6, '0')
            ELSE NULL
        END,
        v_tkt_created + INTERVAL '15 minutes'
    );
v_balance := v_final_cost - v_fee;
v_pay_seq := v_pay_seq + 1;
v_is_online := (v_pay_seq % 3 = 0);
v_pay_method := CASE
    WHEN v_is_online THEN v_online_methods [1 + (v_pay_seq % 4)]
    ELSE v_manual_methods [1 + (v_pay_seq % 5)]
END;
v_receiver := CASE
    WHEN v_is_online THEN NULL
    ELSE v_tech_id
END;
INSERT INTO public.payments (
        payment_id,
        ticket_id,
        received_by,
        payment_method,
        amount_php,
        payment_date,
        reference_no,
        payment_status,
        payment_type,
        remarks,
        paymongo_checkout_id,
        paymongo_payment_id,
        checkout_url,
        created_at
    )
VALUES (
        'PAY-' || LPAD(v_pay_seq::TEXT, 4, '0') || 'SEED',
        v_tkt_id,
        v_receiver,
        v_pay_method,
        v_balance,
        v_pay_date,
        'SPDL-REF-' || LPAD(v_pay_seq::TEXT, 6, '0'),
        'verified',
        'balance',
        'Remaining repair balance settled upon completion.',
        CASE
            WHEN v_is_online THEN 'cs_seed_' || LPAD(v_pay_seq::TEXT, 6, '0')
            ELSE NULL
        END,
        CASE
            WHEN v_is_online THEN 'pay_seed_' || LPAD(v_pay_seq::TEXT, 6, '0')
            ELSE NULL
        END,
        CASE
            WHEN v_is_online THEN 'https://checkout.paymongo.com/cs_seed_' || LPAD(v_pay_seq::TEXT, 6, '0')
            ELSE NULL
        END,
        v_completed_at
    );
ELSIF i <= 125 THEN -- Awaiting Payment (Verified deposit + Pending balance): 25 * 2 = 50 rows
v_pay_seq := v_pay_seq + 1;
INSERT INTO public.payments (
        payment_id,
        ticket_id,
        received_by,
        payment_method,
        amount_php,
        payment_date,
        reference_no,
        payment_status,
        payment_type,
        remarks,
        paymongo_checkout_id,
        paymongo_payment_id,
        checkout_url,
        created_at
    )
VALUES (
        'PAY-' || LPAD(v_pay_seq::TEXT, 4, '0') || 'SEED',
        v_tkt_id,
        NULL,
        v_online_methods [1 + (v_pay_seq % 4)],
        v_fee,
        v_pay_date,
        'SPDL-REF-' || LPAD(v_pay_seq::TEXT, 6, '0'),
        'verified',
        'service_fee',
        'Initial booking service fee.',
        'cs_seed_' || LPAD(v_pay_seq::TEXT, 6, '0'),
        'pay_seed_' || LPAD(v_pay_seq::TEXT, 6, '0'),
        'https://checkout.paymongo.com/cs_seed_' || LPAD(v_pay_seq::TEXT, 6, '0'),
        v_tkt_created + INTERVAL '10 minutes'
    );
v_balance := v_final_cost - v_fee;
v_pay_seq := v_pay_seq + 1;
INSERT INTO public.payments (
        payment_id,
        ticket_id,
        received_by,
        payment_method,
        amount_php,
        payment_date,
        reference_no,
        payment_status,
        payment_type,
        remarks,
        created_at
    )
VALUES (
        'PAY-' || LPAD(v_pay_seq::TEXT, 4, '0') || 'SEED',
        v_tkt_id,
        v_main_admin_id,
        v_manual_methods [1 + (v_pay_seq % 5)],
        v_balance,
        CURRENT_DATE,
        'SPDL-REF-' || LPAD(v_pay_seq::TEXT, 6, '0'),
        'pending_verification',
        'balance',
        'Customer submitted manual balance reference for verification.',
        NOW() - INTERVAL '3 hours'
    );
ELSIF i <= 205 THEN -- Active (in_progress / assigned / confirmed): 80 rows (verified deposit)
v_pay_seq := v_pay_seq + 1;
v_is_online := (v_pay_seq % 2 = 1);
v_pay_method := CASE
    WHEN v_is_online THEN v_online_methods [1 + (v_pay_seq % 4)]
    ELSE v_manual_methods [1 + (v_pay_seq % 5)]
END;
v_receiver := CASE
    WHEN v_is_online THEN NULL
    ELSE v_main_admin_id
END;
INSERT INTO public.payments (
        payment_id,
        ticket_id,
        received_by,
        payment_method,
        amount_php,
        payment_date,
        reference_no,
        payment_status,
        payment_type,
        remarks,
        paymongo_checkout_id,
        paymongo_payment_id,
        checkout_url,
        created_at
    )
VALUES (
        'PAY-' || LPAD(v_pay_seq::TEXT, 4, '0') || 'SEED',
        v_tkt_id,
        v_receiver,
        v_pay_method,
        v_fee,
        v_pay_date,
        'SPDL-REF-' || LPAD(v_pay_seq::TEXT, 6, '0'),
        'verified',
        'service_fee',
        'Verified booking service fee.',
        CASE
            WHEN v_is_online THEN 'cs_seed_' || LPAD(v_pay_seq::TEXT, 6, '0')
            ELSE NULL
        END,
        CASE
            WHEN v_is_online THEN 'pay_seed_' || LPAD(v_pay_seq::TEXT, 6, '0')
            ELSE NULL
        END,
        CASE
            WHEN v_is_online THEN 'https://checkout.paymongo.com/cs_seed_' || LPAD(v_pay_seq::TEXT, 6, '0')
            ELSE NULL
        END,
        v_tkt_created + INTERVAL '20 minutes'
    );
ELSIF i <= 220 THEN -- Pending tickets with manual deposit awaiting verification: 15 rows
v_pay_seq := v_pay_seq + 1;
INSERT INTO public.payments (
        payment_id,
        ticket_id,
        received_by,
        payment_method,
        amount_php,
        payment_date,
        reference_no,
        payment_status,
        payment_type,
        remarks,
        created_at
    )
VALUES (
        'PAY-' || LPAD(v_pay_seq::TEXT, 4, '0') || 'SEED',
        v_tkt_id,
        NULL,
        v_manual_methods [1 + (v_pay_seq % 5)],
        v_fee,
        CURRENT_DATE,
        'SPDL-REF-' || LPAD(v_pay_seq::TEXT, 6, '0'),
        'pending_verification',
        'service_fee',
        'Walk-in / manual booking fee queued for admin verification.',
        NOW() - INTERVAL '2 hours'
    );
ELSE -- Cancelled tickets (221..240): 20 rows covering refunded, refund_requested, kept service_fee, cancelled
v_pay_seq := v_pay_seq + 1;
IF i <= 228 THEN v_refund_amt := 500.00 + ((i % 5) * 250.00);
INSERT INTO public.payments (
        payment_id,
        ticket_id,
        received_by,
        payment_method,
        amount_php,
        payment_date,
        reference_no,
        payment_status,
        payment_type,
        remarks,
        paymongo_checkout_id,
        paymongo_payment_id,
        checkout_url,
        refund_amount_php,
        refund_reason,
        refund_reference_no,
        refunded_at,
        created_at
    )
VALUES (
        'PAY-' || LPAD(v_pay_seq::TEXT, 4, '0') || 'SEED',
        v_tkt_id,
        NULL,
        v_online_methods [1 + (v_pay_seq % 4)],
        v_fee + v_refund_amt,
        v_pay_date,
        'SPDL-REF-' || LPAD(v_pay_seq::TEXT, 6, '0'),
        'refunded',
        'full_payment',
        'Cancelled ticket; non-refundable service fee retained.',
        'cs_seed_' || LPAD(v_pay_seq::TEXT, 6, '0'),
        'pay_seed_' || LPAD(v_pay_seq::TEXT, 6, '0'),
        'https://checkout.paymongo.com/cs_seed_' || LPAD(v_pay_seq::TEXT, 6, '0'),
        v_refund_amt,
        'Customer cancelled prior to dispatch.',
        'RFND-SEED-' || LPAD(v_pay_seq::TEXT, 5, '0'),
        v_pay_date::TIMESTAMPTZ + INTERVAL '16 hours',
        v_tkt_created + INTERVAL '15 minutes'
    );
ELSIF i <= 234 THEN v_refund_amt := 500.00 + ((i % 4) * 200.00);
INSERT INTO public.payments (
        payment_id,
        ticket_id,
        received_by,
        payment_method,
        amount_php,
        payment_date,
        reference_no,
        payment_status,
        payment_type,
        remarks,
        paymongo_checkout_id,
        paymongo_payment_id,
        checkout_url,
        refund_amount_php,
        refund_reason,
        created_at
    )
VALUES (
        'PAY-' || LPAD(v_pay_seq::TEXT, 4, '0') || 'SEED',
        v_tkt_id,
        NULL,
        v_online_methods [1 + (v_pay_seq % 4)],
        v_fee + v_refund_amt,
        v_pay_date,
        'SPDL-REF-' || LPAD(v_pay_seq::TEXT, 6, '0'),
        'refund_requested',
        'full_payment',
        'Refund queued for admin processing (service fee excluded).',
        'cs_seed_' || LPAD(v_pay_seq::TEXT, 6, '0'),
        'pay_seed_' || LPAD(v_pay_seq::TEXT, 6, '0'),
        'https://checkout.paymongo.com/cs_seed_' || LPAD(v_pay_seq::TEXT, 6, '0'),
        v_refund_amt,
        'Customer requested cancellation refund.',
        v_tkt_created + INTERVAL '15 minutes'
    );
ELSIF i <= 238 THEN
INSERT INTO public.payments (
        payment_id,
        ticket_id,
        received_by,
        payment_method,
        amount_php,
        payment_date,
        reference_no,
        payment_status,
        payment_type,
        remarks,
        created_at
    )
VALUES (
        'PAY-' || LPAD(v_pay_seq::TEXT, 4, '0') || 'SEED',
        v_tkt_id,
        v_main_admin_id,
        'Cash',
        v_fee,
        v_pay_date,
        'SPDL-REF-' || LPAD(v_pay_seq::TEXT, 6, '0'),
        'verified',
        'service_fee',
        'Non-refundable booking fee retained after cancellation.',
        v_tkt_created + INTERVAL '15 minutes'
    );
ELSE
INSERT INTO public.payments (
        payment_id,
        ticket_id,
        received_by,
        payment_method,
        amount_php,
        payment_date,
        reference_no,
        payment_status,
        payment_type,
        remarks,
        created_at
    )
VALUES (
        'PAY-' || LPAD(v_pay_seq::TEXT, 4, '0') || 'SEED',
        v_tkt_id,
        NULL,
        'GCash',
        v_fee,
        v_pay_date,
        'SPDL-REF-' || LPAD(v_pay_seq::TEXT, 6, '0'),
        'cancelled',
        'service_fee',
        'Cancelled before payment verification.',
        v_tkt_created + INTERVAL '15 minutes'
    );
END IF;
END IF;
END LOOP;
-- --------------------------------------------------------------------------
-- 5. Seed 150 Notifications (Customer, Technician, Admin + system_error alerts)
-- --------------------------------------------------------------------------
FOR i IN 1..150 LOOP v_ntf_id := 'NTF-' || LPAD(i::TEXT, 4, '0') || 'SEED';
IF i <= 70 THEN -- Customer repair & payment notifications
v_ntf_recipient := 'USR-' || LPAD((1 + ((i - 1) % 95))::TEXT, 4, '0') || 'SEED';
v_ntf_type := CASE
    WHEN i % 2 = 0 THEN 'repair_status_updated'
    ELSE 'payment_verified'
END;
v_ntf_severity := CASE
    WHEN i % 2 = 0 THEN 'info'
    ELSE 'success'
END;
v_ntf_entity_type := CASE
    WHEN i % 2 = 0 THEN 'repair'
    ELSE 'payment'
END;
v_ntf_entity_id := CASE
    WHEN i % 2 = 0 THEN 'TKT-' || LPAD(i::TEXT, 4, '0') || 'SEED'
    ELSE 'PAY-' || LPAD(i::TEXT, 4, '0') || 'SEED'
END;
v_ntf_read_at := CASE
    WHEN i % 3 = 0 THEN NULL
    ELSE NOW() - (i * INTERVAL '2 hours')
END;
v_ntf_resolved_at := NULL;
ELSIF i <= 120 THEN -- Technician assignment notifications
v_ntf_recipient := 'USR-' || LPAD((96 + ((i - 71) % 20))::TEXT, 4, '0') || 'SEED';
v_ntf_type := 'repair_assigned';
v_ntf_severity := 'info';
v_ntf_entity_type := 'repair';
v_ntf_entity_id := 'TKT-' || LPAD((101 + ((i - 71) % 85))::TEXT, 4, '0') || 'SEED';
v_ntf_read_at := CASE
    WHEN i % 2 = 0 THEN NULL
    ELSE NOW() - (i * INTERVAL '1 hour')
END;
v_ntf_resolved_at := NULL;
ELSIF i <= 135 THEN -- Admin operational notifications (refund requests & appliance verifications)
v_ntf_recipient := CASE
    WHEN ((i - 121) % 5) = 0 THEN v_main_admin_id
    ELSE 'USR-' || LPAD((116 + ((i - 121) % 5))::TEXT, 4, '0') || 'SEED'
END;
v_ntf_type := CASE
    WHEN i % 2 = 0 THEN 'refund_requested'
    ELSE 'appliance_registered'
END;
v_ntf_severity := CASE
    WHEN i % 2 = 0 THEN 'warning'
    ELSE 'info'
END;
v_ntf_entity_type := CASE
    WHEN i % 2 = 0 THEN 'payment'
    ELSE 'appliance'
END;
v_ntf_entity_id := CASE
    WHEN i % 2 = 0 THEN 'PAY-' || LPAD((280 + (i % 30))::TEXT, 4, '0') || 'SEED'
    ELSE 'APL-' || LPAD((106 + (i % 20))::TEXT, 4, '0') || 'SEED'
END;
v_ntf_read_at := CASE
    WHEN i % 2 = 0 THEN NULL
    ELSE NOW() - INTERVAL '6 hours'
END;
v_ntf_resolved_at := NULL;
ELSE -- Full-access admin system_error alerts (mix of unresolved and resolved)
v_ntf_recipient := CASE
    WHEN i % 2 = 0 THEN v_main_admin_id
    ELSE v_full_admin_id
END;
v_ntf_type := 'system_error';
v_ntf_severity := 'error';
v_ntf_entity_type := 'system';
v_ntf_entity_id := NULL;
v_ntf_read_at := CASE
    WHEN i <= 142 THEN NULL
    ELSE NOW() - INTERVAL '1 day'
END;
v_ntf_resolved_at := CASE
    WHEN i <= 142 THEN NULL
    ELSE NOW() - INTERVAL '12 hours'
END;
END IF;
INSERT INTO public.notifications (
        notification_id,
        recipient_id,
        type,
        severity,
        title,
        message,
        entity_type,
        entity_id,
        action_url,
        read_at,
        error_source,
        error_code,
        error_context,
        resolved_at,
        created_at
    )
VALUES (
        v_ntf_id,
        v_ntf_recipient,
        v_ntf_type,
        v_ntf_severity,
        CASE
            v_ntf_type
            WHEN 'system_error' THEN 'System Error: PayMongo Webhook Timeout #' || i
            WHEN 'refund_requested' THEN 'Refund Request Pending Review'
            WHEN 'repair_assigned' THEN 'New Repair Ticket Assigned'
            WHEN 'payment_verified' THEN 'Payment Verified'
            WHEN 'appliance_registered' THEN 'Appliance Pending Verification'
            ELSE 'Repair Status Updated'
        END,
        CASE
            v_ntf_type
            WHEN 'system_error' THEN 'Simulated gateway timeout captured for Admin error log verification.'
            ELSE 'Seeded operational notification #' || i || ' for ' || COALESCE(v_ntf_entity_id, 'system') || '.'
        END,
        v_ntf_entity_type,
        v_ntf_entity_id,
        CASE
            v_ntf_type
            WHEN 'system_error' THEN '/admin/notifications?tab=errors'
            ELSE NULL
        END,
        v_ntf_read_at,
        CASE
            WHEN v_ntf_type = 'system_error' THEN 'paymongo.webhook'
            ELSE NULL
        END,
        CASE
            WHEN v_ntf_type = 'system_error' THEN '504_TIMEOUT'
            ELSE NULL
        END,
        CASE
            WHEN v_ntf_type = 'system_error' THEN jsonb_build_object('seed_index', i, 'retried', TRUE)
            ELSE NULL
        END,
        v_ntf_resolved_at,
        NOW() - ((151 - i) * INTERVAL '45 minutes')
    ) ON CONFLICT (notification_id) DO NOTHING;
END LOOP;
END;
$$;
COMMIT;
-- Verification Summary
SELECT 'auth.users (min 100)' AS table_name,
    COUNT(*) AS row_count
FROM auth.users
UNION ALL
SELECT 'public.users (min 100)',
    COUNT(*)
FROM public.users
UNION ALL
SELECT 'public.appliances (min 100)',
    COUNT(*)
FROM public.appliances
UNION ALL
SELECT 'public.repair (min 200)',
    COUNT(*)
FROM public.repair
UNION ALL
SELECT 'public.payments (min 200)',
    COUNT(*)
FROM public.payments
UNION ALL
SELECT 'public.notifications (min 100)',
    COUNT(*)
FROM public.notifications;