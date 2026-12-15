-- ============================================================================
-- Migration 005: Scalability Indexes (Trigram + Composite B-Tree) & Admin RPCs
-- Designed for on-demand paginated search & SQL-side aggregation at 1M+ rows.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;

-- ----------------------------------------------------------------------------
-- 1. GIN Trigram Indexes for Fast Substring Search (ILIKE '%q%')
-- ----------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_users_search_trgm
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

CREATE INDEX IF NOT EXISTS idx_appliances_search_trgm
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

CREATE INDEX IF NOT EXISTS idx_repair_search_trgm
  ON public.repair
  USING gin (
    (
      COALESCE(ticket_id, '') || ' ' ||
      COALESCE(issue_description, '')
    ) extensions.gin_trgm_ops
  );

CREATE INDEX IF NOT EXISTS idx_payments_search_trgm
  ON public.payments
  USING gin (
    (
      COALESCE(payment_id, '') || ' ' ||
      COALESCE(ticket_id, '') || ' ' ||
      COALESCE(reference_no, '')
    ) extensions.gin_trgm_ops
  );

-- ----------------------------------------------------------------------------
-- 2. Composite B-Tree Indexes for Filtered Pagination & Date Ranges
-- ----------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_users_type_active_created
  ON public.users (user_type_id, is_active, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_users_branch_location
  ON public.users (branch_location);

CREATE INDEX IF NOT EXISTS idx_appliances_status_cat_created
  ON public.customer_appliances (registration_status, category, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_repair_sched_status_prio
  ON public.repair (scheduled_date DESC, status, priority);

CREATE INDEX IF NOT EXISTS idx_repair_tech_sched_status
  ON public.repair (technician_id, scheduled_date, status);

CREATE INDEX IF NOT EXISTS idx_repair_source_created
  ON public.repair (ticket_source, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payments_date_status_method
  ON public.payments (payment_date DESC, payment_status, payment_method);

CREATE INDEX IF NOT EXISTS idx_payments_ticket_status
  ON public.payments (ticket_id, payment_status);

CREATE INDEX IF NOT EXISTS idx_appointments_tech_date_status
  ON public.appointments (technician_id, scheduled_date, appointment_status);

-- ----------------------------------------------------------------------------
-- 3. SQL-Side Aggregation RPC: Admin Executive Summary
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.rpc_admin_dashboard_summary()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller RECORD;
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
  SELECT user_id, user_type_id, is_active, admin_permissions
  INTO v_caller
  FROM public.users
  WHERE auth_user_id = auth.uid();

  IF v_caller.user_id IS NULL
     OR NOT v_caller.is_active
     OR v_caller.user_type_id <> 'UTP-ADMIN'
     OR (v_caller.admin_permissions IS NOT NULL AND NOT ('dashboard' = ANY(v_caller.admin_permissions)))
  THEN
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
  WHERE p.ticket_id IS NOT NULL
    AND p.payment_status NOT IN ('awaiting_payment', 'expired');

  SELECT
    COUNT(*)::INT,
    COUNT(*) FILTER (WHERE r.status NOT IN ('completed', 'cancelled'))::INT,
    COUNT(*) FILTER (WHERE r.status NOT IN ('completed', 'cancelled') AND r.technician_id IS NULL)::INT,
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

-- ----------------------------------------------------------------------------
-- 4. SQL-Side Aggregation RPC: Revenue Breakdown (Period x Channel x Service)
-- ----------------------------------------------------------------------------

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
  v_caller RECORD;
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
  SELECT user_id, user_type_id, is_active, admin_permissions
  INTO v_caller
  FROM public.users
  WHERE auth_user_id = auth.uid();

  IF v_caller.user_id IS NULL
     OR NOT v_caller.is_active
     OR v_caller.user_type_id <> 'UTP-ADMIN'
     OR (v_caller.admin_permissions IS NOT NULL AND NOT ('revenue' = ANY(v_caller.admin_permissions)))
  THEN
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

REVOKE EXECUTE ON FUNCTION public.rpc_admin_dashboard_summary() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.rpc_admin_revenue_breakdown(
  DATE, DATE, TEXT, TEXT[], TEXT[], TEXT, TEXT, INT, INT
) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.rpc_admin_dashboard_summary() TO authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_admin_revenue_breakdown(
  DATE, DATE, TEXT, TEXT[], TEXT[], TEXT, TEXT, INT, INT
) TO authenticated;
