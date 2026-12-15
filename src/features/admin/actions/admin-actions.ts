'use server'

import { revalidatePath, updateTag } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import {
  hasAdminPermission,
  isFullAdmin,
  requireAdminFeature,
  requireRole,
} from '@/lib/auth/session'
import {
  USER_TYPE_IDS,
  getApplianceDisplayName,
  getBranchIdByName,
  getDefaultApplianceIcon,
  type AdminFeatureKey,
  type RegistrationStatus,
} from '@/lib/constants'
import { normalizePHPhone } from '@/lib/formatters'
import { formatAppError, logServerError } from '@/lib/errors'
import { dispatchNotifications, revalidateNotificationTags } from '@/lib/notifications'
import { createPayMongoRefund } from '@/lib/paymongo'
import {
  adminApplianceSchema,
  adminAssignTechSchema,
  adminCreateRepairSchema,
  adminCreateUserSchema,
  adminProcessRefundSchema,
  adminProfileSchema,
  adminRecordPaymentSchema,
  adminTechProfileSchema,
  adminUpdateAppointmentSchema,
  adminUpdateRepairSchema,
  adminUpdateUserSchema,
  type AdminApplianceInput,
  type AdminAssignTechInput,
  type AdminCreateRepairInput,
  type AdminCreateUserInput,
  type AdminProcessRefundInput,
  type AdminProfileInput,
  type AdminRecordPaymentInput,
  type AdminTechProfileInput,
  type AdminUpdateAppointmentInput,
  type AdminUpdateRepairInput,
  type AdminUpdateUserInput,
} from '../schemas/admin-schemas'

export type AdminActionResult =
  | { success: true; message: string }
  | { success: false; error: string }

function revalidateTags(tags: Iterable<string>, options?: { revalidateAdminLayout?: boolean }) {
  for (const tag of new Set(tags)) {
    updateTag(tag)
  }
  if (options?.revalidateAdminLayout) {
    revalidatePath('/admin', 'layout')
  }
}

function revalidateApplianceTags(customerId?: string | null) {
  revalidateTags([
    'admin-appliances',
    customerId ? `customer-appliances:${customerId}` : 'customer-appliances',
  ])
  if (customerId) {
    revalidateNotificationTags([customerId])
  }
}

function revalidateTicketCrossPortalTags(options: {
  customerId?: string | null
  technicianIds?: Array<string | null | undefined>
  includePayments?: boolean
}) {
  const tags = new Set<string>(['admin-repairs', 'admin-appointments'])
  tags.add(options.customerId ? `customer-repairs:${options.customerId}` : 'customer-repairs')
  tags.add(
    options.customerId ? `customer-appointments:${options.customerId}` : 'customer-appointments'
  )

  const techIds = options.technicianIds?.filter((id): id is string => Boolean(id)) ?? []
  for (const techId of techIds) {
    tags.add(`technician-repairs:${techId}`)
    tags.add(`technician-appointments:${techId}`)
  }

  if (options.includePayments) {
    tags.add('admin-payments')
    tags.add('admin-revenue')
    tags.add(options.customerId ? `customer-payments:${options.customerId}` : 'customer-payments')
    for (const techId of techIds) {
      tags.add(`technician-payments:${techId}`)
    }
  }

  revalidateTags(tags)
  revalidateNotificationTags([options.customerId, ...techIds])
}

function validateAdminPermissionsInput(
  actingAdmin: { role: 'customer' | 'technician' | 'admin'; admin_permissions: AdminFeatureKey[] | null },
  targetRole: string,
  requestedPermissions: AdminFeatureKey[] | null | undefined
): { ok: true; value: AdminFeatureKey[] | null } | { ok: false; error: string } {
  if (targetRole !== 'admin') {
    return { ok: true, value: null }
  }

  if (requestedPermissions === null || requestedPermissions === undefined) {
    if (!isFullAdmin(actingAdmin)) {
      return {
        ok: false,
        error: 'Only full-access administrators can grant unrestricted admin access.',
      }
    }
    return { ok: true, value: null }
  }

  if (requestedPermissions.length === 0) {
    return {
      ok: false,
      error: 'Select at least one admin feature when assigning limited admin access.',
    }
  }

  const deduped = Array.from(new Set(requestedPermissions))
  if (!isFullAdmin(actingAdmin)) {
    const disallowed = deduped.filter((perm) => !hasAdminPermission(actingAdmin, perm))
    if (disallowed.length > 0) {
      return {
        ok: false,
        error: 'You cannot grant admin features that your own account does not have access to.',
      }
    }
  }

  return { ok: true, value: deduped }
}

