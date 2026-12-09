// The vote card. The client script sends the server's state as a "latchVotes:state" CustomEvent; buttons go back
// through callEvent("latchVotes:action"). Opened outside the game (a normal browser), it runs a demo with sample
// states so the card can be previewed. Built by build.mjs into web/app.js.
import qrcode from 'qrcode-generator'

type Status = 'loading' | 'vote' | 'ready' | 'claimed' | 'rewarded' | 'error' | 'off' | 'signin'
interface CardState {
  status: Status
  name: string
  serverName: string
  voteUrl: string
  reward: string
  command: string
  votedAgoMs: number | null
  nextVoteMs: number | null
  error: string | null
  busy: boolean
}

const EV_STATE = 'latchVotes:state'
const EV_ACTION = 'latchVotes:action'
const DAY_MS = 24 * 60 * 60 * 1000

declare global {
  interface Window {
    callEvent?: (name: string, payload: string) => void
  }
}
const inGame = typeof window.callEvent === 'function'

let state: CardState | null = null
let receivedAt = 0
// set when the player pressed "I voted, check" and the answer was still "no vote"
let noVoteYet = false
let lastAction = ''
let ticker: ReturnType<typeof setInterval> | null = null

const root = document.getElementById('root')!

// --- Helpers ---

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

function send(action: string) {
  lastAction = action
  if (inGame) window.callEvent!(EV_ACTION, JSON.stringify({ action }))
  else demoAction(action)
}

