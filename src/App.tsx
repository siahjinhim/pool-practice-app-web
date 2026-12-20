import React, { useCallback, useEffect, useState } from 'react'
import {
  createSavedLayoutRecord,
  loadSavedLayouts,
  saveSavedLayouts,
  type Layout,
  type SavedLayout,
} from './table'
import { ShotHelper } from './recommender'
import { DrillPlanner, type Drill, type DrillAttempt } from './drills'
import { PoolMiniGame } from './game'
import { PhotoTracer } from './tracing'
import {
  ClubAccountPanel,
  addClubAttempt,
  claimOrFetchMembership,
  deleteCloudSavedLayout,
  deleteClubAttempt,
  deleteClubDrill,
  exportAdminFullClubBackup,
  fetchCloudSavedLayouts,
  fetchClubDrillsAndAttempts,
  getSupabaseClient,
  isCloudConfigured,
  saveCloudSavedLayout,
  saveClubDrill,
  setClubFavourite,
  type ClubMemberProfile,
} from './cloud'

type ActiveTab = 'shot-helper' | 'drills' | 'photo-trace' | 'play-game' | 'club'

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
  const [cloudSavedLayouts, setCloudSavedLayouts] = useState<SavedLayout[] | undefined>(undefined)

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
      setCloudSavedLayouts(undefined)
      return
    }
    const [{ drills, attempts }, savedLayouts] = await Promise.all([
      fetchClubDrillsAndAttempts(profile.userId),
      fetchCloudSavedLayouts(profile.userId),
    ])
    setCloudDrills(drills)
    setCloudAttempts(attempts)
    setCloudSavedLayouts(savedLayouts)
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
        setCloudSavedLayouts(undefined)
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
          setCloudSavedLayouts(undefined)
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

  /** Auto-save traced table coordinates (zero image data) so users can re-practice any previous traced table */
  const handleApplyTracedLayout = (layout: Layout, autoSuggest: boolean) => {
    if (layout.balls.length > 0) {
      const stamp = new Date().toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
      const record = createSavedLayoutRecord(`Traced table · ${stamp}`, layout, 'photo-trace')
      if (clubProfile) {
        void saveCloudSavedLayout(record, clubProfile.userId)
          .then(() => refreshCloudData(clubProfile))
          .catch(() => {
            // Fall back silently to local storage if offline
            saveSavedLayouts([record, ...loadSavedLayouts()].slice(0, 50))
          })
      } else {
        saveSavedLayouts([record, ...loadSavedLayouts()].slice(0, 50))
      }
    }
    openLayoutInShotHelper(layout, autoSuggest)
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
            className={`nav-tab ${activeTab === 'play-game' ? 'active' : ''}`}
            onClick={() => setActiveTab('play-game')}
            data-testid="nav-play-game"
          >
            Play Pool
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
            cloudSavedLayouts={cloudSavedLayouts}
            onCloudSaveLayout={
              clubProfile
                ? async (record) => {
                    await saveCloudSavedLayout(record, clubProfile.userId)
                    await refreshCloudData(clubProfile)
                  }
                : undefined
            }
            onCloudDeleteLayout={
              clubProfile
                ? async (id) => {
                    await deleteCloudSavedLayout(id)
                    await refreshCloudData(clubProfile)
                  }
                : undefined
            }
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
            onApplyLayout={(layout) => handleApplyTracedLayout(layout, false)}
            onApplyAndSuggest={(layout) => handleApplyTracedLayout(layout, true)}
            onCancel={() => setActiveTab('shot-helper')}
          />
        )}

        {activeTab === 'play-game' && <PoolMiniGame />}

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
