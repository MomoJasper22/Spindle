# Spindle

**Spindle** is a Philippine home and commercial appliance repair & field service platform built with **Next.js 16**, **React 19**, **TypeScript**, **Tailwind CSS v4**, **Supabase (PostgreSQL + Auth + Storage + Realtime)**, and **PayMongo**. It connects homeowners, field technicians, and operations coordinators through three synchronized portals protected by PostgreSQL Row-Level Security (RLS) and atomic PL/pgSQL transaction RPCs.

---

## Key Features & Portal Architecture

### 1. Public Showcase, Auth & Role-Aware Onboarding
- **Landing Showcase (`/`)**: Plain-language service guide, interactive **Service Passbook** step overview, 13 supported appliance categories, Philippine brand marquee (`public/images/brands/`), redesigned **Where We Come to You** hub cards across 6 Philippine service hubs, dark **Direct Support Desk** card (`customersupport@spindle.com`, `09123456789`), and **Walk-In & Counter Service** details (`Mon – Sat, 8:00 AM – 5:00 PM`).
- **Authentication (`/login`, `/signup`, `/forgot-password`)**: Email/password sign-in, self-registration with bcrypt password synchronization (`public.users.password`), active-account checks, automatic role-based routing, and **Forgot Password** using Supabase Auth 8-digit Email OTP verification (`Email` -> `8-Digit Code` -> `New Password`).
- **Role-Aware Onboarding (`/onboarding`)**:
  - **Step 1 — 8-Digit Email Verification** (for customers and technicians; administrators skip email verification): Auto-sends an 8-digit verification code via Supabase Auth Email OTP with 60-second resend cooldown before proceeding.
  - **Customer**: Completes Philippine mobile/landline number, preferred service branch, and normalized 5-part Philippine address (`street`, `barangay`, `city`, `province`, `zip code`).
  - **Technician**: Completes contact/branch/address, display nickname (`nickname`), TESDA / trade certification (`certification_no`), proposed appliance specializations (`proposed_specializations`), and profile photo.
- **Global Floating Toasts**: Action feedback, error notices, and payment callback alerts render via a non-intrusive top/top-right floating `Toaster` (`src/components/ui/toaster.tsx` + `src/lib/toast.ts`) across desktop and mobile (`390px`) viewports without layout shift.

### 2. Customer Portal (`/customer/*`)
- **Home (`/customer/home`)**: Upcoming visit passbook preview, quick **Book a Home Visit** action, highlighted **Balance Due** card at the top of summary KPIs (`Appliances`, `Active Bookings`, `Total Paid`), and clean plain-language copy.
- **Appliances (`/customer/appliances`)**: Register and edit saved units with custom **Appliance Name** highlights (synced consistently across Appliances, Bookings, Payments, Technician, and Admin views), optional unknown purchase date (`N/A`), **Search Bar + Appliance Type Dropdown Filter**, and a detail `Sheet`.
- **Bookings (`/customer/bookings`, `/customer/bookings/[ticketId]`)**: Book visits with Pay-First **PayMongo** checkout (**Service Fee** down payment or **Pay in Full**), automatic safety/urgency priority classification, 4-step passbook tracker, future visit rescheduling, cancellation, and eligible cancellation refund requests.
- **Payments (`/customer/payments`)**: Unified Bills & Receipts ledger with `Net Total Paid` summary, status filter tabs (`All`, `Needs Payment`, `Paid in Full`), PayMongo online balance checkout, and synchronized refund breakdowns showing the non-refundable **Service Fee**.
- **Notifications (`/customer/notifications`)**: Dedicated desktop and mobile notification center with real-time Supabase updates, filter tabs (`All`, `Unread`, `Bookings & Jobs`, `Payments & Refunds`), and unread counts.
- **Profile (`/customer/profile`)**: Update contact details, 5-part Philippine address, interactive focal-framed avatar (`ProfilePhotoField`), password, or deactivate account.

