import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  canDeleteDrill,
  canEditDrill,
  canManageInvites,
  canReadDrill,
  canReadDrillImage,
  canReadOrWriteAttempt,
  canReadOrWriteSavedLayout,
  canUploadDrillImage,
  type ClubActor,
} from './permissions'

describe('Section 6 Club Permissions & Supabase Migration Rules', () => {
  const uninvitedGoogleUser: ClubActor = { userId: 'u-stranger', activeMember: false, isAdmin: false }
  const memberA: ClubActor = { userId: 'u-alice', activeMember: true, isAdmin: false }
  const memberB: ClubActor = { userId: 'u-bob', activeMember: true, isAdmin: false }
  const admin: ClubActor = { userId: 'u-admin', activeMember: true, isAdmin: true }

  const alicePrivate = { ownerId: 'u-alice', visibility: 'private' as const }
  const alicePublic = { ownerId: 'u-alice', visibility: 'public' as const }
  const aliceAttempt = { userId: 'u-alice' }
  const aliceSavedLayout = { userId: 'u-alice' }

  it('denies ALL access to anonymous visitors and uninvited Google accounts', () => {
    for (const actor of [null, uninvitedGoogleUser]) {
      expect(canReadDrill(actor, alicePublic)).toBe(false)
      expect(canReadDrill(actor, alicePrivate)).toBe(false)
      expect(canEditDrill(actor, alicePublic)).toBe(false)
      expect(canDeleteDrill(actor, alicePublic)).toBe(false)
      expect(canReadDrillImage(actor, alicePublic)).toBe(false)
      expect(canReadOrWriteAttempt(actor, aliceAttempt)).toBe(false)
      expect(canReadOrWriteSavedLayout(actor, aliceSavedLayout)).toBe(false)
    }
  })

  it('prevents Member B from reading or changing Member A private drills, images, or attempts', () => {
    expect(canReadDrill(memberB, alicePrivate)).toBe(false)
    expect(canEditDrill(memberB, alicePrivate)).toBe(false)
    expect(canDeleteDrill(memberB, alicePrivate)).toBe(false)
    expect(canReadDrillImage(memberB, alicePrivate)).toBe(false)
    expect(canUploadDrillImage(memberB, alicePrivate)).toBe(false)
    expect(canReadOrWriteAttempt(memberB, aliceAttempt)).toBe(false)
    expect(canReadOrWriteSavedLayout(memberB, aliceSavedLayout)).toBe(false)
  })

  it('lets Member B read public club drills and their images, but never edit or delete them', () => {
    expect(canReadDrill(memberB, alicePublic)).toBe(true)
    expect(canReadDrillImage(memberB, alicePublic)).toBe(true)
    expect(canEditDrill(memberB, alicePublic)).toBe(false)
    expect(canDeleteDrill(memberB, alicePublic)).toBe(false)
    expect(canUploadDrillImage(memberB, alicePublic)).toBe(false)
    expect(canManageInvites(memberB)).toBe(false)
  })

  it('allows creator to edit/delete own drills and attempt logs', () => {
    expect(canReadDrill(memberA, alicePrivate)).toBe(true)
    expect(canEditDrill(memberA, alicePrivate)).toBe(true)
    expect(canDeleteDrill(memberA, alicePrivate)).toBe(true)
    expect(canUploadDrillImage(memberA, alicePrivate)).toBe(true)
    expect(canReadOrWriteAttempt(memberA, aliceAttempt)).toBe(true)
    expect(canReadOrWriteSavedLayout(memberA, aliceSavedLayout)).toBe(true)
  })

  it('allows admin to delete drills, manage invites, and back up drills — but NOT edit others drills or read others attempts', () => {
    expect(canManageInvites(admin)).toBe(true)
    expect(canDeleteDrill(admin, alicePublic)).toBe(true)
    expect(canDeleteDrill(admin, alicePrivate)).toBe(true)
    expect(canReadDrill(admin, alicePrivate)).toBe(true) // admin backup includes private drills
    expect(canEditDrill(admin, alicePrivate)).toBe(false) // only creator can edit
    expect(canEditDrill(admin, alicePublic)).toBe(false)
    expect(canReadOrWriteAttempt(admin, aliceAttempt)).toBe(false) // attempts strictly private to owner
    expect(canReadOrWriteSavedLayout(admin, aliceSavedLayout)).toBe(false) // saved/traced tables strictly private to owner
  })

  it('verifies SQL migrations enable RLS on every table, enforce private bucket, and define strict policies', () => {
    const mig1 = fs.readFileSync(
      path.resolve('supabase/migrations/0001_club_schema_and_rls.sql'),
      'utf8',
    )
    const mig2 = fs.readFileSync(
      path.resolve('supabase/migrations/0002_storage_rules.sql'),
      'utf8',
    )
    const mig3 = fs.readFileSync(
      path.resolve('supabase/migrations/0003_saved_layouts_and_traced_tables.sql'),
      'utf8',
    )

    // Every table must have RLS enabled
    for (const tbl of ['club_invites', 'club_members', 'drills', 'drill_favourites', 'drill_attempts']) {
      expect(mig1).toContain(`alter table public.${tbl} enable row level security`)
    }

    // New drills default to private
    expect(mig1).toContain("visibility text not null default 'private'")

    // Creator-only update policy (no admin edit override within this policy statement)
    expect(mig1).toMatch(/create policy "drills_update_creator_only"[^;]*owner_id = auth\.uid\(\)/)
    expect(mig1).not.toMatch(/create policy "drills_update_creator_only"[^;]*is_club_admin/)

    // Attempts strictly owner-only (no admin read within this policy statement)
    expect(mig1).toMatch(/create policy "attempts_select_own_only"[^;]*user_id = auth\.uid\(\)/)
    expect(mig1).not.toMatch(/create policy "attempts_select_own_only"[^;]*is_club_admin/)

    // Storage bucket must NOT be public on the open internet
    expect(mig2).toContain("'drill-images'")
    expect(mig2).toContain('false, -- NEVER public on the open internet')
    expect(mig2).toContain('public.is_active_club_member()')

    // Saved & traced tables migration enforces RLS and strictly owner-only policies (coordinates only)
    expect(mig3).toContain('alter table public.saved_layouts enable row level security')
    expect(mig3).toMatch(/create policy "saved_layouts_select_own_only"[^;]*user_id = auth\.uid\(\)/)
    expect(mig3).not.toMatch(/create policy "saved_layouts_select_own_only"[^;]*is_club_admin/)
    expect(mig3).toMatch(/create policy "saved_layouts_insert_own_only"[^;]*user_id = auth\.uid\(\)/)
    expect(mig3).toMatch(/create policy "saved_layouts_delete_own_only"[^;]*user_id = auth\.uid\(\)/)
  })
})
