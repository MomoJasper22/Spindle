'use server'

import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireAuthenticatedUser } from '@/lib/auth/session'
import { logServerError } from '@/lib/errors'
import {
  changePasswordSchema,
  forgotPasswordEmailSchema,
  otpCodeSchema,
  resetPasswordSchema,
  type ChangePasswordInput,
  type ForgotPasswordEmailInput,
  type ResetPasswordInput,
} from '@/features/auth/schemas/auth-schemas'

export type PasswordActionResult =
  | { success: true; message: string }
  | { success: false; error: string }

export async function changePasswordAction(
  input: ChangePasswordInput
): Promise<PasswordActionResult> {
  const profile = await requireAuthenticatedUser()
  const parsed = changePasswordSchema.safeParse(input)

  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? 'Invalid password input.',
    }
  }

  const supabase = await createClient()

  // Verify current password before changing credentials
  const { error: verifyError } = await supabase.auth.signInWithPassword({
    email: profile.email,
    password: parsed.data.current_password,
  })

  if (verifyError) {
    return {
      success: false,
      error: 'Current password is incorrect.',
    }
  }

  const { error: updateAuthError } = await supabase.auth.updateUser({
    password: parsed.data.new_password,
  })

  if (updateAuthError) {
    return {
      success: false,
      error: updateAuthError.message || 'Unable to update password.',
    }
  }

  const admin = createAdminClient()
  const { data: hashedPassword, error: hashError } = await admin.rpc('hash_password_bcrypt', {
    raw_password: parsed.data.new_password,
  })

  if (hashError || typeof hashedPassword !== 'string') {
    await logServerError({
      source: 'changePasswordAction.hash',
      error: hashError ?? new Error('Password bcrypt hash failed'),
      userId: profile.user_id,
    })
  } else {
    const { error: syncError } = await admin
      .from('users')
      .update({ password: hashedPassword })
      .eq('user_id', profile.user_id)
    if (syncError) {
      await logServerError({
        source: 'changePasswordAction.syncUsersPassword',
        error: syncError,
        userId: profile.user_id,
      })
    }
  }

  return {
    success: true,
    message: 'Your password has been updated.',
  }
}

export async function requestPasswordResetOtpAction(
  input: ForgotPasswordEmailInput
): Promise<PasswordActionResult> {
  const parsed = forgotPasswordEmailSchema.safeParse(input)
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? 'Enter a valid email address.',
    }
  }

  const supabase = await createClient()
  const email = parsed.data.email.trim().toLowerCase()

  const { error } = await supabase.auth.resetPasswordForEmail(email)
  if (error) {
    const msg = error.message?.toLowerCase() ?? ''
    if (msg.includes('rate') || msg.includes('seconds') || msg.includes('limit')) {
      return {
        success: false,
        error: 'Please wait a moment before requesting another verification code.',
      }
    }
    await logServerError({
      source: 'requestPasswordResetOtpAction',
      error,
      context: { email },
    })
  }

  return {
    success: true,
    message: 'If an account matches that email, an 8-digit verification code has been sent.',
  }
}

export async function verifyPasswordResetOtpAction(input: {
  email: string
  code: string
}): Promise<PasswordActionResult> {
  const emailParsed = forgotPasswordEmailSchema.safeParse({ email: input.email })
  const codeParsed = otpCodeSchema.safeParse({ code: input.code })
  if (!emailParsed.success || !codeParsed.success) {
    return {
      success: false,
      error:
        codeParsed.error?.issues[0]?.message ??
        emailParsed.error?.issues[0]?.message ??
        'Enter a valid email and 8-digit code.',
    }
  }

  const supabase = await createClient()
  const email = emailParsed.data.email.trim().toLowerCase()

  const { data, error } = await supabase.auth.verifyOtp({
    email,
    token: codeParsed.data.code,
    type: 'recovery',
  })

  if (error || !data.user) {
    return {
      success: false,
      error: 'Invalid or expired 8-digit code. Please check your email or request a new code.',
    }
  }

  return {
    success: true,
    message: 'Code verified. Set your new password below.',
  }
}

export async function completePasswordResetAction(
  input: ResetPasswordInput
): Promise<PasswordActionResult> {
  const parsed = resetPasswordSchema.safeParse(input)
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? 'Please enter a valid new password.',
    }
  }

  const supabase = await createClient()
  const {
    data: { user },
    error: getUserError,
  } = await supabase.auth.getUser()

  if (getUserError || !user) {
    return {
      success: false,
      error: 'Your reset verification expired. Please request a new 8-digit code.',
    }
  }

  const { error: updateAuthError } = await supabase.auth.updateUser({
    password: parsed.data.new_password,
  })

  if (updateAuthError) {
    return {
      success: false,
      error: updateAuthError.message || 'Unable to update password.',
    }
  }

  const admin = createAdminClient()
  const { data: userRecord } = await admin
    .from('users')
    .select('user_id')
    .eq('auth_user_id', user.id)
    .maybeSingle()

  if (userRecord) {
    const { data: hashedPassword, error: hashError } = await admin.rpc('hash_password_bcrypt', {
      raw_password: parsed.data.new_password,
    })

    if (hashError || typeof hashedPassword !== 'string') {
      await logServerError({
        source: 'completePasswordResetAction.hash',
        error: hashError ?? new Error('Password bcrypt hash failed'),
        userId: userRecord.user_id,
      })
    } else {
      const { error: syncError } = await admin
        .from('users')
        .update({ password: hashedPassword })
        .eq('user_id', userRecord.user_id)
      if (syncError) {
        await logServerError({
          source: 'completePasswordResetAction.syncUsersPassword',
          error: syncError,
          userId: userRecord.user_id,
        })
      }
    }
  }

  await supabase.auth.signOut()

  return {
    success: true,
    message: 'Your password has been reset. You can now sign in.',
  }
}
