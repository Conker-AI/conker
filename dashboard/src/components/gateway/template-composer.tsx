import { useContext, useEffect, useRef } from 'react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { LayoutTemplate, X } from 'lucide-react'
import { TemplateFields } from '@/components/chat/template-fields'
import { Link } from 'react-router-dom'
import { missingRequired } from '@/lib/chat/prompt-templates'
import type { PromptTemplatesClient } from '@/lib/gateway/prompt-templates'
import { chooseTemplate, changeTemplateValues, loadTemplates, templateText, useTemplateCatalogue, useTemplateEntry } from './template-store'
import { ComposerSendContext, composerItem, useComposerValue } from '@/components/chat/composer-items'
import { cn } from '@/lib/utils'
import { useServerSetting } from '@/settings/server-setting'

/** The picker's row for a plain message box. It applies no template, and is the one selected until he picks another. */
const DEFAULT_TEMPLATE = 'default'

export function TemplatePicker({ draftKey, disabled, client }: { draftKey: string; disabled?: boolean; client?: Pick<PromptTemplatesClient, 'list'> }) {
  const entry = useTemplateEntry(draftKey)
  const catalogue = useTemplateCatalogue()
  const template = entry?.template ?? null
  useComposerValue('template', template ? template.name : null)
  const shownName = template ? template.name : 'Default'
  const choose = (id: string) => {
    // Picking the selected row again keeps what he already typed into its fields.
    if (id === (template?.id ?? DEFAULT_TEMPLATE)) return
    chooseTemplate(draftKey, catalogue.items.find(item => item.id === id) ?? null)
  }
  const label = template ? `Template: ${template.name}` : 'Template'
  return (
    <DropdownMenu
      onOpenChange={open => {
        if (open && client) void loadTemplates(client)
      }}
    >
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            size="sm"
            variant={template ? 'secondary' : 'ghost'}
            aria-pressed={Boolean(template)}
            className={cn('font-normal', !template && 'text-muted-foreground')}
            disabled={disabled}
            aria-label={`Prompt template: ${shownName}`}
            title={`Prompt template: ${shownName}`}
          />
        }
      >
        <LayoutTemplate className="size-4" />
        <span data-label className="sr-only">
          {label}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-72 max-w-[calc(100vw-2rem)]">
        <DropdownMenuRadioGroup aria-label="Prompt template" value={template?.id ?? DEFAULT_TEMPLATE} onValueChange={value => choose(String(value))}>
          {catalogue.items.map(t => (
            <DropdownMenuRadioItem key={t.id} value={t.id} closeOnClick>
              <div>
                <div>{t.name}</div>
                {t.description && <div className="text-xs text-muted-foreground">{t.description}</div>}
              </div>
            </DropdownMenuRadioItem>
          ))}
          {catalogue.status === 'loading' && !catalogue.items.length && (
            <p role="status" className="px-2 py-1.5 text-xs text-muted-foreground">
              Loading templates…
            </p>
          )}
          {catalogue.status === 'error' && (
            <div className="space-y-1 px-2 py-1.5">
              <p role="alert" className="text-xs text-destructive-foreground">
                {catalogue.error}
              </p>
              {client && (
                <Button type="button" size="sm" variant="outline" onClick={() => void loadTemplates(client)}>
                  Try again
                </Button>
              )}
            </div>
          )}
          {catalogue.status === 'ready' && !catalogue.items.length && <p className="px-2 py-1.5 text-xs text-muted-foreground">No templates yet. Make one in Prompt templates.</p>}
          <DropdownMenuSeparator />
          <DropdownMenuRadioItem value={DEFAULT_TEMPLATE} closeOnClick>
            Default template
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<Link to="/agents?tab=templates" />}>Manage templates</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
composerItem(TemplatePicker, 'template')

export function TemplateInput({ draftKey, disabled, onText, onSubmit }: { draftKey: string; disabled?: boolean; onText: (text: string) => void; onSubmit: () => void }) {
  const entry = useTemplateEntry(draftKey)
  const gate = useContext(ComposerSendContext)
  const latestSubmit = useRef(onSubmit)
  useEffect(() => {
    latestSubmit.current = onSubmit
  })
  // Settings > Prompts > Required fields must be filled: on, the message waits for them; off, they are a reminder.
  const required = useServerSetting('prompts.required_fields', true)
  if (!entry) return null
  const template = entry.template
  const missing = missingRequired(template, entry.values)
  return (
    <div className="px-4 pt-3">
      <div className="flex items-center justify-between">
        <span className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
          <LayoutTemplate className="size-3" />
          {template.name}
        </span>
        <Button type="button" size="icon" variant="ghost" aria-label="Leave template" onClick={() => chooseTemplate(draftKey, null)}>
          <X className="size-4" />
        </Button>
      </div>
      <TemplateFields
        template={template}
        values={entry.values}
        disabled={disabled}
        onSubmit={() => gate(() => latestSubmit.current())}
        onChange={values => {
          changeTemplateValues(draftKey, values)
          onText(templateText(template, values, required))
        }}
      />
      {missing.length > 0 && <p className="pb-1 text-xs text-muted-foreground">{required ? `Fill in: ${missing.join(', ')}` : `Still empty: ${missing.join(', ')}. You can send without them.`}</p>}
      <TemplateInitEffect templateId={template.id} template={template} values={entry.values} required={required} onText={onText} />
    </div>
  )
}

function TemplateInitEffect({
  templateId,
  template,
  values,
  required,
  onText,
}: {
  templateId: string
  template: Parameters<typeof templateText>[0]
  values: Parameters<typeof templateText>[1]
  required: boolean
  onText: (text: string) => void
}) {
  // A new template, or the setting changing while the form is open, writes the draft again.
  useEffect(() => {
    onText(templateText(template, values, required))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [templateId, required])
  return null
}
