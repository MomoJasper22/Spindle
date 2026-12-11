# Spindle

**Spindle** is a Philippine home appliance repair and service scheduling platform built with **Next.js 16**, **TypeScript**, **Tailwind CSS v4**, **Supabase**, and **PayMongo**. It connects homeowners, field technicians, and operations coordinators through three role-tailored portals backed by PostgreSQL Row-Level Security (RLS) and atomic transaction RPCs.

---

## Key Capabilities

### Public, Authentication & Role Onboarding
- **Landing Showcase (`/`)**: Plain-language service overview, supported appliance categories, Philippine brand strip (`public/images/brands/`), and step-by-step booking explanation.
- **Auth (`/login`, `/signup`)**: Email/password login and self-signup (Customer or Technician), automatic role routing, and active-account enforcement.
- **Role-Aware Onboarding (`/onboarding`)**:
  - **Customer**: Completes personal details and 5-part Philippine service address.
  - **Technician**: Submits technician nickname (`nickname`), TESDA / trade certification (`certification_no`), service branch, proposed appliance specializations (`proposed_specializations`), and service address.

### Homeowner / Customer Portal (`/customer/*`)
- **Home (`/customer/home`)**: Upcoming visit passbook summary, quick repair booking action, registered appliance count, balance/payment summary, and recent activity feed.
- **Appliances (`/customer/appliances`)**: Register, edit, or inspect household appliances (13 categories including air conditioners, refrigerators, washers/dryers, ranges, TVs, electric fans, and water heaters) with verification status.
- **Bookings (`/customer/bookings`, `/customer/bookings/[ticketId]`)**: Book service visits with Pay-First PayMongo checkout (`down_payment` or `full_payment`), track plain-language status timelines, reschedule future visits, cancel bookings, and view full visit/payment details.
- **Payments (`/customer/payments`)**: Unified **Bills & Receipts** view combining service bills, balance due/paid totals, status filter tabs (`All`, `Needs Payment`, `Paid in Full`), PayMongo online balance checkout, and expandable per-booking payment receipts.
- **Profile (`/customer/profile`)**: Update contact details, Philippine address, interactive focal-framed avatar (`ProfilePhotoField`), password, or deactivate account.

### Technician Portal (`/technician/*`)
- **Overview (`/technician/dashboard`)**: Clickable daily KPIs, interactive Today's Visits & Other Active Jobs cards, Recent Field Activity feed, and self-service availability status toggle (`available`, `busy`, `break` / DB `'lunch'`, `off_duty`) recorded in `technician_status_logs`.
- **My Jobs (`/technician/jobs`)**: Unified queue combining active jobs, today's schedule, unpaid bills, completed history, and field collections, backed by `JobWorkbenchDrawer` with separated **Work & Visit**, **Billing**, and **Collect Payment** tabs (supporting PayMongo digital checkout + verification, cash/offline field collection, and strict double-payment/overpayment guards; legacy `/technician/schedule` and `/technician/collections` routes redirect here).
- **Profile (`/technician/profile`)**: Inline display nickname editor, avatar focal framing, password update, and read-only field credentials summary.

### Operations Admin Portal (`/admin/*`)
Granular RBAC controlled via `users.admin_permissions`: **Super Admins** (`null`) can access every module; **Limited Admins** (`string[]` matching `ADMIN_FEATURES`) see and route exclusively within their granted modules.
- **Executive Summary (`/admin/dashboard`)**: Operations KPIs, clickable repair status pipeline distribution, and system-wide activity feed.
- **Repair Tickets (`/admin/repairs`)**: Create walk-in/phone tickets atomically, assign technicians, inspect diagnostics, and update repair status/pricing.
- **Dispatch Board (`/admin/appointments`)**: Assign technicians with slot-conflict prevention, confirm slots (`rpc_assign_technician_and_confirm_slot`), reschedule visits, and filter by branch/date/status.
- **Payments Ledger (`/admin/payments`)**: Record and verify payments atomically (`rpc_record_and_verify_payment`), inspect outstanding balances, and export filtered CSVs.
- **Technicians Roster (`/admin/technicians`)**: Approve specializations, set daily job capacities, toggle availability, and inspect each technician's productivity tracker (`TechnicianProductivitySheet`: lifetime completions, revenue verified, weekly output, recent tickets, status history).
- **Appliances Registry (`/admin/appliances`)**: Verify customer-registered appliances and serial numbers.
- **Users & Roles (`/admin/users`)**: Create accounts, assign roles/branches/admin permissions, activate/deactivate accounts, and reset passwords cleanly (`hash_password_bcrypt`).
- **Profile (`/admin/profile`)**: Update personal admin profile, avatar framing, and password.

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| Framework | Next.js `16.4.6` (App Router, `cacheComponents: true`, `partialPrefetching: true`) |
| UI Runtime | React `19.3.0`, TypeScript `^5` |
| Styling | Tailwind CSS `4.3.3` + `@tailwindcss/turbopack`, Radix UI primitives, `lucide-react` |
| Forms & Validation | `react-hook-form`, `@hookform/resolvers`, `zod` v4 |
| Backend & Auth | Supabase (`@supabase/ssr`, `@supabase/supabase-js`) — Postgres, Auth, Storage (`avatars`) |
| Payments | PayMongo Checkout Sessions API & Webhooks (`/api/paymongo/callback`, `/api/paymongo/webhook`) |

---

## Project Structure

