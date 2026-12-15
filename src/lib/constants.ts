export const SERVICE_BRANCHES = [
  'Metro Manila - North (Quezon City)',
  'Metro Manila - Central (Makati / Pasig)',
  'Metro Manila - South (Alabang / Paranaque)',
  'CALABARZON Hub (Sta. Rosa, Laguna)',
  'Central Visayas Hub (Cebu City)',
  'Southern Mindanao Hub (Davao City)',
] as const

export const SUPPORT_CONTACT = {
  email: 'customersupport@spindle.com',
  phone: '09123456789',
  emailHref: 'mailto:customersupport@spindle.com',
  phoneHref: 'tel:09123456789',
  walkInHours: 'Mon – Sat, 8:00 AM – 5:00 PM',
} as const

export interface ServiceBranchDetail {
  branch_id: string
  branch_name: (typeof SERVICE_BRANCHES)[number]
  region: string
  walk_in_street: string
  walk_in_barangay: string
  walk_in_city: string
  walk_in_province: string
  walk_in_days: string
  opens_at: string
  closes_at: string
}

export const SERVICE_BRANCH_DETAILS: readonly ServiceBranchDetail[] = [
  {
    branch_id: 'BRN-MMN',
    branch_name: 'Metro Manila - North (Quezon City)',
    region: 'Metro Manila',
    walk_in_street: 'Timog Ave.',
    walk_in_barangay: 'Sacred Heart',
    walk_in_city: 'Quezon City',
    walk_in_province: 'Metro Manila',
    walk_in_days: 'Mon-Sat',
    opens_at: '08:00:00',
    closes_at: '17:00:00',
  },
  {
    branch_id: 'BRN-MMC',
    branch_name: 'Metro Manila - Central (Makati / Pasig)',
    region: 'Metro Manila',
    walk_in_street: 'Shaw Blvd.',
    walk_in_barangay: 'Kapitolyo',
    walk_in_city: 'Pasig City',
    walk_in_province: 'Metro Manila',
    walk_in_days: 'Mon-Sat',
    opens_at: '08:00:00',
    closes_at: '17:00:00',
  },
  {
    branch_id: 'BRN-MMS',
    branch_name: 'Metro Manila - South (Alabang / Paranaque)',
    region: 'Metro Manila',
    walk_in_street: 'Alabang-Zapote Rd.',
    walk_in_barangay: 'Alabang',
    walk_in_city: 'Muntinlupa City',
    walk_in_province: 'Metro Manila',
    walk_in_days: 'Mon-Sat',
    opens_at: '08:00:00',
    closes_at: '17:00:00',
  },
  {
    branch_id: 'BRN-CAL',
    branch_name: 'CALABARZON Hub (Sta. Rosa, Laguna)',
    region: 'CALABARZON',
    walk_in_street: 'Sta. Rosa - Tagaytay Rd.',
    walk_in_barangay: 'Pulong Sta. Cruz',
    walk_in_city: 'Sta. Rosa',
    walk_in_province: 'Laguna',
    walk_in_days: 'Mon-Sat',
    opens_at: '08:00:00',
    closes_at: '17:00:00',
  },
  {
    branch_id: 'BRN-CEB',
    branch_name: 'Central Visayas Hub (Cebu City)',
    region: 'Central Visayas',
    walk_in_street: 'Gorordo Ave.',
    walk_in_barangay: 'Lahug',
    walk_in_city: 'Cebu City',
    walk_in_province: 'Cebu',
    walk_in_days: 'Mon-Sat',
    opens_at: '08:00:00',
    closes_at: '17:00:00',
  },
  {
    branch_id: 'BRN-DAV',
    branch_name: 'Southern Mindanao Hub (Davao City)',
    region: 'Davao Region',
    walk_in_street: 'J.P. Laurel Ave.',
    walk_in_barangay: 'Bajada',
    walk_in_city: 'Davao City',
    walk_in_province: 'Davao del Sur',
    walk_in_days: 'Mon-Sat',
    opens_at: '08:00:00',
    closes_at: '17:00:00',
  },
] as const

export function getBranchIdByName(branchName?: string | null): string | null {
  if (!branchName) return null
  const match = SERVICE_BRANCH_DETAILS.find((b) => b.branch_name === branchName.trim())
  return match?.branch_id ?? null
}

export function getBranchNameById(branchId?: string | null): string | null {
  if (!branchId) return null
  const match = SERVICE_BRANCH_DETAILS.find((b) => b.branch_id === branchId.trim())
  return match?.branch_name ?? null
}

export function formatBranchWalkInAddress(branch: {
  walk_in_street: string
  walk_in_barangay: string
  walk_in_city: string
  walk_in_province: string
}): string {
  return `${branch.walk_in_street}, Brgy. ${branch.walk_in_barangay}, ${branch.walk_in_city}, ${branch.walk_in_province}`
}

