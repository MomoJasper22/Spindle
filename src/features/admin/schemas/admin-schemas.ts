import { z } from 'zod'
import {
  ADMIN_FEATURE_KEYS,
  APPLIANCE_CATEGORIES,
  PAYMENT_METHODS,
  REPAIR_PRIORITIES,
  REPAIR_STATUSES,
  SERVICE_BRANCHES,
  TICKET_SOURCES,
  TIME_SLOTS,
} from '@/lib/constants'
import { validatePHPhone } from '@/lib/formatters'

const adminFeatureEnum = z.enum(ADMIN_FEATURE_KEYS)

export const adminCreateUserSchema = z.object({
  first_name: z.string().trim().min(2, 'First name is required.').max(100),
  middle_name: z.string().trim().max(100).optional().or(z.literal('')),
  last_name: z.string().trim().min(2, 'Last name is required.').max(100),
  email: z.string().trim().email('Valid email is required.').max(255),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters.')
    .regex(/[A-Za-z]/, 'Must contain a letter.')
    .regex(/[0-9]/, 'Must contain a number.'),
  role: z.enum(['customer', 'technician', 'admin']),
  phone: z
    .string()
    .trim()
    .refine(validatePHPhone, 'Enter a valid Philippine phone (+63 9XX XXX XXXX or 09XX XXX XXXX).'),
  branch_location: z.enum(SERVICE_BRANCHES),
  address_street: z.string().trim().min(3, 'Street address is required.').max(150),
  address_barangay: z.string().trim().min(2, 'Barangay is required.').max(100),
  address_city: z.string().trim().min(2, 'City is required.').max(100),
  address_province: z.string().trim().min(2, 'Province is required.').max(100),
  address_zip_code: z.string().trim().regex(/^\d{4}$/, 'Enter a 4-digit PH postal code.'),
  specializations: z.array(z.string()).optional(),
  certification_no: z.string().trim().max(100).optional().or(z.literal('')),
  admin_permissions: z.array(adminFeatureEnum).nullable().optional(),
})

export type AdminCreateUserInput = z.infer<typeof adminCreateUserSchema>

export const adminUpdateUserSchema = z
  .object({
    user_id: z.string().trim().min(1),
    first_name: z.string().trim().min(2).max(100),
    middle_name: z.string().trim().max(100).optional().or(z.literal('')),
    last_name: z.string().trim().min(2).max(100),
    role: z.enum(['customer', 'technician', 'admin']),
    phone: z
      .string()
      .trim()
      .refine(validatePHPhone, 'Enter a valid Philippine phone number.'),
    branch_location: z.enum(SERVICE_BRANCHES),
    address_street: z.string().trim().min(3).max(150),
    address_barangay: z.string().trim().min(2).max(100),
    address_city: z.string().trim().min(2).max(100),
    address_province: z.string().trim().min(2).max(100),
    address_zip_code: z.string().trim().regex(/^\d{4}$/),
    is_active: z.boolean(),
    admin_permissions: z.array(adminFeatureEnum).nullable().optional(),
    new_password: z.string().optional().or(z.literal('')),
    confirm_new_password: z.string().optional().or(z.literal('')),
  })
  .superRefine((data, ctx) => {
    const pw = (data.new_password ?? '').trim()
    const confirm = (data.confirm_new_password ?? '').trim()
    if (!pw && !confirm) return

    if (pw.length < 8) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['new_password'],
        message: 'New password must be at least 8 characters.',
      })
    } else if (!/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['new_password'],
        message: 'New password must contain at least one letter and one number.',
      })
    }
    if (pw !== confirm) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['confirm_new_password'],
        message: 'Passwords do not match.',
      })
    }
  })

export type AdminUpdateUserInput = z.infer<typeof adminUpdateUserSchema>

export const adminTechProfileSchema = z.object({
  technician_id: z.string().trim().min(1),
  branch_location: z.enum(SERVICE_BRANCHES),
  specializations: z.array(z.string()).min(1, 'Select at least one specialization.'),
  certification_no: z.string().trim().min(2, 'Certification number required.').max(100),
})

export type AdminTechProfileInput = z.infer<typeof adminTechProfileSchema>

