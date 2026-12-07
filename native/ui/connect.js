// The Connect page: ask for the server address once, then hand the window to that server.
// The checking and saving happen in the app (src-tauri/src/lib.rs); this page only asks and shows.
const { invoke } = window.__TAURI__.core

const WORDS = {
  empty: 'Enter the address of your server.',
  invalid: 'That doesn’t look like an address. It should look like https://conker.example.test',
  not_https: 'The address has to start with https://',
  credentials: 'Leave out the user name and password. You sign in after connecting.',
  unreachable: 'Can’t reach that address. Check the spelling, and that Tailscale is on.',
  not_conker: 'Something answered at that address, but it isn’t Conker.',
  not_saved: 'Couldn’t save the address on this device. Try again.',
  outdated: 'Update Microsoft Edge WebView2 on this PC, then open Conker again.',
}

// The screen with Retry and Change server says one of two things.
const UNREACHABLE = { title: 'Can’t reach your server', hint: 'Is Tailscale on?', retry: 'Retry' }
// The app brought the window back from a page that was not the server (src-tauri/src/lib.rs, `recheck`).
const STOPPED = {
  title: 'That page isn’t your server',
  hint: 'Conker only shows your own server, so it brought you back here.',
  retry: 'Open Conker',
}
// Windows only: the part of Windows that shows web pages cannot be made to refuse an unsafe
// connection, so the app shows no server at all (src-tauri/src/windows_certificates.rs).
// Nothing to retry or change here; the buttons are hidden.
const OUTDATED = {
  title: 'Windows needs an update',
  hint: 'Conker shows your server with a part of Windows called Microsoft Edge WebView2. The one on this PC is too old to keep the connection safe. Update Microsoft Edge WebView2, then open Conker again.',
  retry: '',
}
// How long the server's first page may take to replace this one.
const LOAD_TIMEOUT = 15000
// This page's title while it waits. The app reads it: while the title says this, its own
// "Opening Conker…" screen stays over the window (src-tauri/src/opening.rs).
const OPENING = 'Opening Conker…'

const $ = id => document.getElementById(id)
const sections = ['waiting', 'setup', 'unreachable']
let saved = null

function show(name) {
  for (const id of sections) $(id).hidden = id !== name
  document.title = name === 'waiting' ? OPENING : 'Conker'
}

function showError(code) {
  $('error').textContent = code ? WORDS[code] || WORDS.unreachable : ''
  if (code) $('address').setAttribute('aria-invalid', 'true')
  else $('address').removeAttribute('aria-invalid')
}

function showUnreachable(words = UNREACHABLE) {
  $('unreachable-title').textContent = words.title
  $('hint').textContent = words.hint
  $('retry').textContent = words.retry
  $('saved').textContent = saved
  $('retry').hidden = $('change').hidden = words === OUTDATED
  show('unreachable')
  $('unreachable-title').focus()
}

function resetForm() {
  showError('')
  $('connect').disabled = false
  $('connect').textContent = 'Connect'
}

// Checks the address in the app, saves it, and hands the window to that server.
async function connect(address) {
  saved = await invoke('connect', { address })
  show('waiting')
  // replace(), so Back never lands on this page again.
  window.location.replace(saved + '/')
  // The check passed, but the page itself can still fail to load or be stopped. If this page
  // is still here after a while, stop waiting and offer Retry and Change server.
  setTimeout(showUnreachable, LOAD_TIMEOUT)
}

async function openSaved() {
  show('waiting')
  try {
    await connect(saved)
  } catch (code) {
    showUnreachable(code === 'outdated' ? OUTDATED : UNREACHABLE)
  }
}

$('form').addEventListener('submit', async event => {
  event.preventDefault()
  const button = $('connect')
  showError('')
  button.disabled = true
  button.textContent = 'Connecting…'
  try {
    await connect($('address').value)
  } catch (code) {
    resetForm()
    showError(String(code))
    $('address').focus()
  }
})

$('retry').addEventListener('click', openSaved)

$('change').addEventListener('click', async () => {
  await invoke('forget_server').catch(() => {})
  // Keep the old address in the field: usually one letter is wrong, not all of it.
  $('address').value = saved || ''
  saved = null
  resetForm()
  show('setup')
  $('address').focus()
})

async function start() {
  try {
    saved = await invoke('saved_server')
  } catch (code) {
    if (code === 'outdated') return showUnreachable(OUTDATED)
    saved = null
  }
  if (saved && window.location.hash === '#stopped') {
    // Sent back here by the app. Wait for a tap instead of going straight to the server again.
    window.history.replaceState(null, '', window.location.pathname)
    return showUnreachable(STOPPED)
  }
  if (saved) return openSaved()
  show('setup')
}

start()
