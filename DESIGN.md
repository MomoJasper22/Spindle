---
name: Spindle — Tactile Service Passbook
description: Warm cardstock passbooks, ink-navy staff chrome, and trusted deep teal actions for Philippine appliance care.
colors:
  primary: "#0F766E"
  primary-hover: "#0B5E58"
  primary-tint: "#E6F4F1"
  alabaster-ground: "#F8F7F4"
  paper-surface: "#FFFFFF"
  muted-paper: "#F1EFE9"
  ink-navy: "#141B29"
  slate-muted: "#475569"
  warm-border: "#E6E1D6"
  input-border: "#D1C9BA"
  amber-ink: "#B45309"
  destructive-rose: "#BE123C"
  selection-teal: "#CCFBF1"
typography:
  display:
    fontFamily: "Bricolage Grotesque, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(1.875rem, 4vw, 3.35rem)"
    fontWeight: 700
    lineHeight: 1.06
    letterSpacing: "-0.02em"
  headline:
    fontFamily: "Bricolage Grotesque, ui-sans-serif, system-ui, sans-serif"
    fontSize: "clamp(1.25rem, 2.5vw, 1.875rem)"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Bricolage Grotesque, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: "-0.015em"
  body:
    fontFamily: "Manrope, ui-sans-serif, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "normal"
  label:
    fontFamily: "Manrope, ui-sans-serif, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "normal"
  mono:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, monospace"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "normal"
  caption:
    fontFamily: "Manrope, ui-sans-serif, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "0.02em"
  micro:
    fontFamily: "Manrope, ui-sans-serif, system-ui, sans-serif"
    fontSize: "10px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "normal"
rounded:
  sm: "0.5rem"
  md: "0.625rem"
  lg: "0.75rem"
  xl: "1rem"
  2xl: "1rem"
  full: "9999px"
spacing:
  xs: "0.25rem"
  sm: "0.5rem"
  md: "1rem"
  lg: "1.5rem"
  xl: "2rem"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.paper-surface}"
    rounded: "{rounded.sm}"
    height: "40px"
    padding: "8px 16px"
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
  button-outline:
    backgroundColor: "{colors.paper-surface}"
    textColor: "{colors.ink-navy}"
    rounded: "{rounded.sm}"
    height: "40px"
    padding: "8px 16px"
  card-default:
    backgroundColor: "{colors.paper-surface}"
    textColor: "{colors.ink-navy}"
    rounded: "{rounded.2xl}"
    padding: "20px"
---

# Spindle Design System — Tactile Service Passbook

## Overview

**Tactile Service Passbook** models Spindle on physical Philippine service booklets and neighborhood repair receipts rather than cold dark-card SaaS dashboards. Every public and customer-facing page stays calm, jargon-free, and comfortable to scan on a phone (`390px`), while Technician and Admin workspaces carry dense operational controls (`1440px` tables paired with mobile card lists) inside a crisp ink-navy chrome.

## Colors

| Role | Hex | CSS Variable | Usage |
| --- | --- | --- | --- |
| Primary | `#0F766E` | `--primary` | Primary CTAs (`Schedule a Visit`, `Book a Home Visit`), active links, caret accent |
| Primary Hover | `#0B5E58` | `--primary-hover` | Hover fill for primary buttons |
| Primary Tint | `#E6F4F1` | `--primary-tint` | Active nav pills, icon wells, subtle focus washes |
| Alabaster Ground | `#F8F7F4` | `--background` | Page canvas across public, customer, technician, and admin shells |
| Paper Surface | `#FFFFFF` | `--card` | Elevated cardstock panels, modals, passbook slips, header chrome, floating toasts |
| Muted Paper | `#F1EFE9` | `--muted` | Subtle recessed containers, filter pills, skeleton placeholders |
| Ink Navy | `#141B29` | `--foreground`, `--sidebar` | Headings, body ink, Service Passbook header strip, staff desktop sidebar |
| Warm Border | `#E6E1D6` | `--border` | Card hairlines, dashed receipt dividers, bottom-nav borders |
| Input Border | `#D1C9BA` | `--input` | Form controls (`Input`, `Select`, `Textarea`) |
| Muted Ink | `#475569` | `--muted-foreground` | Secondary copy and captions (>= 4.5:1 contrast on `#F8F7F4` and `#FFFFFF`) |
| Amber Ink | `#B45309` | `--amber-ink` | Step numbers, pending verification status badges, Balance Due attention borders |
| Destructive Rose | `#BE123C` | `--destructive` | Validation errors, cancellation confirmations, error toasts |

## Typography

- **Display & Headings (`--font-heading`):** `Bricolage Grotesque` (`500`, `600`, `700`), `letter-spacing: -0.02em` on `h1–h3`, `text-wrap: balance`.
- **Body & Controls (`--font-sans`):** `Manrope` (`400`, `500`, `600`, `700`), `line-height: 1.55`, `text-wrap: pretty` on `p, li`.
- **Tabular Data & Staff Reference IDs (`--font-mono`):** `JetBrains Mono` (`400`, `500`, `600`) paired with `.tabular-nums` for PHP amounts, phone numbers, reference codes (`TKT-...`, `PAY-...`), and receipt numbers.

