import type { OwnerModelsConfiguration } from './control'

/**
 * The Claude models the composer's model menu names. Each runs on the Claude plan under its exact
 * Anthropic model id, which Pi's catalogue keeps as the entry's route and the plan runtime passes
 * to Claude unchanged. The first four are the current ones and get the 1-4 keys, as in Claude Code's
 * own model menu. They are what the Claude Code pinned in services/subscriptions/fetch_claude.py
 * resolves opus, fable, sonnet and haiku to: check them again when that pin moves.
 */
export const CLAUDE_PROVIDER_ID = 'claude-code'
export type ClaudeModel = { readonly name: string; readonly route: string }
export const claudeModels: readonly ClaudeModel[] = [
  { name: 'Opus 5.6', route: 'claude-opus-5-6' },
  { name: 'Fable 5.2', route: 'claude-fable-5-2' },
  { name: 'Sonnet 5.6', route: 'claude-sonnet-5-6' },
  { name: 'Haiku 5.5', route: 'claude-haiku-5-5' },
  { name: 'Opus 5.5', route: 'claude-opus-5-5' },
  { name: 'Sonnet 5.5', route: 'claude-sonnet-5-5' },
  { name: 'Fable 5.1', route: 'claude-fable-5-1' },
  { name: 'Haiku 4.5', route: 'claude-haiku-4-5' },
  { name: 'Sonnet 5', route: 'claude-sonnet-5' },
  { name: 'Opus 5', route: 'claude-opus-5' },
  { name: 'Fable 5', route: 'claude-fable-5' },
  { name: 'Opus 4.8', route: 'claude-opus-4-8' },
  { name: 'Opus 4.7', route: 'claude-opus-4-7' },
  { name: 'Opus 4.6', route: 'claude-opus-4-6' },
  { name: 'Sonnet 4.6', route: 'claude-sonnet-4-6' },
]
/** How many models stand at the top of the menu with a number key. */
export const NUMBERED = 4

type Catalogue = OwnerModelsConfiguration
export type CatalogueModel = Catalogue['models'][number]

/**
 * One row of the model menu. `id` is the catalogue id, null for a Claude model the owner's list cannot
 * use yet; `route` then names it, and choosing the row adds it to the list first (addClaudeModel).
 */
export type ModelRow = { id: string | null; route?: string; name: string; number?: number; providerName: string }
export type ModelMenuLayout = { top: ModelRow[]; more: ModelRow[] }

const entryFor = (config: Catalogue, claude: ClaudeModel) => config.models.find(model => model.providerId === CLAUDE_PROVIDER_ID && model.route === claude.route)

/** Whether the owner's list has the Claude plan to run Claude models on. */
export function hasClaudePlan(config: Catalogue) {
  return config.providers.some(provider => provider.id === CLAUDE_PROVIDER_ID && provider.enabled)
}

/**
 * A new catalogue in which the Claude model `route` can answer, and that model's id. Claude models the
 * list has never held come along, so the lists in Settings offer them too. An entry the owner switched
 * off, or took out of the answer role, stays so unless it is the one chosen.
 */
export function addClaudeModel(config: Catalogue, route: string): { configuration: Catalogue; id: string } {
  const chosen = claudeModels.find(claude => claude.route === route)
  if (!chosen) throw new Error(`Not a Claude model: ${route}`)
  const taken = new Set(config.models.map(model => model.id))
  const added = claudeModels
    .filter(claude => !entryFor(config, claude))
    .map(claude => {
      let id = claude.route
      for (let n = 2; taken.has(id); n++) id = `${claude.route}-${n}`
      taken.add(id)
      return { id, providerId: CLAUDE_PROVIDER_ID, name: claude.name, route: claude.route, enabled: true, routingDescription: '' }
    })
  const existing = entryFor(config, chosen)
  const id = existing?.id ?? added.find(model => model.route === route)!.id
  const models = [...config.models.map(model => (model === existing && !model.enabled ? { ...model, enabled: true } : model)), ...added]
  const answer = config.roleSettings.roles.answer
  const eligibleModelIds = [...new Set([...answer.eligibleModelIds, ...added.map(model => model.id), id])]
  return { id, configuration: { ...config, models, roleSettings: { ...config.roleSettings, roles: { ...config.roleSettings.roles, answer: { ...answer, eligibleModelIds } } } } }
}

/**
 * The model menu: the four current Claude models first with number keys (or, with no Claude plan,
 * the first four models the owner has), then under More models the older Claude models and every
 * other selectable model. With the Claude plan every Claude model is there and can be chosen, in the
 * owner's list or not. `selectable` is what may answer, in the owner's catalogue order.
 */
export function modelMenuLayout(config: Catalogue, selectable: readonly CatalogueModel[]): ModelMenuLayout {
  const providerName = (model: CatalogueModel) => config.providers.find(provider => provider.id === model.providerId)?.name ?? ''
  const row = (model: CatalogueModel, number?: number): ModelRow => ({ id: model.id, name: model.name, ...(number ? { number } : {}), providerName: providerName(model) })
  let top: ModelRow[], more: ModelRow[]
  if (hasClaudePlan(config)) {
    const used = new Set<string>()
    const claudeName = config.providers.find(provider => provider.id === CLAUDE_PROVIDER_ID)?.name ?? ''
    const claudeRows = claudeModels.map((claude, index): ModelRow => {
      const entry = selectable.find(model => model.providerId === CLAUDE_PROVIDER_ID && model.route === claude.route)
      if (entry) used.add(entry.id)
      return { id: entry?.id ?? null, ...(entry ? {} : { route: claude.route }), name: claude.name, ...(index < NUMBERED ? { number: index + 1 } : {}), providerName: claudeName }
    })
    top = claudeRows.slice(0, NUMBERED)
    more = [...claudeRows.slice(NUMBERED), ...selectable.filter(model => !used.has(model.id)).map(model => row(model))]
  } else {
    top = selectable.slice(0, NUMBERED).map((model, index) => row(model, index + 1))
    more = selectable.slice(NUMBERED).map(model => row(model))
  }
  // The provider joins a name only where two rows would otherwise look the same.
  const seen = new Map<string, number>()
  for (const item of [...top, ...more]) seen.set(item.name, (seen.get(item.name) ?? 0) + 1)
  const named = (item: ModelRow): ModelRow => ((seen.get(item.name) ?? 0) > 1 && item.providerName ? { ...item, name: `${item.name} · ${item.providerName}` } : item)
  return { top: top.map(named), more: more.map(named) }
}
