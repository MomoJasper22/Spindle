import type { AvatarPosition } from '@/lib/avatar'
import type {
  AdminFeatureKey,
  ApplianceIconKey,
  AppointmentStatus,
  NotificationSeverity,
  PaymentMethod,
  PaymentStatus,
  PaymentType,
  RegistrationStatus,
  RepairPriority,
  RepairStatus,
  ServiceType,
  TicketSource,
  TimeSlot,
  UserRole,
} from '@/lib/constants'

export interface ServiceBranchRow {
  branch_id: string
  branch_name: string
  region: string
  walk_in_street: string
  walk_in_barangay: string
  walk_in_city: string
  walk_in_province: string
  contact_email: string
  contact_phone: string
  walk_in_days: string
  opens_at: string
  closes_at: string
  is_active: boolean
  created_at: string
}

export interface UserRow {
  user_id: string
  auth_user_id: string | null
  first_name: string
  last_name: string
  middle_name: string | null
  nickname?: string | null
  email: string
  phone: string | null
  user_type_id: string
  branch_id: string | null
  branch_location: string | null
  avatar_url?: string | null
  avatar_offset_x?: number
  avatar_offset_y?: number
  avatar_zoom?: number
  avatar_position?: AvatarPosition | null
  admin_permissions?: AdminFeatureKey[] | null
  specializations?: string[]
  proposed_specializations?: string[]
  certification_no?: string | null
  is_system_admin?: boolean
  address_street: string | null
  address_barangay: string | null
  address_city: string | null
  address_province: string | null
  address_zip_code: string | null
  is_onboarded: boolean
  is_active: boolean
  created_at: string
  updated_at: string
}

export interface UserWithRole extends UserRow {
  user_types: {
    type_name: UserRole
    description: string | null
  } | null
}

export interface CustomerApplianceRow {
  appliance_id: string
  customer_id: string
  appliance_name?: string | null
  brand: string
  category: string
  icon?: ApplianceIconKey | null
  model_number: string
  serial_number: string
  purchase_date: string | null
  purchase_date_unknown?: boolean
  registration_status: RegistrationStatus
  notes: string | null
  created_at: string
  updated_at: string
}

export interface NotificationRow {
  notification_id: string
  recipient_id: string
  actor_id: string | null
  type: string
  severity: NotificationSeverity
  title: string
  message: string
  entity_type: 'user' | 'appliance' | 'repair' | 'appointment' | 'payment' | 'technician' | 'system' | null
  entity_id: string | null
  action_url: string | null
  read_at: string | null
  error_source?: string | null
  error_code?: string | null
  error_context?: Record<string, unknown> | null
  resolved_at?: string | null
  created_at: string
}

export interface RepairDetailView {
  ticket_id: string
  customer_id: string
  technician_id: string | null
  appliance_id: string
  service_type: ServiceType
  issue_description: string
  diagnostic_notes: string | null
  status: RepairStatus
  priority: RepairPriority
  estimated_cost_php: number
  final_cost_php: number | null
  service_fee_php?: number
  scheduled_date: string
  completed_at: string | null
  created_at: string
  updated_at: string
  customer_first_name: string
  customer_last_name: string
  customer_email: string
  customer_phone: string | null
  customer_branch: string | null
  customer_address_street: string | null
  customer_address_barangay: string | null
  customer_address_city: string | null
  customer_address_province: string | null
  customer_address_zip_code: string | null
  technician_first_name: string | null
  technician_last_name: string | null
  technician_phone: string | null
  technician_branch: string | null
  appliance_name?: string | null
  appliance_brand: string
  appliance_category: string
  appliance_model_number: string
  appliance_serial_number: string
  appliance_registration_status: RegistrationStatus
  purchase_date_unknown?: boolean
  verified_paid_php: number
  pending_paid_php: number
  refund_requested_php?: number
  refunded_php?: number
  payment_count: number
  appliance_icon?: ApplianceIconKey | null
  ticket_source: TicketSource
  is_urgent_safety: boolean
  appointment_id?: string | null
  time_slot?: TimeSlot | null
  service_address?: string | null
  appointment_status?: AppointmentStatus | null
  appointment_remarks?: string | null
}

export interface AppointmentDetailView {
  appointment_id: string
  ticket_id: string
  customer_id: string
  technician_id: string | null
  scheduled_date: string
  time_slot: TimeSlot
  service_address: string
  appointment_status: AppointmentStatus
  remarks: string | null
  created_at: string
  updated_at: string
  service_type: ServiceType
  repair_status: RepairStatus
  repair_priority: RepairPriority
  issue_description: string
  customer_first_name: string
  customer_last_name: string
  customer_phone: string | null
  customer_branch: string | null
  technician_first_name: string | null
  technician_last_name: string | null
  appliance_name?: string | null
  appliance_brand: string
  appliance_category: string
  appliance_model_number: string
  appliance_serial_number: string
  purchase_date_unknown?: boolean
  ticket_source?: TicketSource
  is_urgent_safety?: boolean
  estimated_cost_php?: number
  final_cost_php?: number | null
  service_fee_php?: number
}

export interface PaymentDetailView {
  payment_id: string
  ticket_id: string
  received_by: string | null
  payment_method: PaymentMethod | null
  amount_php: number
  installment_no: number | null
  payment_date: string
  reference_no: string | null
  payment_status: PaymentStatus
  remarks: string | null
  created_at: string
  customer_id: string
  repair_status: RepairStatus
  estimated_cost_php: number
  final_cost_php: number | null
  customer_first_name: string
  customer_last_name: string
  customer_branch: string | null
  received_by_first_name: string | null
  received_by_last_name: string | null
  appliance_name?: string | null
  appliance_brand: string
  appliance_category: string
  appliance_model_number: string
  paymongo_checkout_id?: string | null
  paymongo_payment_id?: string | null
  ticket_source?: TicketSource
  repair_priority?: RepairPriority
  service_type?: ServiceType
  payment_type?: PaymentType
  service_fee_php?: number
  refund_amount_php?: number
  refund_reason?: string | null
  refund_reference_no?: string | null
  refunded_at?: string | null
  refunded_by?: string | null
}
