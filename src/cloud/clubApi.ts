import {
  DRILL_SCHEMA_VERSION,
  buildExportBundle,
  normalizeDrill,
  type Drill,
  type DrillAttempt,
  type ReferenceImage,
} from '../drills'
import { getSupabaseClient } from './supabaseClient'

export interface ClubMemberProfile {
  userId: string
  email: string
  displayName: string
  role: 'member' | 'admin'
  active: boolean
}

export interface ClubInviteRecord {
  email: string
  role: 'member' | 'admin'
  createdAt: string
}

interface DbDrillRow {
  id: string
  schema_version: number
  owner_id: string
  owner_name: string
  name: string
  instructions: string
  difficulty: 'beginner' | 'intermediate' | 'advanced'
  tags: string[]
  visibility: 'private' | 'public'
  layout: Drill['layout']
  paths: Drill['paths']
  target_zones: Drill['targetZones']
  notes: Drill['notes']
  strike: Drill['strike']
  goal: Drill['goal']
  reference_images: ReferenceImage[]
  created_at: string
  updated_at: string
}

interface DbAttemptRow {
  id: string
  schema_version: number
  user_id: string
  drill_id: string
  date: string
  successes: number
  tries: number
  note: string
  created_at: string
}

export async function signInWithGoogle(): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase) throw new Error('Online mode is not configured.')
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: window.location.origin,
    },
  })
  if (error) throw error
}

export async function signOutClub(): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase) return
  await supabase.auth.signOut()
}

/**
 * Verify that the currently signed-in Google user is an invited/active club member.
 * Returns null if not invited (Google account alone does NOT grant access).
 */
export async function claimOrFetchMembership(): Promise<ClubMemberProfile | null> {
  const supabase = getSupabaseClient()
  if (!supabase) return null
  const { data: sessionData } = await supabase.auth.getSession()
  if (!sessionData.session) return null

  const { data, error } = await supabase.rpc('claim_club_membership')
  if (error) throw error
  const row = Array.isArray(data) ? data[0] : data
  if (!row || !row.active) return null

  return {
    userId: row.user_id,
    email: row.email,
    displayName: row.display_name || row.email,
    role: row.role === 'admin' ? 'admin' : 'member',
    active: Boolean(row.active),
  }
}

async function resolveSignedImageUrls(images: ReferenceImage[]): Promise<ReferenceImage[]> {
  const supabase = getSupabaseClient()
  if (!supabase || images.length === 0) return images
  const out: ReferenceImage[] = []
  for (const img of images) {
    if (img.storagePath) {
      const { data } = await supabase.storage
        .from('drill-images')
        .createSignedUrl(img.storagePath, 3600)
      out.push({ ...img, dataUrl: data?.signedUrl || img.dataUrl })
    } else {
      out.push(img)
    }
  }
  return out
}

export async function fetchClubDrillsAndAttempts(userId: string): Promise<{
  drills: Drill[]
  attempts: DrillAttempt[]
}> {
  const supabase = getSupabaseClient()
  if (!supabase) return { drills: [], attempts: [] }

  const [drillsRes, favsRes, attemptsRes] = await Promise.all([
    supabase.from('drills').select('*').order('updated_at', { ascending: false }),
    supabase.from('drill_favourites').select('drill_id').eq('user_id', userId),
    supabase
      .from('drill_attempts')
      .select('*')
      .eq('user_id', userId)
      .order('date', { ascending: false }),
  ])

  if (drillsRes.error) throw drillsRes.error
  if (favsRes.error) throw favsRes.error
  if (attemptsRes.error) throw attemptsRes.error

  const favSet = new Set((favsRes.data ?? []).map((r: { drill_id: string }) => r.drill_id))
  const drills: Drill[] = []

  for (const row of (drillsRes.data ?? []) as DbDrillRow[]) {
    const signedImages = await resolveSignedImageUrls(row.reference_images ?? [])
    drills.push(
      normalizeDrill({
        schemaVersion: row.schema_version,
        id: row.id,
        ownerId: row.owner_id,
        ownerName: row.owner_name,
        name: row.name,
        instructions: row.instructions,
        difficulty: row.difficulty,
        tags: row.tags,
        visibility: row.visibility,
        layout: row.layout,
        paths: row.paths,
        targetZones: row.target_zones,
        notes: row.notes,
        strike: row.strike,
        goal: row.goal,
        referenceImages: signedImages,
        isFavourite: favSet.has(row.id),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }),
    )
  }

  const attempts: DrillAttempt[] = ((attemptsRes.data ?? []) as DbAttemptRow[]).map((a) => ({
    schemaVersion: a.schema_version,
    id: a.id,
    drillId: a.drill_id,
    date: a.date,
    successes: a.successes,
    tries: a.tries,
    note: a.note,
    createdAt: a.created_at,
  }))

  return { drills, attempts }
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(',')
  const mime = header?.match(/data:([^;]+);/)?.[1] || 'image/jpeg'
  const bin = atob(base64 || '')
  const arr = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i)
  return new Blob([arr], { type: mime })
}

