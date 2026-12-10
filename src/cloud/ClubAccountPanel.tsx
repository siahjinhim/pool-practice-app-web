import React, { useEffect, useState } from 'react'
import { listLocalAttempts, listLocalDrills } from '../drills'
import {
  inviteClubMember,
  listClubInvitesAndMembers,
  migrateLocalDrillsToCloud,
  removeClubInvite,
  removeClubMember,
  signInWithGoogle,
  signOutClub,
  type ClubInviteRecord,
  type ClubMemberProfile,
} from './clubApi'
import { isCloudConfigured } from './supabaseClient'

export interface ClubAccountPanelProps {
  profile: ClubMemberProfile | null
  uninvitedEmail: string | null
  onRefreshCloud: () => Promise<void>
}

export const ClubAccountPanel: React.FC<ClubAccountPanelProps> = ({
  profile,
  uninvitedEmail,
  onRefreshCloud,
}) => {
  const [invites, setInvites] = useState<ClubInviteRecord[]>([])
  const [members, setMembers] = useState<ClubMemberProfile[]>([])
  const [inviteEmail, setInviteEmail] = useState('')
  const [status, setStatus] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (profile?.role === 'admin') {
      listClubInvitesAndMembers()
        .then(({ invites: inv, members: mem }) => {
          setInvites(inv)
          setMembers(mem)
        })
        .catch(() => {
          // handled via UI errors on action
        })
    }
  }, [profile])

  const handleMigrateLocal = async () => {
    if (!profile) return
    setBusy(true)
    setError(null)
    setStatus(null)
    try {
      const [localDrills, localAttempts] = await Promise.all([
        listLocalDrills(),
        listLocalAttempts(),
      ])
      const customOnly = localDrills.filter((d) => !d.isStarter)
      const toMove = customOnly.length > 0 ? customOnly : localDrills
      const res = await migrateLocalDrillsToCloud(toMove, localAttempts, profile)
      await onRefreshCloud()
      setStatus(
        `Moved ${res.migratedDrills} local drills and ${res.migratedAttempts} practice attempts into your private account.`,
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Migration failed')
    } finally {
      setBusy(false)
    }
  }

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!profile) return
    setBusy(true)
    setError(null)
    try {
      await inviteClubMember(inviteEmail, profile.userId)
      setInviteEmail('')
      const updated = await listClubInvitesAndMembers()
      setInvites(updated.invites)
      setMembers(updated.members)
      setStatus('Invitation added. They can now sign in with Google.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add invite')
    } finally {
      setBusy(false)
    }
  }

  const handleRemoveMember = async (m: ClubMemberProfile) => {
    setBusy(true)
    setError(null)
    try {
      await removeClubMember(m.userId, m.email)
      const updated = await listClubInvitesAndMembers()
      setInvites(updated.invites)
      setMembers(updated.members)
      setStatus(`Removed ${m.email} from the club.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove member')
    } finally {
      setBusy(false)
    }
  }

  const handleRemoveInvite = async (email: string) => {
    setBusy(true)
    try {
      await removeClubInvite(email)
      const updated = await listClubInvitesAndMembers()
      setInvites(updated.invites)
    } finally {
      setBusy(false)
    }
  }

  if (!isCloudConfigured) {
    return (
      <section className="card club-panel" data-testid="club-local-mode-panel">
        <h2>Local Mode (Offline)</h2>
        <p>
          You are using Pool Practice App in <strong>local mode</strong> with no login required. All
          your drills, layouts, reference images, and practice logs stay saved in this browser
          (IndexedDB).
        </p>
        <p className="muted-text">
          Want to share drills with your pool club using free Supabase accounts and invite-only
          Google sign-in? Follow the step-by-step beginner guide in{' '}
          <code>docs/setup-online.md</code> and add <code>VITE_SUPABASE_URL</code> and{' '}
          <code>VITE_SUPABASE_ANON_KEY</code> to your environment settings.
        </p>
      </section>
    )
  }

  return (
    <section className="club-panel-stack" data-testid="club-online-panel">
      <div className="card">
        <h2>Club Account (Invite-Only)</h2>

        {uninvitedEmail && !profile && (
          <div className="alert-error" role="alert">
            <p>
              <strong>{uninvitedEmail}</strong> is not on the club invite list yet. Having a Google
              account alone does not give access. Ask your club admin to invite this email address.
            </p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void signOutClub()}>
              Sign out
            </button>
          </div>
        )}

        {!profile && !uninvitedEmail && (
          <div>
            <p>Sign in with an invited Google account to sync and share drills with your club.</p>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void signInWithGoogle()}
            >
              Sign in with Google
            </button>
          </div>
        )}

        {profile && (
          <div className="club-profile-box">
            <p>
              Signed in as <strong>{profile.displayName}</strong> ({profile.email}) ·{' '}
              <span className="pill pill-vis">
                {profile.role === 'admin' ? 'Club Admin' : 'Club Member'}
              </span>
            </p>

            <p className="alert-info">
              <strong>Privacy &amp; backup notice:</strong> New drills start as private (only visible
              to you). Practice attempt logs are always private to you. Please note that full club
              backups exported by the club admin include all drills on the server, including private
              drills.
            </p>

            <div className="toolbar-group">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={handleMigrateLocal}
              >
                Move my local drills into my account
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => void signOutClub()}>
                Sign out
              </button>
            </div>
          </div>
        )}

        {status && <p className="alert-success">{status}</p>}
        {error && <p className="alert-error">{error}</p>}
      </div>

      {profile?.role === 'admin' && (
        <div className="card">
          <h3>Admin: Manage Club Members</h3>
          <form onSubmit={handleInvite} className="inline-form">
            <input
              type="email"
              value={inviteEmail}
              onChange={(e) => setInviteEmail(e.target.value)}
              placeholder="member@gmail.com"
              className="text-input"
              required
            />
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Invite member
            </button>
          </form>

          <h4>Active Members ({members.length})</h4>
          <ul className="saved-layouts-list">
            {members.map((m) => (
              <li key={m.userId} className="saved-layout-item">
                <span>
                  <strong>{m.displayName}</strong> ({m.email}) — {m.role}
                </span>
                {m.userId !== profile.userId && (
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    disabled={busy}
                    onClick={() => handleRemoveMember(m)}
                  >
                    Remove
                  </button>
                )}
              </li>
            ))}
          </ul>

          <h4>Invited Emails ({invites.length})</h4>
          <ul className="saved-layouts-list">
            {invites.map((inv) => (
              <li key={inv.email} className="saved-layout-item">
                <span>
                  {inv.email} ({inv.role})
                </span>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={busy}
                  onClick={() => handleRemoveInvite(inv.email)}
                >
                  Revoke invite
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
