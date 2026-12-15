'use client'

import * as React from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mail,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import {
  completePasswordResetAction,
  requestPasswordResetOtpAction,
  verifyPasswordResetOtpAction,
} from '../actions/password-actions'
import {
  forgotPasswordEmailSchema,
  otpCodeSchema,
  resetPasswordSchema,
  type ForgotPasswordEmailInput,
  type OtpCodeInput,
  type ResetPasswordInput,
} from '../schemas/auth-schemas'

type ResetStep = 1 | 2 | 3

export function ForgotPasswordForm() {
  const router = useRouter()
  const [step, setStep] = React.useState<ResetStep>(1)
  const [targetEmail, setTargetEmail] = React.useState('')
  const [cooldown, setCooldown] = React.useState(0)
  const [showPassword, setShowPassword] = React.useState(false)
  const [showConfirm, setShowConfirm] = React.useState(false)
  const [isPending, startTransition] = React.useTransition()

  React.useEffect(() => {
    if (cooldown <= 0) return
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [cooldown])

  const emailForm = useForm<ForgotPasswordEmailInput>({
    resolver: zodResolver(forgotPasswordEmailSchema),
    mode: 'onBlur',
    defaultValues: { email: '' },
  })

  const otpForm = useForm<OtpCodeInput>({
    resolver: zodResolver(otpCodeSchema),
    mode: 'onBlur',
    defaultValues: { code: '' },
  })

  const passwordForm = useForm<ResetPasswordInput>({
    resolver: zodResolver(resetPasswordSchema),
    mode: 'onBlur',
    defaultValues: { new_password: '', confirm_new_password: '' },
  })

  function onEmailSubmit(values: ForgotPasswordEmailInput) {
    const normalized = values.email.trim().toLowerCase()
    startTransition(async () => {
      const result = await requestPasswordResetOtpAction({ email: normalized })
      if (!result.success) {
        toast.error(result.error)
        return
      }
      setTargetEmail(normalized)
      setCooldown(60)
      otpForm.reset({ code: '' })
      setStep(2)
      toast.success(result.message)
    })
  }

  function handleResendCode() {
    if (cooldown > 0 || !targetEmail) return
    startTransition(async () => {
      const result = await requestPasswordResetOtpAction({ email: targetEmail })
      if (!result.success) {
        toast.error(result.error)
        return
      }
      setCooldown(60)
      toast.success('A new 8-digit verification code has been sent.')
    })
  }

  function onOtpSubmit(values: OtpCodeInput) {
    startTransition(async () => {
      const result = await verifyPasswordResetOtpAction({
        email: targetEmail,
        code: values.code,
      })
      if (!result.success) {
        toast.error(result.error)
        return
      }
      toast.success(result.message)
      setStep(3)
    })
  }

  function onPasswordSubmit(values: ResetPasswordInput) {
    startTransition(async () => {
      const result = await completePasswordResetAction(values)
      if (!result.success) {
        toast.error(result.error)
        return
      }
      toast.success(result.message)
      router.push('/login?reset=1')
    })
  }

  const stepItems = [
    { id: 1 as const, label: 'Email', icon: Mail },
    { id: 2 as const, label: '8-Digit Code', icon: ShieldCheck },
    { id: 3 as const, label: 'New Password', icon: KeyRound },
  ]

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h2 className="font-heading text-2xl font-bold tracking-tight text-foreground sm:text-3xl">
          Reset your password
        </h2>
        <p className="text-sm text-muted-foreground">
          {step === 1
            ? 'Enter the email address linked to your Spindle account to receive an 8-digit code.'
            : step === 2
              ? `Enter the 8-digit verification code sent to ${targetEmail}.`
              : 'Create a strong new password for your Spindle account.'}
        </p>
      </div>

      <ol className="grid grid-cols-3 gap-2" aria-label="Password reset steps">
        {stepItems.map((item) => {
          const Icon = item.icon
          const active = step === item.id
          const done = step > item.id
          return (
            <li
              key={item.id}
              className={cn(
                'flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-semibold transition-colors',
                active
                  ? 'border-primary bg-primary-tint text-primary'
                  : done
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-border bg-muted/40 text-muted-foreground'
              )}
            >
              {done ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span className="truncate">{item.label}</span>
            </li>
          )
        })}
      </ol>

      {step === 1 && (
        <form onSubmit={emailForm.handleSubmit(onEmailSubmit)} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="reset-email">Email address</Label>
            <Input
              id="reset-email"
              type="email"
              autoComplete="email"
              placeholder="juan.delacruz@example.com"
              aria-invalid={Boolean(emailForm.formState.errors.email)}
              {...emailForm.register('email')}
            />
            {emailForm.formState.errors.email && (
              <p role="alert" className="text-xs font-medium text-destructive">
                {emailForm.formState.errors.email.message}
              </p>
            )}
          </div>

          <Button type="submit" className="w-full" size="lg" disabled={isPending}>
            {isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Sending code...</span>
              </>
            ) : (
              <>
                <Mail className="h-4 w-4" aria-hidden="true" />
                <span>Send 8-Digit Verification Code</span>
              </>
            )}
          </Button>
        </form>
      )}

      {step === 2 && (
        <form onSubmit={otpForm.handleSubmit(onOtpSubmit)} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="reset-otp">8-Digit Verification Code</Label>
            <Input
              id="reset-otp"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              placeholder="00000000"
              className="text-center font-mono text-xl tracking-[0.35em]"
              aria-invalid={Boolean(otpForm.formState.errors.code)}
              {...otpForm.register('code')}
            />
            {otpForm.formState.errors.code && (
              <p role="alert" className="text-xs font-medium text-destructive">
                {otpForm.formState.errors.code.message}
              </p>
            )}
          </div>

          <Button type="submit" className="w-full" size="lg" disabled={isPending}>
            {isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Verifying code...</span>
              </>
            ) : (
              <>
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>Verify Code</span>
              </>
            )}
          </Button>

          <div className="flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="inline-flex min-h-[36px] items-center gap-1 font-medium text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Change email</span>
            </button>
            <button
              type="button"
              onClick={handleResendCode}
              disabled={isPending || cooldown > 0}
              className="inline-flex min-h-[36px] items-center gap-1.5 font-semibold text-primary hover:underline disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{cooldown > 0 ? `Resend in ${cooldown}s` : 'Resend 8-digit code'}</span>
            </button>
          </div>
        </form>
      )}

      {step === 3 && (
        <form onSubmit={passwordForm.handleSubmit(onPasswordSubmit)} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="reset-new-password">New Password</Label>
            <p className="text-xs text-muted-foreground">
              At least 8 characters with a letter and a number.
            </p>
            <div className="relative">
              <Input
                id="reset-new-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="Enter new password"
                className="pr-12"
                aria-invalid={Boolean(passwordForm.formState.errors.new_password)}
                {...passwordForm.register('new_password')}
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
            {passwordForm.formState.errors.new_password && (
              <p role="alert" className="text-xs font-medium text-destructive">
                {passwordForm.formState.errors.new_password.message}
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="reset-confirm-password">Confirm New Password</Label>
            <div className="relative">
              <Input
                id="reset-confirm-password"
                type={showConfirm ? 'text' : 'password'}
                autoComplete="new-password"
                placeholder="Re-enter new password"
                className="pr-12"
                aria-invalid={Boolean(passwordForm.formState.errors.confirm_new_password)}
                {...passwordForm.register('confirm_new_password')}
              />
              <button
                type="button"
                onClick={() => setShowConfirm((prev) => !prev)}
                aria-label={showConfirm ? 'Hide confirm password' : 'Show confirm password'}
                className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                {showConfirm ? (
                  <EyeOff className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Eye className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>
            {passwordForm.formState.errors.confirm_new_password && (
              <p role="alert" className="text-xs font-medium text-destructive">
                {passwordForm.formState.errors.confirm_new_password.message}
              </p>
            )}
          </div>

          <Button type="submit" className="w-full" size="lg" disabled={isPending}>
            {isPending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                <span>Saving password...</span>
              </>
            ) : (
              <>
                <KeyRound className="h-4 w-4" aria-hidden="true" />
                <span>Save New Password</span>
              </>
            )}
          </Button>
        </form>
      )}

      <p className="text-center text-sm text-muted-foreground">
        Remembered your password?{' '}
        <Link
          href="/login"
          className="inline-flex min-h-[44px] items-center font-semibold text-primary hover:underline"
        >
          Back to sign in
        </Link>
      </p>
    </div>
  )
}
