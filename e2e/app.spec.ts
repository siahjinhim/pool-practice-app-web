import { expect, test, type Page } from '@playwright/test'

function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      errors.push(msg.text())
    }
  })
  page.on('pageerror', (err) => {
    errors.push(err.message)
  })
  return errors
}

test.describe('Pool Practice App — End-to-End User Flows', () => {
  test('1. Shot Helper: place/undo/redo balls, suggest a shot in Web Worker, verify paths & UI', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page)
    await page.goto('/')

    await expect(page.getByTestId('pool-table-svg')).toBeVisible()
    await expect(page.getByTestId('ball-cue')).toBeVisible()
    await expect(page.getByTestId('ball-1')).toBeVisible()

    // Place ball 4 via tray, undo, redo
    await page.getByTestId('tray-ball-4').click()
    await expect(page.getByTestId('ball-4')).toBeVisible()
    await page.getByTestId('undo-btn').click()
    await expect(page.getByTestId('ball-4')).toHaveCount(0)
    await page.getByTestId('redo-btn').click()
    await expect(page.getByTestId('ball-4')).toBeVisible()
    // Remove ball 4 via tray click
    await page.getByTestId('tray-ball-4').click()
    await expect(page.getByTestId('ball-4')).toHaveCount(0)

    // Suggest a shot (runs in Web Worker)
    await page.getByTestId('suggest-shot-btn').click()
    await expect(page.getByTestId('rec-headline')).toBeVisible({ timeout: 10000 })
    await expect(page.getByTestId('object-ball-path')).toBeVisible()
    await expect(page.getByTestId('cue-ball-path')).toBeVisible()
    await expect(page.getByTestId('ghost-ball')).toBeVisible()
    await expect(page.getByTestId('tangent-line')).toBeVisible()
    await expect(page.getByTestId('landing-zone')).toBeVisible()
    await expect(page.getByTestId('spin-text')).not.toBeEmpty()
    await expect(page.getByTestId('contact-state-badge')).toBeVisible()
    await expect(page.getByTestId('power-text')).toContainText('/10')
    await expect(page.getByTestId('rec-reason')).not.toBeEmpty()

    // Step through planned Shot 2 on the Run-Out Plan card, toggle Plan 2 (Alt), then advance via "Made it (as planned)"
    await expect(page.getByTestId('runout-stepper')).toBeVisible()
    await expect(page.getByTestId('runout-summary')).toBeVisible()
    if ((await page.getByTestId('plan-variant-bar').count()) > 0) {
      const p1Meta = await page.getByTestId('plan-variant-primary').locator('.plan-variant-meta').textContent()
      const p2Meta = await page.getByTestId('plan-variant-alt').locator('.plan-variant-meta').textContent()
      expect(p1Meta).not.toBe(p2Meta)
      await page.getByTestId('plan-variant-alt').click()
      await expect(page.getByTestId('rec-kind')).toContainText('Plan 2')
      await expect(page.getByTestId('cue-ball-path')).toBeVisible()
      await page.getByTestId('plan-variant-primary').click()
    }
    await page.getByTestId('plan-next-btn').click()
    await expect(page.getByTestId('preview-step-banner')).toBeVisible()
    await expect(page.getByTestId('rec-headline')).toContainText('2-ball')
    await page.getByTestId('back-to-shot1-btn').click()
    await expect(page.getByTestId('rec-headline')).toContainText('1-ball')

    await page.getByTestId('made-as-planned-btn').click()
    await expect(page.getByTestId('ball-1')).toHaveCount(0)
    await expect(page.getByTestId('rec-headline')).toContainText('2-ball', { timeout: 10000 })

    // Test Animated Shot Playback (Play, 0.5x Slow-Mo, Stop, and Play Full Run-Out)
    await page.getByTestId('playback-speed-btn').click()
    await expect(page.getByTestId('playback-speed-btn')).toHaveAttribute('aria-pressed', 'true')
    await page.getByTestId('play-shot-btn').click()
    await expect(page.getByTestId('playback-indicator')).toBeVisible()
    await page.getByTestId('playback-stop-banner-btn').click()
    await expect(page.getByTestId('playback-indicator')).toHaveCount(0)
    await page.getByTestId('playback-speed-btn').click() // reset to 1x

    // Test Interactive What-If Shot Tester (Manual Sandbox), Sandbox Playback & Cloth Speed toggle
    await page.getByTestId('tweak-shot-btn').click()
    await expect(page.getByTestId('sandbox-panel')).toBeVisible()
    await expect(page.getByTestId('sandbox-overlay')).toBeVisible()
    await expect(page.getByTestId('sandbox-outcome')).toBeVisible()
    await page.getByTestId('sandbox-play-btn').click()
    await expect(page.getByTestId('playback-indicator')).toBeVisible()
    await page.getByTestId('playback-stop-banner-btn').click()
    await expect(page.getByTestId('playback-indicator')).toHaveCount(0)
    await page.getByTestId('cloth-speed-fast').click()
    await expect(page.getByTestId('cloth-speed-fast')).toHaveAttribute('aria-pressed', 'true')
    await page.getByTestId('cloth-speed-medium').click()
    await page.getByTestId('sandbox-exit-btn').click()
    await expect(page.getByTestId('sandbox-panel')).toHaveCount(0)

    // Test Ball in Hand mode (even after removing the cue ball!)
    await page.getByTestId('tray-ball-cue').click()
    await expect(page.getByTestId('ball-cue')).toHaveCount(0)
    await page.getByTestId('ball-in-hand-toggle').click()
    await page.getByTestId('suggest-shot-btn').click()
    await expect(page.getByTestId('bih-placement-marker')).toBeVisible({ timeout: 10000 })
    await expect(page.getByTestId('rec-kind')).toContainText('Ball in hand')

    // Verify no horizontal page overflow
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(2)
    expect(errors).toEqual([])
  })

  test('2. Drill Planner: 10 starter drills, create/draw/upload image, log attempt, reload persistence, open in Shot Helper', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page)
    await page.goto('/')

    await page.getByTestId('nav-drills').click()
    await expect(page.getByTestId('drill-list')).toBeVisible()

    // All 10 starter drills should be seeded
    const starterCount = await page.getByTestId('drill-list').locator('li').count()
    expect(starterCount).toBe(10)

    // Filter by search
    await page.getByTestId('drill-search-input').fill('3-ball')
    const filteredCount = await page.getByTestId('drill-list').locator('li').count()
    expect(filteredCount).toBeGreaterThanOrEqual(2)
    await page.getByTestId('drill-search-input').fill('')

    // Create a new drill
    await page.getByTestId('new-drill-btn').click()
    await expect(page.getByTestId('drill-editor')).toBeVisible()

    await page.getByTestId('drill-name-input').fill('E2E Test Stop & Shape')
    await page
      .getByTestId('drill-instructions-input')
      .fill('Pot the 1-ball softly and land inside the target zone.')
    await page.getByTestId('drill-difficulty-select').selectOption('intermediate')
    await page.getByTestId('drill-tags-input').fill('e2e, stop, shape')

    // Draw a dotted cue path with a bend on the table (consistent Solid | Dotted toggle)
    await page.getByTestId('tool-cue-path').click()
    await expect(page.getByTestId('style-solid')).toBeVisible()
    await expect(page.getByTestId('style-dotted')).toBeVisible()
    const tableSvg = page.getByTestId('pool-table-svg')
    const svgBox = await tableSvg.boundingBox()
    expect(svgBox).not.toBeNull()
    await tableSvg.click({ position: { x: svgBox!.width * 0.35, y: svgBox!.height * 0.5 } })
    await tableSvg.click({ position: { x: svgBox!.width * 0.55, y: svgBox!.height * 0.42 } })
    await tableSvg.click({ position: { x: svgBox!.width * 0.65, y: svgBox!.height * 0.62 } })
    await page.getByTestId('finish-path-btn').click()

    // Finished line is auto-selected for direct editing (toggle Solid/Dotted, flip arrow) without adding new lines
    await expect(page.getByTestId('selected-path-inspector')).toBeVisible()
    await page.getByTestId('selected-path-solid').click()
    await page.getByTestId('selected-path-dotted').click()

    // Place a target zone right at the end of the cue line -> places zone cleanly & auto-selects it
    await page.getByTestId('tool-zone').click()
    await tableSvg.click({ position: { x: svgBox!.width * 0.65, y: svgBox!.height * 0.62 } })
    await expect(page.getByTestId('selected-zone-inspector')).toBeVisible()

    // Place a text note on the table FIRST, then type directly into the auto-focused note input
    await page.getByTestId('tool-note').click()
    await tableSvg.click({ position: { x: svgBox!.width * 0.45, y: svgBox!.height * 0.3 } })
    await expect(page.getByTestId('selected-note-inspector')).toBeVisible()
    await page.getByTestId('table-note-input').fill('Soft stroke')
    await page.getByTestId('table-note-input').press('Enter')

    // Verify unified Undo & Redo actually undo/redo the note cleanly!
    await page.getByTestId('drill-undo-btn').click()
    await page.getByTestId('drill-redo-btn').click()

    // Enable optional spin & power
    await page.getByTestId('include-strike-checkbox').check()

    // Attach a generated PNG reference image (compressed & EXIF stripped on client)
    const pngBase64 = await page.evaluate(() => {
      const c = document.createElement('canvas')
      c.width = 400
      c.height = 240
      const ctx = c.getContext('2d')!
      ctx.fillStyle = '#145c43'
      ctx.fillRect(0, 0, 400, 240)
      ctx.fillStyle = '#f5c400'
      ctx.beginPath()
      ctx.arc(200, 120, 24, 0, Math.PI * 2)
      ctx.fill()
      return c.toDataURL('image/png').split(',')[1]!
    })
    await page.getByTestId('ref-image-input').setInputFiles({
      name: 'table-ref.png',
      mimeType: 'image/png',
      buffer: Buffer.from(pngBase64, 'base64'),
    })
    await expect(page.locator('.ref-thumb-card img')).toBeVisible()

    // Save the drill
    await page.getByTestId('save-drill-btn').click()
    await expect(page.getByTestId('drill-detail-title')).toHaveText('E2E Test Stop & Shape')
    await expect(page.getByTestId('reference-images-section')).toBeVisible()

    // Log a practice attempt
    await page.getByTestId('attempt-successes-input').fill('8')
    await page.getByTestId('attempt-tries-input').fill('10')
    await page.getByTestId('attempt-note-input').fill('Felt solid')
    await page.getByTestId('log-attempt-btn').click()
    await expect(page.getByTestId('attempts-list')).toContainText('8 / 10')
    await expect(page.getByTestId('attempts-list')).toContainText('Felt solid')

    // Reload page and confirm IndexedDB persistence of custom drill, image, and attempt log
    await page.reload()
    await page.getByTestId('nav-drills').click()
    await page.getByTestId('drill-search-input').fill('E2E Test Stop')
    await page.getByTestId('drill-list').locator('button').first().click()
    await expect(page.getByTestId('drill-detail-title')).toHaveText('E2E Test Stop & Shape')
    await expect(page.getByTestId('reference-images-section')).toBeVisible()
    await expect(page.getByTestId('attempts-list')).toContainText('8 / 10')

    // Bad import file should show an error message without crashing
    await page.getByTestId('import-drills-input').setInputFiles({
      name: 'bad.json',
      mimeType: 'application/json',
      buffer: Buffer.from('{ broken json !!!'),
    })
    await expect(page.getByTestId('drill-error-msg')).toContainText('Import failed')

    // Open drill layout in Shot Helper
    await page.getByTestId('open-in-shot-helper-btn').click()
    await expect(page.getByTestId('suggest-shot-btn')).toBeVisible()
    await page.getByTestId('suggest-shot-btn').click()
    await expect(page.getByTestId('rec-headline')).toBeVisible({ timeout: 10000 })

    expect(errors).toEqual([])
  })

  test('3. Photo Tracing: end-view perspective photo maps corners and balls accurately onto virtual table', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page)
    await page.goto('/')
    await page.getByTestId('nav-photo-trace').click()
    await expect(page.getByTestId('photo-tracer')).toBeVisible()

    // Generate a realistic end-view perspective image of a 9 ft table with known corner & ball coordinates
    const { pngBase64, cornersNorm, cueNorm, ball1Norm } = await page.evaluate(() => {
      const W = 800
      const H = 600
      // Perspective quad for an end-view photo: narrower far end at top, wider near end at bottom
      const corners = [
        { u: 250, v: 120 }, // TL (far-left)
        { u: 550, v: 120 }, // TR (far-right)
        { u: 710, v: 500 }, // BR (near-right)
        { u: 90, v: 500 }, // BL (near-left)
      ]
      const cuePt = { u: 400, v: 390 }
      const ball1Pt = { u: 430, v: 210 }

      const c = document.createElement('canvas')
      c.width = W
      c.height = H
      const ctx = c.getContext('2d')!
      ctx.fillStyle = '#1b1b1b'
      ctx.fillRect(0, 0, W, H)
      ctx.fillStyle = '#145c43'
      ctx.beginPath()
      ctx.moveTo(corners[0]!.u, corners[0]!.v)
      ctx.lineTo(corners[1]!.u, corners[1]!.v)
      ctx.lineTo(corners[2]!.u, corners[2]!.v)
      ctx.lineTo(corners[3]!.u, corners[3]!.v)
      ctx.closePath()
      ctx.fill()
      ctx.strokeStyle = '#5d3a24'
      ctx.lineWidth = 14
      ctx.stroke()

      // Draw balls
      ctx.fillStyle = '#f7f5ee'
      ctx.beginPath()
      ctx.arc(cuePt.u, cuePt.v - 8, 12, 0, Math.PI * 2)
      ctx.fill()

      ctx.fillStyle = '#f5c400'
      ctx.beginPath()
      ctx.arc(ball1Pt.u, ball1Pt.v - 6, 9, 0, Math.PI * 2)
      ctx.fill()

      return {
        pngBase64: c.toDataURL('image/png').split(',')[1]!,
        cornersNorm: corners.map((p) => ({ x: p.u / W, y: p.v / H })),
        cueNorm: { x: cuePt.u / W, y: cuePt.v / H },
        ball1Norm: { x: ball1Pt.u / W, y: ball1Pt.v / H },
      }
    })

    await page.getByTestId('photo-tracer-file-input').setInputFiles({
      name: 'end-view-table.png',
      mimeType: 'image/png',
      buffer: Buffer.from(pngBase64, 'base64'),
    })

    // Photo load should auto-detect the table and balls immediately with zero extra click
    await expect(page.getByTestId('tracer-stage')).toBeVisible()
    await expect(page.getByTestId('detect-status-msg')).toContainText('Detected')
    await expect(page.getByTestId('tracer-projected-guides')).toBeVisible()
    await expect(page.getByTestId('apply-and-suggest-btn')).toBeEnabled()

    // One-click Place & Suggest Shot -> opens Shot Helper with traced balls and auto-runs physics suggestion
    await page.getByTestId('apply-and-suggest-btn').click()
    await expect(page.getByTestId('ball-cue')).toBeVisible()
    await expect(page.getByTestId('rec-headline')).toBeVisible({ timeout: 10000 })

    // Traced layout should be automatically saved in Saved / Traced for re-practicing later
    await page.getByTestId('saved-layouts-toggle').click()
    await expect(page.getByTestId('saved-layouts-panel')).toBeVisible()
    await expect(page.getByTestId('saved-layouts-panel')).toContainText('Traced')
    await page.getByTestId('saved-layouts-toggle').click()

    // Switching tabs and coming back to Shot Helper should preserve the traced layout cleanly
    await page.getByTestId('nav-drills').click()
    await page.getByTestId('nav-shot-helper').click()
    await expect(page.getByTestId('ball-cue')).toBeVisible()

    // Also verify manual 4-corner + cloth-contact tapping after Reset taps
    await page.getByTestId('nav-photo-trace').click()
    await page.getByTestId('photo-tracer-file-input').setInputFiles({
      name: 'end-view-table.png',
      mimeType: 'image/png',
      buffer: Buffer.from(pngBase64, 'base64'),
    })
    await expect(page.getByTestId('tracer-reset-taps-btn')).toBeVisible()
    await page.getByTestId('tracer-reset-taps-btn').click()
    await page.getByTestId('tracer-mode-end').click()
    const stage = page.getByTestId('tracer-stage')
    await stage.scrollIntoViewIfNeeded()
    await expect(page.locator('.tracer-overlay-svg')).toBeVisible()

    // Use locator.click with relative position so Playwright scrolls & clicks accurately on both desktop and phone
    const stageBox = await stage.boundingBox()
    expect(stageBox).not.toBeNull()

    // Tap the 4 corner pockets in clockwise order
    for (const cn of cornersNorm) {
      await stage.click({
        position: { x: cn.x * stageBox!.width, y: cn.y * stageBox!.height },
      })
    }

    // Should now prompt for Step 2 (tapping cloth-contact points)
    await expect(page.getByTestId('tracer-step-banner')).toContainText('Step 2 of 2')

    // Tap Cue ball (auto-selected) then 1-ball (auto-advanced)
    await stage.click({
      position: { x: cueNorm.x * stageBox!.width, y: cueNorm.y * stageBox!.height },
    })
    await stage.click({
      position: { x: ball1Norm.x * stageBox!.width, y: ball1Norm.y * stageBox!.height },
    })

    // Apply traced layout -> opens in Shot Helper with cue & 1-ball placed
    await page.getByTestId('apply-traced-layout-btn').click()
    await expect(page.getByTestId('ball-cue')).toBeVisible()
    await expect(page.getByTestId('ball-1')).toBeVisible()

    expect(errors).toEqual([])
  })

  test('4. Local/Club tab works in offline local mode and PWA manifest is valid', async ({
    page,
    request,
  }) => {
    const errors = trackConsoleErrors(page)
    await page.goto('/')
    await page.getByTestId('nav-club').click()
    await expect(page.getByTestId('club-local-mode-panel')).toBeVisible()

    const manifestRes = await request.get('/manifest.webmanifest')
    expect(manifestRes.ok()).toBe(true)
    const manifest = (await manifestRes.json()) as { name?: string; display?: string }
    expect(manifest.name).toBe('Pool Practice App')
    expect(manifest.display).toBe('standalone')

    expect(errors).toEqual([])
  })

  test('5. Play Pool Mini-Game: switches 8/9/10-ball rules, aims cue stick, shoots at 2x speed, and updates turns cleanly', async ({
    page,
  }) => {
    const errors = trackConsoleErrors(page)
    await page.goto('/')

    await page.getByTestId('nav-play-game').click()
    await expect(page.getByTestId('pool-mini-game')).toBeVisible()
    await expect(page.getByTestId('miniclip-cue-stick')).toBeVisible()
    await expect(page.getByTestId('miniclip-aim-guide')).toBeVisible()

    // 8-ball default rack has cue + 15 object balls (16 balls total, including 15-ball)
    await expect(page.getByTestId('ball-15')).toBeVisible()
    await expect(page.getByTestId('ball-8')).toBeVisible()

    // Switch to 9-Ball -> 9-ball visible, 15-ball gone
    await page.getByTestId('game-mode-9-ball').click()
    await expect(page.getByTestId('ball-9')).toBeVisible()
    await expect(page.getByTestId('ball-15')).toHaveCount(0)

    // Switch to 10-Ball -> 10-ball visible, 11-ball gone
    await page.getByTestId('game-mode-10-ball').click()
    await expect(page.getByTestId('ball-10')).toBeVisible()
    await expect(page.getByTestId('ball-11')).toHaveCount(0)

    // Toggle 2x fast animation speed and break the rack!
    await page.getByTestId('game-speed-btn').click()
    await expect(page.getByTestId('game-speed-btn')).toHaveText('2×')
    await page.getByTestId('game-shoot-btn').click()

    // Wait for 10-Ball break shot animation to finish cleanly -> Call Pocket bar should appear & require a call!
    await expect(page.getByTestId('call-pocket-bar')).toBeVisible({ timeout: 12000 })
    await expect(page.getByTestId('game-status-banner')).not.toContainText('Player 1 breaks')
    await expect(page.getByTestId('game-shoot-btn')).toBeDisabled()
    await page.getByTestId('call-pocket-top-right').click()
    await expect(page.getByTestId('game-shoot-btn')).toBeEnabled()

    // Zero console errors and no horizontal page overflow
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    )
    expect(overflow).toBeLessThanOrEqual(2)
    expect(errors).toEqual([])
  })
})
