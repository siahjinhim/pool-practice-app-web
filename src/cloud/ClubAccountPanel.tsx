import React, { useEffect, useState } from 'react'
import { listLocalAttempts, listLocalDrills } from '../drills'
import { loadSavedLayouts } from '../table'
import {
  inviteClubMember,
  listClubInvitesAndMembers,
  migrateLocalDrillsToCloud,
  removeClubInvite,
  removeClubMember,
  sendPasswordReset,
  signInWithGoogle,
  signInWithPassword,
  signOutClub,
  signUpWithPassword,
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
  const [authMode, setAuthMode] = useState<'signin' | 'signup'>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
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

  const handlePasswordAuth = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError(null)
    setStatus(null)
    try {
      if (authMode === 'signin') {
        await signInWithPassword(email, password)
        setPassword('')
        setStatus('Signed in! Loading your synced drills and traced tables…')
      } else {
        const res = await signUpWithPassword(email, password, displayName)
        setPassword('')
        if (res.needsEmailConfirmation) {
          setStatus(
            'Account created! Check your email inbox for the confirmation link, then sign in with your password.',
          )
        } else {
          setStatus('Account created and signed in!')
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed')
    } finally {
      setBusy(false)
    }
  }

  const handleForgotPassword = async () => {
    setBusy(true)
    setError(null)
    setStatus(null)
    try {
      await sendPasswordReset(email)
      setStatus('Password reset link sent! Check your email inbox.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send reset email')
    } finally {
      setBusy(false)
    }
  }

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
      const localLayouts = loadSavedLayouts()
      const customOnly = localDrills.filter((d) => !d.isStarter)
      const toMove = customOnly.length > 0 ? customOnly : localDrills
      const res = await migrateLocalDrillsToCloud(toMove, localAttempts, profile, localLayouts)
      await onRefreshCloud()
      setStatus(
        `Synced ${res.migratedDrills} drills, ${res.migratedAttempts} practice attempts, and ${res.migratedLayouts} saved/traced tables into your account (coordinates only, no photos uploaded).`,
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
      setStatus('Invitation added. They can now create a password account or sign in with that email.')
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

  const handleRemoveInvite = async (inviteEmailToRemove: string) => {
    setBusy(true)
    try {
      await removeClubInvite(inviteEmailToRemove)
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
          your drills, traced table layouts, and practice logs stay saved on this device.
        </p>
        <p className="muted-text">
          Want to log in with a password across your phone and laptop to sync your drills and
          previous traced tables (coordinates only — no photos stored on the server)? Follow the
          step-by-step free hosting guide in <code>docs/setup-online.md</code> and add{' '}
          <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> to your hosting
          settings.
        </p>
      </section>
    )
  }

  return (
    <section className="club-panel-stack" data-testid="club-online-panel">
      <div className="card">
        <h2>Account &amp; Cross-Device Sync</h2>

        {uninvitedEmail && !profile && (
          <div className="alert-error" role="alert">
            <p>
              <strong>{uninvitedEmail}</strong> is not on the club invite list yet. Ask your club
              admin to invite this email address first, then refresh or sign in again.
            </p>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => void signOutClub()}
            >
              Sign out
            </button>
          </div>
        )}

        {!profile && !uninvitedEmail && (
          <div className="auth-box" data-testid="password-auth-form">
            <p className="muted-text" style={{ marginTop: 0 }}>
              Sign in with your email &amp; password on any phone or computer to sync your drill
              layouts and previous traced tables. Only ball positions are saved — no table photos are
              uploaded.
            </p>

            <div className="toolbar-group" style={{ marginBottom: '0.85rem' }}>
              <button
                type="button"
                className={`btn btn-sm ${authMode === 'signin' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  setAuthMode('signin')
                  setError(null)
                  setStatus(null)
                }}
                data-testid="auth-tab-signin"
              >
                Sign in
              </button>
              <button
                type="button"
                className={`btn btn-sm ${authMode === 'signup' ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => {
                  setAuthMode('signup')
                  setError(null)
                  setStatus(null)
                }}
                data-testid="auth-tab-signup"
              >
                Create account
              </button>
            </div>

            <form onSubmit={handlePasswordAuth} className="auth-form">
              {authMode === 'signup' && (
                <label className="form-field">
                  <span>Display name</span>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="e.g. Alex"
                    className="text-input"
                    autoComplete="name"
                    required
                  />
                </label>
              )}

              <label className="form-field">
                <span>Email</span>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="text-input"
                  autoComplete="email"
                  required
                />
              </label>

              <label className="form-field">
                <span>Password</span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={authMode === 'signup' ? 'At least 6 characters' : 'Your password'}
                  className="text-input"
                  autoComplete={authMode === 'signup' ? 'new-password' : 'current-password'}
                  minLength={6}
                  required
                />
              </label>

              <div className="toolbar-group" style={{ marginTop: '0.35rem' }}>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy
                    ? 'Please wait…'
                    : authMode === 'signin'
                      ? 'Sign in with password'
                      : 'Create password account'}
                </button>
                {authMode === 'signin' && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() => void handleForgotPassword()}
                  >
                    Forgot password?
                  </button>
                )}
              </div>
            </form>

            <div className="auth-divider">
              <span>or</span>
            </div>

            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={busy}
              onClick={() => void signInWithGoogle()}
            >
              Sign in with Google (optional)
            </button>
          </div>
        )}

        {profile && (
          <div className="club-profile-box">
            <p>
              Signed in as <strong>{profile.displayName}</strong> ({profile.email}) ·{' '}
              <span className="pill pill-vis">
                {profile.role === 'admin' ? 'Club Admin' : 'Member'}
              </span>
            </p>

            <p className="alert-info">
              <strong>Storage &amp; privacy:</strong> Your drill layouts, practice logs, and
              previous traced tables sync automatically across all devices signed into this account.
              Only lightweight ball coordinates are saved (no photos uploaded, under 1 KB per table).
              New drills start private, and attempt logs &amp; traced tables are visible only to you.
            </p>

            <div className="toolbar-group">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={handleMigrateLocal}
              >
                Move local drills &amp; traced tables to my account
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
              placeholder="member@example.com"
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
