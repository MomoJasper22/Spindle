'use server'

import { updateTag } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getRoleHomePath, requireAuthenticatedUser } from '@/lib/auth/session'
import { normalizePHPhone } from '@/lib/formatters'
import { formatAppError, logServerError } from '@/lib/errors'
import { notifyAdminsServer } from '@/lib/notifications'
import { getOnboardingSchema, type OnboardingInput } from '../schemas/onboarding-schemas'

export type OnboardingActionResult =
  | { success: true }
  | { success: false; error: string }

export async function completeOnboardingAction(
  input: OnboardingInput
): Promise<OnboardingActionResult> {
  const profile = await requireAuthenticatedUser({ allowUnonboarded: true })
  const parsed = getOnboardingSchema(profile.role).safeParse(input)

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? 'Please check your onboarding details.',
    }
  }

  const supabase = await createClient()
  const normalizedPhone = normalizePHPhone(parsed.data.phone)

  const { error: updateUserError } = await supabase
    .from('users')
    .update({
      phone: normalizedPhone,
      branch_location: parsed.data.branch_location.trim(),
      address_street: parsed.data.address_street.trim(),
      address_barangay: parsed.data.address_barangay.trim(),
      address_city: parsed.data.address_city.trim(),
      address_province: parsed.data.address_province.trim(),
      address_zip_code: parsed.data.address_zip_code.trim(),
      ...(profile.role === 'technician'
        ? {
            nickname: parsed.data.nickname?.trim() || null,
            certification_no: parsed.data.certification_no?.trim() || null,
            proposed_specializations: parsed.data.proposed_specializations ?? [],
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
