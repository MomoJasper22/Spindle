import 'server-only'
import { cache } from 'react'
import { cacheLife, cacheTag } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { normalizeAvatarPosition, type AvatarPosition } from '@/lib/avatar'
import {
  ADMIN_FEATURES,
  getBranchNameById,
  type AdminFeatureKey,
  type UserRole,
} from '@/lib/constants'
import type { UserRow } from '@/types/database'

export interface AuthenticatedUserProfile extends UserRow {
  role: UserRole
  avatar_position: AvatarPosition
  admin_permissions: AdminFeatureKey[] | null
  specializations: string[]
  proposed_specializations: string[]
  is_system_admin: boolean
}

export function isFullAdmin(profile: Pick<AuthenticatedUserProfile, 'role' | 'admin_permissions'>): boolean {
  return profile.role === 'admin' && (profile.admin_permissions === null || profile.admin_permissions === undefined)
}

export function hasAdminPermission(
  profile: Pick<AuthenticatedUserProfile, 'role' | 'admin_permissions'>,
  feature: AdminFeatureKey
): boolean {
  if (profile.role !== 'admin') return false
  if (profile.admin_permissions === null || profile.admin_permissions === undefined) {
    return true
  }
  return profile.admin_permissions.includes(feature)
}

export function getDefaultAdminPath(
  profile?: Pick<AuthenticatedUserProfile, 'role' | 'admin_permissions'> | null
): string {
  if (!profile || profile.admin_permissions === null || profile.admin_permissions === undefined) {
    return '/admin/dashboard'
  }
  const firstAllowed = ADMIN_FEATURES.find((f) => profile.admin_permissions!.includes(f.key))
  return firstAllowed ? firstAllowed.href : '/admin/profile'
}

export function getRoleHomePath(
  role: UserRole,
  profile?: Pick<AuthenticatedUserProfile, 'role' | 'admin_permissions'> | null
): string {
  switch (role) {
    case 'customer':
      return '/customer/home'
    case 'technician':
      return '/technician/dashboard'
    case 'admin':
      return getDefaultAdminPath(profile)
  }
}

async function fetchUserProfileByAuthId(
  authUserId: string,
  metaAvatarPositionJson: string | null
): Promise<AuthenticatedUserProfile | null> {
  'use cache: private'
  cacheTag('user-profile', `user-profile:${authUserId}`)
  cacheLife({ stale: 300, revalidate: 120, expire: 900 })

  const supabase = await createClient()

  const { data: profile } = await supabase
    .from('users')
    .select(
      'user_id, auth_user_id, first_name, last_name, middle_name, nickname, email, phone, user_type_id, branch_id, avatar_url, avatar_offset_x, avatar_offset_y, avatar_zoom, certification_no, is_system_admin, address_street, address_barangay, address_city, address_province, address_zip_code, is_onboarded, is_active, created_at, updated_at, user_types(type_name), service_branches(branch_name), admin_permissions(permission), technician_specializations(category, status)'
    )
    .eq('auth_user_id', authUserId)
    .maybeSingle()

  if (!profile || !profile.is_active) {
    return null
  }

  const rawRole = Array.isArray(profile.user_types)
    ? profile.user_types[0]?.type_name
    : (profile.user_types as { type_name?: UserRole } | null)?.type_name

  if (!rawRole) {
    return null
  }

  const {
    user_types: _ignoredTypes,
    service_branches: rawBranches,
    admin_permissions: rawAdminPerms,
    technician_specializations: rawTechSpecs,
    ...rest
  } = profile as unknown as Omit<
    UserRow,
    'branch_location' | 'admin_permissions' | 'specializations' | 'proposed_specializations'
  > & {
    user_types: unknown
    service_branches: unknown
    admin_permissions: unknown
    technician_specializations: unknown
  }
  void _ignoredTypes

  let fallbackMetaPosition: unknown = null
  if (
    (rest.avatar_offset_x === undefined || rest.avatar_offset_x === null) &&
    metaAvatarPositionJson
  ) {
    try {
      fallbackMetaPosition = JSON.parse(metaAvatarPositionJson)
    } catch {
      fallbackMetaPosition = null
    }
  }

  const rawAvatarPos =
    rest.avatar_offset_x !== undefined &&
    rest.avatar_offset_x !== null &&
    Number.isFinite(Number(rest.avatar_offset_x))
      ? {
          x: Number(rest.avatar_offset_x),
          y: Number(rest.avatar_offset_y ?? 50),
          zoom: Number(rest.avatar_zoom ?? 1),
        }
      : fallbackMetaPosition

  const avatarPosition = normalizeAvatarPosition(rawAvatarPos)

  const branchName = Array.isArray(rawBranches)
    ? (rawBranches[0] as { branch_name?: string } | undefined)?.branch_name
    : (rawBranches as { branch_name?: string } | null)?.branch_name
  const branchLocation = branchName ?? getBranchNameById(rest.branch_id) ?? null

  const permRows = Array.isArray(rawAdminPerms)
    ? (rawAdminPerms as Array<{ permission?: string }>)
        .map((p) => p.permission)
        .filter((p): p is AdminFeatureKey => Boolean(p))
    : []
  const adminPermissions = permRows.length > 0 ? permRows : null

  const specRows = Array.isArray(rawTechSpecs)
    ? (rawTechSpecs as Array<{ category?: string; status?: string }>)
    : []
  const specializations = specRows
    .filter((s) => s.status === 'assigned' && s.category)
    .map((s) => s.category as string)
  const proposedSpecializations = specRows
    .filter((s) => s.status === 'proposed' && s.category)
    .map((s) => s.category as string)

  return {
    ...rest,
    branch_location: branchLocation,
    role: rawRole,
    avatar_position: avatarPosition,
    admin_permissions: adminPermissions,
    specializations,
    proposed_specializations: proposedSpecializations,
    is_system_admin: Boolean(rest.is_system_admin),
  }
}

export const getCurrentUserProfile = cache(async (): Promise<AuthenticatedUserProfile | null> => {
  const supabase = await createClient()
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims()

  let authUserId = claimsData?.claims?.sub ?? null
  const claimsUserMeta = claimsData?.claims?.user_metadata as Record<string, unknown> | undefined
  let rawMetaPosition: unknown = claimsUserMeta?.avatar_position

  if (claimsError || !authUserId) {
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser()

    if (error || !user) {
      return null
    }
    authUserId = user.id
    rawMetaPosition = user.user_metadata?.avatar_position
  }

  const metaAvatarPositionJson =
    rawMetaPosition && typeof rawMetaPosition === 'object'
      ? JSON.stringify(rawMetaPosition)
      : null

  return fetchUserProfileByAuthId(authUserId, metaAvatarPositionJson)
})

export async function requireAuthenticatedUser(options?: {
  allowUnonboarded?: boolean
}): Promise<AuthenticatedUserProfile> {
  const profile = await getCurrentUserProfile()
  if (!profile) {
    redirect('/login')
  }
  if (!options?.allowUnonboarded && !profile.is_onboarded) {
    redirect('/onboarding')
  }
  return profile
}

export async function requireRole(allowedRole: UserRole): Promise<AuthenticatedUserProfile> {
  const profile = await requireAuthenticatedUser()
  if (profile.role !== allowedRole) {
    redirect(getRoleHomePath(profile.role, profile))
  }
  return profile
}

export async function requireAdminFeature(
  feature: AdminFeatureKey
): Promise<AuthenticatedUserProfile> {
  const profile = await requireRole('admin')
  if (!hasAdminPermission(profile, feature)) {
    redirect(getDefaultAdminPath(profile))
  }
  return profile
}