export const adminAssignTechSchema = z.object({
  ticket_id: z.string().trim().min(1, 'Select a repair ticket.'),
  technician_id: z.string().trim().min(1, 'Select a technician.'),
  scheduled_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Select a scheduled date.'),
  time_slot: z.enum(TIME_SLOTS, { message: 'Select a time slot.' }),
})

export type AdminAssignTechInput = z.infer<typeof adminAssignTechSchema>

export const adminUpdateAppointmentSchema = z.object({
  ticket_id: z.string().trim().min(1, 'Ticket ID is required.'),
  scheduled_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Select a valid date.'),
  time_slot: z.enum(TIME_SLOTS),
  branch_name: z.enum(SERVICE_BRANCHES).optional(),
  remarks: z.string().trim().max(500).optional().or(z.literal('')),
})

export type AdminUpdateAppointmentInput = z.infer<typeof adminUpdateAppointmentSchema>

export const adminApplianceSchema = z.object({
  customer_id: z.string().trim().min(1, 'Select a customer.'),
  appliance_name: z.string().trim().max(120).optional().or(z.literal('')),
  brand: z.string().trim().min(2).max(50),
  category: z.enum(APPLIANCE_CATEGORIES),
  model_number: z.string().trim().min(2).max(100),
  serial_number: z.string().trim().min(3).max(100),
  purchase_date: z.string().trim().optional().or(z.literal('')),
  registration_status: z.enum(['pending_verification', 'verified', 'cancelled']),
  notes: z.string().trim().max(500).optional().or(z.literal('')),
})

export type AdminApplianceInput = z.infer<typeof adminApplianceSchema>

export const adminCreateRepairSchema = z
  .object({
    customer_id: z.string().trim().min(1, 'Select a customer.'),
    appliance_id: z.string().trim().min(1, 'Select an appliance.'),
    service_type: z.enum(['diagnostic', 'repair', 'maintenance_cleaning', 'installation']),
    ticket_source: z.enum(TICKET_SOURCES),
    priority: z.enum(REPAIR_PRIORITIES),
    issue_description: z
      .string()
      .trim()
      .min(10, 'Describe the issue in at least 10 characters.')
      .max(1000),
    scheduled_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Select a valid scheduled date.'),
    time_slot: z.enum(TIME_SLOTS),
    branch_name: z.enum(SERVICE_BRANCHES).optional(),
    remarks: z.string().trim().max(500).optional().or(z.literal('')),
    technician_id: z.string().trim().optional().or(z.literal('')),
    estimated_cost_php: z.number().min(0, 'Estimated cost cannot be negative.').max(1000000),
    final_cost_php: z.number().min(0).max(1000000).nullable().optional(),
    initial_payment_mode: z.enum(['none', 'down_payment', 'full_payment', 'custom']),
    initial_payment_amount: z.number().min(0).max(1000000).nullable().optional(),
    initial_payment_method: z.enum(PAYMENT_METHODS).optional(),
    initial_payment_reference_no: z.string().trim().max(100).optional().or(z.literal('')),
    initial_payment_remarks: z.string().trim().max(500).optional().or(z.literal('')),
    verify_initial_payment: z.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.initial_payment_mode !== 'none') {
      const amount = Number(data.initial_payment_amount ?? 0)
      if (!Number.isFinite(amount) || amount <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['initial_payment_amount'],
          message: 'Enter a positive initial payment amount.',
        })
      }
      const cap =
        data.final_cost_php !== null && data.final_cost_php !== undefined
          ? data.final_cost_php
          : data.estimated_cost_php
      if (cap > 0 && amount > cap) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['initial_payment_amount'],
          message: 'Initial payment cannot exceed the ticket price.',
        })
      }
      if (!data.initial_payment_method) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['initial_payment_method'],
          message: 'Select a payment method.',
        })
      } else if (data.initial_payment_method !== 'Cash' && !data.initial_payment_reference_no?.trim()) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['initial_payment_reference_no'],
          message: 'Reference number is required for non-cash payments.',
        })
      }
    }
  })

export type AdminCreateRepairInput = z.infer<typeof adminCreateRepairSchema>

