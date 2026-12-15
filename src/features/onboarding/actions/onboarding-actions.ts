'use server'

import { updateTag } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getRoleHomePath, requireAuthenticatedUser } from '@/lib/auth/session'
import { getBranchIdByName } from '@/lib/constants'
import { normalizePHPhone } from '@/lib/formatters'
import { formatAppError, logServerError } from '@/lib/errors'
import { notifyAdminsServer } from '@/lib/notifications'
import { getOnboardingSchema, type OnboardingInput } from '../schemas/onboarding-schemas'

export type OnboardingActionResult =
  | { success: true; message?: string }
  | { success: false; error: string }

export async function sendOnboardingEmailOtpAction(): Promise<OnboardingActionResult> {
  const profile = await requireAuthenticatedUser({ allowUnonboarded: true })
  if (profile.role === 'admin') {
    return { success: true, message: 'Admin accounts do not require email verification.' }
  }

  const supabase = await createClient()
  const { error } = await supabase.auth.signInWithOtp({
    email: profile.email,
    options: { shouldCreateUser: false },
  })

  if (error) {
    const msg = error.message?.toLowerCase() ?? ''
    if (msg.includes('rate') || msg.includes('seconds') || msg.includes('limit')) {
      return {
        success: false,
        error: 'Please wait a moment before requesting another verification code.',
      }
    }
    await logServerError({
      source: 'sendOnboardingEmailOtpAction',
      error,
      userId: profile.user_id,
    })
    return {
      success: false,
      error: error.message || 'Unable to send verification code right now.',
    }
  }

  return {
    success: true,
    message: `We sent an 8-digit verification code to ${profile.email}.`,
  }
}

export async function verifyOnboardingEmailOtpAction(
  code: string
): Promise<OnboardingActionResult> {
  const profile = await requireAuthenticatedUser({ allowUnonboarded: true })
  if (profile.role === 'admin') {
    return { success: true, message: 'Verified.' }
  }

  const cleanCode = code.trim()
  if (!/^\d{8}$/.test(cleanCode)) {
    return {
      success: false,
      error: 'Enter the 8-digit verification code sent to your email.',
    }
  }

  const supabase = await createClient()
  const { data, error } = await supabase.auth.verifyOtp({
    email: profile.email,
    token: cleanCode,
    type: 'email',
  })

  if (error || !data.user) {
    return {
      success: false,
      error: 'Invalid or expired 8-digit code. Please check your inbox or resend a new code.',
    }
  }

  const admin = createAdminClient()
  const existingMeta =
    (data.user.user_metadata as Record<string, unknown> | undefined) ?? {}
  const { error: metaError } = await admin.auth.admin.updateUserById(data.user.id, {
    user_metadata: {
      ...existingMeta,
      spindle_email_verified: true,
    },
  })

  if (metaError) {
    await logServerError({
      source: 'verifyOnboardingEmailOtpAction.metadata',
      error: metaError,
      userId: profile.user_id,
    })
    return {
      success: false,
      error: 'Code verified, but we could not save your verification status. Please try again.',
    }
  }

  return {
    success: true,
    message: 'Email verified! Complete the remaining details below.',
  }
}

export async function completeOnboardingAction(
  input: OnboardingInput
): Promise<OnboardingActionResult> {
  const profile = await requireAuthenticatedUser({ allowUnonboarded: true })
  const supabase = await createClient()

  if (profile.role !== 'admin') {
    const {
      data: { user: authUser },
    } = await supabase.auth.getUser()
    const isVerified = Boolean(authUser?.user_metadata?.spindle_email_verified)
    if (!isVerified) {
      return {
        success: false,
        error: 'Please verify your email address with the 8-digit code in Step 1 before finishing setup.',
      }
    }
  }

  const parsed = getOnboardingSchema(profile.role).safeParse(input)

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? 'Please check your onboarding details.',
    }
  }

  const normalizedPhone = normalizePHPhone(parsed.data.phone)

  // Save proposed technician specializations while is_onboarded is still FALSE
  if (profile.role === 'technician') {
    const { error: specErr } = await supabase.rpc('rpc_set_technician_specializations', {
      p_technician_id: profile.user_id,
      p_assigned: null,
      p_proposed: parsed.data.proposed_specializations ?? [],
    })
    if (specErr) {
      await logServerError({
        source: 'completeOnboardingAction.techSpecs',
        error: specErr,
        userId: profile.user_id,
      })
      return {
        success: false,
        error: formatAppError(specErr, 'Failed to save proposed specializations.'),
      }
    }
  }

  const { error: updateUserError } = await supabase
    .from('users')
    .update({
      phone: normalizedPhone,
      branch_id: getBranchIdByName(parsed.data.branch_location),
      address_street: parsed.data.address_street.trim(),
      address_barangay: parsed.data.address_barangay.trim(),
      address_city: parsed.data.address_city.trim(),
      address_province: parsed.data.address_province.trim(),
      address_zip_code: parsed.data.address_zip_code.trim(),
      ...(profile.role === 'technician'
        ? {
            nickname: parsed.data.nickname?.trim() || null,
            certification_no: parsed.data.certification_no?.trim() || null,
          }
        : {}),
      is_onboarded: true,
    })
    .eq('user_id', profile.user_id)

  if (updateUserError) {
    await logServerError({
      source: 'completeOnboardingAction.user',
      error: updateUserError,
      userId: profile.user_id,
    })
    return {
      success: false,
      error: formatAppError(updateUserError, 'Failed to save onboarding details.'),
    }
  }

  if (profile.role === 'technician') {
    await notifyAdminsServer({
      actorId: profile.user_id,
      requiredFeature: 'technicians',
      type: 'technician_onboarded',
      severity: 'info',
      title: 'Technician Ready for Specialization Review',
      message: `${profile.first_name} ${profile.last_name} completed onboarding (${parsed.data.branch_location}).`,
      entity_type: 'technician',
      entity_id: profile.user_id,
      action_url: '/admin/technicians',
    })
  }

  updateTag(profile.auth_user_id ? `user-profile:${profile.auth_user_id}` : 'user-profile')
  updateTag('admin-users')
  updateTag('admin-tech-profiles')
  redirect(getRoleHomePath(profile.role, profile))
}