export async function adminCreateUserAction(
  input: AdminCreateUserInput
): Promise<AdminActionResult> {
  const adminProfile = await requireAdminFeature('users')
  const parsed = adminCreateUserSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid user details.' }
  }

  if (!isFullAdmin(adminProfile) && parsed.data.role === 'admin') {
    return {
      success: false,
      error: 'Limited administrators cannot create administrator accounts.',
    }
  }

  const permCheck = validateAdminPermissionsInput(
    adminProfile,
    parsed.data.role,
    parsed.data.admin_permissions
  )
  if (!permCheck.ok) {
    return { success: false, error: permCheck.error }
  }

  const admin = createAdminClient()
  const email = parsed.data.email.trim().toLowerCase()

  const { data: existing } = await admin
    .from('users')
    .select('user_id')
    .eq('email', email)
    .maybeSingle()

  if (existing) {
    return { success: false, error: 'A user with this email already exists.' }
  }

  const { data: authData, error: authErr } = await admin.auth.admin.createUser({
    email,
    password: parsed.data.password,
    email_confirm: true,
    user_metadata: {
      first_name: parsed.data.first_name,
      last_name: parsed.data.last_name,
    },
  })

  if (authErr || !authData.user) {
    return { success: false, error: authErr?.message ?? 'Failed to create auth account.' }
  }

  const { data: hashedPassword, error: hashErr } = await admin.rpc('hash_password_bcrypt', {
    raw_password: parsed.data.password,
  })

  if (hashErr || typeof hashedPassword !== 'string') {
    await admin.auth.admin.deleteUser(authData.user.id)
    return { success: false, error: 'Failed to hash account password.' }
  }

  // Newly created technicians complete onboarding (credentials, nickname, profile photo) on first login.
  const initialOnboarded = parsed.data.role !== 'technician'

  const { data: insertedUser, error: insertErr } = await admin
    .from('users')
    .insert({
      auth_user_id: authData.user.id,
      first_name: parsed.data.first_name.trim(),
      middle_name: parsed.data.middle_name?.trim() || null,
      last_name: parsed.data.last_name.trim(),
      email,
      password: hashedPassword,
      phone: normalizePHPhone(parsed.data.phone),
      user_type_id: USER_TYPE_IDS[parsed.data.role],
      branch_id: getBranchIdByName(parsed.data.branch_location),
      certification_no:
        parsed.data.role === 'technician' ? parsed.data.certification_no?.trim() || null : null,
      address_street: parsed.data.address_street.trim(),
      address_barangay: parsed.data.address_barangay.trim(),
      address_city: parsed.data.address_city.trim(),
      address_province: parsed.data.address_province.trim(),
      address_zip_code: parsed.data.address_zip_code.trim(),
      is_onboarded: initialOnboarded,
      is_active: true,
    })
    .select('user_id')
    .single()

  if (insertErr || !insertedUser) {
    await admin.auth.admin.deleteUser(authData.user.id)
    await logServerError({
      source: 'adminCreateUserAction',
      error: insertErr ?? new Error('Failed to save user'),
      userId: adminProfile.user_id,
    })
    return {
      success: false,
      error: formatAppError(insertErr, 'Failed to save user record.'),
    }
  }

  if (parsed.data.role === 'admin' && permCheck.value && permCheck.value.length > 0) {
    const { error: permInsertErr } = await admin.from('admin_permissions').insert(
      permCheck.value.map((permission) => ({
        admin_id: insertedUser.user_id,
        permission,
      }))
    )
    if (permInsertErr) {
      await logServerError({
        source: 'adminCreateUserAction.adminPermissions',
        error: permInsertErr,
        userId: adminProfile.user_id,
        context: { targetUserId: insertedUser.user_id },
      })
    }
  }

  if (
    parsed.data.role === 'technician' &&
    parsed.data.specializations &&
    parsed.data.specializations.length > 0
  ) {
    const { error: specInsertErr } = await admin.from('technician_specializations').insert(
      parsed.data.specializations.map((category) => ({
        technician_id: insertedUser.user_id,
        category,
        status: 'assigned',
      }))
    )
    if (specInsertErr) {
      await logServerError({
        source: 'adminCreateUserAction.techSpecs',
        error: specInsertErr,
        userId: adminProfile.user_id,
        context: { targetUserId: insertedUser.user_id },
      })
    }
  }

  revalidateTags([
    'admin-users',
    ...(parsed.data.role === 'technician' ? ['admin-tech-profiles'] : []),
  ])
  return {
    success: true,
    message: `Created ${parsed.data.role} user ${insertedUser.user_id}.`,
  }
}

export async function adminUpdateUserAction(
  input: AdminUpdateUserInput
): Promise<AdminActionResult> {
  const adminProfile = await requireAdminFeature('users')
  const parsed = adminUpdateUserSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid user fields.' }
  }

  const isSelf = parsed.data.user_id === adminProfile.user_id

  if (isSelf && !parsed.data.is_active) {
    return { success: false, error: 'You cannot deactivate your own active administrator session.' }
  }

  if (isSelf && parsed.data.role !== 'admin') {
    return { success: false, error: 'You cannot change your own administrator role.' }
  }

  const admin = createAdminClient()
  const { data: targetUser } = await admin
    .from('users')
    .select('user_id, auth_user_id, user_type_id, is_system_admin, is_active, admin_permissions(permission)')
    .eq('user_id', parsed.data.user_id)
    .maybeSingle()

  if (!targetUser) {
    return { success: false, error: 'User not found.' }
  }

  const targetPermList = Array.isArray(targetUser.admin_permissions)
    ? (targetUser.admin_permissions as Array<{ permission?: string }>)
        .map((p) => p.permission)
        .filter((p): p is AdminFeatureKey => Boolean(p))
    : []
  const targetAdminPerms = targetPermList.length > 0 ? targetPermList : null

  const nextPassword = parsed.data.new_password?.trim() || ''
  if (nextPassword) {
    if (!isFullAdmin(adminProfile)) {
      return {
        success: false,
        error: 'Only full-access System Administrators can reset user passwords here.',
      }
    }
    if (targetUser.is_system_admin && !isSelf && !adminProfile.is_system_admin) {
      return {
        success: false,
        error: 'You cannot reset the primary System Admin password.',
      }
    }
  }

  const targetIsFullAdmin =
    targetUser.user_type_id === USER_TYPE_IDS.admin && targetAdminPerms === null

  if (targetUser.is_system_admin && !isSelf) {
    if (
      parsed.data.role !== 'admin' ||
      !parsed.data.is_active ||
      (parsed.data.admin_permissions !== null && parsed.data.admin_permissions !== undefined)
    ) {
      return {
        success: false,
        error: 'The primary System Admin cannot be deactivated or have privileges restricted.',
      }
    }
  }

  const normalizedRequestedPerms =
    parsed.data.admin_permissions && parsed.data.admin_permissions.length > 0
      ? [...new Set(parsed.data.admin_permissions)].sort()
      : null
  const normalizedExistingPerms = targetAdminPerms ? [...targetAdminPerms].sort() : null

  if (!isFullAdmin(adminProfile)) {
    if (isSelf) {
      return {
        success: false,
        error: 'Limited administrators may only update their profile photo and password.',
      }
    }
    if (targetUser.is_system_admin || targetIsFullAdmin) {
      return {
        success: false,
        error: 'Limited administrators cannot modify the System Admin or full-access administrators.',
      }
    }
    if (
      USER_TYPE_IDS[parsed.data.role] !== targetUser.user_type_id ||
      parsed.data.is_active !== targetUser.is_active ||
      JSON.stringify(normalizedRequestedPerms) !== JSON.stringify(normalizedExistingPerms)
    ) {
      return {
        success: false,
        error: 'Limited administrators cannot modify account role, activation status, or admin permissions.',
      }
    }
  }

  const permCheck = isSelf
    ? { ok: true as const, value: adminProfile.admin_permissions }
    : validateAdminPermissionsInput(
        adminProfile,
        parsed.data.role,
        parsed.data.admin_permissions
      )

  if (!permCheck.ok) {
    return { success: false, error: permCheck.error }
  }

  const supabase = await createClient()
  const { data: updatedUser, error } = await supabase
    .from('users')
    .update({
      first_name: parsed.data.first_name.trim(),
      middle_name: parsed.data.middle_name?.trim() || null,
      last_name: parsed.data.last_name.trim(),
      user_type_id: USER_TYPE_IDS[parsed.data.role],
      phone: normalizePHPhone(parsed.data.phone),
      branch_id: getBranchIdByName(parsed.data.branch_location),
      address_street: parsed.data.address_street.trim(),
      address_barangay: parsed.data.address_barangay.trim(),
      address_city: parsed.data.address_city.trim(),
      address_province: parsed.data.address_province.trim(),
      address_zip_code: parsed.data.address_zip_code.trim(),
      is_active: parsed.data.is_active,
    })
    .eq('user_id', parsed.data.user_id)
    .select('auth_user_id')
    .maybeSingle()

  if (error) {
    await logServerError({
      source: 'adminUpdateUserAction',
      error,
      userId: adminProfile.user_id,
      context: { targetUserId: parsed.data.user_id },
    })
    return { success: false, error: formatAppError(error) }
  }

  if (isFullAdmin(adminProfile) && !isSelf) {
    const { error: permRpcErr } = await supabase.rpc('rpc_set_admin_permissions', {
      p_admin_id: parsed.data.user_id,
      p_permissions: parsed.data.role === 'admin' ? permCheck.value : null,
    })
    if (permRpcErr) {
      await logServerError({
        source: 'adminUpdateUserAction.permissions',
        error: permRpcErr,
        userId: adminProfile.user_id,
        context: { targetUserId: parsed.data.user_id },
      })
      return { success: false, error: formatAppError(permRpcErr) }
    }
  }

  if (nextPassword) {
    const authUid = targetUser.auth_user_id ?? updatedUser?.auth_user_id
    if (authUid) {
      const { error: authPwErr } = await admin.auth.admin.updateUserById(authUid, {
        password: nextPassword,
      })
      if (authPwErr) {
        await logServerError({
          source: 'adminUpdateUserAction.authPassword',
          error: authPwErr,
          userId: adminProfile.user_id,
          context: { targetUserId: parsed.data.user_id },
        })
        return {
          success: false,
          error: authPwErr.message || 'User details saved, but password reset failed.',
        }
      }
    }

    const { data: hashedPassword, error: hashError } = await admin.rpc('hash_password_bcrypt', {
      raw_password: nextPassword,
    })

    if (hashError || typeof hashedPassword !== 'string') {
      await logServerError({
        source: 'adminUpdateUserAction.hashPassword',
        error: hashError ?? new Error('Password hash failed'),
        userId: adminProfile.user_id,
        context: { targetUserId: parsed.data.user_id },
      })
    } else {
      const { error: syncPwErr } = await admin
        .from('users')
        .update({ password: hashedPassword })
        .eq('user_id', parsed.data.user_id)
      if (syncPwErr) {
        await logServerError({
          source: 'adminUpdateUserAction.syncPassword',
          error: syncPwErr,
          userId: adminProfile.user_id,
          context: { targetUserId: parsed.data.user_id },
        })
      }
    }
  }

  revalidateTags(
    [
      updatedUser?.auth_user_id ? `user-profile:${updatedUser.auth_user_id}` : 'user-profile',
      'admin-users',
      'admin-tech-profiles',
    ],
    { revalidateAdminLayout: isSelf }
  )
  return {
    success: true,
    message: nextPassword
      ? `Updated user ${parsed.data.user_id} and set a new password.`
      : `Updated user ${parsed.data.user_id}.`,
  }
}

