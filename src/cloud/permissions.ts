/**
 * Client-side mirror of the PostgreSQL Row Level Security rules in
 * supabase/migrations/0001_club_schema_and_rls.sql and 0002_storage_rules.sql.
 *
 * Security is ALWAYS enforced in PostgreSQL & Storage RLS; these helpers keep the UI consistent
 * and allow thorough unit testing of every permission edge case.
 */

export interface ClubActor {
  userId: string
  activeMember: boolean
  isAdmin: boolean
}

export interface DrillAccessTarget {
  ownerId: string
  visibility: 'private' | 'public'
}

export interface AttemptAccessTarget {
  userId: string
}

export function canReadDrill(actor: ClubActor | null, drill: DrillAccessTarget): boolean {
  if (!actor || !actor.activeMember) return false
  return drill.ownerId === actor.userId || drill.visibility === 'public' || actor.isAdmin
}

export function canEditDrill(actor: ClubActor | null, drill: DrillAccessTarget): boolean {
  if (!actor || !actor.activeMember) return false
  // Only the creator can edit a drill (not even an admin)
  return drill.ownerId === actor.userId
}

export function canDeleteDrill(actor: ClubActor | null, drill: DrillAccessTarget): boolean {
  if (!actor || !actor.activeMember) return false
  return drill.ownerId === actor.userId || actor.isAdmin
}

export function canReadDrillImage(actor: ClubActor | null, parentDrill: DrillAccessTarget): boolean {
  // Reference images follow the exact same visibility as their parent drill
  return canReadDrill(actor, parentDrill)
}

export function canUploadDrillImage(actor: ClubActor | null, parentDrill: DrillAccessTarget): boolean {
  return canEditDrill(actor, parentDrill)
}

export function canReadOrWriteAttempt(actor: ClubActor | null, attempt: AttemptAccessTarget): boolean {
  if (!actor || !actor.activeMember) return false
  // Attempt logs are strictly visible only to the person who made them (not even admin)
  return attempt.userId === actor.userId
}

export function canReadOrWriteSavedLayout(
  actor: ClubActor | null,
  savedLayout: AttemptAccessTarget,
): boolean {
  if (!actor || !actor.activeMember) return false
  // Saved & traced table layouts are strictly private to the user who created them
  return savedLayout.userId === actor.userId
}

export function canManageInvites(actor: ClubActor | null): boolean {
  return Boolean(actor && actor.activeMember && actor.isAdmin)
}