export function formatBranchWalkInHours(branch: {
  walk_in_days: string
  opens_at: string
  closes_at: string
}): string {
  const formatClock = (timeStr: string) => {
    const [hStr, mStr] = timeStr.split(':')
    const h = Number(hStr ?? 0)
    const m = String(Number(mStr ?? 0)).padStart(2, '0')
    const suffix = h >= 12 ? 'PM' : 'AM'
    const hour12 = h % 12 === 0 ? 12 : h % 12
    return `${hour12}:${m} ${suffix}`
  }
  return `${branch.walk_in_days.replace('-', ' – ')}, ${formatClock(branch.opens_at)} – ${formatClock(branch.closes_at)}`
}

export const APPLIANCE_CATEGORIES = [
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
  'Water Heater',
] as const

export const APPLIANCE_ICON_KEYS = [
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
  'water-heater',
] as const

export type ApplianceIconKey = (typeof APPLIANCE_ICON_KEYS)[number]

export const APPLIANCE_ICON_LABELS: Record<ApplianceIconKey, string> = {
  'split-aircon': 'Split Aircon',
  'window-aircon': 'Window Aircon',
  refrigerator: 'Refrigerator',
  'washing-machine': 'Front-Load Washer',
  'top-load-washer': 'Top-Load Washer',
  'cooking-range': 'Cooking Range',
  'commercial-chiller': 'Commercial Chiller',
  'microwave-oven': 'Microwave',
  'water-dispenser': 'Water Dispenser',
  television: 'Smart TV',
  'clothes-dryer': 'Clothes Dryer',
  'electric-fan': 'Electric Fan',
  'water-heater': 'Shower Heater',
}

const CATEGORY_TO_ICON_MAP: Record<string, ApplianceIconKey> = {
  'Split-Type Aircon': 'split-aircon',
  'Window-Type Aircon': 'window-aircon',
  'Inverter Refrigerator': 'refrigerator',
  'Front-Load Washing Machine': 'washing-machine',
  'Top-Load Washing Machine': 'top-load-washer',
  'Gas / Induction Range': 'cooking-range',
  'Commercial Chiller / Freezer': 'commercial-chiller',
  'Microwave Oven': 'microwave-oven',
  'Water Dispenser': 'water-dispenser',
  Television: 'television',
  'Clothes Dryer': 'clothes-dryer',
  'Electric Fan': 'electric-fan',
  'Water Heater': 'water-heater',
}

export function isValidApplianceIconKey(value: unknown): value is ApplianceIconKey {
  return typeof value === 'string' && (APPLIANCE_ICON_KEYS as readonly string[]).includes(value)
}

export function getDefaultApplianceIcon(category?: string | null): ApplianceIconKey {
  if (category && category in CATEGORY_TO_ICON_MAP) {
    return CATEGORY_TO_ICON_MAP[category]
  }
  return 'split-aircon'
}

export function resolveApplianceIconKey(
  icon?: string | null,
  category?: string | null
): ApplianceIconKey {
  return isValidApplianceIconKey(icon) ? icon : getDefaultApplianceIcon(category)
}

export const APPLIANCE_BRAND_SUGGESTIONS = [
  'Carrier',
  'Condura',
  'Panasonic',
  'LG',
  'Samsung',
  'Daikin',
  'Koppel',
  'Whirlpool',
  'Fujidenzo',
  'Sharp',
  'Midea',
  'Haier',
] as const

export const PAYMENT_METHODS = [
  'Cash',
  'GCash',
  'Maya',
  'QR Ph',
  'Bank Transfer (BPI / BDO / UnionBank)',
  'Credit / Debit Card',
] as const

export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

export const TIME_SLOTS = [
  '08:00 AM - 10:00 AM',
  '10:00 AM - 12:00 PM',
  '01:00 PM - 03:00 PM',
  '03:00 PM - 05:00 PM',
] as const

export type TimeSlot = (typeof TIME_SLOTS)[number]

export const SERVICE_TYPES = [
  { value: 'diagnostic', label: 'Diagnostic Inspection' },
  { value: 'repair', label: 'Appliance Repair' },
  { value: 'maintenance_cleaning', label: 'Maintenance & Deep Cleaning' },
  { value: 'installation', label: 'Unit Installation' },
] as const

export type ServiceType = (typeof SERVICE_TYPES)[number]['value']

export const SERVICE_BOOKING_FEES_PHP: Record<ServiceType, number> = {
  diagnostic: 200,
  repair: 450,
  maintenance_cleaning: 650,
  installation: 800,
}

export const SERVICE_FULL_PRICES_PHP: Record<ServiceType, number> = {
  diagnostic: 350,
  repair: 1500,
  maintenance_cleaning: 1200,
  installation: 2000,
}

export const CHECKOUT_PAYMENT_MODES = ['down_payment', 'full_payment'] as const

export type CheckoutPaymentMode = (typeof CHECKOUT_PAYMENT_MODES)[number]

