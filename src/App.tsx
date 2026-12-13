import React, { useCallback, useEffect, useState } from 'react'
import type { Layout } from './table'
import { ShotHelper } from './recommender'
import { DrillPlanner, type Drill, type DrillAttempt } from './drills'
import { PhotoTracer } from './tracing'
import {
  ClubAccountPanel,
  addClubAttempt,
  claimOrFetchMembership,
  deleteClubAttempt,
  deleteClubDrill,
  exportAdminFullClubBackup,
  fetchClubDrillsAndAttempts,
  getSupabaseClient,
  isCloudConfigured,
  saveClubDrill,
  setClubFavourite,
  type ClubMemberProfile,
} from './cloud'

type ActiveTab = 'shot-helper' | 'drills' | 'photo-trace' | 'club'

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<ActiveTab>('shot-helper')
  const [shotLayout, setShotLayout] = useState<Layout | null>(null)
  const [externalLayout, setExternalLayout] = useState<Layout | null>(null)
  const [externalLayoutVersion, setExternalLayoutVersion] = useState(0)
  const [externalAutoSuggest, setExternalAutoSuggest] = useState(false)

  // Optional PWA home screen install prompt
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null)

  // Optional Supabase club state (stays null/unused in local mode)
  const [clubProfile, setClubProfile] = useState<ClubMemberProfile | null>(null)
  const [uninvitedEmail, setUninvitedEmail] = useState<string | null>(null)
  const [cloudDrills, setCloudDrills] = useState<Drill[] | undefined>(undefined)
  const [cloudAttempts, setCloudAttempts] = useState<DrillAttempt[] | undefined>(undefined)

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault()
      setInstallPrompt(e as BeforeInstallPromptEvent)
    }
    window.addEventListener('beforeinstallprompt', onPrompt)
    return () => window.removeEventListener('beforeinstallprompt', onPrompt)
  }, [])

  const refreshCloudData = useCallback(async (profile: ClubMemberProfile | null) => {
    if (!profile) {
      setCloudDrills(undefined)
      setCloudAttempts(undefined)
      return
    }
    const { drills, attempts } = await fetchClubDrillsAndAttempts(profile.userId)
    setCloudDrills(drills)
    setCloudAttempts(attempts)
  }, [])

  useEffect(() => {
    if (!isCloudConfigured) return
    const supabase = getSupabaseClient()
    if (!supabase) return

    const syncSession = async () => {
      const { data } = await supabase.auth.getSession()
      if (!data.session) {
        setClubProfile(null)
        setUninvitedEmail(null)
        setCloudDrills(undefined)
        setCloudAttempts(undefined)
        return
      }
      try {
        const member = await claimOrFetchMembership()
        if (member) {
          setClubProfile(member)
          setUninvitedEmail(null)
          await refreshCloudData(member)
        } else {
          setClubProfile(null)
          setUninvitedEmail(data.session.user.email ?? 'Signed-in account')
          setCloudDrills(undefined)
          setCloudAttempts(undefined)
        }
      } catch {
        setClubProfile(null)
      }
    }

    void syncSession()
    const { data: sub } = supabase.auth.onAuthStateChange(() => {
      void syncSession()
    })
    return () => sub.subscription.unsubscribe()
  }, [refreshCloudData])

  const openLayoutInShotHelper = (layout: Layout, autoSuggest = false) => {
    setShotLayout(layout)
    setExternalLayout(layout)
    setExternalAutoSuggest(autoSuggest)
    setExternalLayoutVersion((v) => v + 1)
    setActiveTab('shot-helper')
  }

  const handleConsumeExternalLayout = useCallback(() => {
    setExternalAutoSuggest(false)
    setExternalLayoutVersion(0)
  }, [])

  const handleInstallClick = async () => {
    if (!installPrompt) return
    await installPrompt.prompt()
    await installPrompt.userChoice
    setInstallPrompt(null)
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <img src="/icon.svg" alt="" width={34} height={34} className="brand-icon" />
          <div>
            <h1 className="brand-title">Pool Practice</h1>
            <span className="brand-sub">9-Ball &amp; 10-Ball · 9 ft Table</span>
          </div>
        </div>

        <nav className="main-nav" aria-label="Main navigation">
          <button
            type="button"
            className={`nav-tab ${activeTab === 'shot-helper' ? 'active' : ''}`}
            onClick={() => setActiveTab('shot-helper')}
            data-testid="nav-shot-helper"
          >
            Shot Helper
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === 'drills' ? 'active' : ''}`}
            onClick={() => setActiveTab('drills')}
            data-testid="nav-drills"
          >
            Drill Planner
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === 'photo-trace' ? 'active' : ''}`}
            onClick={() => setActiveTab('photo-trace')}
            data-testid="nav-photo-trace"
          >
            Photo Trace
          </button>
          <button
            type="button"
            className={`nav-tab ${activeTab === 'club' ? 'active' : ''}`}
            onClick={() => setActiveTab('club')}
            data-testid="nav-club"
          >
            {clubProfile ? `Club (${clubProfile.displayName.split(' ')[0]})` : 'Local / Club'}
          </button>
          {installPrompt && (
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleInstallClick}>
              Install app
            </button>
          )}
        </nav>
      </header>

      <main className="app-main">
        {activeTab === 'shot-helper' && (
          <ShotHelper
            initialLayout={shotLayout}
            onLayoutChange={setShotLayout}
            externalLayout={externalLayout}
            externalLayoutVersion={externalLayoutVersion}
            externalAutoSuggest={externalAutoSuggest}
            onConsumeExternalLayout={handleConsumeExternalLayout}
            onOpenPhotoTracer={() => setActiveTab('photo-trace')}
          />
        )}

        {activeTab === 'drills' && (
          <DrillPlanner
            onOpenInShotHelper={openLayoutInShotHelper}
            cloudUser={
              clubProfile
                ? {
                    id: clubProfile.userId,
                    name: clubProfile.displayName,
                    isAdmin: clubProfile.role === 'admin',
                  }
                : null
            }
            cloudDrills={cloudDrills}
            cloudAttempts={cloudAttempts}
            onCloudSaveDrill={
              clubProfile
                ? async (drill) => {
                    await saveClubDrill(drill, clubProfile)
                    await refreshCloudData(clubProfile)
                  }
                : undefined
            }
            onCloudDeleteDrill={
              clubProfile
                ? async (drillId) => {
                    await deleteClubDrill(drillId)
                    await refreshCloudData(clubProfile)
                  }
                : undefined
            }
            onCloudToggleFavourite={
              clubProfile
                ? async (drillId, fav) => {
                    await setClubFavourite(clubProfile.userId, drillId, fav)
                    await refreshCloudData(clubProfile)
                  }
                : undefined
            }
            onCloudAddAttempt={
              clubProfile
                ? async (drillId, date, successes, tries, note) => {
                    await addClubAttempt(clubProfile.userId, drillId, date, successes, tries, note)
                    await refreshCloudData(clubProfile)
                  }
                : undefined
            }
            onCloudDeleteAttempt={
              clubProfile
                ? async (attemptId) => {
                    await deleteClubAttempt(attemptId)
                    await refreshCloudData(clubProfile)
                  }
                : undefined
            }
            onCloudExportAdminBackup={
              clubProfile?.role === 'admin' && cloudDrills
                ? async () => {
                    await exportAdminFullClubBackup(cloudDrills)
                  }
                : undefined
            }
          />
        )}

        {activeTab === 'photo-trace' && (
          <PhotoTracer
            onApplyLayout={(layout) => openLayoutInShotHelper(layout, false)}
            onApplyAndSuggest={(layout) => openLayoutInShotHelper(layout, true)}
            onCancel={() => setActiveTab('shot-helper')}
          />
        )}

        {activeTab === 'club' && (
          <ClubAccountPanel
            profile={clubProfile}
            uninvitedEmail={uninvitedEmail}
            onRefreshCloud={() => refreshCloudData(clubProfile)}
          />
        )}
      </main>
    </div>
  )
}
