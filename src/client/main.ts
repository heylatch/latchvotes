// latchVotes client: opens the vote card (web/index.html) when the server asks, passes the server's state to the page
// and the page's buttons back to the server. The card takes the cursor while it is open; Esc or Close hides it.

const RESOURCE = 'latchVotes'
const NET = { open: 'latchVotes:open', state: 'latchVotes:state', action: 'latchVotes:action' } as const
const PAGE = { state: 'latchVotes:state', action: 'latchVotes:action' } as const
const MENU_RELEASE_MS = 400

const warn = (text: string) => console.warn(`[${RESOURCE}] ${text}`)
const parse = <T>(raw: unknown): T | undefined => {
  try {
    return (typeof raw === 'string' ? JSON.parse(raw) : raw) as T
  } catch {
    return undefined
  }
}
function step(name: string, work: () => void) {
  try {
    work()
  } catch (error) {
    warn(`${name} failed: ${String(error)}`)
  }
}

let view = -1
let pageUrl = ''
let pageReady = false
let open = false
let locked = false
let state: unknown = null
let menuRelease: ReturnType<typeof setTimeout> | null = null

const push = () => {
  if (open && view >= 0 && pageReady && state) step('page state', () => Web.emit(view, PAGE.state, state))
}

function ensureView(): boolean {
  if (view >= 0) return true
  if (!pageUrl) return false
  try {
    view = Web.createView(pageUrl, { visible: true, focus: false, zIndex: 60 })
  } catch (error) {
    view = -1
    warn(`vote card could not be created: ${String(error)}`)
    return false
  }
  pageReady = false
  Web.on(view, PAGE.action, (raw: unknown) => onPage(parse<{ action?: unknown }>(raw)))
  return true
}

// Esc would also open the pause menu; hold it while the card is open and release it a moment after closing.
function holdMenu(on: boolean) {
  if (menuRelease) clearTimeout(menuRelease)
  menuRelease = null
  if (on) return step('pause menu hold', () => Game.setPauseMenuEnabled(false))
  menuRelease = setTimeout(() => {
    menuRelease = null
    step('pause menu release', () => Game.setPauseMenuEnabled(true))
  }, MENU_RELEASE_MS)
}

function setFocus(on: boolean) {
  if (view >= 0) step('focus', () => Web.focusView(view, on))
  if (on !== locked) {
    locked = on
    step('controls', () => Game.lockControls(on))
  }
}

function show() {
  if (!ensureView()) return Game.notify('[Votes] The vote card could not be opened. Type /vote again in a moment.')
  if (!open) {
    open = true
    step('show page', () => Web.showView(view))
    setFocus(true)
    holdMenu(true)
  }
  push()
}

function hide(tellServer: boolean) {
  if (!open) return
  open = false
  setFocus(false)
  if (view >= 0) step('hide page', () => Web.hideView(view))
  holdMenu(false)
  if (tellServer) Events.emitServer(NET.action, JSON.stringify({ action: 'close' }))
}

function onPage(msg: { action?: unknown } | undefined) {
  if (!msg || typeof msg.action !== 'string') return
  if (msg.action === 'ready') {
    pageReady = true
    return push()
  }
  if (!open) return
  if (msg.action === 'close') return hide(true)
  if (msg.action === 'check' || msg.action === 'claim') Events.emitServer(NET.action, JSON.stringify({ action: msg.action }))
}

Events.on(NET.open, (raw: unknown) => {
  const o = parse<{ page?: unknown; state?: unknown }>(raw)
  if (!o) return
  if (typeof o.page === 'string' && o.page.startsWith('fw://resources/')) pageUrl = o.page
  state = o.state ?? null
  show()
})

Events.on(NET.state, (raw: unknown) => {
  const s = parse<unknown>(raw)
  if (!s) return
  state = s
  push()
})

try {
  Events.on('resourceStop', (...args: unknown[]) => {
    if (args[0] && args[0] !== RESOURCE) return
    hide(false)
    if (menuRelease) clearTimeout(menuRelease)
    step('pause menu release', () => Game.setPauseMenuEnabled(true))
  })
} catch {}