export function getServiceBookingFeePhp(serviceType: ServiceType): number {
  return SERVICE_BOOKING_FEES_PHP[serviceType] ?? 450
}

export function getServiceFullPricePhp(serviceType: ServiceType): number {
  return SERVICE_FULL_PRICES_PHP[serviceType] ?? 1500
}

export const REPAIR_STATUSES = [
  'pending',
  'confirmed',
  'assigned',
  'in_progress',
  'awaiting_payment',
  'completed',
  'cancelled',
] as const

export const ALL_REPAIR_STATUSES = ['awaiting_deposit', ...REPAIR_STATUSES] as const

export type RepairStatus = (typeof ALL_REPAIR_STATUSES)[number]

export const PAYMENT_TYPES = ['service_fee', 'full_payment', 'balance'] as const

export type PaymentType = (typeof PAYMENT_TYPES)[number]

export const REPAIR_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const

export type RepairPriority = (typeof REPAIR_PRIORITIES)[number]

export const TICKET_SOURCES = ['walk_in', 'phone', 'app'] as const

export type TicketSource = (typeof TICKET_SOURCES)[number]

export const TICKET_SOURCE_LABELS: Record<TicketSource, string> = {
  walk_in: 'Walk-in',
  phone: 'On the Phone',
  app: 'On the App',
}

export const NOTIFICATION_SEVERITIES = ['info', 'success', 'warning', 'error'] as const

export type NotificationSeverity = (typeof NOTIFICATION_SEVERITIES)[number]

export const REVENUE_GRANULARITIES = ['days', 'weeks', 'months', 'years'] as const

export type RevenueGranularity = (typeof REVENUE_GRANULARITIES)[number]

export const APPOINTMENT_STATUSES = [
  'requested',
  'confirmed',
  'rescheduled',
  'completed',
  'cancelled',
] as const

export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number]

export const REGISTRATION_STATUSES = [
  'pending_verification',
  'verified',
  'cancelled',
] as const

export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number]

export const PAYMENT_STATUSES = [
  'awaiting_payment',
  'pending_verification',
  'verified',
  'cancelled',
  'expired',
  'refund_requested',
  'refunded',
] as const

export type PaymentStatus = (typeof PAYMENT_STATUSES)[number]

export const SERVICE_FEE_LABEL = 'Service Fee (Non-Refundable)' as const

export function getApplianceDisplayName(input: {
  appliance_name?: string | null
  brand?: string | null
  appliance_brand?: string | null
  category?: string | null
  appliance_category?: string | null
}): string {
  const custom = input.appliance_name?.trim()
  if (custom) return custom
  const brand = (input.brand ?? input.appliance_brand ?? '').trim()
  const category = (input.category ?? input.appliance_category ?? '').trim()
  return `${brand} ${category}`.trim() || 'Registered Appliance'
}

export const USER_TYPE_IDS = {
  customer: 'UTP-CUST',
  technician: 'UTP-TECH',
  admin: 'UTP-ADMIN',
} as const

export type UserRole = keyof typeof USER_TYPE_IDS

export const ADMIN_FEATURES = [
  {
    key: 'dashboard',
    label: 'Executive Summary',
    description: 'Operations KPIs, lifecycle distribution, and live operational notifications',
    href: '/admin/dashboard',
  },
  {
    key: 'repairs',
    label: 'Repairs & Dispatch',
    description: 'Create tickets, assign technicians, lock visit slots, and manage repair progress',
    href: '/admin/repairs',
  },
  {
    key: 'payments',
    label: 'Payments Ledger',
    description: 'Verify payments, process refunds, and export payment CSVs',
    href: '/admin/payments',
  },
  {
    key: 'revenue',
    label: 'Revenue Analytics',
    description: 'View collected & refunded revenue breakdown across custom date ranges',
    href: '/admin/revenue',
  },
  {
    key: 'technicians',
    label: 'Technicians Roster',
    description: 'Assign appliance specializations and review job productivity',
    href: '/admin/technicians',
  },
  {
    key: 'appliances',
    label: 'Appliances Registry',
    description: 'Verify customer-registered units and serial numbers',
    href: '/admin/appliances',
  },
  {
    key: 'users',
    label: 'Users & Roles',
    description: 'Create accounts, configure roles, and manage admin access',
    href: '/admin/users',
  },
] as const

export type AdminFeatureKey = (typeof ADMIN_FEATURES)[number]['key']

export const ADMIN_FEATURE_KEYS = ADMIN_FEATURES.map((f) => f.key) as readonly AdminFeatureKey[]

export const PH_PROVINCES = [
  'Metro Manila',
  'Cavite',
  'Laguna',
  'Batangas',
  'Rizal',
  'Bulacan',
  'Pampanga',
  'Cebu',
  'Davao del Sur',
  'Iloilo',
  'Negros Occidental',
] as const
