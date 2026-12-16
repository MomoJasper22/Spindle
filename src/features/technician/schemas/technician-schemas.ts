import { z } from 'zod'
import {
  PAYMENT_METHODS,
  TIME_SLOTS,
} from '@/lib/constants'

export const technicianRepairUpdateSchema = z.object({
  ticket_id: z.string().trim().min(1),
  status: z.enum(['assigned', 'in_progress', 'awaiting_payment', 'completed']),
  diagnostic_notes: z.string().trim().max(2000).optional().or(z.literal('')),
  estimated_cost_php: z
    .number({ message: 'Enter a valid estimated cost in PHP.' })
    .min(0, 'Estimated cost cannot be negative.')
    .max(1000000)
    .optional(),
  final_cost_php: z
    .number({ message: 'Enter a valid final cost in PHP.' })
    .min(0, 'Final cost cannot be negative.')
    .max(1000000)
    .nullable(),
})

export type TechnicianRepairUpdateInput = z.infer<typeof technicianRepairUpdateSchema>

export const technicianPaymentSchema = z
  .object({
    ticket_id: z.string().trim().min(1, 'Select a ticket.'),
    payment_method: z.enum(PAYMENT_METHODS, { message: 'Select a payment method.' }),
    amount_php: z
      .number({ message: 'Enter a valid PHP amount.' })
      .positive('Amount must be greater than PHP 0.00.')
      .max(1000000),
    reference_no: z.string().trim().max(100).optional().or(z.literal('')),
    remarks: z.string().trim().max(500).optional().or(z.literal('')),
  })
  .superRefine((data, ctx) => {
    if (data.payment_method !== 'Cash' && !data.reference_no?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reference_no'],
        message: 'Reference number is required for non-cash field payments.',
      })
    }
  })

export type TechnicianPaymentInput = z.infer<typeof technicianPaymentSchema>

export const technicianPayMongoCheckoutSchema = z.object({
  ticket_id: z.string().trim().min(1, 'Select a ticket.'),
  amount_php: z
    .number({ message: 'Enter a valid PHP amount.' })
    .positive('Amount must be greater than PHP 0.00.')
    .max(1000000),
  remarks: z.string().trim().max(500).optional().or(z.literal('')),
})

export type TechnicianPayMongoCheckoutInput = z.infer<typeof technicianPayMongoCheckoutSchema>

export const technicianAppointmentActionSchema = z.object({
  ticket_id: z.string().trim().min(1),
  scheduled_date: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Select a valid scheduled date.'),
  time_slot: z.enum(TIME_SLOTS),
  remarks: z.string().trim().max(500).optional().or(z.literal('')),
})

export type TechnicianAppointmentActionInput = z.infer<typeof technicianAppointmentActionSchema>

export const technicianNicknameSchema = z.object({
  nickname: z
    .string()
    .trim()
    .max(60, 'Nickname cannot exceed 60 characters.')
    .optional()
    .or(z.literal('')),
})

export type TechnicianNicknameInput = z.infer<typeof technicianNicknameSchema>

export const technicianVerifyApplianceSchema = z.object({
  ticket_id: z.string().trim().min(1),
  appliance_id: z.string().trim().min(1),
  model_number: z.string().trim().min(2, 'Enter the verified model number.').max(100),
  serial_number: z.string().trim().min(3, 'Enter the verified serial number.').max(100),
  purchase_date: z.string().trim().optional().or(z.literal('')),
})

export type TechnicianVerifyApplianceInput = z.infer<typeof technicianVerifyApplianceSchema>