const shortUrl = (url: string) => url.replace(/^https?:\/\//, '').replace(/\/$/, '')

function since(ms: number | null): string {
  if (ms == null) return 'recently'
  const mins = Math.floor(ms / 60_000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  const hours = Math.floor(mins / 60)
  return `${hours}h ${mins % 60}m ago`
}

// Time left until the next vote, counted from when the state arrived.
function remaining(): number | null {
  if (!state || state.nextVoteMs == null) return null
  return Math.max(0, state.nextVoteMs - (performance.now() - receivedAt))
}
function duration(ms: number): string {
  const s = Math.ceil(ms / 1000)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`
  if (m > 0) return `${m}m ${String(s % 60).padStart(2, '0')}s`
  return `${s}s`
}

function qrSvg(text: string): string {
  const qr = qrcode(0, 'M')
  qr.addData(text)
  qr.make()
  const n = qr.getModuleCount()
  let d = ''
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c} ${r}h1v1h-1z`
  return `<svg viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges" aria-hidden="true"><path d="${d}"/></svg>`
}

async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {}
  const area = document.createElement('textarea')
  area.value = text
  area.setAttribute('readonly', '')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  document.body.appendChild(area)
  area.select()
  let ok = false
  try {
    ok = document.execCommand('copy')
  } catch {}
  area.remove()
  return ok
}

// --- Icons (24px grid, 2px stroke) ---

const icon = (body: string, cls = 'icon') =>
  `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`
const I = {
  close: icon('<path d="M18 6 6 18M6 6l12 12"/>'),
  copy: icon('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>'),
  check: icon('<path d="M20 6 9 17l-5-5"/>'),
  gift: icon('<rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13M19 12v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C10 3 12 8 12 8s2-5 4.5-5a2.5 2.5 0 0 1 0 5"/>'),
  clock: icon('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  alert: icon('<circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/>'),
  spinner: icon('<path d="M21 12a9 9 0 1 1-6.2-8.6"/>', 'icon spin'),
  vote: icon('<path d="m9 12 2 2 4-4"/><path d="M5 7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v12H5z"/><path d="M3 19h18"/>'),
}
const LATCH = `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M5.25 4h4.75v11.25h5.5V20H5.25z"/><path fill="currentColor" d="M16.75 15.25h3.5V20h-3.5z"/></svg>`

// --- Render ---

function rewardBox(s: CardState, label = 'Reward') {
  if (!s.reward) return ''
  return `<div class="reward">${I.gift}<div><span class="label">${label}</span><span class="value">${esc(s.reward)}</span></div></div>`
}

function nextVoteBox() {
  const ms = remaining()
  if (ms == null) return ''
  if (ms <= 0) {
    return `<div class="next ready-again">${I.vote}<div class="grow"><span class="label">Next vote</span><span class="value">You can vote again now</span></div></div>`
  }
  const pct = Math.min(100, Math.max(0, 100 - (ms / DAY_MS) * 100))
  return `<div class="next">${I.clock}<div class="grow"><span class="label">Next vote in</span><span class="value tabular" data-countdown>${duration(ms)}</span>
    <div class="bar" role="progressbar" aria-label="Time until the next vote" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}"><span data-bar style="width:${pct}%"></span></div></div></div>`
}

function hero(kind: 'ok' | 'muted' | 'error', svg: string, title: string, text: string) {
  return `<div class="hero ${kind}"><div class="hero-icon">${svg}</div><div><h2>${title}</h2><p>${text}</p></div></div>`
}

const button = (action: string, text: string, opts: { primary?: boolean; busy?: boolean; busyText?: string } = {}) =>
  `<button type="button" class="btn ${opts.primary ? 'primary' : 'ghost'}" data-action="${action}"${opts.busy ? ' disabled aria-busy="true"' : ''}>${
    opts.busy ? `${I.spinner}<span>${opts.busyText ?? text}</span>` : `<span>${text}</span>`
  }</button>`

function body(s: CardState): string {
  const name = `<strong>${esc(s.name || 'your name')}</strong>`
  switch (s.status) {
    case 'loading':
      return `<div class="loading" role="status">${I.spinner}<span>Checking your vote</span></div>`
    case 'off':
      return `${hero('muted', I.alert, 'Votes are not set up yet', 'This server has not finished setting up latchVotes. Ask the staff to finish it.')}
        <div class="actions">${button('close', 'Close', { primary: true })}</div>`
    case 'signin':
      return `${hero('muted', I.alert, 'Sign in first', 'Vote rewards go to your account. Sign in on this server, then check again.')}
        <div class="actions">${button('close', 'Close')}${button('check', 'Check again', { primary: true, busy: s.busy, busyText: 'Checking' })}</div>`
    case 'error':
      return `${hero('error', I.alert, 'Could not check your vote', esc(s.error ?? 'Try again in a minute.'))}
        <div class="actions">${button('close', 'Close')}${button('check', 'Try again', { primary: true, busy: s.busy, busyText: 'Checking' })}</div>`
    case 'ready':
      return `${hero('ok', I.check, 'Your vote is in', `Voted ${since(s.votedAgoMs)} as ${name}. Claim your reward below.`)}
        ${rewardBox(s)}
        <div class="actions">${button('claim', 'Claim reward', { primary: true, busy: s.busy, busyText: 'Claiming' })}</div>`
    case 'rewarded':
      return `${hero('ok', I.check, 'Reward claimed', s.reward ? 'Thanks for voting. Your reward is on its way.' : 'Thanks for voting.')}
        ${rewardBox(s, 'You got')}
        ${nextVoteBox()}
        <div class="actions">${button('close', 'Done', { primary: true })}</div>`
    case 'claimed': {
      const again = (remaining() ?? 1) <= 0
      return `${hero('muted', I.clock, 'Already rewarded', `You got the reward for your last vote as ${name}. Vote again tomorrow for another one.`)}
        ${nextVoteBox()}
        <div class="actions">${again ? button('vote-again', 'Vote again', { primary: true }) : button('close', 'Done', { primary: true })}</div>`
    }
    case 'vote':
    default:
      return `${rewardBox(s, 'Vote reward')}
        <div class="vote">
          <div class="qr" title="Scan to open the vote page">${qrSvg(s.voteUrl)}<span>Scan to vote</span></div>
          <ol class="steps">
            <li><span class="num">1</span><div><span class="step-title">Open the vote page</span>
              <div class="pill"><span class="mono truncate" title="${esc(s.voteUrl)}">${esc(shortUrl(s.voteUrl))}</span><button type="button" class="icon-btn" data-copy="${esc(s.voteUrl)}" aria-label="Copy the vote link">${I.copy}</button></div></div></li>
            <li><span class="num">2</span><div><span class="step-title">Vote with this name</span>
              <div class="pill"><span class="mono truncate">${esc(s.name || '?')}</span><button type="button" class="icon-btn" data-copy="${esc(s.name)}" aria-label="Copy your name">${I.copy}</button></div></div></li>
            <li><span class="num">3</span><div><span class="step-title">Come back and check</span><span class="step-text">Your reward is ready right after.</span></div></li>
          </ol>
        </div>
        ${noVoteYet && !s.busy ? `<p class="hint" role="status">${I.alert}<span>No vote for ${name} yet. Make sure the name matches, then check again.</span></p>` : ''}
        <div class="actions">${button('check', 'I voted, check', { primary: true, busy: s.busy, busyText: 'Checking' })}</div>`
  }
}

function render() {
  const s = state
  if (!s) {
    root.innerHTML = ''
    return
  }
  const server = s.serverName ? esc(s.serverName) : 'this server'
  root.innerHTML = `<div class="backdrop"></div>
    <section class="card" role="dialog" aria-modal="true" aria-labelledby="vote-title">
      <header class="head">
        <div class="mark">${LATCH}</div>
        <div class="grow">
          <h1 id="vote-title">Vote for ${server}</h1>
          <p>One vote a day on latchMetrics</p>
        </div>
        <button type="button" class="icon-btn close" data-action="close" aria-label="Close">${I.close}</button>
      </header>
      <div class="body">${body(s)}</div>
      <footer class="foot">
        <span>Votes by <strong>latchMetrics</strong></span>
        <span><kbd>Esc</kbd> to close</span>
      </footer>
    </section>`
  tick()
}

// Updates the countdown in place so buttons keep focus and hover.
function tick() {
  const ms = remaining()
  if (ms == null || !state || (state.status !== 'claimed' && state.status !== 'rewarded')) return
  const label = root.querySelector<HTMLElement>('[data-countdown]')
  const bar = root.querySelector<HTMLElement>('[data-bar]')
  if (ms <= 0 && label) return render()
  if (label) label.textContent = duration(ms)
  if (bar) bar.style.width = `${Math.min(100, Math.max(0, 100 - (ms / DAY_MS) * 100))}%`
}

function setState(next: CardState) {
  noVoteYet = lastAction === 'check' && next.status === 'vote' && !next.busy ? true : next.status === 'vote' ? noVoteYet : false
  if (!next.busy && lastAction === 'check') lastAction = ''
  state = next
  receivedAt = performance.now()
  render()
}

// --- Events ---

root.addEventListener('click', async (e) => {
  const target = (e.target as HTMLElement).closest<HTMLElement>('[data-action],[data-copy]')
  if (!target) return
  if (target.dataset.copy != null) {
    const ok = await copy(target.dataset.copy)
    target.classList.add(ok ? 'copied' : 'failed')
    target.innerHTML = ok ? I.check : I.alert
    target.setAttribute('aria-label', ok ? 'Copied' : 'Copy failed')
    setTimeout(() => {
      target.classList.remove('copied', 'failed')
      target.innerHTML = I.copy
    }, 1600)
    return
  }
  const action = target.dataset.action!
  if (action === 'vote-again' && state) {
    noVoteYet = false
    state = { ...state, status: 'vote' }
    return render()
  }
  send(action)
})

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault()
    send('close')
  }
})