```text
src/
├── proxy.ts                        # Next.js 16 request proxy (delegates to updateSession)
├── app/
│   ├── layout.tsx                  # Root layout (Manrope, Bricolage Grotesque, JetBrains Mono)
│   ├── globals.css                 # Tactile Service Passbook theme tokens & utility classes
│   ├── icon.svg                    # App icon
│   ├── (public)/page.tsx           # Marketing & service overview landing page
│   ├── (auth)/                     # /login and /signup routes
│   ├── onboarding/page.tsx         # Role-aware customer/technician onboarding
│   ├── api/paymongo/               # PayMongo callback & webhook handlers
│   ├── customer/                   # Customer portal pages + layout + loading
│   ├── technician/                 # Technician portal pages + layout + loading
│   └── admin/                      # Admin portal pages + layout + loading
├── components/
│   ├── shared/                     # CustomerShell, PortalShell, PhilippineAddressFields,
│   │                               # ProfilePhotoField, UserAvatar, StatusBadge, etc.
│   └── ui/                         # Radix + Tailwind primitives
├── features/
│   ├── landing/                    # Landing showcase components
│   ├── auth/                       # Login/signup/password/avatar forms, schemas & actions
│   ├── onboarding/                 # Onboarding form, dynamic role schema & action
│   ├── customer/                   # Home, appliances, bookings, payments, profile + portal cache
│   ├── technician/                 # Overview, pipeline, diagnostic drawer, profile + portal cache
│   └── admin/                      # Executive summary, repairs, dispatch, payments,
│                                   # technicians, productivity sheet, appliances, users + portal cache
├── lib/
│   ├── auth/session.ts             # requireRole, requireAdminFeature, getCurrentUserProfile
│   ├── data/portal-data.ts         # Private cached per-portal data loaders
│   ├── supabase/                   # client, server, admin, and proxy helpers
│   ├── paymongo.ts                 # PayMongo Checkout & webhook signature helpers
│   ├── paymongo-checkout.ts        # Idempotent checkout session finalization
│   ├── payments.ts                 # Ticket balance & double-payment summary helpers
│   ├── avatar.ts                   # Non-destructive { x, y, zoom } avatar framing helpers
│   ├── constants.ts                # Branches, 13 appliance categories, slots, statuses, RBAC keys
│   ├── formatters.ts               # PHP currency, Manila dates/times, initials, name helpers
│   └── utils.ts                    # cn() class merging helper
└── types/database.ts               # Database table & view TypeScript contracts

supabase/
├── spindle-erd.png                 # Entity Relationship Diagram (PNG)
└── migrations/
    └── 001_spindle_schema.sql      # Consolidated database schema, RLS, triggers, RPCs & storage
```

Design tokens, typography, color contrast rules, and component aesthetics are documented in [DESIGN.md](./DESIGN.md).

---

## Database & Security Architecture

All domain tables use human-readable alphanumeric IDs (`USR-*`, `TCP-*`, `TSL-*`, `APL-*`, `TKT-*`, `APT-*`, `PAY-*`, `CHK-*`, `LOG-*`) generated by `public.generate_alphanumeric_id`. See the full diagram in [supabase/spindle-erd.png](./supabase/spindle-erd.png).

- **Tables**: `user_types`, `users` (retains `password` column), `technician_profiles`, `technician_status_logs`, `customer_appliances`, `repair`, `appointments`, `payments`, `payment_checkout_sessions`, `activity_logs`
- **Views (`security_invoker = true`)**: `v_repair_details`, `v_appointment_details`, `v_payment_details`
- **Atomic RPCs (`001_spindle_schema.sql`)**:
  - `rpc_create_repair_with_appointment`: creates repair ticket + scheduled appointment atomically
  - `rpc_assign_technician_and_confirm_slot`: locks technician time slot and confirms appointment
  - `rpc_record_and_verify_payment`: records and/or verifies customer, technician, or admin payments with double-payment/overpayment guards
  - `rpc_finalize_paid_booking_checkout`: idempotent service-role finalizer for Pay-First PayMongo booking checkouts
  - `rpc_finalize_ticket_payment_checkout`: idempotent service-role finalizer for PayMongo ticket balance checkouts
- **Triggers & Locks**: `enforce_user_field_locks` and `enforce_technician_profile_locks` protect identity, role, permissions, and verified technician credentials from unauthorized self-service edits.
- **Storage**: Public `avatars` bucket (2 MB cap, JPEG/PNG/WebP) with RLS restricting writes/deletes to the owner's `auth.uid()` folder prefix.

---

## Getting Started

### 1. Environment Variables
Copy `.env.example` to `.env.local` and configure your Supabase and PayMongo values:

```bash
cp .env.example .env.local
```

Required variables:
- `SUPABASE_URL` & `NEXT_PUBLIC_SUPABASE_URL`
- `SUPABASE_PUBLISHABLE_KEY` & `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
- `SUPABASE_SECRET_KEY` (used server-side in `src/lib/supabase/admin.ts`)
- `SUPABASE_JWKS_URL`
- `PAYMONGO_SECRET_KEY` & `NEXT_PUBLIC_PAYMONGO_PUBLIC_KEY`
- `PAYMONGO_WEBHOOK_SECRET` *(optional in local dev; recommended in production to verify `/api/paymongo/webhook` signatures)*

### 2. Apply Supabase Schema
Run [supabase/migrations/001_spindle_schema.sql](./supabase/migrations/001_spindle_schema.sql) in your Supabase SQL Editor or via the Supabase CLI.

### 3. Install & Run Locally

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### 4. Verification Commands

```bash
npx tsc --noEmit   # TypeScript typecheck
npm run lint       # ESLint checks
npm run build      # Production build & route verification
```