export async function saveClubDrill(
  drill: Drill,
  profile: ClubMemberProfile,
): Promise<Drill> {
  const supabase = getSupabaseClient()
  if (!supabase) throw new Error('Online mode is not configured.')

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(drill.id)
  const drillId = isUuid ? drill.id : crypto.randomUUID()

  // First upsert the drill row so Storage RLS can verify ownership of drillId
  const initialRow = {
    id: drillId,
    schema_version: DRILL_SCHEMA_VERSION,
    owner_id: profile.userId,
    owner_name: profile.displayName,
    name: drill.name,
    instructions: drill.instructions,
    difficulty: drill.difficulty,
    tags: drill.tags,
    visibility: drill.visibility,
    layout: drill.layout,
    paths: drill.paths,
    target_zones: drill.targetZones,
    notes: drill.notes,
    strike: drill.strike,
    goal: drill.goal,
    reference_images: drill.referenceImages.map((img) => ({
      ...img,
      dataUrl: img.storagePath ? '' : img.dataUrl,
    })),
    updated_at: new Date().toISOString(),
  }

  const { error: upsertErr } = await supabase.from('drills').upsert(initialRow)
  if (upsertErr) throw upsertErr

  // Upload any newly added data-URL images into private Storage bucket drill-images
  const uploadedImages: ReferenceImage[] = []
  let changedImages = false
  for (const img of drill.referenceImages) {
    if (!img.storagePath && img.dataUrl.startsWith('data:')) {
      const storagePath = `${profile.userId}/${drillId}/${img.id}.jpg`
      const blob = dataUrlToBlob(img.dataUrl)
      const { error: uploadErr } = await supabase.storage
        .from('drill-images')
        .upload(storagePath, blob, { contentType: 'image/jpeg', upsert: true })
      if (uploadErr) throw uploadErr
      uploadedImages.push({ ...img, storagePath, dataUrl: '' })
      changedImages = true
    } else {
      uploadedImages.push({ ...img, dataUrl: img.storagePath ? '' : img.dataUrl })
    }
  }

  if (changedImages) {
    const { error: patchErr } = await supabase
      .from('drills')
      .update({ reference_images: uploadedImages })
      .eq('id', drillId)
    if (patchErr) throw patchErr
  }

  return { ...drill, id: drillId, ownerId: profile.userId, ownerName: profile.displayName }
}

export async function deleteClubDrill(drillId: string): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase) return
  const { error } = await supabase.from('drills').delete().eq('id', drillId)
  if (error) throw error
}

export async function setClubFavourite(
  userId: string,
  drillId: string,
  favourite: boolean,
): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase) return
  if (favourite) {
    const { error } = await supabase
      .from('drill_favourites')
      .upsert({ user_id: userId, drill_id: drillId })
    if (error) throw error
  } else {
    const { error } = await supabase
      .from('drill_favourites')
      .delete()
      .eq('user_id', userId)
      .eq('drill_id', drillId)
    if (error) throw error
  }
}

