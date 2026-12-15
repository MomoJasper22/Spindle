import type { RepairPriority, ServiceType } from '@/lib/constants'
import { getManilaTodayISO } from '@/lib/formatters'

export interface PriorityDefinition {
  value: RepairPriority
  label: string
  customerLabel: string
  slaTarget: string
  shortRule: string
  description: string
}

export const PRIORITY_DEFINITIONS: Record<RepairPriority, PriorityDefinition> = {
  urgent: {
    value: 'urgent',
    label: 'Urgent',
    customerLabel: 'Urgent',
    slaTarget: 'Same-day / Emergency',
    shortRule: 'Safety hazard, commercial chiller down, or same-day breakdown',
    description:
      'Active safety hazards (sparks, burning smell, smoke, gas/water leak, shock), commercial chiller/freezer failures, or same-day essential unit breakdowns.',
  },
  high: {
    value: 'high',
    label: 'High Priority',
    customerLabel: 'Soon',
    slaTarget: 'Within 24–48 hrs',
    shortRule: 'Essential home unit repair/checkup within 48 hours',
    description:
      'Essential home appliances (refrigerator, aircon, washer, cooking range, water heater) needing repair or diagnostic within 48 hours.',
  },
  normal: {
    value: 'normal',
    label: 'Normal',
    customerLabel: 'Standard',
    slaTarget: 'Standard queue (2–3 days)',
    shortRule: 'Standard repair, installation, or non-urgent unit',
    description:
      'Standard repair requests, new unit installations, or non-critical appliance issues without safety hazards.',
  },
  low: {
    value: 'low',
    label: 'Low',
    customerLabel: 'Flexible',
    slaTarget: 'Flexible / 4+ days',
    shortRule: 'Routine maintenance/cleaning or checkup 4+ days out',
    description:
      'Preventive maintenance, deep cleaning, or flexible diagnostic checkups scheduled 4 or more days ahead.',
  },
}

export const PRIORITY_WEIGHT: Record<RepairPriority, number> = {
  urgent: 4,
  high: 3,
  normal: 2,
  low: 1,
}

export const HAZARD_KEYWORDS_REGEX =
  /(spark|burn|smoke|shock|fire|gas leak|short circuit|flood|major leak|electrical smell)/i

export const ESSENTIAL_APPLIANCE_CATEGORIES = new Set<string>([
  'Inverter Refrigerator',
  'Split-Type Aircon',
  'Window-Type Aircon',
  'Front-Load Washing Machine',
  'Top-Load Washing Machine',
  'Gas / Induction Range',
  'Water Heater',
  'Commercial Chiller / Freezer',
])

const SAME_DAY_CRITICAL_CATEGORIES = new Set<string>([
  'Inverter Refrigerator',
  'Commercial Chiller / Freezer',
  'Split-Type Aircon',
  'Window-Type Aircon',
  'Water Heater',
])

function addDaysToISO(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number)
  if (!y || !m || !d) return isoDate
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return dt.toISOString().slice(0, 10)
}

/**
 * Mirrors SQL `public.resolve_repair_priority` so UI previews and server/DB classification stay 100% aligned.
 */
export function computeRecommendedPriority(params: {
  applianceCategory?: string | null
  serviceType: ServiceType
  scheduledDate: string
  issueDescription?: string | null
  isUrgentSafety?: boolean
  todayISO?: string
}): { priority: RepairPriority; reason: string } {
  const today = params.todayISO ?? getManilaTodayISO()
  const cat = (params.applianceCategory ?? '').trim()
  const type = params.serviceType
  const issue = params.issueDescription ?? ''
  const scheduled = params.scheduledDate || today

  if (params.isUrgentSafety) {
    return {
      priority: 'urgent',
      reason: 'Flagged as an urgent safety or critical breakdown.',
    }
  }

  if (HAZARD_KEYWORDS_REGEX.test(issue)) {
    return {
      priority: 'urgent',
      reason: 'Issue description mentions potential electrical, fire, gas, or leak hazard.',
    }
  }

  if (cat === 'Commercial Chiller / Freezer' && (type === 'repair' || type === 'diagnostic')) {
    return {
      priority: 'urgent',
      reason: 'Commercial chiller/freezer failure requires immediate dispatch.',
    }
  }

  if (type === 'repair' && scheduled <= today && SAME_DAY_CRITICAL_CATEGORIES.has(cat)) {
    return {
      priority: 'urgent',
      reason: `Same-day repair requested for essential ${cat}.`,
    }
  }

  const twoDaysOut = addDaysToISO(today, 2)
  if (
    (type === 'repair' || type === 'diagnostic') &&
    ESSENTIAL_APPLIANCE_CATEGORIES.has(cat) &&
    scheduled <= twoDaysOut
  ) {
    return {
      priority: 'high',
      reason: `Essential ${cat || 'appliance'} visit scheduled within 48 hours.`,
    }
  }

  const fourDaysOut = addDaysToISO(today, 4)
  if (type === 'maintenance_cleaning') {
    return {
      priority: 'low',
      reason: 'Routine maintenance & cleaning follows flexible scheduling.',
    }
  }

  if (type === 'diagnostic' && scheduled >= fourDaysOut) {
    return {
      priority: 'low',
      reason: 'Diagnostic checkup scheduled 4+ days ahead.',
    }
  }

  return {
    priority: 'normal',
    reason:
      type === 'installation'
        ? 'Standard unit installation workflow.'
        : 'Standard service queue timeline.',
  }
}

export function compareByPriority(
  a: { priority: RepairPriority },
  b: { priority: RepairPriority }
): number {
  return (PRIORITY_WEIGHT[b.priority] ?? 0) - (PRIORITY_WEIGHT[a.priority] ?? 0)
}
