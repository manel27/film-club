import { expect, test, type Locator, type Page } from '@playwright/test'
import { E2E_MEMBER, E2E_PASSWORD, SEED_VIEWER } from './fixtures'

// Uses the synthetic films in supabase/seed.sql.
const SCREENSHOTS = 'test-results/screenshots'
const THEMES = ['letterboxd', 'superman', 'batman']
// Before the seed's next film (Tomorrow's Feature, 2099-12-05), and in the past, so the session stays valid.
const BEFORE_NEXT_FILM = new Date('2026-11-20T12:00:00Z')

async function logIn(page: Page, email: string, password: string) {
  await page.goto('./#/login')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.getByRole('heading', { name: 'Films', exact: true })).toBeVisible()
}

const filmTitles = (page: Page) => page.locator('.film-title a[href*="/films/"]')
const overflow = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

test('a member browses one flat list with names, ratings and present people', async ({ page }) => {
  await logIn(page, E2E_MEMBER.email, E2E_PASSWORD)
  await expect(page.getByText('8 films')).toBeVisible()

  // Newest first, no week headings; same-day films in day_order.
  await expect(filmTitles(page)).toHaveText([
    "Tomorrow's Feature",
    'The Long Vote',
    'Midnight Marathon',
    'Midnight Marathon II',
    'Paper Moons Over the River',
    'Neon Harbour',
    'The Quiet Orchard',
    'Megashark Rising 2',
  ])
  await expect(page.locator('.film-list').getByRole('heading')).toHaveCount(0)

  const orchard = page.getByRole('listitem').filter({ hasText: 'The Quiet Orchard' })
  const kwame = orchard.locator('.film-title').getByRole('link', { name: 'Kwame' })
  await expect(kwame).toHaveAccessibleDescription('Member')
  // textContent also holds the hidden "Chosen by" and role tip.
  await expect(orchard.locator('.film-title')).toHaveText(
    /Kwame(Member)? · The Quiet Orchard \(2019\)$/,
  )
  await expect(orchard.locator('.film-avg')).toHaveText('7.69 👌average 7.69, good')
  await expect(orchard.locator('.film-date')).toHaveText('2026/01/10')
  const present = orchard.getByRole('group', { name: 'Present' })
  await expect(present.locator('.chip')).toHaveText(['Kwame', 'Orla', 'Tamsin', 'Viggo'])

  // No Tab stop on the names (one per film); the role shows on hover.
  await expect(kwame).toHaveAttribute('tabindex', '-1')
  const tip = orchard.locator('.film-title').getByRole('tooltip', { name: 'Member' })
  await expect(tip).toBeHidden()
  await kwame.hover()
  await expect(tip).toBeVisible()
  await page.mouse.move(0, 0)
  await expect(tip).toBeHidden()
  // Escape hides a hovered tip while focus is elsewhere (WCAG 1.4.13).
  await kwame.hover()
  await expect(tip).toBeVisible()
  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
  await page.keyboard.press('Escape')
  await expect(tip).toBeHidden()
  await page.mouse.move(0, 0)

  // A system chooser is a plain chip: no link, no tip.
  const paper = page.getByRole('listitem').filter({ hasText: 'Paper Moons' })
  await expect(paper.locator('.film-title .chip')).toHaveText('Cinema')
  await expect(paper.locator('.film-title').getByRole('link', { name: 'Cinema' })).toHaveCount(0)
  await expect(paper.getByText('Cinema', { exact: true }).last()).toHaveClass('badge')

  // The easter egg's locked scores never count towards an average; no emoji.
  const egg = page.getByRole('listitem').filter({ hasText: 'Megashark Rising 2' })
  await expect(egg.locator('.film-avg')).toHaveText('–No average')
  await expect(egg.getByText('Democrático')).toBeVisible()

  // A Democrático's badge tells why it was chosen on hover; no Tab stop of its own in the list.
  const vote = page.getByRole('listitem').filter({ hasText: 'The Long Vote' })
  const voteBadge = vote.getByText('Democrático', { exact: true })
  const voteTip = vote.locator('.reason-tip')
  await expect(voteBadge).not.toHaveAttribute('tabindex')
  // Screen readers read it as text after the badge.
  await expect(vote.locator('.film-meta .sr-only')).toHaveText(
    ' (Why: Three people had never seen a Lea Fontaine film)',
  )
  await expect(voteTip).toBeHidden()
  await voteBadge.hover()
  await expect(voteTip).toHaveText('Three people had never seen a Lea Fontaine film')
  await expect(voteTip).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(voteTip).toBeHidden()
  await egg.getByText('Democrático', { exact: true }).hover()
  await expect(egg.locator('.reason-tip')).toHaveText('Unknown reason')
  await expect(egg.locator('.reason-tip')).toBeVisible()
  await page.mouse.move(0, 0)

  for (const theme of THEMES) {
    await page.getByRole('banner').getByLabel('Theme').selectOption(theme)
    await page.screenshot({ path: `${SCREENSHOTS}/films-list-${theme}.png`, fullPage: true })
  }

  // A name opens the person's profile (a plain link, not a router Link: see Chip).
  await kwame.click()
  await expect(page.getByRole('heading', { level: 1, name: 'Kwame' })).toBeVisible()
  await page.goBack()
  await expect(page.getByText('8 films')).toBeVisible()
})

