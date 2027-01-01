// Context and Details are full pages of an open chat, never a window on top of it (owner, 27 December).
import { expect, test } from '@playwright/test'
import { open } from './pages'

const chat = '/chat?session=ses_1111111111111111'

test('Context opens as a page, saves instructions there, and Back returns to the chat with its draft', async ({ page }) => {
  const errors = await open(page, chat)
  const box = page.getByRole('textbox', { name: /^Message / })
  await box.fill('half a thought')
  await page.getByRole('link', { name: 'Context', exact: true }).click()
  await expect(page).toHaveURL(/view=context/)
  await expect(page.getByRole('heading', { name: 'Context', exact: true })).toBeFocused()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(box).toBeHidden()
  await expect(page.getByRole('region', { name: 'Memory' })).toContainText('The last answer used')
  const instructions = page.getByRole('region', { name: 'Instructions for this chat' })
  await instructions.getByRole('textbox').fill('Answer in short bullet points.')
  await instructions.getByRole('button', { name: 'Save' }).click()
  await expect(instructions.getByRole('button', { name: 'Save' })).toBeDisabled()
  // The summary's actions wait for saved settings; the save above counts at once.
  await expect(page.getByRole('button', { name: 'Continue in a new chat' })).toBeEnabled()
  await page.goBack()
  await expect(box).toHaveValue('half a thought')
  expect(errors).toEqual([])
})

test('Details open from the menu on a phone, and lead back to the chat', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const errors = await open(page, chat)
  await expect(page.getByRole('link', { name: 'Context', exact: true })).toHaveCount(0)
  for (const name of ['Context', 'Details']) {
    await page.getByRole('button', { name: 'Chat options' }).click()
    await page.getByRole('menuitem', { name, exact: true }).click()
    await expect(page.getByRole('heading', { name, exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.getByRole('link', { name: 'Back to chat' }).click()
    await expect(page.getByRole('textbox', { name: /^Message / })).toBeVisible()
  }
  expect(errors).toEqual([])
})
