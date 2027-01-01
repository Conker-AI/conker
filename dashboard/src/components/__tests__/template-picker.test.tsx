import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { TemplatePicker } from '@/components/gateway/template-composer'
import { changeTemplateValues, chooseTemplate, replaceTemplates, useTemplateEntry } from '@/components/gateway/template-store'
import type { PromptTemplate } from '@/lib/chat/prompt-templates'

const KEY = 'draft:picker'
const template = { id: 'tpl_1', name: 'Trip', description: 'Plan a trip.', fields: [] } as unknown as PromptTemplate

function Chosen() {
  const entry = useTemplateEntry(KEY)
  return <output>{entry ? `${entry.template.name} ${JSON.stringify(entry.values)}` : 'nothing applied'}</output>
}
const show = () =>
  render(
    <MemoryRouter>
      <TemplatePicker draftKey={KEY} />
      <Chosen />
    </MemoryRouter>,
  )
const openMenu = async (name: string) => {
  fireEvent.click(screen.getByRole('button', { name: `Prompt template: ${name}` }))
  return screen.findByRole('menuitemradio', { name: 'Default template' })
}

beforeEach(() => replaceTemplates([template]))
afterEach(() => {
  act(() => chooseTemplate(KEY, null))
  cleanup()
})

it('shows Default template, already selected, before any template is picked, and it applies nothing', async () => {
  show()
  expect((await openMenu('Default')).getAttribute('aria-checked')).toBe('true')
  expect(screen.getByRole('menuitemradio', { name: /^Trip/ }).getAttribute('aria-checked')).toBe('false')
  expect(screen.getByText('nothing applied')).not.toBeNull()
  expect(screen.queryByText('No template')).toBeNull()
})

it('moves the selection to a picked template and back to Default template', async () => {
  show()
  await openMenu('Default')
  fireEvent.click(screen.getByRole('menuitemradio', { name: /^Trip/ }))
  expect(screen.getByText(/^Trip \{/)).not.toBeNull()
  const fallback = await openMenu('Trip')
  expect(fallback.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(fallback)
  expect(screen.getByText('nothing applied')).not.toBeNull()
})

it('keeps the typed fields when the selected template is picked again', async () => {
  show()
  act(() => chooseTemplate(KEY, template))
  act(() => changeTemplateValues(KEY, { where: 'Oslo' }))
  await openMenu('Trip')
  fireEvent.click(screen.getByRole('menuitemradio', { name: /^Trip/ }))
  expect(screen.getByText(/Oslo/)).not.toBeNull()
})
