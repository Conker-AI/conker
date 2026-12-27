import { Children, cloneElement, createContext, Fragment, isValidElement, useContext, useEffect, type ComponentType, type ReactNode } from 'react'

/**
 * The composer keeps the text box, Mode, Agent, Model, voice typing and Send on its bar. Every other
 * control about the next message or this chat is a registered composer item that belongs to one named
 * group, and always reports its value so a choice inside a closed group is still named.
 */

/** The composer items, in bar order after the mode and agent controls. */
export const composerItemIds = ['model', 'template', 'skills', 'search', 'think', 'output', 'access', 'incognito', 'media', 'enhance'] as const
export type ComposerItemId = (typeof composerItemIds)[number]
export type ComposerItemValues = Partial<Record<ComposerItemId, string>>

/**
 * The named groups on the bar. Each is one button that opens its controls as labelled rows and names
 * what is set. Model, the call buttons and Improve my prompt are single controls and stand alone.
 */
export const composerGroups: readonly { id: string; label: string; items: readonly ComposerItemId[] }[] = [
  { id: 'prompt', label: 'Prompt', items: ['template', 'skills'] },
  { id: 'answer', label: 'Answer', items: ['search', 'think', 'output'] },
  { id: 'access', label: 'Access', items: ['access', 'incognito'] },
]

/** Under this toolbar width in px the groups share one Options button, each under its own heading. */
export const ONE_MENU_BELOW = 560

const items = new WeakMap<object, ComposerItemId>()

/** Registers a component as a composer item, so the frame can sort and fold it. */
export function composerItem<P>(component: ComponentType<P>, id: ComposerItemId) {
  items.set(component, id)
}

/** Splits the composer's settings and actions children: registered items sorted by id, the rest keeps order and keys. */
export function splitComposerItems(settings: ReactNode, actions: ReactNode) {
  const found: { id: ComposerItemId; node: ReactNode }[] = [],
    rest: ReactNode[] = []
  const walk = (node: ReactNode, prefix: string) =>
    Children.toArray(node).forEach(child => {
      if (!isValidElement<{ children?: ReactNode }>(child)) {
        rest.push(child)
        return
      }
      if (child.type === Fragment) {
        walk(child.props.children, `${prefix}${child.key}/`)
        return
      }
      const keyed = cloneElement(child, { key: `${prefix}${child.key}` })
      const id = items.get(child.type as object)
      if (id) found.push({ id, node: keyed })
      else rest.push(keyed)
    })
  walk(settings, 's/')
  walk(actions, 'a/')
  const byId = (a: { id: ComposerItemId }, b: { id: ComposerItemId }) => composerItemIds.indexOf(a.id) - composerItemIds.indexOf(b.id)
  return { items: found.sort(byId), actions: rest }
}

type Report = (id: ComposerItemId, value: string | null) => void
export const ComposerItemContext = createContext<Report | null>(null)

/** Tells the composer what this control is set to; null is its default, which is not named. No-op outside a composer. */
export function useComposerValue(id: ComposerItemId, value: string | null) {
  const report = useContext(ComposerItemContext)
  useEffect(() => {
    if (!report) return
    report(id, value)
    return () => report(id, null)
  }, [report, id, value])
}

/** The values the composer names on its group buttons, in control order. */
export function itemSummary(values: ComposerItemValues) {
  return composerItemIds.flatMap(id => (values[id] ? [values[id]] : []))
}

/** The next set of values after one control reports; the same object when nothing changed. */
export function withItemValue(values: ComposerItemValues, id: ComposerItemId, value: string | null): ComposerItemValues {
  const named = value || null
  if ((values[id] ?? null) === named) return values
  const next = { ...values }
  if (named) next[id] = named
  else delete next[id]
  return next
}