test('view and filters are kept in the URL and restored from localStorage', async ({ page }) => {
  await logIn(page, E2E_MEMBER.email, E2E_PASSWORD)

  await page.getByLabel('Kind').selectOption({ label: 'Maratona' })
  await page.getByLabel('Sort').selectOption('oldest')
  await expect(page.getByText('2 films')).toBeVisible()
  await expect(page).toHaveURL(/#\/\?sort=oldest&kind=maratona$/)

  await page.getByText('Present', { exact: true }).click()
  // Controlled by the URL, which updates a moment after the click: click, then assert.
  const tamsin = page.getByRole('checkbox', { name: 'Tamsin' })
  await tamsin.click()
  await expect(page.getByText('No films match these filters.')).toBeVisible()
  await tamsin.click()
  await expect(tamsin).not.toBeChecked()

  // Poster list is the default; Compact drops the thumbnails.
  await expect(page.locator('.film-row .film-thumb')).toHaveCount(2)
  await page.screenshot({ path: `${SCREENSHOTS}/films-poster-list.png`, fullPage: true })
  await page.getByRole('button', { name: 'Compact' }).click()
  await expect(page.locator('.film-row .film-thumb')).toHaveCount(0)

  // Opening the page without any choice in the URL brings the last one back.
  await page.goto('./#/')
  await expect(page).toHaveURL(/#\/\?view=list&sort=oldest&kind=maratona$/)
  await expect(page.getByText('2 films')).toBeVisible()

  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(page.getByText('8 films')).toBeVisible()
  // Sort and view are not filters: they stay.
  await expect(page).toHaveURL(/#\/\?view=list&sort=oldest$/)
})

test('the title search narrows the list as you type, ignoring case and accents', async ({
  page,
}) => {
  await logIn(page, E2E_MEMBER.email, E2E_PASSWORD)
  await expect(page.getByText('8 films')).toBeVisible()
  const box = page.getByRole('searchbox', { name: 'Search titles' })
  // Typed fast, key by key: no keystroke may be lost while the URL catches up.
  await box.pressSequentially('MARÁTH')
  await expect(page.getByText('2 films')).toBeVisible()
  await expect(filmTitles(page)).toHaveText(['Midnight Marathon', 'Midnight Marathon II'])
  await expect(box).toHaveValue('MARÁTH')
  await expect(page).toHaveURL(/#\/\?q=MAR%C3%81TH$/)

  // Kept on refresh, with another filter on top.
  await page.reload()
  await expect(box).toHaveValue('MARÁTH')
  await page.getByLabel('Kind').selectOption({ label: 'Cinema' })
  await expect(page.getByText('No films match these filters.')).toBeVisible()

  await page.getByRole('button', { name: 'Clear filters' }).first().click()
  await expect(page.getByText('8 films')).toBeVisible()
  await expect(box).toHaveValue('')
  await expect(box).toBeFocused()
  await expect(page).toHaveURL(/#\/$/)
})

test('the poster grid shows date, chooser and rating on hover or focus', async ({ page }) => {
  await logIn(page, E2E_MEMBER.email, E2E_PASSWORD)
  await page.getByRole('button', { name: 'Poster grid' }).click()
  await expect(page).toHaveURL(/#\/\?view=grid$/)
  await expect(page.locator('.poster')).toHaveCount(8)

  const orchard = page.locator('.poster', { hasText: 'The Quiet Orchard' })
  const details = orchard.locator('.poster-details')
  await expect(details).toHaveText(/^2026\/01\/10Kwame7\.69 👌/) // then the rating's hidden text
  await expect(details).toHaveCSS('opacity', '0')
  await orchard.hover()
  await expect(details).toHaveCSS('opacity', '1')
  await page.screenshot({ path: `${SCREENSHOTS}/films-grid-hover.png` })
  await page.mouse.move(0, 0)
  await expect(details).toHaveCSS('opacity', '0')
  await orchard.getByRole('link').focus()
  await expect(details).toHaveCSS('opacity', '1')
  await expect(orchard.getByRole('link')).toHaveAccessibleName(
    /^The Quiet Orchard \(2019\) ?, 2026\/01\/10, chosen by Kwame, average 7\.69, good$/,
  )

  await page.reload()
  await expect(page.getByRole('button', { name: 'Poster grid' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
})

test.describe('on a touch screen', () => {
  // A phone: Chromium then matches (hover: none).
  test.use({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true })

  test('the grid shows the details under each poster', async ({ page }) => {
    await logIn(page, E2E_MEMBER.email, E2E_PASSWORD)
    expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true)
    await page.getByRole('button', { name: 'Poster grid' }).click()
    const details = page
      .locator('.poster', { hasText: 'The Quiet Orchard' })
      .locator('.poster-details')
    await expect(details).toBeVisible()
    await expect(details).toHaveCSS('opacity', '1')
    await expect(details).toHaveCSS('position', 'static')
    expect(await overflow(page)).toBe(0)
    await page.screenshot({ path: `${SCREENSHOTS}/films-grid-touch.png`, fullPage: true })
  })
})

test('films can be sorted by title, release year and average in a flat list', async ({ page }) => {
  await logIn(page, E2E_MEMBER.email, E2E_PASSWORD)

  await page.getByLabel('Sort').selectOption({ label: 'Title A–Z' })
  await expect(page).toHaveURL(/#\/\?sort=title$/)
  // A leading "The" is ignored.
  await expect(filmTitles(page)).toHaveText([
    'The Long Vote',
    'Megashark Rising 2',
    'Midnight Marathon',
    'Midnight Marathon II',
    'Neon Harbour',
    'Paper Moons Over the River',
    'The Quiet Orchard',
    "Tomorrow's Feature",
  ])

  await page.getByLabel('Sort').selectOption({ label: 'Oldest release' })
  await expect(filmTitles(page).first()).toHaveText('Megashark Rising 2')

  // Films with no average go last, newest screening first.
  await page.getByLabel('Sort').selectOption({ label: 'Highest average' })
  await expect(filmTitles(page)).toHaveText([
    'Paper Moons Over the River',
    'The Quiet Orchard',
    'The Long Vote',
    'Neon Harbour',
    "Tomorrow's Feature",
    'Midnight Marathon',
    'Midnight Marathon II',
    'Megashark Rising 2',
  ])
  await expect(page.locator('.film-date').first()).toHaveText('2026/01/24')

  // Compact works with any sort too.
  await page.getByRole('button', { name: 'Compact' }).click()
  await expect(page).toHaveURL(/#\/\?view=list&sort=score-desc$/)
  await expect(filmTitles(page).first()).toHaveText('Paper Moons Over the River')

  await page.getByRole('button', { name: 'Poster grid' }).click()
  await expect(page).toHaveURL(/#\/\?view=grid&sort=score-desc$/)
  const first = page.locator('.poster').first()
  await expect(first.getByRole('link')).toHaveAccessibleName(/^Paper Moons Over the River \(2018\)/)
  await expect(first.locator('.poster-details .film-avg')).toContainText('8.75 👏')
})

test('the next film card shows the film added for the next screening', async ({ page }) => {
  await page.clock.setFixedTime(BEFORE_NEXT_FILM)
  await logIn(page, E2E_MEMBER.email, E2E_PASSWORD)
  const card = page.getByRole('region', { name: 'Next film' })
  await expect(card).toContainText("Tomorrow's Feature (2024)")
  await expect(card).toContainText('Sat 5 Dec 2099')
  await expect(card).toContainText('Chosen by Yusuf')
  await expect(page.getByRole('region', { name: 'Next up' })).toHaveCount(0)
  await expect(card.getByRole('link', { name: 'Yusuf' })).toHaveAccessibleDescription('Member')
  await expect(card.getByRole('link', { name: "Tomorrow's Feature" })).toHaveAccessibleDescription(
    'Sat 5 Dec 2099',
  )
  // Here the chip is a Tab stop, so its role also shows on focus.
  await card.getByRole('link', { name: 'Yusuf' }).focus()
  await expect(card.getByRole('tooltip', { name: 'Member' })).toBeVisible()

  // The chooser's chip opens their profile; anywhere else on the card opens the film.
  await card.getByRole('link', { name: 'Yusuf' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Yusuf' })).toBeVisible()
  await page.goBack()
  // Its bottom-right corner: no text there, only the stretched film link.
  const box = (await card.boundingBox())!
  await card.click({ position: { x: box.width - 8, y: box.height - 8 } })
  await expect(page).toHaveURL(/#\/films\/8$/)
  await expect(page.getByRole('heading', { level: 1, name: "Tomorrow's Feature" })).toBeVisible()
})

test('without a film added for the next screening, Next up stays, and a member can pass', async ({
  page,
}) => {
  // Real time (a pass is for the real coming week): leave out the films from today on, as if none had been added yet.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon' }).format(new Date())
  await page.route(/\/rest\/v1\/films\?/, async (route) => {
    const response = await route.fetch()
    const films = (await response.json()) as { screened_on: string }[]
    await route.fulfill({ response, json: films.filter((f) => f.screened_on < today) })
  })
  await logIn(page, E2E_MEMBER.email, E2E_PASSWORD)
  const card = page.getByRole('region', { name: 'Next up' })
  await expect(card).toBeVisible()
  await expect(page.getByRole('region', { name: 'Next film' })).toHaveCount(0)

  await card.getByRole('button', { name: "I can't make it" }).click()
  await expect(card).toContainText(`Can't make it: ${E2E_MEMBER.name}`)
  await expect(card.getByRole('button', { name: 'I can make it after all' })).toBeFocused()
  await card.getByRole('button', { name: 'I can make it after all' }).click()
  await expect(card).not.toContainText("Can't make it")
  await expect(card.getByRole('button', { name: "I can't make it" })).toBeFocused()
})

test('the present filter closes on a click outside or Escape', async ({ page }) => {
  await logIn(page, E2E_MEMBER.email, E2E_PASSWORD)
  const summary = page.getByText('Present', { exact: true })
  const tamsin = page.getByRole('checkbox', { name: 'Tamsin' })

  await summary.click()
  await expect(tamsin).toBeVisible()
  await page.getByRole('heading', { name: 'Films', exact: true }).click()
  await expect(tamsin).toBeHidden()

  await summary.click()
  await tamsin.focus()
  await page.keyboard.press('Escape')
  await expect(tamsin).toBeHidden()
  await expect(summary).toBeFocused()
})

test('a viewer can browse but has no "I haven\'t scored" filter', async ({ page }) => {
  await logIn(page, SEED_VIEWER.email, SEED_VIEWER.password)
  await expect(page.getByText('8 films')).toBeVisible()
  await expect(page.getByLabel("I haven't scored")).toHaveCount(0)
})

test('the films page fits a 360px screen in every view and theme', async ({ page }) => {
  await page.clock.setFixedTime(BEFORE_NEXT_FILM)
  await page.setViewportSize({ width: 360, height: 740 })
  await logIn(page, E2E_MEMBER.email, E2E_PASSWORD)
  await expect(page.getByText('8 films')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Next film' })).toBeVisible()

  for (const theme of THEMES) {
    await page.getByRole('banner').getByLabel('Theme').selectOption(theme)
    for (const [view, file] of [
      ['Compact', 'list'],
      ['Poster list', 'poster-list'],
      ['Poster grid', 'grid'],
    ]) {
      await page.getByRole('button', { name: view, exact: true }).click()
      await expect(page.getByRole('button', { name: view, exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      )
      const box = page.getByRole('searchbox', { name: 'Search titles' })
      await expect(box).toBeVisible()
      // 16px, so iOS doesn't zoom in on focus, and about as tall as the selects.
      await expect(box).toHaveCSS('font-size', '16px')
      const heights = [
        (await box.boundingBox())!.height,
        (await page.getByLabel('Sort').boundingBox())!.height,
      ]
      expect(Math.abs(heights[0] - heights[1]), `box vs select in ${theme}`).toBeLessThanOrEqual(1)
      expect(await overflow(page), `${view} in ${theme}`).toBe(0)
      await page.screenshot({
        path: `${SCREENSHOTS}/films-narrow-${file}-${theme}.png`,
        fullPage: true,
      })
    }
  }
  await page
    .getByRole('region', { name: 'Next film' })
    .screenshot({ path: `${SCREENSHOTS}/films-narrow-next-film.png` })

  await page.getByRole('button', { name: 'Compact', exact: true }).click()
  const orchard = page.getByRole('listitem').filter({ hasText: 'The Quiet Orchard' })
  // Shown by focus, each present name's tip stays inside the screen.
  const present = orchard.getByRole('group', { name: 'Present' })
  for (const link of await present.getByRole('link').all()) {
    await link.focus()
    const tip = present.getByRole('tooltip')
    await expect(tip).toBeVisible()
    const box = (await tip.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(360)
    expect(await overflow(page)).toBe(0)
  }

  // The present panel opens inline.
  await page.getByText('Present', { exact: true }).click()
  await expect(page.getByRole('checkbox', { name: 'Tamsin' })).toBeVisible()
  expect(await overflow(page)).toBe(0)
})

// 199 characters that wrap like real words: the longest a reason gets.
const LONG_REASON = 'Because '.repeat(25).trim()

/**
 * Route fixture: the films queries answer with these films as Democráticos with
 * LONG_REASON. Nothing is written, so other tests never see it.
 */
async function longReasons(page: Page, ids: number[]) {
  await page.route(/\/rest\/v1\/films\?/, async (route) => {
    const response = await route.fetch()
    const rows = await response.json()
    if (!Array.isArray(rows)) return route.fulfill({ response })
    for (const f of rows) {
      if (ids.includes(f.id))
        Object.assign(f, { kind: 'democratico', democratico_reason: LONG_REASON })
    }
    await route.fulfill({ response, json: rows })
  })
}

/** Hovers the Democrático badge in `scope`; its tip shows the reason within `bounds`. */
async function tipWithin(
  scope: Locator,
  bounds: { x: number; y: number; width: number; height: number },
) {
  await scope.getByText('Democrático', { exact: true }).hover()
  const tip = scope.locator('.reason-tip')
  await expect(tip).toBeVisible()
  await expect(tip).toHaveText(LONG_REASON)
  const box = (await tip.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(bounds.x)
  expect(box.y).toBeGreaterThanOrEqual(bounds.y)
  expect(box.x + box.width).toBeLessThanOrEqual(bounds.x + bounds.width)
  expect(box.y + box.height).toBeLessThanOrEqual(bounds.y + bounds.height)
  // On top: nothing (a chip, the next row) covers any part of it (a 5 x 5 grid of points).
  const covered = await tip.evaluate((el) => {
    const r = el.getBoundingClientRect()
    const steps = [0.05, 0.275, 0.5, 0.725, 0.95]
    return steps.some((fx) =>
      steps.some(
        (fy) =>
          !el.contains(document.elementFromPoint(r.left + fx * r.width, r.top + fy * r.height)),
      ),
    )
  })
  expect(covered, 'the tip is covered').toBe(false)
}

test('a 200-character reason tip stays on a 360px screen in lists and the next-film card', async ({
  page,
}) => {
  // The Long Vote and the next film (Tomorrow's Feature) as Democráticos.
  await longReasons(page, [6, 8])
  await page.clock.setFixedTime(BEFORE_NEXT_FILM)
  await page.setViewportSize({ width: 360, height: 740 })
  await logIn(page, E2E_MEMBER.email, E2E_PASSWORD)
  const card = page.getByRole('region', { name: 'Next film' })
  await expect(card).toBeVisible()
  // The width of a phone; any height (the page scrolls down).
  const phone = { x: 0, y: -1e6, width: 360, height: 2e6 }
  // Themes switched on the page only (the picker would save the choice).
  for (const theme of THEMES) {
    await page.evaluate((t) => (document.documentElement.dataset.theme = t), theme)
    for (const view of ['Poster list', 'Compact']) {
      await page.getByRole('button', { name: view, exact: true }).click()
      const vote = page.getByRole('listitem').filter({ hasText: 'The Long Vote' })
      await vote.scrollIntoViewIfNeeded()
      await tipWithin(vote, phone)
      expect(await overflow(page), `${view} in ${theme}`).toBe(0)
      await page.mouse.move(0, 0)
    }
    await card.scrollIntoViewIfNeeded()
    await tipWithin(card, phone)
    expect(await overflow(page), `next film in ${theme}`).toBe(0)
    await page.screenshot({ path: `${SCREENSHOTS}/films-narrow-reason-${theme}.png` })
    await page.mouse.move(0, 0)
  }
})

test("a reason tip on the rotation table's last row stays inside the table", async ({ page }) => {
  // The Quiet Orchard, the oldest of the past choosers (the last row), as a Democrático.
  await longReasons(page, [1])
  await page.clock.setFixedTime(BEFORE_NEXT_FILM)
  await page.setViewportSize({ width: 360, height: 740 })
  await logIn(page, E2E_MEMBER.email, E2E_PASSWORD)
  await page.goto('./#/rotation')
  const past = page.locator('section', {
    has: page.getByRole('heading', { name: 'Past choosers' }),
  })
  const scroller = past.locator('.table-scroll')
  const last = scroller.locator('tbody tr').last()
  await expect(last).toContainText('The Quiet Orchard')
  const height = () => scroller.evaluate((el) => [el.scrollHeight, el.clientHeight])
  const [before] = await height()
  await last.scrollIntoViewIfNeeded()
  await tipWithin(last, (await scroller.boundingBox())!)
  // Nothing clipped or scrolled inside the table.
  expect(await height()).toEqual([before, before])
  expect(await overflow(page)).toBe(0)
})

test('pressing a poster in the poster list opens its film', async ({ page }) => {
  await logIn(page, E2E_MEMBER.email, E2E_PASSWORD)
  const row = page.locator('.film-row').first()
  const title = await row.locator('.film-title a[href*="/films/"]').textContent()
  await row.locator('.film-thumb-link').click()
  await expect(page).toHaveURL(/#\/films\/\d+$/)
  await expect(page.getByRole('heading', { level: 1, name: title! })).toBeVisible()
})

test.describe('on a touch screen', () => {
  test.use({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true })

  test('a first tap on a name shows its role inside the screen, a second opens the profile', async ({
    page,
  }) => {
    await logIn(page, E2E_MEMBER.email, E2E_PASSWORD)
    expect(await page.evaluate(() => matchMedia('(hover: none)').matches)).toBe(true)
    // A non-default theme, set on the page only (the picker would save it to the database).
    await page.evaluate(() => (document.documentElement.dataset.theme = 'superman'))
    const orchard = page.getByRole('listitem').filter({ hasText: 'The Quiet Orchard' })
    const present = orchard.getByRole('group', { name: 'Present' })
    const url = page.url()
    // Every present name, wherever it falls on its line (#35: line starts were cut off).
    for (const name of ['Kwame', 'Orla', 'Tamsin', 'Viggo']) {
      await present.getByRole('link', { name }).tap()
      const tip = present.getByRole('tooltip')
      await expect(tip).toHaveCount(1)
      await expect(tip).toBeVisible()
      const box = (await tip.boundingBox())!
      expect(box.x, name).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width, name).toBeLessThanOrEqual(360)
      expect(await overflow(page), name).toBe(0)
      expect(page.url()).toBe(url)
    }
    // A tap elsewhere closes it; the next tap on a name shows its tip again.
    await page.getByRole('heading', { name: 'Films', exact: true }).tap()
    await expect(present.getByRole('tooltip')).toHaveCount(0)
    const kwame = present.getByRole('link', { name: 'Kwame' })
    await kwame.tap()
    await expect(present.getByRole('tooltip', { name: 'Member' })).toBeVisible()
    await page.screenshot({ path: `${SCREENSHOTS}/films-touch-role-tip.png` })
    expect(page.url()).toBe(url)
    await kwame.tap()
    await expect(page.getByRole('heading', { level: 1, name: 'Kwame' })).toBeVisible()
  })
})