export const adminUpdateRepairSchema = z.object({
  ticket_id: z.string().trim().min(1),
  status: z.enum(REPAIR_STATUSES),
  priority: z.enum(REPAIR_PRIORITIES),
  ticket_source: z.enum(TICKET_SOURCES).optional(),
  diagnostic_notes: z.string().trim().max(2000).optional().or(z.literal('')),
  estimated_cost_php: z.number().min(0).max(1000000),
  final_cost_php: z.number().min(0).max(1000000).nullable(),
})

export type AdminUpdateRepairInput = z.infer<typeof adminUpdateRepairSchema>

export const adminSaveTicketWorkspaceSchema = z.object({
  ticket_id: z.string().trim().min(1, 'Ticket ID is required.'),
  technician_id: z.string().trim().optional().or(z.literal('')),
  scheduled_date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Select a valid date.'),
  time_slot: z.enum(TIME_SLOTS),
  branch_name: z.enum(SERVICE_BRANCHES).optional(),
  remarks: z.string().trim().max(500).optional().or(z.literal('')),
  status: z.enum(REPAIR_STATUSES),
  priority: z.enum(REPAIR_PRIORITIES),
  ticket_source: z.enum(TICKET_SOURCES).optional(),
  diagnostic_notes: z.string().trim().max(2000).optional().or(z.literal('')),
  estimated_cost_php: z.number().min(0).max(1000000),
  final_cost_php: z.number().min(0).max(1000000).nullable(),
})

export type AdminSaveTicketWorkspaceInput = z.infer<typeof adminSaveTicketWorkspaceSchema>

export const adminRecordPaymentSchema = z
  .object({
    ticket_id: z.string().trim().min(1, 'Select a ticket.'),
    payment_method: z.enum(PAYMENT_METHODS),
    amount_php: z.number().positive('Amount must be greater than PHP 0.00.').max(1000000),
    reference_no: z.string().trim().max(100).optional().or(z.literal('')),
    remarks: z.string().trim().max(500).optional().or(z.literal('')),
    verify_immediately: z.boolean(),
  })
  .superRefine((data, ctx) => {
    if (data.payment_method !== 'Cash' && !data.reference_no?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reference_no'],
        message: 'Reference number is required for non-cash payments.',
      })
    }
  })

export type AdminRecordPaymentInput = z.infer<typeof adminRecordPaymentSchema>

export const adminProfileSchema = z.object({
  first_name: z.string().trim().min(2).max(100),
  middle_name: z.string().trim().max(100).optional().or(z.literal('')),
  last_name: z.string().trim().min(2).max(100),
  phone: z
    .string()
    .trim()
    .refine(validatePHPhone, 'Enter a valid Philippine phone number.'),
  branch_location: z.enum(SERVICE_BRANCHES),
  address_street: z.string().trim().min(3).max(150),
  address_barangay: z.string().trim().min(2).max(100),
  address_city: z.string().trim().min(2).max(100),
  address_province: z.string().trim().min(2).max(100),
  address_zip_code: z.string().trim().regex(/^\d{4}$/),
})

export type AdminProfileInput = z.infer<typeof adminProfileSchema>

export const adminProcessRefundSchema = z
  .object({
    payment_id: z.string().trim().min(1),
    use_paymongo: z.boolean().default(false),
    refund_reference_no: z.string().trim().max(100).optional().or(z.literal('')),
    remarks: z.string().trim().max(500).optional().or(z.literal('')),
  })
  .superRefine((data, ctx) => {
    if (!data.use_paymongo && !data.refund_reference_no?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['refund_reference_no'],
        message: 'Enter a refund reference number for manual refunds.',
      })
    }
  })

export type AdminProcessRefundInput = z.infer<typeof adminProcessRefundSchema>

export const adminUpdatePaymentDetailsSchema = z
  .object({
    payment_id: z.string().trim().min(1, 'Payment ID is required.'),
    payment_method: z.enum(PAYMENT_METHODS),
    reference_no: z.string().trim().max(100).optional().or(z.literal('')),
  })
  .superRefine((data, ctx) => {
    if (data.payment_method !== 'Cash' && !data.reference_no?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reference_no'],
        message: 'Reference number is required for non-cash payments.',
      })
    }
  })

export type AdminUpdatePaymentDetailsInput = z.infer<typeof adminUpdatePaymentDetailsSchema>