export async function adminToggleUserActiveAction(
  userId: string,
  nextActive: boolean
): Promise<AdminActionResult> {
  const adminProfile = await requireRole('admin')
  if (
    !hasAdminPermission(adminProfile, 'users') &&
    !hasAdminPermission(adminProfile, 'technicians')
  ) {
    return { success: false, error: 'You do not have permission to change account activation.' }
  }

  if (userId === adminProfile.user_id && !nextActive) {
    return { success: false, error: 'Cannot deactivate your own administrator account.' }
  }

  const admin = createAdminClient()
  const { data: targetUser } = await admin
    .from('users')
    .select('user_id, user_type_id, is_system_admin')
    .eq('user_id', userId)
    .maybeSingle()

  if (!targetUser) {
    return { success: false, error: 'User not found.' }
  }

  if (targetUser.is_system_admin && !nextActive) {
    return { success: false, error: 'The primary System Admin account cannot be deactivated.' }
  }

  if (!isFullAdmin(adminProfile)) {
    if (
      targetUser.is_system_admin ||
      targetUser.user_type_id === USER_TYPE_IDS.admin ||
      !hasAdminPermission(adminProfile, 'technicians') ||
      targetUser.user_type_id !== USER_TYPE_IDS.technician
    ) {
      return {
        success: false,
        error: 'Limited administrators cannot deactivate System Admin, admin, or directory user accounts.',
      }
    }
  }

  const supabase = await createClient()
  const { data: updatedUser, error } = await supabase
    .from('users')
    .update({ is_active: nextActive })
    .eq('user_id', userId)
    .select('auth_user_id, user_type_id')
    .maybeSingle()

  if (error) {
    await logServerError({ source: 'adminToggleUserActiveAction', error, userId: adminProfile.user_id })
    return { success: false, error: formatAppError(error) }
  }

  revalidateTags([
    updatedUser?.auth_user_id ? `user-profile:${updatedUser.auth_user_id}` : 'user-profile',
    'admin-users',
    ...(updatedUser?.user_type_id === USER_TYPE_IDS.technician ? ['admin-tech-profiles'] : []),
  ])
  return {
    success: true,
    message: `User ${userId} ${nextActive ? 'activated' : 'deactivated'}.`,
  }
}

export async function adminDeleteUserAction(userId: string): Promise<AdminActionResult> {
  const adminProfile = await requireAdminFeature('users')
  if (!isFullAdmin(adminProfile)) {
    return {
      success: false,
      error: 'Limited administrators cannot delete user accounts.',
    }
  }

  if (userId === adminProfile.user_id) {
    return { success: false, error: 'You cannot delete your own active account.' }
  }

  const admin = createAdminClient()
  const { data: target } = await admin
    .from('users')
    .select('auth_user_id, first_name, last_name, is_system_admin')
    .eq('user_id', userId)
    .single()

  if (!target) return { success: false, error: 'User not found.' }
  if (target.is_system_admin) {
    return { success: false, error: 'The primary System Admin account cannot be deleted.' }
  }

  const { error: deleteErr } = await admin.from('users').delete().eq('user_id', userId)
  if (deleteErr) {
    return {
      success: false,
      error:
        'Cannot hard-delete a user with existing appliance, repair, or payment history. Deactivate the account instead.',
    }
  }

  if (target.auth_user_id) {
    await admin.auth.admin.deleteUser(target.auth_user_id)
  }

  revalidateTags([
    target.auth_user_id ? `user-profile:${target.auth_user_id}` : 'user-profile',
    'admin-users',
    'admin-tech-profiles',
  ])
  return { success: true, message: `User ${userId} removed.` }
}

