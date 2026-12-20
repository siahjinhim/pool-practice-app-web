import {
  DRILL_SCHEMA_VERSION,
  buildExportBundle,
  normalizeDrill,
  type Drill,
  type DrillAttempt,
  type ReferenceImage,
} from '../drills'
import { SCHEMA_VERSION, type Layout, type SavedLayout, type SavedLayoutSource } from '../table'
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

interface DbSavedLayoutRow {
  id: string
  schema_version: number
  user_id: string
  name: string
  source: SavedLayoutSource
  layout: Layout
  created_at: string
  updated_at: string
}

export async function signInWithPassword(email: string, password: string): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase) throw new Error('Online mode is not configured.')
  const cleanEmail = email.trim().toLowerCase()
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Enter a valid email address.')
  }
  if (!password) {
    throw new Error('Enter your password.')
  }
  const { error } = await supabase.auth.signInWithPassword({
    email: cleanEmail,
    password,
  })
  if (error) throw error
}

export async function signUpWithPassword(
  email: string,
  password: string,
  displayName: string,
): Promise<{ needsEmailConfirmation: boolean }> {
  const supabase = getSupabaseClient()
  if (!supabase) throw new Error('Online mode is not configured.')
  const cleanEmail = email.trim().toLowerCase()
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Enter a valid email address.')
  }
  if (password.length < 6) {
    throw new Error('Password must be at least 6 characters.')
  }
  const cleanName = displayName.trim() || cleanEmail.split('@')[0] || cleanEmail
  const { data, error } = await supabase.auth.signUp({
    email: cleanEmail,
    password,
    options: {
      data: { full_name: cleanName },
      emailRedirectTo: window.location.origin,
    },
  })
  if (error) throw error
  return { needsEmailConfirmation: !data.session }
}

export async function sendPasswordReset(email: string): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase) throw new Error('Online mode is not configured.')
  const cleanEmail = email.trim().toLowerCase()
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Enter your email address first so we can send a reset link.')
  }
  const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail, {
    redirectTo: window.location.origin,
  })
  if (error) throw error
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

export async function saveClubDrill(
  drill: Drill,
  profile: ClubMemberProfile,
): Promise<Drill> {
  const supabase = getSupabaseClient()
  if (!supabase) throw new Error('Online mode is not configured.')

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(drill.id)
  const drillId = isUuid ? drill.id : crypto.randomUUID()

  // Store only lightweight JSON ball coordinates, paths, zones, and notes (zero image uploads to keep server storage tiny)
  const row = {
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
    reference_images: [] as ReferenceImage[],
    updated_at: new Date().toISOString(),
  }

  const { error: upsertErr } = await supabase.from('drills').upsert(row)
  if (upsertErr) throw upsertErr

  return {
    ...drill,
    id: drillId,
    ownerId: profile.userId,
    ownerName: profile.displayName,
    referenceImages: [],
  }
}

export async function fetchCloudSavedLayouts(userId: string): Promise<SavedLayout[]> {
  const supabase = getSupabaseClient()
  if (!supabase) return []

  const { data, error } = await supabase
    .from('saved_layouts')
    .select('*')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })

  if (error) {
    // Gracefully handle projects where migration 0003 hasn't been run yet
    if (error.code === '42P01' || error.code === 'PGRST205') return []
    throw error
  }

  return ((data ?? []) as DbSavedLayoutRow[]).map((row) => ({
    schemaVersion: row.schema_version || SCHEMA_VERSION,
    id: row.id,
    name: row.name,
    source: row.source === 'photo-trace' ? 'photo-trace' : 'manual',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    layout: {
      balls: Array.isArray(row.layout?.balls) ? row.layout.balls : [],
    },
  }))
}

export async function saveCloudSavedLayout(
  record: SavedLayout,
  userId: string,
): Promise<SavedLayout> {
  const supabase = getSupabaseClient()
  if (!supabase) throw new Error('Online mode is not configured.')

  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(record.id)
  const id = isUuid ? record.id : crypto.randomUUID()
  const now = new Date().toISOString()

  // Coordinates only (no image bytes saved on the server)
  const cleanLayout: Layout = {
    balls: record.layout.balls.map((b) => ({
      id: b.id,
      position: { x: b.position.x, y: b.position.y },
    })),
  }

  const { error } = await supabase.from('saved_layouts').upsert({
    id,
    schema_version: SCHEMA_VERSION,
    user_id: userId,
    name: record.name.trim() || 'Untitled layout',
    source: record.source === 'photo-trace' ? 'photo-trace' : 'manual',
    layout: cleanLayout,
    created_at: record.createdAt || now,
    updated_at: now,
  })
  if (error) throw error

  return {
    ...record,
    id,
    layout: cleanLayout,
    updatedAt: now,
  }
}

export async function deleteCloudSavedLayout(layoutId: string): Promise<void> {
  const supabase = getSupabaseClient()
  if (!supabase) return
  const { error } = await supabase.from('saved_layouts').delete().eq('id', layoutId)
  if (error) throw error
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

/** Migrate local IndexedDB drills, attempts, and saved/traced layouts into the signed-in user's private cloud account */
export async function migrateLocalDrillsToCloud(
  localDrills: Drill[],
  localAttempts: DrillAttempt[],
  profile: ClubMemberProfile,
  localSavedLayouts: SavedLayout[] = [],
): Promise<{ migratedDrills: number; migratedAttempts: number; migratedLayouts: number }> {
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

  let migratedLayouts = 0
  for (const savedLayout of localSavedLayouts) {
    await saveCloudSavedLayout(savedLayout, profile.userId)
    migratedLayouts++
  }

  return { migratedDrills, migratedAttempts, migratedLayouts }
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
