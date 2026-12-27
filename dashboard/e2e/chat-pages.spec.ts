// Context, Thinking and Logs are full pages of an open chat, never a box above it (owner, 27 December).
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
  const instructions = page.getByRole('region', { name: 'Instructions for this chat' })
  await instructions.getByRole('textbox').fill('Answer in short bullet points.')
  await instructions.getByRole('button', { name: 'Save' }).click()
  await expect(instructions.getByRole('button', { name: 'Save' })).toBeDisabled()
  await expect(instructions.getByRole('textbox')).toHaveValue('Answer in short bullet points.')
  // The summary's actions wait for saved settings; the save above counts at once.
  await expect(page.getByRole('button', { name: 'Continue in a new chat' })).toBeEnabled()
  await page.goBack()
  await expect(box).toHaveValue('half a thought')
  expect(errors).toEqual([])
})

test('Thinking and Logs are pages too, and an address opens one directly', async ({ page }) => {
  const errors = await open(page, `${chat}&view=thinking`)
  await expect(page.getByRole('heading', { name: 'Thinking', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Logs', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Logs', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Chat', exact: true }).click()
  await expect(page.getByRole('textbox', { name: /^Message / })).toBeVisible()
  expect(errors).toEqual([])
})

test('on a phone the chat menu opens the pages, and the page row leads back', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const errors = await open(page, chat)
  await expect(page.getByRole('link', { name: 'Context', exact: true })).toHaveCount(0)
  await page.getByRole('button', { name: 'Chat options' }).click()
  await page.getByRole('menuitem', { name: 'Context' }).click()
  await expect(page.getByRole('heading', { name: 'Context', exact: true })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('link', { name: 'Chat', exact: true }).click()
  await expect(page.getByRole('textbox', { name: /^Message / })).toBeVisible()
  expect(errors).toEqual([])
})