export async function adminUpdateTechProfileAction(
  input: AdminTechProfileInput
): Promise<AdminActionResult> {
  const adminProfile = await requireAdminFeature('technicians')
  const parsed = adminTechProfileSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid technician fields.' }
  }

  const supabase = await createClient()

  const { data: updatedUser, error: userErr } = await supabase
    .from('users')
    .update({
      branch_id: getBranchIdByName(parsed.data.branch_location),
      certification_no: parsed.data.certification_no,
    })
    .eq('user_id', parsed.data.technician_id)
    .select('auth_user_id')
    .maybeSingle()

  if (userErr) return { success: false, error: formatAppError(userErr) }

  const { error: specErr } = await supabase.rpc('rpc_set_technician_specializations', {
    p_technician_id: parsed.data.technician_id,
    p_assigned: parsed.data.specializations,
    p_proposed: [],
  })

  if (specErr) {
    await logServerError({
      source: 'adminUpdateTechProfileAction.specs',
      error: specErr,
      userId: adminProfile.user_id,
      context: { technicianId: parsed.data.technician_id },
    })
    return { success: false, error: formatAppError(specErr) }
  }

  await dispatchNotifications([
    {
      recipient_id: parsed.data.technician_id,
      actor_id: adminProfile.user_id,
      type: 'technician_profile_updated',
      severity: 'info',
      title: 'Technician Profile Updated',
      message: `Specializations and branch (${parsed.data.branch_location}) updated by admin.`,
      entity_type: 'technician',
      entity_id: parsed.data.technician_id,
      action_url: '/technician/profile',
    },
  ])

  revalidateTags([
    updatedUser?.auth_user_id ? `user-profile:${updatedUser.auth_user_id}` : 'user-profile',
    'admin-users',
    'admin-tech-profiles',
  ])
  return { success: true, message: 'Technician profile updated.' }
}

export async function adminAssignTechnicianAction(
  input: AdminAssignTechInput
): Promise<AdminActionResult> {
  const profile = await requireRole('admin')
  if (
    !hasAdminPermission(profile, 'technicians') &&
    !hasAdminPermission(profile, 'repairs')
  ) {
    return { success: false, error: 'You do not have permission to assign technicians.' }
  }

  const parsed = adminAssignTechSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid assignment fields.' }
  }

  const supabase = await createClient()
  const { data: existingRepair } = await supabase
    .from('repair')
    .select('customer_id, technician_id')
    .eq('ticket_id', parsed.data.ticket_id)
    .maybeSingle()

  const { error } = await supabase.rpc('rpc_assign_technician_and_confirm_slot', {
    p_ticket_id: parsed.data.ticket_id,
    p_technician_id: parsed.data.technician_id,
    p_scheduled_date: parsed.data.scheduled_date,
    p_time_slot: parsed.data.time_slot,
  })

  if (error) {
    await logServerError({
      source: 'adminAssignTechnicianAction',
      error,
      userId: profile.user_id,
      context: { ticketId: parsed.data.ticket_id, technicianId: parsed.data.technician_id },
    })
    return { success: false, error: formatAppError(error) }
  }

  revalidateTicketCrossPortalTags({
    customerId: existingRepair?.customer_id,
    technicianIds: [existingRepair?.technician_id, parsed.data.technician_id],
  })
  return {
    success: true,
    message: `Assigned technician ${parsed.data.technician_id} to ${parsed.data.ticket_id} with slot lock verified.`,
  }
}

export async function adminUpsertApplianceAction(
  input: AdminApplianceInput,
  applianceId?: string
): Promise<AdminActionResult> {
  const adminProfile = await requireAdminFeature('appliances')
  const parsed = adminApplianceSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid appliance fields.' }
  }

  const supabase = await createClient()
  const purchaseDateUnknown =
    Boolean(parsed.data.purchase_date_unknown) || !parsed.data.purchase_date?.trim()
  const basePayload = {
    customer_id: parsed.data.customer_id,
    appliance_name: parsed.data.appliance_name?.trim() || null,
    brand: parsed.data.brand,
    category: parsed.data.category,
    model_number: parsed.data.model_number,
    serial_number: parsed.data.serial_number.toUpperCase(),
    purchase_date: purchaseDateUnknown ? null : parsed.data.purchase_date?.trim() || null,
    purchase_date_unknown: purchaseDateUnknown,
    registration_status: parsed.data.registration_status,
    notes: parsed.data.notes || null,
  }
  const displayName = getApplianceDisplayName(basePayload)
  const resolvedIcon = parsed.data.icon ?? getDefaultApplianceIcon(parsed.data.category)

  if (applianceId) {
    let { error } = await supabase
      .from('customer_appliances')
      .update({ ...basePayload, icon: resolvedIcon })
      .eq('appliance_id', applianceId)

    if (error && (error.code === '42703' || error.code === 'PGRST204' || error.message?.includes("'icon'"))) {
      ;({ error } = await supabase
        .from('customer_appliances')
        .update(basePayload)
        .eq('appliance_id', applianceId))
    }

    if (error) {
      if (error.code === '23505') {
        return { success: false, error: 'An appliance with this serial number already exists.' }
      }
      await logServerError({ source: 'adminUpsertApplianceAction.update', error, userId: adminProfile.user_id })
      return { success: false, error: formatAppError(error) }
    }

    await dispatchNotifications([
      {
        recipient_id: parsed.data.customer_id,
        actor_id: adminProfile.user_id,
        type: 'appliance_updated',
        severity: parsed.data.registration_status === 'verified' ? 'success' : 'info',
        title: `Appliance Updated (${displayName})`,
        message: `${displayName} (${parsed.data.brand} ${parsed.data.model_number}) status is now ${parsed.data.registration_status.replace('_', ' ')}.`,
        entity_type: 'appliance',
        entity_id: applianceId,
        action_url: '/customer/appliances',
      },
    ])

    revalidateApplianceTags(parsed.data.customer_id)
    return { success: true, message: `Appliance ${applianceId} updated.` }
  }

  let { data: created, error } = await supabase
    .from('customer_appliances')
    .insert({ ...basePayload, icon: resolvedIcon })
    .select('appliance_id')
    .single()

  if (error && (error.code === '42703' || error.code === 'PGRST204' || error.message?.includes("'icon'"))) {
    ;({ data: created, error } = await supabase
      .from('customer_appliances')
      .insert(basePayload)
      .select('appliance_id')
      .single())
  }

  if (error || !created) {
    if (error?.code === '23505') {
      return { success: false, error: 'An appliance with this serial number already exists.' }
    }
    await logServerError({ source: 'adminUpsertApplianceAction.insert', error, userId: adminProfile.user_id })
    return { success: false, error: formatAppError(error, 'Failed to register appliance.') }
  }

  await dispatchNotifications([
    {
      recipient_id: parsed.data.customer_id,
      actor_id: adminProfile.user_id,
      type: 'appliance_registered',
      severity: 'info',
      title: `Appliance Registered (${displayName})`,
      message: `${displayName} (${parsed.data.brand} ${parsed.data.model_number}) was added to your account.`,
      entity_type: 'appliance',
      entity_id: created.appliance_id,
      action_url: '/customer/appliances',
    },
  ])

  revalidateApplianceTags(parsed.data.customer_id)
  return { success: true, message: `Registered appliance ${created.appliance_id}.` }
}

