// The composer toolbar: Mode, Agent, Model, voice typing and Send stay on the bar; every other control is a labelled
// row in one named group (Prompt, Answer, Access), or in one Options menu on a narrow bar; worded starters; no stray box.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const React = require('react')

const root = path.resolve(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
function load(file, deps = {}) {
  const compiled = ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  const loaded = { exports: {} }
  new Function('require', 'module', 'exports', compiled.outputText)(name => { if (name in deps) return deps[name]; throw new Error(`Unexpected runtime import ${name}`) }, loaded, loaded.exports)
  return loaded.exports
}

const items = load('src/components/chat/composer-items.ts', { react: React })
const h = React.createElement

// Registered items are found in settings and actions, sorted by bar order; the rest keeps its order and unique keys.
const Model = () => null, Think = () => null, Access = () => null, Privacy = () => null, Mic = () => null, Send = () => null
items.composerItem(Model, 'model'); items.composerItem(Think, 'think'); items.composerItem(Access, 'access'); items.composerItem(Privacy, 'incognito')
const split = items.splitComposerItems(h(Think), h(React.Fragment, null,
  h(React.Fragment, null, h(Privacy, { key: 'privacy:a' }), h(Access, { key: 'access:a' })), null, h(Model), h(Mic), h(Send)))
assert.deepEqual(split.items.map(item => item.id), ['model', 'think', 'access', 'incognito'], 'Items follow the bar order, wherever the chat passed them')
assert.deepEqual(split.actions.map(element => element.type), [Mic, Send], 'Voice typing and Send stay at the end in their order')
const keys = [...split.items.map(item => item.node), ...split.actions].map(element => element.key)
assert.equal(new Set(keys).size, keys.length, 'Every control keeps a unique key')
assert.ok(keys.some(key => key.includes('access')) && keys.some(key => key.includes('privacy')), 'Explicit keys survive, so a chat switch remounts its controls')
assert.deepEqual(items.splitComposerItems(null, null), { items: [], actions: [] })

// Groups: every item but the single controls belongs to exactly one named group.
const grouped = items.composerGroups.flatMap(group => group.items)
assert.equal(new Set(grouped).size, grouped.length, 'No control stands in two groups')
assert.deepEqual(items.composerItemIds.filter(id => !grouped.includes(id)), ['model', 'media', 'enhance'], 'Only the model, the call buttons and Improve my prompt stand alone')
assert.deepEqual(items.composerGroups.map(group => group.label), ['Prompt', 'Answer', 'Access'])
assert.ok(!items.composerItemIds.includes('effort'), 'Effort is no toolbar item: it lives in the model menu')

// The group buttons name only what differs from a default, in bar order.
let values = {}
values = items.withItemValue(values, 'incognito', 'Incognito')
values = items.withItemValue(values, 'think', 'Think')
values = items.withItemValue(values, 'model', 'Claude Opus')
assert.deepEqual(items.itemSummary(values), ['Claude Opus', 'Think', 'Incognito'])
assert.equal(items.withItemValue(values, 'think', 'Think'), values, 'An unchanged value keeps the same object (no extra render)')
values = items.withItemValue(values, 'think', null)
values = items.withItemValue(values, 'model', '')
assert.deepEqual(items.itemSummary(values), ['Incognito'], 'Back to default is no longer named')

// The frame: named groups on a measured row; the menus stay mounted.
const composer = read('src/components/chat/composer.tsx')
assert.doesNotMatch(composer, /ComposerMore|>More<|MoreHorizontal/, 'No unnamed "…" menu')
assert.match(composer, /new ResizeObserver\(/, 'The toolbar width is measured')
assert.match(composer, /toolbarWidth < ONE_MENU_BELOW/, 'A narrow bar puts the groups behind one Options button')
assert.match(composer, /portalProps=\{\{ keepMounted: true \}\}/, 'Closed controls stay mounted, so they keep their state and values')
assert.match(composer, /ref=\{toolbar\} className="flex min-w-0 flex-wrap/, 'The toolbar row wraps instead of letting controls overlap')
const workspace = read('src/components/gateway/workspace.tsx')
for (const [name, id] of [['GatewaySessionAccessControl', 'access'], ['GatewayPrivacyControl', 'incognito']]) assert.match(workspace, new RegExp(`composerItem\\(${name}, '${id}'\\)`), `The lazy ${name} joins its group too`)
assert.match(composer, /<ComposerItemContext\.Provider value=\{report\}>/)
assert.match(composer, /<div className="ml-auto flex shrink-0 items-center gap-1 pointer-coarse:gap-3">\{single\('media'\)\}\{single\('enhance'\)\}\{bar\}<\/div>/, 'Voice typing and Send (or Stop) stay at the end of the bar')
// The ui Textarea styles its wrapper span; the composer drops that box and styles the field itself.
assert.match(composer, /<Textarea [^\n]*unstyled className="block \[&>textarea\]:[^"]*\[&>textarea\]:resize-none/, 'No square box around the text box and no resize grip')
assert.doesNotMatch(composer, /className="max-h-\[min[^"]*rounded-none border-0/, 'Field styles never go to the wrapper again')
assert.match(composer, /enterKeyHint=\{enterSends \? 'send' : 'enter'\}/, 'Phones keep Enter for a new line')

// Each control registers itself, reports its value and shows when it differs from the default.
for (const [file, id] of [['template-composer.tsx', 'template'], ['model-picker.tsx', 'model'], ['skill-picker.tsx', 'skills'], ['chat-output-control.tsx', 'output'], ['think-control.tsx', 'think'], ['mode-chips.tsx', 'search'], ['session-access-control.tsx', 'access'], ['privacy-control.tsx', 'incognito'], ['new-chat-privacy-control.tsx', 'incognito']]) {
  const source = read(`src/components/gateway/${file}`)
  assert.match(source, new RegExp(`composerItem\\(\\w+, '${id}'\\)`), `${file} is the ${id} item`)
  const chip = ['think', 'search'].includes(id)
  assert.match(chip ? read('src/components/gateway/mode-chips.tsx') : source, chip ? /useComposerValue\(id, named\)/ : new RegExp(`useComposerValue\\('${id}'`), `${file} reports its value`)
  if (chip) assert.match(source, new RegExp(`<ModeChip id="${id}"`), `${file} is a mode chip`)
  if (!['model', 'think', 'search'].includes(id)) assert.match(source, /aria-pressed=/, `${file} says whether it is set`)
}
assert.match(read('src/components/gateway/new-chat-extras.tsx'), /composerItem\(NewChatCallButtons, 'media'\)/)

// Language level is a four-stop control inside the Output popover.
const output = read('src/components/gateway/chat-output-control.tsx')
for (const stop of ['strict', 'plain', 'normal', 'deep']) assert.match(output, new RegExp(`'${stop}'`), `Output offers ${stop}`)

// Starters are words, not five bare icons; they fill the box and never send.
const extras = read('src/components/gateway/new-chat-extras.tsx')
assert.match(extras, /\{starters\.map\(item => <Button key=\{item\.label\} type="button"[^\n]*onClick=\{\(\) => onPick\(item\.text\)\}><item\.icon[^>]*\/>\{item\.label\}<\/Button>\)\}/, 'Each starter shows its words')
assert.doesNotMatch(extras, /Tooltip|aria-label=\{item\.label\}/, 'No icon-only starters behind tooltips')
assert.equal((extras.match(/\{ label: '/g) ?? []).length, 5)

console.log('Composer: one item per control, in named groups, values named; worded starters; no stray box passed.')
