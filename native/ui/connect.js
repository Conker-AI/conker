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
}

const $ = id => document.getElementById(id)
const sections = ['waiting', 'setup', 'unreachable']
let saved = null

function show(name) {
  for (const id of sections) $(id).hidden = id !== name
}

function showError(code) {
  $('error').textContent = code ? WORDS[code] || WORDS.unreachable : ''
  if (code) $('address').setAttribute('aria-invalid', 'true')
  else $('address').removeAttribute('aria-invalid')
}

// Resolves to the server's origin once it has passed the check and been saved.
async function connect(address) {
  const origin = await invoke('connect', { address })
  // replace(), so Back never lands on this page again.
  window.location.replace(origin + '/')
}

async function openSaved() {
  show('waiting')
  try {
    await connect(saved)
  } catch {
    $('saved').textContent = saved
    show('unreachable')
    $('unreachable-title').focus()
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
    showError(String(code))
    button.disabled = false
    button.textContent = 'Connect'
    $('address').focus()
  }
})

$('retry').addEventListener('click', openSaved)

$('change').addEventListener('click', async () => {
  await invoke('forget_server').catch(() => {})
  // Keep the old address in the field: usually one letter is wrong, not all of it.
  $('address').value = saved || ''
  saved = null
  showError('')
  show('setup')
  $('address').focus()
})

async function start() {
  saved = await invoke('saved_server').catch(() => null)
  if (saved) return openSaved()
  show('setup')
}

start()