export async function adminSetApplianceStatusAction(
  applianceId: string,
  status: RegistrationStatus
): Promise<AdminActionResult> {
  const adminProfile = await requireAdminFeature('appliances')
  const supabase = await createClient()

  const { data: updatedAppliance, error } = await supabase
    .from('customer_appliances')
    .update({ registration_status: status })
    .eq('appliance_id', applianceId)
    .select('customer_id, brand, model_number')
    .maybeSingle()

  if (error) {
    await logServerError({ source: 'adminSetApplianceStatusAction', error, userId: adminProfile.user_id })
    return { success: false, error: formatAppError(error) }
  }

  if (updatedAppliance?.customer_id) {
    await dispatchNotifications([
      {
        recipient_id: updatedAppliance.customer_id,
        actor_id: adminProfile.user_id,
        type: 'appliance_verified',
        severity: status === 'verified' ? 'success' : status === 'cancelled' ? 'warning' : 'info',
        title: `Appliance ${status === 'verified' ? 'Verified' : 'Status Updated'}`,
        message: `${updatedAppliance.brand} ${updatedAppliance.model_number} is now marked ${status.replace('_', ' ')}.`,
        entity_type: 'appliance',
        entity_id: applianceId,
        action_url: '/customer/appliances',
      },
    ])
  }

  revalidateApplianceTags(updatedAppliance?.customer_id)
  return { success: true, message: `Appliance ${applianceId} marked ${status.replace('_', ' ')}.` }
}

export async function adminDeleteApplianceAction(applianceId: string): Promise<AdminActionResult> {
  await requireAdminFeature('appliances')
  const supabase = await createClient()

  const { data: deletedAppliance, error } = await supabase
    .from('customer_appliances')
    .delete()
    .eq('appliance_id', applianceId)
    .select('customer_id')
    .maybeSingle()

  if (error) {
    return {
      success: false,
      error: 'Cannot delete appliance with existing repair tickets. Cancel the registration instead.',
    }
  }

  revalidateApplianceTags(deletedAppliance?.customer_id)
  return { success: true, message: `Appliance ${applianceId} deleted.` }
}

export async function adminCreateRepairAction(
  input: AdminCreateRepairInput
): Promise<AdminActionResult> {
  const adminProfile = await requireAdminFeature('repairs')
  const parsed = adminCreateRepairSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid repair ticket fields.' }
  }

  const hasInitialPayment =
    parsed.data.initial_payment_mode !== 'none' &&
    Number(parsed.data.initial_payment_amount ?? 0) > 0

  const supabase = await createClient()
  const { data, error } = await supabase.rpc('rpc_create_repair_with_appointment', {
    p_customer_id: parsed.data.customer_id,
    p_appliance_id: parsed.data.appliance_id,
    p_service_type: parsed.data.service_type,
    p_priority: parsed.data.priority,
    p_issue_description: parsed.data.issue_description,
    p_scheduled_date: parsed.data.scheduled_date,
    p_time_slot: parsed.data.time_slot,
    p_remarks: parsed.data.remarks || null,
    p_ticket_source: parsed.data.ticket_source,
    p_is_urgent_safety: parsed.data.is_urgent_safety,
    p_estimated_cost_php: parsed.data.estimated_cost_php,
    p_final_cost_php: parsed.data.final_cost_php ?? null,
    p_technician_id: parsed.data.technician_id || null,
    p_initial_payment_amount: hasInitialPayment ? Number(parsed.data.initial_payment_amount) : null,
    p_initial_payment_method: hasInitialPayment ? parsed.data.initial_payment_method : null,
    p_initial_payment_reference_no: hasInitialPayment
      ? parsed.data.initial_payment_reference_no || null
      : null,
    p_initial_payment_remarks: hasInitialPayment
      ? parsed.data.initial_payment_remarks || null
      : null,
    p_verify_initial_payment: hasInitialPayment ? Boolean(parsed.data.verify_initial_payment) : false,
  })

  if (error) {
    await logServerError({
      source: 'adminCreateRepairAction',
      error,
      userId: adminProfile.user_id,
      context: { customerId: parsed.data.customer_id, source: parsed.data.ticket_source },
    })
    return { success: false, error: formatAppError(error) }
  }

  const row = Array.isArray(data) ? data[0] : data
  revalidateTicketCrossPortalTags({
    customerId: parsed.data.customer_id,
    technicianIds: [parsed.data.technician_id || null],
    includePayments: hasInitialPayment,
  })
  return {
    success: true,
    message: `Created ticket ${row?.ticket_id ?? ''} (appointment ${row?.appointment_id ?? ''}${row?.payment_id ? `, payment ${row.payment_id}` : ''}).`,
  }
}