## Surfaces & Navigation Shells

- **Public Landing (`/`):**
  - Hero with warm photo overlay + single primary CTA (`Schedule a Visit`) + signature **Service Passbook** card.
  - **Where We Come to You (`#service-areas`)**: 6 regional branch hub pills paired with a 2-column **Contact Us** (`customersupport@spindle.com`, `09123456789`) & **Walk-In & Counter Service** (`Mon – Sat, 8:00 AM – 5:00 PM`) passbook strip.
- **Customer Portal (`/customer/*`, Sidebar-Free):**
  - Desktop (`>= md`): Sticky white top header (`h-16`) with real-time pathname highlighting across `Home`, `Appliances`, `Bookings`, `Payments`, `Profile`, plus `NotificationBellLink` and `UserAvatar`.
  - Mobile (`< md`): Compact top bar with notifications bell (`h-14`) + fixed 5-tab bottom navigation (`pb-safe`) with `>= 44×44px` touch targets.
  - Key layouts: **Home** puts the **Balance Due** card directly above the 3-up KPI row (`Appliances`, `Active Bookings`, `Total Paid`) and upcoming passbook preview (no redundant recent-updates list); **Appliances** pairs the search input with a clean **Appliance Type dropdown** beside it (using `Select`) and displays each unit's custom `appliance_name` as the card title; **Payments** renders a full-width `Net Total Paid` summary strip and expandable receipts with non-refundable **Service Fee** clarity.
- **Technician & Admin Portals (`PortalShell`):**
  - Desktop (`>= md`): Fixed `16rem` `#141B29` sidebar with role/RBAC links (`Admin` includes `Overview`, `Repair Tickets`, `Payments Ledger`, `Revenue`, `Technicians`, `Appliances`, `Users & Roles`, `Notifications`) and clickable bottom-left user profile footer.
  - Mobile (`< md`): Top bar (with `NotificationBellLink`) + slide-in navigation drawer + fixed bottom bar (`More` overflow drawer on Admin).
  - **Dense Responsive Data:** Desktop tables (`hidden md:block`) use compact `px-2.5 py-3` cell padding and `truncate` constraints so 7-column Admin tables fit cleanly inside `1440px` without horizontal overflow; phones (`md:hidden`) render stacked cards at `390px`.

## Feedback, Toasts & Validation Patterns

- **Global Floating Toasts (`src/components/ui/toaster.tsx` + `src/lib/toast.ts`):**
  - All form submissions, server action confirmations, callback query notices (`useInitialToast`), and error responses render as floating paper cards (`z-[100]`, top-right on `>= sm`, full-width top inset on mobile so they never overlap fixed bottom navigation).
  - Success/info toasts auto-dismiss after `4.5s` and error toasts after `6s`, pausing on hover/focus with explicit dismiss buttons and `role="status"` / `role="alert"` semantics.
  - Inline action status banners (`FormBanner`) are prohibited so pages and modals stay clean and free of layout jumps.
- **Field Validation & Persistent Domain Callouts:**
  - Keep field-level Zod messages (`<p role="alert" className="text-xs font-medium text-destructive">`) directly under invalid inputs.
  - Persistent static domain-state callouts (e.g., cancelled visit explanation inside `BookingDetailView`, fully-settled payment state in `JobWorkbenchDrawer`) remain contextual inside their respective passbook sections.

## Elevation, Depth & Shapes

- **Standard Card:** `1px` `#E6E1D6` border + soft elevation (`shadow-[0_8px_24px_-12px_rgba(20,27,41,0.08)]`), `rounded-2xl`.
- **Signature Passbook Card:** `2px` `#141B29` border, `#141B29` top header strip, `divide-dashed` dividers, soft blurred elevation (`shadow-[0_18px_36px_-14px_rgba(20,27,41,0.18),0_4px_12px_rgba(20,27,41,0.06)]`).
- **Avatars:** Circular crops (`rounded-full overflow-hidden`) with non-destructive `{ x, y, zoom }` transforms via `ProfilePhotoField` and `UserAvatar`.

## Do's and Don'ts

- **Do** write all Landing, Auth, Onboarding, and Customer copy in plain everyday language (PHP quotes, 2-hour arrival windows, PayMongo GCash/Maya/QR Ph/Card, non-refundable Service Fee).
- **Do** enforce `44px` minimum touch targets on coarse pointers (`globals.css`), support `prefers-reduced-motion`, and verify zero horizontal scroll at `390px` and `1440px`.
- **Don't** add a sidebar to Customer pages, render inline action feedback banners, or expose database internals (`ticket_id` without friendly `appliance_name` context) as primary customer headings.
- **Don't** render `"Track Existing Ticket"` on the landing page or hard zero-blur offset box shadows (`4px 4px 0`).