export async function addClubAttempt(
  userId: string,
  drillId: string,
  date: string,
  successes: number,
  tries: number,
  note: string,
): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase) return
  const { error } = await supabase.from('drill_attempts').insert({
    schema_version: DRILL_SCHEMA_VERSION,
    user_id: userId,
    drill_id: drillId,
    date,
    successes,
    tries,
    note,
  })
  if (error) throw error
}

export async function deleteClubAttempt(attemptId: string): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase) return
  const { error } = await supabase.from('drill_attempts').delete().eq('id', attemptId)
  if (error) throw error
}

/** Migrate local IndexedDB drills and attempts into the signed-in user's private cloud account */
export async function migrateLocalDrillsToCloud(
  localDrills: Drill[],
  localAttempts: DrillAttempt[],
  profile: ClubMemberProfile,
): Promise<{ migratedDrills: number; migratedAttempts: number }> {
  const idMap = new Map<string, string>()
  let migratedDrills = 0

  for (const d of localDrills) {
    const saved = await saveClubDrill(
      { ...d, visibility: 'private', ownerId: profile.userId, ownerName: profile.displayName },
      profile,
    )
    idMap.set(d.id, saved.id)
    migratedDrills++
  }

  let migratedAttempts = 0
  for (const a of localAttempts) {
    const cloudDrillId = idMap.get(a.drillId)
    if (!cloudDrillId) continue
    await addClubAttempt(profile.userId, cloudDrillId, a.date, a.successes, a.tries, a.note)
    migratedAttempts++
  }

  return { migratedDrills, migratedAttempts }
}

// --- Admin management functions ---

export async function listClubInvitesAndMembers(): Promise<{
  invites: ClubInviteRecord[]
  members: ClubMemberProfile[]
}> {
  const supabase = getSupabaseClient()
  if (!supabase) return { invites: [], members: [] }

  const [invRes, memRes] = await Promise.all([
    supabase.from('club_invites').select('*').order('created_at', { ascending: false }),
    supabase.from('club_members').select('*').order('created_at', { ascending: false }),
  ])
  if (invRes.error) throw invRes.error
  if (memRes.error) throw memRes.error

  return {
    invites: (invRes.data ?? []).map((r: { email: string; role: string; created_at: string }) => ({
      email: r.email,
      role: r.role === 'admin' ? 'admin' : 'member',
      createdAt: r.created_at,
    })),
    members: (memRes.data ?? []).map(
      (r: {
        user_id: string
        email: string
        display_name: string
        role: string
        active: boolean
      }) => ({
        userId: r.user_id,
        email: r.email,
        displayName: r.display_name || r.email,
        role: r.role === 'admin' ? 'admin' : 'member',
        active: Boolean(r.active),
      }),
    ),
  }
}

export async function inviteClubMember(email: string, invitedBy: string): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase) return
  const clean = email.trim().toLowerCase()
  if (!clean || !clean.includes('@')) throw new Error('Enter a valid email address.')
  const { error } = await supabase
    .from('club_invites')
    .upsert({ email: clean, role: 'member', invited_by: invitedBy })
  if (error) throw error
}

export async function removeClubInvite(email: string): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase) return
  const { error } = await supabase.from('club_invites').delete().eq('email', email)
  if (error) throw error
}

export async function removeClubMember(userId: string, email: string): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase) return
  const { error: memErr } = await supabase.from('club_members').delete().eq('user_id', userId)
  if (memErr) throw memErr
  await supabase.from('club_invites').delete().eq('email', email.toLowerCase())
}

export async function exportAdminFullClubBackup(allDrills: Drill[]): Promise<void> {
  // Admin backup includes all club drills (including private drills), never other members' attempts
  const bundle = buildExportBundle(allDrills, [], true)
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `pool-club-admin-backup-${new Date().toISOString().slice(0, 10)}.json`
  a.click()
  URL.revokeObjectURL(url)
}
