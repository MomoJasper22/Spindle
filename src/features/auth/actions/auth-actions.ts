'use server'

import { updateTag } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { getRoleHomePath } from '@/lib/auth/session'
import { USER_TYPE_IDS, type AdminFeatureKey, type UserRole } from '@/lib/constants'
import { formatAppError, logServerError } from '@/lib/errors'
import { loginSchema, signupSchema, type LoginInput, type SignupInput } from '../schemas/auth-schemas'

export type AuthActionResult =
  | { success: true }
  | { success: false; error: string }

export async function signInAction(input: LoginInput): Promise<AuthActionResult> {
  const parsed = loginSchema.safeParse(input)
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? 'Invalid login credentials.',
    }
  }

  const supabase = await createClient()
  const email = parsed.data.email.trim().toLowerCase()

  const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
    email,
    password: parsed.data.password,
  })

  if (authError || !authData.user) {
    return {
      success: false,
      error: 'Invalid email or password. Please verify your credentials and try again.',
    }
  }

  const admin = createAdminClient()
  const { data: profile, error: profileError } = await admin
    .from('users')
    .select('user_id, is_onboarded, is_active, user_types(type_name), admin_permissions(permission)')
    .eq('auth_user_id', authData.user.id)
    .maybeSingle()

  if (profileError || !profile) {
    await supabase.auth.signOut()
    return {
      success: false,
      error: 'We could not find your profile. Please reach out to Spindle support for help.',
    }
  }

  if (!profile.is_active) {
    await supabase.auth.signOut()
    return {
      success: false,
      error: 'This account is currently paused. Please reach out to Spindle support to reopen it.',
    }
  }

  const role = Array.isArray(profile.user_types)
    ? profile.user_types[0]?.type_name
    : (profile.user_types as { type_name?: UserRole } | null)?.type_name

  updateTag(`user-profile:${authData.user.id}`)

  if (!profile.is_onboarded) {
    redirect('/onboarding')
  }

  const resolvedRole: UserRole = role ?? 'customer'
  const permRows = Array.isArray(profile.admin_permissions)
    ? (profile.admin_permissions as Array<{ permission?: string }>)
        .map((p) => p.permission)
        .filter((p): p is AdminFeatureKey => Boolean(p))
    : []
  const adminPermissions = permRows.length > 0 ? permRows : null
  redirect(getRoleHomePath(resolvedRole, { role: resolvedRole, admin_permissions: adminPermissions }))
}

export async function signUpAction(input: SignupInput): Promise<AuthActionResult> {
  const parsed = signupSchema.safeParse(input)
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? 'Please review the registration form fields.',
    }
  }

  const admin = createAdminClient()
  const email = parsed.data.email.trim().toLowerCase()

  const { data: existingUser } = await admin
    .from('users')
    .select('user_id')
    .eq('email', email)
    .maybeSingle()

  if (existingUser) {
    return {
      success: false,
      error: 'An account with this email address already exists. Sign in instead.',
    }
  }

  const { data: createdAuth, error: createAuthError } = await admin.auth.admin.createUser({
    email,
    password: parsed.data.password,
    email_confirm: true,
    user_metadata: {
      first_name: parsed.data.first_name.trim(),
      last_name: parsed.data.last_name.trim(),
    },
  })

  if (createAuthError || !createdAuth.user) {
    return {
      success: false,
      error: createAuthError?.message ?? 'Unable to create authentication account. Please try again.',
    }
  }

  const authUserId = createdAuth.user.id

  const { data: hashedPassword, error: hashError } = await admin.rpc('hash_password_bcrypt', {
    raw_password: parsed.data.password,
  })

  if (hashError || typeof hashedPassword !== 'string') {
    await admin.auth.admin.deleteUser(authUserId)
    return {
      success: false,
      error: 'Account security initialization failed. Please try again shortly.',
    }
  }

  const { data: insertedUser, error: insertError } = await admin
    .from('users')
    .insert({
      auth_user_id: authUserId,
      first_name: parsed.data.first_name.trim(),
      middle_name: parsed.data.middle_name?.trim() || null,
      last_name: parsed.data.last_name.trim(),
      email,
      password: hashedPassword,
      user_type_id: USER_TYPE_IDS.customer,
      is_onboarded: false,
      is_active: true,
    })
    .select('user_id')
    .single()

  if (insertError || !insertedUser) {
    await admin.auth.admin.deleteUser(authUserId)
    await logServerError({
      source: 'signUpAction',
      error: insertError ?? new Error('Insert user failed'),
    })
    return {
      success: false,
      error: formatAppError(insertError, 'Could not save user profile. Please try again.'),
    }
  }

  updateTag('admin-users')

  const supabase = await createClient()
  const { error: signInError } = await supabase.auth.signInWithPassword({
    email,
    password: parsed.data.password,
  })

  if (signInError) {
    redirect('/login')
  }

  updateTag(`user-profile:${authUserId}`)
  redirect('/onboarding')
}

export async function signOutAction(): Promise<void> {
  const supabase = await createClient()
  let signedOutAuthUserId: string | null = null

  try {
    const {
      data: { user },
    } = await supabase.auth.getUser()

    signedOutAuthUserId = user?.id ?? null
  } catch {
    // Always complete sign-out
  }

  await supabase.auth.signOut()
  updateTag(signedOutAuthUserId ? `user-profile:${signedOutAuthUserId}` : 'user-profile')
  redirect('/login')
}