window.addEventListener(EV_STATE, (e) => setState((e as CustomEvent<CardState>).detail))

ticker = setInterval(tick, 1000)
if (inGame) window.callEvent!(EV_ACTION, JSON.stringify({ action: 'ready' }))

// --- Demo (outside the game) ---

const DEMO: Record<string, Partial<CardState>> = {
  vote: { status: 'vote' },
  novote: { status: 'vote' },
  checking: { status: 'vote', busy: true },
  ready: { status: 'ready', votedAgoMs: 4 * 60_000 },
  rewarded: { status: 'rewarded', votedAgoMs: 5 * 60_000, nextVoteMs: DAY_MS - 5 * 60_000 },
  claimed: { status: 'claimed', votedAgoMs: 17 * 3600_000, nextVoteMs: 6 * 3600_000 + 42 * 60_000 },
  error: { status: 'error', error: 'Votes could not be checked right now. Try again in a minute.' },
  off: { status: 'off' },
  signin: { status: 'signin' },
  loading: { status: 'loading' },
}
function demoState(key: string): CardState {
  return {
    status: 'vote',
    name: 'Ellis_Marlowe',
    serverName: 'Wychwood RP',
    voteUrl: 'https://heylatch.app/metrics/wychwood-rp',
    reward: '500 Galleons and a Vote Crate',
    command: 'vote',
    votedAgoMs: null,
    nextVoteMs: null,
    error: null,
    busy: false,
    ...DEMO[key],
  }
}
function demoAction(action: string) {
  if (action === 'check') {
    setState({ ...state!, busy: true })
    setTimeout(() => setState(demoState('ready')), 900)
  } else if (action === 'claim') {
    setState({ ...state!, busy: true })
    setTimeout(() => setState(demoState('rewarded')), 900)
  } else if (action === 'close') {
    lastAction = ''
    setState(demoState('vote'))
  }
}
if (!inGame) {
  const params = new URLSearchParams(location.search)
  const bg = params.get('bg')
  if (bg) document.body.style.background = `#111 url("${bg.replace(/"/g, '')}") center/cover no-repeat`
  const bar = document.createElement('nav')
  bar.className = 'demo'
  bar.innerHTML = Object.keys(DEMO)
    .map((k) => `<button type="button" data-demo="${k}">${k}</button>`)
    .join('')
  const show = (k: string) => {
    lastAction = ''
    setState(demoState(k in DEMO ? k : 'vote'))
    if (k === 'novote') {
      noVoteYet = true
      render()
    }
  }
  bar.addEventListener('click', (e) => {
    const k = (e.target as HTMLElement).closest<HTMLElement>('[data-demo]')?.dataset.demo
    if (k) show(k)
  })
  if (!params.has('clean')) document.body.appendChild(bar)
  show(params.get('state') ?? 'vote')
}
void ticker