export async function adminUpdateRepairAction(
  input: AdminUpdateRepairInput
): Promise<AdminActionResult> {
  const adminProfile = await requireAdminFeature('repairs')
  const parsed = adminUpdateRepairSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid repair update.' }
  }

  const supabase = await createClient()
  const { data: existingRepair } = await supabase
    .from('v_repair_details')
    .select('customer_id, technician_id, status, completed_at, verified_paid_php')
    .eq('ticket_id', parsed.data.ticket_id)
    .maybeSingle()

  const verifiedPaidPhp = Number(existingRepair?.verified_paid_php ?? 0)
  const finalCostPhp = parsed.data.final_cost_php
  const autoCompletedFromDeposit =
    parsed.data.status === 'awaiting_payment' &&
    finalCostPhp !== null &&
    finalCostPhp > 0 &&
    verifiedPaidPhp >= finalCostPhp

  const resolvedStatus = autoCompletedFromDeposit ? 'completed' : parsed.data.status

  const { error } = await supabase
    .from('repair')
    .update({
      status: resolvedStatus,
      priority: parsed.data.priority,
      ...(parsed.data.ticket_source ? { ticket_source: parsed.data.ticket_source } : {}),
      ...(parsed.data.is_urgent_safety !== undefined
        ? { is_urgent_safety: parsed.data.is_urgent_safety }
        : {}),
      diagnostic_notes: parsed.data.diagnostic_notes || null,
      estimated_cost_php: parsed.data.estimated_cost_php,
      final_cost_php: finalCostPhp,
      completed_at:
        resolvedStatus === 'completed'
          ? (existingRepair?.completed_at ?? new Date().toISOString())
          : null,
    })
    .eq('ticket_id', parsed.data.ticket_id)

  if (error) {
    await logServerError({
      source: 'adminUpdateRepairAction',
      error,
      userId: adminProfile.user_id,
      context: { ticketId: parsed.data.ticket_id },
    })
    return { success: false, error: formatAppError(error) }
  }

  const notificationsToSend = []
  if (existingRepair?.customer_id) {
    notificationsToSend.push({
      recipient_id: existingRepair.customer_id,
      actor_id: adminProfile.user_id,
      type: 'ticket_updated',
      severity:
        resolvedStatus === 'completed'
          ? ('success' as const)
          : resolvedStatus === 'cancelled'
            ? ('warning' as const)
            : ('info' as const),
      title: `Ticket ${parsed.data.ticket_id} Updated`,
      message: `Status is now ${resolvedStatus.replace('_', ' ')}${finalCostPhp !== null ? ` · Final bill PHP ${finalCostPhp.toLocaleString('en-PH', { minimumFractionDigits: 2 })}` : ''}.`,
      entity_type: 'repair' as const,
      entity_id: parsed.data.ticket_id,
      action_url: `/customer/bookings/${parsed.data.ticket_id}`,
    })
  }
  if (existingRepair?.technician_id) {
    notificationsToSend.push({
      recipient_id: existingRepair.technician_id,
      actor_id: adminProfile.user_id,
      type: 'ticket_updated',
      severity: parsed.data.priority === 'urgent' ? ('warning' as const) : ('info' as const),
      title: `Ticket ${parsed.data.ticket_id} Updated`,
      message: `Admin updated ticket to ${resolvedStatus.replace('_', ' ')} (${parsed.data.priority} priority).`,
      entity_type: 'repair' as const,
      entity_id: parsed.data.ticket_id,
      action_url: `/technician/jobs?ticket=${parsed.data.ticket_id}`,
    })
  }
  await dispatchNotifications(notificationsToSend)

  revalidateTicketCrossPortalTags({
    customerId: existingRepair?.customer_id,
    technicianIds: [existingRepair?.technician_id],
  })
  return {
    success: true,
    message: autoCompletedFromDeposit
      ? `Final cost is already settled by verified payments — ticket ${parsed.data.ticket_id} marked Completed!`
      : `Updated repair ticket ${parsed.data.ticket_id}.`,
  }
}

export async function adminUpdateAppointmentAction(
  input: AdminUpdateAppointmentInput
): Promise<AdminActionResult> {
  const adminProfile = await requireAdminFeature('repairs')
  const parsed = adminUpdateAppointmentSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid appointment update.' }
  }

  const supabase = await createClient()

  const { data: apt, error: fetchErr } = await supabase
    .from('v_appointment_details')
    .select('appointment_id, ticket_id, customer_id, technician_id, scheduled_date, time_slot, repair_status')
    .eq('appointment_id', parsed.data.appointment_id)
    .single()

  if (fetchErr || !apt) return { success: false, error: 'Appointment not found.' }
  if (apt.repair_status === 'awaiting_deposit') {
    return { success: false, error: 'Unpaid checkout drafts cannot be modified.' }
  }

  if (
    apt.technician_id &&
    !['cancelled', 'completed'].includes(parsed.data.appointment_status) &&
    (apt.scheduled_date !== parsed.data.scheduled_date || apt.time_slot !== parsed.data.time_slot)
  ) {
    const { count: conflictCount } = await supabase
      .from('v_appointment_details')
      .select('appointment_id', { count: 'exact', head: true })
      .eq('technician_id', apt.technician_id)
      .eq('scheduled_date', parsed.data.scheduled_date)
      .eq('time_slot', parsed.data.time_slot)
      .neq('repair_status', 'awaiting_deposit')
      .not('appointment_status', 'in', '(cancelled,completed)')
      .neq('appointment_id', apt.appointment_id)

    if ((conflictCount ?? 0) > 0) {
      return {
        success: false,
        error: 'Double-booking conflict: assigned technician already has another appointment in that time slot.',
      }
    }
  }

  const { error } = await supabase
    .from('appointments')
    .update({
      appointment_status: parsed.data.appointment_status,
      time_slot: parsed.data.time_slot,
      remarks: parsed.data.remarks || null,
    })
    .eq('appointment_id', parsed.data.appointment_id)

  if (error) {
    await logServerError({
      source: 'adminUpdateAppointmentAction',
      error,
      userId: adminProfile.user_id,
      context: { appointmentId: parsed.data.appointment_id },
    })
    return { success: false, error: formatAppError(error) }
  }

  await supabase
    .from('repair')
    .update({ scheduled_date: parsed.data.scheduled_date })
    .eq('ticket_id', apt.ticket_id)

  const notificationsToSend = [
    {
      recipient_id: apt.customer_id,
      actor_id: adminProfile.user_id,
      type: 'appointment_updated',
      severity: parsed.data.appointment_status === 'cancelled' ? ('warning' as const) : ('info' as const),
      title: `Visit Schedule Updated (${apt.ticket_id})`,
      message: `Your visit is ${parsed.data.appointment_status} for ${parsed.data.scheduled_date} (${parsed.data.time_slot}).`,
      entity_type: 'appointment' as const,
      entity_id: parsed.data.appointment_id,
      action_url: `/customer/bookings/${apt.ticket_id}`,
    },
  ]
  if (apt.technician_id) {
    notificationsToSend.push({
      recipient_id: apt.technician_id,
      actor_id: adminProfile.user_id,
      type: 'appointment_updated',
      severity: parsed.data.appointment_status === 'cancelled' ? ('warning' as const) : ('info' as const),
      title: `Schedule Updated (${apt.ticket_id})`,
      message: `Appointment ${apt.appointment_id} is ${parsed.data.appointment_status} (${parsed.data.scheduled_date} · ${parsed.data.time_slot}).`,
      entity_type: 'appointment' as const,
      entity_id: parsed.data.appointment_id,
      action_url: `/technician/jobs?ticket=${apt.ticket_id}`,
    })
  }
  await dispatchNotifications(notificationsToSend)

  revalidateTicketCrossPortalTags({
    customerId: apt.customer_id,
    technicianIds: [apt.technician_id],
  })
  return { success: true, message: `Appointment ${parsed.data.appointment_id} updated.` }
}