### 3. Technician Portal (`/technician/*`)
- **Overview (`/technician/dashboard`)**: Clickable daily KPIs (**Today's Visits**, **Active Jobs**, **To Collect**, and **Completed**, each routing directly to `/technician/jobs` with the matching filter checked), interactive Today's Visits & Other Active Jobs lists, and quick confirm/start actions.
- **My Jobs (`/technician/jobs`)**: Scalable paginated field queue (`10 rows/page` via `<` / `>`) with a multi-select **Filters** dropdown (`Active`, `Today`, `Needs Payment`, `Completed`, `Collections`), **Visit Date Range** (`From` – `To`), **Generate** button, and **Sequence Asc / Desc** sorting. Backed by `JobWorkbenchDrawer` (`src/features/technician/components/diagnostic-drawer.tsx`) with:
  - **Work & Visit**: Stage transitions, diagnostic notes, arrival confirmation/rescheduling, and **First-Visit Appliance Verification** (`rpc_technician_verify_appliance` to verify unit details and update `model_number`, `serial_number`, or `purchase_date` / `N/A`).
  - **Billing**: Final bill entry and synchronized refund/non-refundable **Service Fee** visibility.
  - **Collect Payment**: PayMongo digital checkout link + verification or Cash/offline field collection with overpayment & double-payment guards. *(Legacy `/technician/schedule` and `/technician/collections` redirect cleanly to `/technician/jobs`.)*
- **Notifications (`/technician/notifications`)**: Dedicated notifications feed for dispatches, schedule changes, payments, and refunds.
- **Profile (`/technician/profile`)**: Inline display nickname editor, avatar framing editor, password change, and read-only branch/TESDA/specialization credentials.

- **Operations Admin Portal (`/admin/*`)** — Granular RBAC controlled via the `public.admin_permissions` junction table (0 rows = Full/System Admin; scoped rows = Limited Admin matching `ADMIN_FEATURES`). All management tables run **on-demand server-side search + `<` / `>` segment pagination (`10 rows/page`)** with fixed-fit layouts:
- **Executive Summary (`/admin/dashboard`)**: SQL-aggregated operational KPIs via `rpc_admin_dashboard_summary` (clicking **Revenue Collected** routes to `/admin/revenue`), repair pipeline distribution, and quick dispatch navigation.
- **Repairs & Dispatch Board (`/admin/repairs`)**: On-demand paginated ticket & dispatch queue with workflow views (`All Tickets`, `Needs Dispatch`, `Scheduled`, `In Progress`, `Awaiting Payment`, `Completed`), multi-select checkbox filters (Status, Priority, Channel, Branch), **Visit Date Range** (`Date From` – `Date To`) + **Search** button, async searchable Customer & Appliance comboboxes on **Create Ticket**, automatic priority calculation (`low`, `normal`, `high`, `urgent`) with override notes, initial payment/estimated pricing capture, and `TicketDispatchDrawer` for technician slot-locked assignment, billing, and synced refund initiation.
- **Payments Ledger (`/admin/payments`)**: On-demand paginated verification ledger with inline single-select **Payment Status** & **Sort** dropdowns, **Date From / Date To** inputs, **Search** button, async ticket lookup on **Record Payment**, atomic verification (`rpc_record_and_verify_payment`), and **Process Refund** modal (PayMongo or manual reference, automatically deducting the non-refundable **Service Fee**).
- **Revenue Analytics (`/admin/revenue`)**: Dedicated `/admin/revenue` workspace (`revenue` RBAC permission) powered by `rpc_admin_revenue_breakdown`. Filter by **Date From / Date To**, **Breakdown** (`Daily`, `Weekly`, `Monthly`, `Yearly`), multi-select **Payment Channel** & **Service Type** checkboxes, click **Generate**, and sort the unified **Period × Channel × Service Type** breakdown table with `<` / `>` pagination.
- **Technicians Roster (`/admin/technicians`)**: On-demand search + multi-select checkbox **Specializations** filter, `<` / `>` pagination, TESDA certification & specialization approval, async ticket dispatch, and on-demand `TechnicianProductivitySheet`.
- **Appliances Registry (`/admin/appliances`)**: On-demand search + multi-select checkbox **Appliance Types** & **Registration Status** filters, `<` / `>` pagination, `N/A` unknown purchase date option, async customer combobox, and master serial verification.
- **Users & Roles (`/admin/users`)**: On-demand search + multi-select checkbox **Roles** filter, `<` / `>` pagination, create/manage accounts, branch links, direct optional password reset in **Edit User** for full-access System Admins (without OTP), **System Admin** protection (`is_system_admin`), and **Limited Admin** restrictions preventing critical edits/deletions.
- **Notifications (`/admin/notifications`)**: Operational alerts plus unified **System Errors** log resolution (`rpc_resolve_error_notification`).
- **Profile (`/admin/profile`)**: Update administrator contact details, managed branch, avatar framing, and password.

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| Framework | Next.js `16.4.6` (App Router, `cacheComponents: true`, `partialPrefetching: true`) |
| UI Runtime | React `19.3.0`, TypeScript `^5` |
| Styling | Tailwind CSS `4.3.3` + `@tailwindcss/turbopack`, Radix UI primitives, `lucide-react` |
| Forms & Validation | `react-hook-form`, `@hookform/resolvers`, `zod` v4 |
| Backend & Auth | Supabase (`@supabase/ssr`, `@supabase/supabase-js`) — PostgreSQL, Auth, Storage (`avatars`), Realtime |
| Payments | PayMongo Checkout Sessions API, Refunds API, & Webhooks (`/api/paymongo/callback`, `/api/paymongo/webhook`) |

---

## Database Schema & Normalization (ERD)

Spindle uses **6 consolidated core tables** with human-readable alphanumeric IDs (`USR-*`, `APL-*`, `TKT-*`, `APT-*`, `PAY-*`, `NTF-*`) generated via `public.generate_alphanumeric_id`.

### Entity Relationship Diagram

```mermaid
erDiagram
  USERS {
    varchar user_id PK
    uuid auth_user_id UK
    varchar first_name
    varchar middle_name
    varchar last_name
    varchar nickname
    varchar email UK
    varchar password "bcrypt hash"
    varchar phone "PH mobile or landline"
    varchar user_type "customer | technician | admin"
    varchar branch_location "6 PH service hubs CHECK"
    text_array specializations "13 appliance categories CHECK"
    text_array proposed_specializations "13 appliance categories CHECK"
    text_array admin_permissions "NULL = full admin; feature keys CHECK"
    numeric avatar_offset_x
    numeric avatar_offset_y
    numeric avatar_zoom
    varchar address_street "1NF atomic"
    varchar address_barangay "1NF atomic"
    varchar address_city "1NF atomic"
    varchar address_province "1NF atomic"
    varchar address_zip_code "1NF 4-digit PH zip"
    varchar certification_no
    boolean is_system_admin
    boolean is_onboarded
    boolean is_active
  }

  APPLIANCES {
    varchar appliance_id PK
    varchar customer_id FK "-> users"
    varchar appliance_name
    varchar brand
    varchar category "13 appliance categories CHECK"
    varchar icon
    varchar model_number
    varchar serial_number UK
    date purchase_date
    boolean purchase_date_unknown
    varchar registration_status
  }

  REPAIR {
    varchar ticket_id PK
    varchar customer_id FK "-> users & composite FK"
    varchar technician_id FK "-> users"
    varchar appliance_id FK "-> appliances"
    varchar service_type
    varchar ticket_source "walk_in | phone | app"
    boolean is_urgent_safety
    varchar status "awaiting_deposit .. cancelled"
    varchar priority "low | normal | high | urgent"
    numeric estimated_cost_php
    numeric final_cost_php
    numeric service_fee_php
    date scheduled_date
  }

  APPOINTMENTS {
    varchar appointment_id PK
    varchar ticket_id UK "1:1 FK -> repair"
    varchar branch_name "6 PH service hubs CHECK"
    varchar branch_region
    varchar branch_street "1NF atomic"
    varchar branch_barangay "1NF atomic"
    varchar branch_city "1NF atomic"
    varchar branch_province "1NF atomic"
    varchar branch_contact_email
    varchar branch_contact_phone
    varchar branch_walk_in_days
    time branch_opens_at
    time branch_closes_at
    varchar time_slot
    varchar appointment_status
    text remarks
  }

  PAYMENTS {
    varchar payment_id PK
    varchar ticket_id FK "NOT NULL -> repair"
    varchar received_by FK "-> users"
    varchar payment_method
    numeric amount_php
    numeric refund_amount_php
    varchar payment_status
    varchar payment_type "service_fee | full_payment | balance"
    varchar paymongo_checkout_id UK
    varchar paymongo_payment_id UK
    text refund_reason
    varchar refund_reference_no
  }

  NOTIFICATIONS {
    varchar notification_id PK
    varchar recipient_id FK "-> users"
    varchar actor_id FK "-> users"
    varchar type
    varchar severity
    varchar title
    text message
    varchar entity_type
    varchar entity_id
    timestamptz read_at "NULL = unread"
    varchar error_source
    varchar error_code
    jsonb error_context
    timestamptz resolved_at "NULL = unresolved"
  }

  USERS ||--o{ APPLIANCES : "owns"
  USERS ||--o{ REPAIR : "requests"
  USERS ||--o{ REPAIR : "assigned_to"
  APPLIANCES ||--o{ REPAIR : "serviced_in"
  REPAIR ||--|| APPOINTMENTS : "schedules"
  REPAIR ||--o{ PAYMENTS : "settles_or_refunds"
  USERS ||--o{ PAYMENTS : "collects_or_refunds"
  USERS ||--o{ NOTIFICATIONS : "receives"
```

### Normalization Summary (`users` & Domain Tables)
- **Consolidated `users` Model**:
  - `users` stores protected identity fields (`first_name`, `middle_name`, `last_name`, `nickname`, `email`, `password` bcrypt hash, normalized `phone`, and 5-part atomic addresses `address_street`, `address_barangay`, `address_city`, `address_province`, `address_zip_code`), atomic avatar crop fields (`avatar_offset_x`, `avatar_offset_y`, `avatar_zoom`), plus consolidated `user_type` (`customer | technician | admin` `CHECK`), `branch_location` (`CHECK`), `specializations` / `proposed_specializations` (`TEXT[]` with 13-category `CHECK` + GIN index), and `admin_permissions` (`TEXT[] NULL`).
- **Consolidated `appointments` & Domain Tables**:
  - `appointments` enforces strict 1:1 `UNIQUE(ticket_id)`, consolidates atomic service branch details (`branch_name`, `branch_region`, `branch_street`, `branch_barangay`, `branch_city`, `branch_province`, `branch_contact_email`, `branch_contact_phone`, `branch_walk_in_days`, `branch_opens_at`, `branch_closes_at` auto-populated via `trg_appointments_populate_branch`), and reads `customer_id`, `technician_id`, `scheduled_date`, and `service_address` from `repair`/`users`.
  - `repair` uses a composite ownership FK `(appliance_id, customer_id)` -> `appliances(appliance_id, customer_id)` and transitions `'awaiting_deposit'` -> `'pending'` on PayMongo checkout completion.
  - `payments` requires `ticket_id NOT NULL`, unifies classification into `payment_type` (`service_fee | full_payment | balance`), and relies on `repair.service_fee_php` as single source of truth.
  - `notifications` derives read/resolved state directly from `read_at` and `resolved_at` timestamps.
- **Views (`security_invoker = true`)**: `v_repair_details`, `v_appointment_details`, `v_payment_details`.
- **Atomic RPCs**:
  - `rpc_create_repair_with_appointment`
  - `rpc_assign_technician_and_confirm_slot`
  - `rpc_record_and_verify_payment`
  - `rpc_finalize_paid_booking_checkout`
  - `rpc_finalize_ticket_payment_checkout`
  - `rpc_cleanup_unpaid_booking_checkout`
  - `rpc_mark_notifications_read`
  - `rpc_resolve_error_notification`
  - `rpc_technician_verify_appliance`
  - `rpc_request_ticket_refund`
  - `rpc_process_ticket_refund`
  - `rpc_admin_dashboard_summary`
  - `rpc_admin_revenue_breakdown`
- **Scalability Indexes (`pg_trgm` + GIN + Composite B-Tree)**: GIN trigram search indexes on `users`, `appliances`, `repair`, and `payments`, GIN index on `users.specializations`, plus composite B-tree pagination/range indexes across scheduling, status, and payment ledgers.
- **Security Triggers & Storage**: `enforce_user_field_locks`, `enforce_user_delete_locks`, and `sync_repair_and_appointment`; public `avatars` bucket (2 MB limit, JPEG/PNG/WebP) with owner-scoped RLS.

---

## Project Structure

```text
src/
├── proxy.ts                        # Next.js 16 request proxy (delegates to updateSession)
├── app/
│   ├── layout.tsx                  # Root layout (fonts, skip link, global <Toaster />)
│   ├── globals.css                 # Tactile Service Passbook theme tokens & coarse-pointer rules
│   ├── icon.svg                    # Brand app icon
│   ├── (public)/page.tsx           # Landing showcase + Service Areas, Contact Us & Walk-In info
│   ├── (auth)/                     # /login, /signup, and /forgot-password (8-digit OTP) routes
│   ├── onboarding/page.tsx         # Role-aware onboarding (8-digit email OTP + address/credentials)
│   ├── api/paymongo/               # PayMongo callback & webhook handlers
│   ├── customer/                   # /home, /appliances, /bookings, /bookings/[ticketId], /payments, /notifications, /profile
│   ├── technician/                 # /dashboard, /jobs, /notifications, /profile (+ legacy redirects)
│   └── admin/                      # /dashboard, /repairs, /payments, /revenue, /technicians, /appliances, /users, /notifications, /profile
├── components/
│   ├── shared/                     # CustomerShell, PortalShell, NotificationBellLink, PaginationControls,
│   │                               # MultiSelectFilter, PhilippineAddressFields, ProfilePhotoField, SearchableCombobox, etc.
│   └── ui/                         # Radix + Tailwind primitives + Toaster
├── features/
│   ├── landing/                    # Appliance showcase & header components
│   ├── auth/                       # Login, signup, forgot-password OTP, password sync, and avatar upload actions
│   ├── onboarding/                 # Onboarding multi-step form, email OTP verification & schema
│   ├── notifications/              # Cross-portal notifications view & server actions
│   ├── customer/                   # Home, appliances, bookings, booking detail, payments & cache
│   ├── technician/                 # Overview, paginated job queue, diagnostic/billing/verify workbench & query actions
│   └── admin/                      # Executive summary, paginated repairs/dispatch, ledger, revenue,
│                                   # technicians roster + productivity sheet, appliances, users & query actions
├── lib/
│   ├── auth/session.ts             # requireRole, requireAdminFeature, hasAdminPermission, cached profile loader
│   ├── data/portal-data.ts         # Private cached per-portal data loaders & realtime tag invalidation
│   ├── supabase/                   # client, server, admin, and proxy helpers
│   ├── paymongo.ts                 # PayMongo Checkout Sessions, Refunds & webhook verification
│   ├── paymongo-checkout.ts        # Idempotent checkout session finalization
│   ├── payments.ts                 # Balance, non-refundable service fee & refund summary calculations
│   ├── priority.ts                 # Deterministic urgent/high/normal/low priority engine
│   ├── notifications.ts            # Cross-portal notification dispatch helpers
│   ├── errors.ts                   # Safe user-facing error formatting + system_error DB logging
│   ├── toast.ts                    # Client floating toast store & useInitialToast hook
│   ├── avatar.ts                   # Non-destructive { x, y, zoom } avatar framing helpers
│   ├── constants.ts                # Branches, support contact, 13 categories, slots, fees, RBAC keys
│   ├── formatters.ts               # PHP currency, Asia/Manila dates, PH phone validation/normalization
│   └── utils.ts                    # cn() class merging helper
└── types/database.ts               # Database table & view TypeScript contracts

supabase/
└── migrations/
    ├── 001_spindle_schema.sql                               # Full baseline schema (synced through 008)
    ├── 002_refactor_operations_notifications.sql            # Unified dispatch, priority, notifications, error handling
    ├── 003_consolidate_schema_and_refunds.sql               # Consolidation, revenue RBAC, System Admin, synced refunds
    ├── 004_normalize_users_and_branches.sql                 # 3NF service_branches lookup + users normalization constraints
    ├── 005_scalability_indexes_and_rpcs.sql                 # pg_trgm + composite indexes & SQL-side admin summary/revenue RPCs
    ├── 006_erd_normalization_and_atomicity.sql              # 10-table 1NF/3NF normalization, junctions, awaiting_deposit & atomic columns
    ├── 007_consolidate_lookup_tables.sql                    # Consolidates user_types/specs/permissions -> users & service_branches -> appointments
    └── 008_rename_customer_appliances_to_appliances.sql     # Renames customer_appliances -> appliances & refreshes dependent objects
```

Design tokens, typography, floating toast specifications, and responsive rules are documented in [DESIGN.md](./DESIGN.md). Agent engineering rules live in [AGENTS.md](./AGENTS.md).

---

## Getting Started

### 1. Environment Variables
Copy `.env.example` to `.env.local` and configure your Supabase and PayMongo credentials:

```bash
cp .env.example .env.local
```

Required variables:
- `SUPABASE_URL` & `NEXT_PUBLIC_SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY` & `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SECRET_KEY` *(server-only service role key used in `src/lib/supabase/admin.ts`)*
- `SUPABASE_JWKS_URL`
- `PAYMONGO_SECRET_KEY` & `NEXT_PUBLIC_PAYMONGO_PUBLIC_KEY`
- `PAYMONGO_WEBHOOK_SECRET` *(optional in local dev; recommended in production to verify `/api/paymongo/webhook` signatures)*

### 2. Configure Supabase 8-Digit Email OTP
In your Supabase Dashboard:
1. Go to **Authentication -> Providers -> Email** and set **Email OTP Length** to **`8`**.
2. Go to **Authentication -> Email Templates** and ensure both **Reset Password** and **Magic Link** include `{{ .Token }}` so users receive their 8-digit verification code directly in their inbox.

### 3. Apply Supabase Schema
- **Fresh database**: Run [supabase/migrations/001_spindle_schema.sql](./supabase/migrations/001_spindle_schema.sql) in your Supabase SQL Editor or via Supabase CLI.
- **Existing database**: Run migrations `002`, `003`, `004`, `005`, `006`, `007`, and `008` in sequential order (`002` -> `003` -> `004` -> `005` -> `006` -> `007` -> `008`).

### 4. Install & Run Locally

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### 5. Verification Commands

```bash
npx tsc --noEmit   # TypeScript typecheck
npm run lint       # ESLint + React Compiler checks
npm run build      # Production build & route verification
```
