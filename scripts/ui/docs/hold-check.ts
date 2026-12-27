import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
import { serveSite } from '../serve-site.ts'

const site = serveSite('apps/ui/.output/public')
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(site.url + '/ui/build-your-own', { waitUntil: 'networkidle' })
  for (const name of ['React', 'Vue', 'Svelte', 'Solid', 'Angular', 'Web']) {
    const button = page.locator('.own-demos').getByRole('group', { name, exact: true }).getByRole('button')
    await button.focus({ timeout: 5000 })
    await page.keyboard.down('Space')
    await page.locator('.own-demos button[data-holding]').waitFor({ timeout: 2000 })
    assert.equal(await button.getAttribute('data-holding'), '', name)
    await page.keyboard.up('Space')
    await page.locator('.own-demos button[data-holding]').waitFor({ state: 'hidden', timeout: 2000 })
    await page.locator('.own-tabs').getByRole('tab', { name, exact: true }).click()
    const source = page.locator('.own-page [role="tabpanel"] pre').last()
    await source.filter({ hasText: `@hamur/ui-${name.toLowerCase()}` }).waitFor({ timeout: 3000 })
  }
  const controlled = page.locator('.own-controlled button')
  await controlled.hover()
  await page.mouse.down()
  await page.locator('.own-controlled button[data-holding]:focus').waitFor({ timeout: 2000 })
  await page.locator('.own-controlled button[data-confirmed] [role=status]')
    .filter({ hasText: 'Confirmed' }).waitFor({ timeout: 3000 })
  await page.mouse.up()
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await site.stop()
}