export async function adminVerifyPaymentAction(
  ticketId: string,
  paymentId: string,
  remarks?: string
): Promise<AdminActionResult> {
  await requireAdminFeature('payments')
  const supabase = await createClient()

  const { data, error } = await supabase.rpc('rpc_record_and_verify_payment', {
    p_ticket_id: ticketId,
    p_payment_id: paymentId,
    p_payment_method: null,
    p_amount_php: null,
    p_installment_no: null,
    p_reference_no: null,
    p_remarks: remarks || null,
    p_verify_immediately: true,
  })

  if (error) {
    await logServerError({
      source: 'adminVerifyPaymentAction',
      error,
      context: { ticketId, paymentId },
    })
    return { success: false, error: formatAppError(error) }
  }

  const row = Array.isArray(data) ? data[0] : data
  const { data: repairInfo } = await supabase
    .from('repair')
    .select('customer_id, technician_id')
    .eq('ticket_id', ticketId)
    .maybeSingle()

  revalidateTicketCrossPortalTags({
    customerId: repairInfo?.customer_id,
    technicianIds: [repairInfo?.technician_id],
    includePayments: true,
  })
  return {
    success: true,
    message:
      row?.repair_status === 'completed'
        ? `Payment ${paymentId} verified and ticket ${ticketId} marked Completed!`
        : `Payment ${paymentId} verified.`,
  }
}

export async function adminRecordPaymentAction(
  input: AdminRecordPaymentInput
): Promise<AdminActionResult> {
  await requireAdminFeature('payments')
  const parsed = adminRecordPaymentSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid payment data.' }
  }

  const supabase = await createClient()
  const { error } = await supabase.rpc('rpc_record_and_verify_payment', {
    p_ticket_id: parsed.data.ticket_id,
    p_payment_id: null,
    p_payment_method: parsed.data.payment_method,
    p_amount_php: parsed.data.amount_php,
    p_installment_no: parsed.data.installment_no,
    p_reference_no: parsed.data.reference_no || null,
    p_remarks: parsed.data.remarks || null,
    p_verify_immediately: parsed.data.verify_immediately,
  })

  if (error) {
    await logServerError({
      source: 'adminRecordPaymentAction',
      error,
      context: { ticketId: parsed.data.ticket_id },
    })
    return { success: false, error: formatAppError(error) }
  }

  const { data: repairInfo } = await supabase
    .from('repair')
    .select('customer_id, technician_id')
    .eq('ticket_id', parsed.data.ticket_id)
    .maybeSingle()

  revalidateTicketCrossPortalTags({
    customerId: repairInfo?.customer_id,
    technicianIds: [repairInfo?.technician_id],
    includePayments: true,
  })
  return { success: true, message: `Recorded payment for ${parsed.data.ticket_id}.` }
}

export async function adminCancelPaymentAction(
  paymentId: string,
  remarks?: string
): Promise<AdminActionResult> {
  const adminProfile = await requireAdminFeature('payments')
  const supabase = await createClient()

  const { data: existingPayment } = await supabase
    .from('payments')
    .select('payment_id, ticket_id, payment_status')
    .eq('payment_id', paymentId)
    .maybeSingle()

  if (!existingPayment) {
    return { success: false, error: `Payment ${paymentId} not found.` }
  }

  if (existingPayment.payment_status === 'cancelled') {
    return { success: false, error: `Payment ${paymentId} is already cancelled.` }
  }

  const { error } = await supabase
    .from('payments')
    .update({
      payment_status: 'cancelled',
      remarks: remarks || 'Cancelled by administrator',
    })
    .eq('payment_id', paymentId)
    .neq('payment_status', 'cancelled')

  if (error) {
    await logServerError({ source: 'adminCancelPaymentAction', error, userId: adminProfile.user_id })
    return { success: false, error: formatAppError(error) }
  }

  // If a verified payment was cancelled on a completed ticket, reopen it to awaiting_payment if balance is no longer settled
  if (existingPayment.payment_status === 'verified') {
    const { data: repairView } = await supabase
      .from('v_repair_details')
      .select('status, final_cost_php, verified_paid_php')
      .eq('ticket_id', existingPayment.ticket_id)
      .maybeSingle()

    if (
      repairView &&
      repairView.status === 'completed' &&
      repairView.final_cost_php !== null &&
      Number(repairView.final_cost_php) > 0 &&
      Number(repairView.verified_paid_php ?? 0) < Number(repairView.final_cost_php)
    ) {
      await supabase
        .from('repair')
        .update({ status: 'awaiting_payment', completed_at: null })
        .eq('ticket_id', existingPayment.ticket_id)
    }
  }

  const { data: repairInfo } = await supabase
    .from('repair')
    .select('customer_id, technician_id')
    .eq('ticket_id', existingPayment.ticket_id)
    .maybeSingle()

  if (repairInfo?.customer_id) {
    await dispatchNotifications([
      {
        recipient_id: repairInfo.customer_id,
        actor_id: adminProfile.user_id,
        type: 'payment_cancelled',
        severity: 'warning',
        title: `Payment Cancelled (${existingPayment.ticket_id})`,
        message: `Payment ${paymentId} was cancelled${remarks ? `: ${remarks}` : '.'}`,
        entity_type: 'payment',
        entity_id: paymentId,
        action_url: `/customer/bookings/${existingPayment.ticket_id}`,
      },
    ])
  }

  revalidateTicketCrossPortalTags({
    customerId: repairInfo?.customer_id,
    technicianIds: [repairInfo?.technician_id],
    includePayments: true,
  })
  return { success: true, message: `Payment ${paymentId} cancelled.` }
}

export async function updateAdminProfileAction(
  input: AdminProfileInput
): Promise<AdminActionResult> {
  const profile = await requireRole('admin')

  if (!isFullAdmin(profile)) {
    return {
      success: false,
      error: 'Limited administrators can only update their profile photo and password.',
    }
  }

  const parsed = adminProfileSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid profile data.' }
  }

  const supabase = await createClient()
  const { error } = await supabase
    .from('users')
    .update({
      first_name: parsed.data.first_name.trim(),
      middle_name: parsed.data.middle_name?.trim() || null,
      last_name: parsed.data.last_name.trim(),
      phone: normalizePHPhone(parsed.data.phone),
      branch_id: getBranchIdByName(parsed.data.branch_location),
      address_street: parsed.data.address_street.trim(),
      address_barangay: parsed.data.address_barangay.trim(),
      address_city: parsed.data.address_city.trim(),
      address_province: parsed.data.address_province.trim(),
      address_zip_code: parsed.data.address_zip_code.trim(),
    })
    .eq('user_id', profile.user_id)

  if (error) return { success: false, error: formatAppError(error) }

  revalidateTags(
    [
      profile.auth_user_id ? `user-profile:${profile.auth_user_id}` : 'user-profile',
      'admin-users',
    ],
    { revalidateAdminLayout: true }
  )
  return { success: true, message: 'Administrator profile saved.' }
}

export async function adminRequestRefundAction(
  ticketId: string,
  reason?: string
): Promise<AdminActionResult> {
  const adminProfile = await requireRole('admin')
  if (!hasAdminPermission(adminProfile, 'payments') && !hasAdminPermission(adminProfile, 'repairs')) {
    return { success: false, error: 'You do not have permission to initiate ticket refunds.' }
  }

  const supabase = await createClient()
  const { data, error } = await supabase.rpc('rpc_request_ticket_refund', {
    p_ticket_id: ticketId,
    p_reason: reason?.trim() || 'Cancelled ticket refund initiated by administrator',
  })

  if (error) {
    await logServerError({
      source: 'adminRequestRefundAction',
      error,
      userId: adminProfile.user_id,
      context: { ticketId },
    })
    return { success: false, error: formatAppError(error) }
  }

  const { data: repairInfo } = await supabase
    .from('repair')
    .select('customer_id, technician_id')
    .eq('ticket_id', ticketId)
    .maybeSingle()

  revalidateTicketCrossPortalTags({
    customerId: repairInfo?.customer_id,
    technicianIds: [repairInfo?.technician_id],
    includePayments: true,
  })

  const row = Array.isArray(data) ? data[0] : data
  return {
    success: true,
    message: `Refund request opened for PHP ${Number(row?.refundable_amount_php ?? 0).toLocaleString('en-PH', { minimumFractionDigits: 2 })}.`,
  }
}

export async function adminProcessRefundAction(
  input: AdminProcessRefundInput
): Promise<AdminActionResult> {
  const adminProfile = await requireAdminFeature('payments')
  const parsed = adminProcessRefundSchema.safeParse(input)
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? 'Invalid refund details.' }
  }

  const supabase = await createClient()
  const { data: paymentRow, error: payFetchErr } = await supabase
    .from('v_payment_details')
    .select('*')
    .eq('payment_id', parsed.data.payment_id)
    .maybeSingle()

  if (payFetchErr || !paymentRow) {
    return { success: false, error: 'Payment record not found.' }
  }

  let refundRef = parsed.data.refund_reference_no?.trim() || ''

  if (parsed.data.use_paymongo) {
    if (!paymentRow.paymongo_payment_id) {
      return {
        success: false,
        error: 'This payment was not settled via PayMongo online checkout. Enter a manual refund reference number instead.',
      }
    }

    const { data: repairView } = await supabase
      .from('v_repair_details')
      .select('verified_paid_php, service_fee_php, service_type')
      .eq('ticket_id', paymentRow.ticket_id)
      .maybeSingle()

    const totalPaid = Number(repairView?.verified_paid_php ?? paymentRow.amount_php)
    const serviceFee = Number(repairView?.service_fee_php ?? paymentRow.service_fee_php ?? 0)
    const refundableAmount =
      Number(paymentRow.refund_amount_php ?? 0) > 0
        ? Number(paymentRow.refund_amount_php)
        : Math.max(0, Math.round((totalPaid - serviceFee) * 100) / 100)

    if (refundableAmount <= 0) {
      return {
        success: false,
        error: 'No refundable balance remains above the non-refundable service fee.',
      }
    }

    try {
      const pmRefund = await createPayMongoRefund({
        paymongoPaymentId: paymentRow.paymongo_payment_id,
        amountPhp: refundableAmount,
        reason: 'requested_by_customer',
        notes: parsed.data.remarks?.trim() || `Refund for ${paymentRow.ticket_id}`,
      })
      refundRef = pmRefund.refundId
    } catch (err) {
      await logServerError({
        source: 'adminProcessRefundAction.paymongo',
        error: err,
        userId: adminProfile.user_id,
        context: { paymentId: parsed.data.payment_id, ticketId: paymentRow.ticket_id },
      })
      return {
        success: false,
        error: formatAppError(
          err,
          'PayMongo refund request failed. Switch to manual refund reference if refunded offline.'
        ),
      }
    }
  }

  const { data, error } = await supabase.rpc('rpc_process_ticket_refund', {
    p_payment_id: parsed.data.payment_id,
    p_refund_reference_no: refundRef,
    p_remarks: parsed.data.remarks?.trim() || null,
  })

  if (error) {
    await logServerError({
      source: 'adminProcessRefundAction.rpc',
      error,
      userId: adminProfile.user_id,
      context: { paymentId: parsed.data.payment_id, refundRef },
    })
    return { success: false, error: formatAppError(error) }
  }

  const { data: repairInfo } = await supabase
    .from('repair')
    .select('customer_id, technician_id')
    .eq('ticket_id', paymentRow.ticket_id)
    .maybeSingle()

  revalidateTicketCrossPortalTags({
    customerId: repairInfo?.customer_id ?? paymentRow.customer_id,
    technicianIds: [repairInfo?.technician_id],
    includePayments: true,
  })

  const row = Array.isArray(data) ? data[0] : data
  return {
    success: true,
    message: `Refund of PHP ${Number(row?.refund_amount_php ?? 0).toLocaleString('en-PH', { minimumFractionDigits: 2 })} processed (Ref: ${refundRef}).`,
  }
}
