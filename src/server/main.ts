// latchVotes: vote rewards for servers listed on latchMetrics (heylatch.app/metrics).
//
// Players vote for your server on its latchMetrics page and enter their in-game name. In game they type /vote: a
// small card opens with the vote link (and a QR code), and once they have voted it asks Latch whether that name voted
// in the last 24 hours, marks the vote as rewarded (once per vote) and fires the "latchVotes:reward" event. Give the actual reward (money, items, XP) from your own
// resource by listening to that event, so it works with any economy.
//
// The vote key (lmv_...) comes from the owner panel on your server's latchMetrics page. Put it in server.env as
// LATCH_VOTE_KEY, never in config.json, so it isn't shared by accident.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

const RESOURCE = 'latchVotes'
const API = 'https://api.heylatch.app/public/v1/metrics/votes'
const TAG = '[latchVotes]'
export const REWARD_EVENT = 'latchVotes:reward'
// Network events between this script and the client script (dist/client.js)
const NET = { open: 'latchVotes:open', state: 'latchVotes:state', action: 'latchVotes:action' } as const

interface Config {
  command: string
  voteUrl: string
  remindOnJoin: boolean
  joinDelaySeconds: number
  askToVoteOnJoin: boolean
  ui: boolean
  serverName: string
  reward: string
  // "resource.export": a function in another resource that returns the player's verified name (or null)
  nameExport: string
  // use the client-chosen nickname when no resolver is set (anyone can join under any nickname)
  trustNickname: boolean
}

const DEFAULTS: Config = {
  command: 'vote',
  voteUrl: 'https://heylatch.app/metrics',
  remindOnJoin: true,
  joinDelaySeconds: 30,
  askToVoteOnJoin: false,
  ui: true,
  serverName: '',
  reward: '',
  nameExport: '',
  trustNickname: false,
}

// Answers from the Latch API.
export interface CheckResult {
  voted: boolean
  votedAt: string | null
  // true when this vote was rewarded, or this name already got a reward in the last 24 hours
  claimed: boolean
  nextVoteAt: string | null
  // when claimed is true because of an earlier reward: the time this vote can be rewarded
  claimableAt?: string | null
}
export interface ClaimResult {
  claimed: boolean
  votedAt?: string
  reason?: 'noVote' | 'alreadyClaimed'
}
export interface RewardEvent {
  player: Player
  name: string
  votedAt: string | null
}

const log = (text: string) => console.log(`${TAG} ${text}`)
const warn = (text: string) => console.warn(`${TAG} ${text}`)
const errText = (error: unknown) => (error instanceof Error ? error.message : String(error))

// --- Config ---

function resourceRoot(): string {
  const candidates: string[] = []
  if (typeof __dirname === 'string') candidates.push(resolve(__dirname, '..'))
  candidates.push(join(process.cwd(), 'resources', RESOURCE), process.cwd())
  for (const dir of candidates) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: string }
      if (pkg.name === RESOURCE) return dir
    } catch {}
  }
  return candidates[0]!
}

const ROOT = resourceRoot()
const CONFIG_PATH = join(ROOT, 'config.json')

function loadConfig(): Config {
  if (!existsSync(CONFIG_PATH)) {
    try {
      writeFileSync(CONFIG_PATH, `${JSON.stringify(DEFAULTS, null, 2)}\n`)
      log(`Created config.json. Set voteUrl to your server's latchMetrics page.`)
    } catch (error) {
      warn(`Couldn't create config.json: ${errText(error)}`)
    }
    return { ...DEFAULTS }
  }
  try {
    const raw = JSON.parse(readFileSync(CONFIG_PATH, 'utf8').replace(/^﻿/, '')) as Partial<Config>
    return {
      command: typeof raw.command === 'string' && /^[a-z0-9_]{1,24}$/i.test(raw.command) ? raw.command.toLowerCase() : DEFAULTS.command,
      voteUrl: typeof raw.voteUrl === 'string' && raw.voteUrl.startsWith('http') ? raw.voteUrl : DEFAULTS.voteUrl,
      remindOnJoin: raw.remindOnJoin !== false,
      joinDelaySeconds: Math.min(600, Math.max(0, Number(raw.joinDelaySeconds ?? DEFAULTS.joinDelaySeconds) || 0)),
      askToVoteOnJoin: raw.askToVoteOnJoin === true,
      ui: raw.ui !== false,
      serverName: typeof raw.serverName === 'string' ? raw.serverName.trim().slice(0, 48) : '',
      reward: typeof raw.reward === 'string' ? raw.reward.trim().slice(0, 80) : '',
      nameExport: typeof raw.nameExport === 'string' && /^[\w-]+\.[\w-]+$/.test(raw.nameExport.trim()) ? raw.nameExport.trim() : '',
      trustNickname: raw.trustNickname === true,
    }
  } catch (error) {
    warn(`config.json is not valid JSON, using defaults: ${errText(error)}`)
    return { ...DEFAULTS }
  }
}

const config = loadConfig()
const KEY = (process.env.LATCH_VOTE_KEY ?? '').trim()
if (!KEY) warn('LATCH_VOTE_KEY is not set. Add it to server.env (get it from the owner panel on your latchMetrics page). /vote is off until then.')
else if (!KEY.startsWith('lmv_')) warn('LATCH_VOTE_KEY should start with lmv_. Copy it again from your latchMetrics page.')

// --- Latch API ---

class VoteApiError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message)
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!KEY) throw new VoteApiError('LATCH_VOTE_KEY is not set', 0)
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null
    throw new VoteApiError(body?.error?.code ?? `HTTP ${res.status}`, res.status)
  }
  return (await res.json()) as T
}

// Exported so other resources can check or claim with their own names (for example a character name).
export const check = (name: string) => call<CheckResult>(`/check?player=${encodeURIComponent(name)}`)
export const claim = (name: string) => call<ClaimResult>('/claim', { method: 'POST', body: JSON.stringify({ player: name }) })

// --- In game ---

const isPlayer = (v: unknown): v is Player => !!v && typeof (v as Player).id === 'number'
const nickname = (player: Player) => {
  try {
    return String(player.nickname ?? '').trim()
  } catch {
    return ''
  }
}

// --- Whose vote is it ---
//
// A vote belongs to a name. The nickname is chosen by the player when they join, so anyone could join under
// someone else's nickname and take their reward. Rewards therefore need a verified name: a resolver from your
// account or character script (setNameResolver or config.nameExport). Without one, rewards stay off unless
// config.trustNickname is true.

type NameResolver = (player: Player) => string | null | undefined | Promise<string | null | undefined>
let resolver: NameResolver | null = null
let exportWarned = false

function configuredResolver(): NameResolver | null {
  if (resolver) return resolver
  if (!config.nameExport) return null
  const [res, name] = config.nameExport.split('.') as [string, string]
  try {
    const fn = Exports.get(res, name)
    if (typeof fn === 'function') return fn as NameResolver
  } catch {}
  if (!exportWarned) {
    exportWarned = true
    warn(`nameExport "${config.nameExport}" is not a function yet. Make sure the resource "${res}" is running and registers "${name}". Rewards wait until it does.`)
  }
  return null
}

// What a name lookup gives back: a name, "not signed in yet" (the resolver returned nothing) or "not set up".
type Who = { name: string } | { signin: true } | { setup: true }

async function whoIs(player: Player): Promise<Who> {
  const fn = configuredResolver()
  if (fn) {
    try {
      const value = await Promise.race([
        Promise.resolve(fn(player)),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('the name resolver took longer than 3 seconds')), 3000)),
      ])
      const name = typeof value === 'string' ? value.trim().slice(0, 64) : ''
      return name ? { name } : { signin: true }
    } catch (error) {
      warn(`Name resolver failed: ${errText(error)}`)
      return { signin: true }
    }
  }
  if (config.nameExport) return { setup: true }
  if (config.trustNickname) {
    const name = nickname(player)
    return name ? { name } : { signin: true }
  }
  return { setup: true }
}
const tell = (player: Player, text: string) => {
  try {
    Chat.sendToPlayer(player, text, { author: 'Votes' })
  } catch {}
}
const until = (iso: string | null) => {
  if (!iso) return 'later'
  const mins = Math.max(1, Math.round((Date.parse(iso) - Date.now()) / 60_000))
  return mins >= 60 ? `in ${Math.round(mins / 60)}h` : `in ${mins} min`
}

// --- The vote card (web/index.html, opened by dist/client.js) ---

// What the card shows. The server works it out; the client only passes it to the page.
type Status = 'loading' | 'vote' | 'ready' | 'claimed' | 'rewarded' | 'error' | 'off' | 'signin'
interface CardState {
  status: Status
  name: string
  serverName: string
  voteUrl: string
  reward: string
  command: string
  // relative times, so the player's own clock doesn't matter
  votedAgoMs: number | null
  nextVoteMs: number | null
  error: string | null
  busy: boolean
}

const PAGE = `fw://resources/${basename(ROOT)}/web/index.html`
const send = (player: Player, event: string, payload: unknown) => {
  try {
    player.emit(event, JSON.stringify(payload))
  } catch {}
}
const ago = (iso: string | null | undefined) => (iso ? Math.max(0, Date.now() - Date.parse(iso)) : null)
const left = (iso: string | null | undefined) => (iso ? Math.max(0, Date.parse(iso) - Date.now()) : null)

const cards = new Map<number, CardState>()
const baseCard = (player: Player): CardState => ({
  status: KEY ? 'loading' : 'off',
  name: '',
  serverName: config.serverName,
  voteUrl: config.voteUrl,
  reward: config.reward,
  command: config.command,
  votedAgoMs: null,
  nextVoteMs: null,
  error: null,
  busy: false,
})
function update(player: Player, patch: Partial<CardState>) {
  if (!cards.has(player.id)) return
  const card = { ...cards.get(player.id)!, ...patch }
  cards.set(player.id, card)
  send(player, NET.state, card)
}

function failText(error: unknown): string {
  const status = error instanceof VoteApiError ? error.status : 0
  if (status === 401) warn('Latch rejected LATCH_VOTE_KEY. Create a new key on your latchMetrics page.')
  else warn(`Vote check failed: ${errText(error)}`)
  return 'Votes could not be checked right now. Try again in a minute.'
}

// One request per player at a time, and at most one every few seconds.
const busy = new Set<number>()
const lastUse = new Map<number, number>()
function take(player: Player, gapMs: number): boolean {
  const now = Date.now()
  if (busy.has(player.id) || now - (lastUse.get(player.id) ?? 0) < gapMs) return false
  busy.add(player.id)
  lastUse.set(player.id, now)
  return true
}

const retries = new Map<number, ReturnType<typeof setTimeout>>()
async function refresh(player: Player) {
  if (!KEY) return update(player, { status: 'off' })
  if (!take(player, 3000)) {
    // pressed again too soon: check once the gap is over, so the button never does nothing
    if (!busy.has(player.id) && !retries.has(player.id)) {
      const wait = Math.max(0, 3000 - (Date.now() - (lastUse.get(player.id) ?? 0)))
      update(player, { busy: true })
      retries.set(
        player.id,
        setTimeout(() => {
          retries.delete(player.id)
          if (cards.has(player.id)) void refresh(player)
        }, wait)
      )
    }
    return
  }
  update(player, { busy: true, error: null })
  try {
    const who = await whoIs(player)
    if ('setup' in who) return update(player, { status: 'off', busy: false })
    if ('signin' in who) return update(player, { status: 'signin', busy: false })
    const name = who.name
    update(player, { name })
    const s = await check(name)
    update(player, {
      status: !s.voted ? 'vote' : s.claimed ? 'claimed' : 'ready',
      votedAgoMs: ago(s.votedAt),
      nextVoteMs: left(s.claimed ? (s.claimableAt ?? s.nextVoteAt) : s.nextVoteAt),
      busy: false,
    })
  } catch (error) {
    update(player, { status: 'error', error: error instanceof VoteApiError ? failText(error) : errText(error), busy: false })
  } finally {
    busy.delete(player.id)
  }
}

async function claimFor(player: Player) {
  if (!KEY) return update(player, { status: 'off' })
  if (!take(player, 1000)) return
  update(player, { busy: true, error: null })
  let recheck = false
  try {
    const who = await whoIs(player)
    if ('setup' in who) return update(player, { status: 'off', busy: false })
    if ('signin' in who) return update(player, { status: 'signin', busy: false })
    const name = who.name
    const result = await claim(name)
    if (!result.claimed) {
      // no vote, or already rewarded: show whatever Latch says now (after this request has let go of the guard)
      recheck = true
      return
    }
    const event: RewardEvent = { player, name, votedAt: result.votedAt ?? null }
    log(`Vote reward for #${player.id} ${name}`)
    void Events.emit(REWARD_EVENT, event)
    const s = await check(name).catch(() => null)
    update(player, { status: 'rewarded', votedAgoMs: ago(result.votedAt), nextVoteMs: left(s?.nextVoteAt), busy: false })
  } catch (error) {
    update(player, { status: 'error', error: failText(error), busy: false })
  } finally {
    busy.delete(player.id)
    if (recheck) {
      lastUse.delete(player.id)
      void refresh(player)
    }
  }
}

function openCard(player: Player) {
  const card = baseCard(player)
  cards.set(player.id, card)
  send(player, NET.open, { page: PAGE, state: card })
  lastUse.delete(player.id)
  void refresh(player)
}

Events.onClient(NET.action, (player, raw) => {
  if (!isPlayer(player) || !cards.has(player.id)) return
  let action = ''
  try {
    const msg = (typeof raw === 'string' ? JSON.parse(raw) : raw) as { action?: unknown } | null
    action = String(msg?.action ?? '')
  } catch {}
  if (action === 'check') void refresh(player)
  else if (action === 'claim') void claimFor(player)
  else if (action === 'close') cards.delete(player.id)
})

// --- Chat only (config.ui = false) ---

async function chatVote(player: Player) {
  if (!KEY) return tell(player, 'Vote rewards are not set up on this server yet.')
  if (!take(player, 10_000)) return
  try {
    const who = await whoIs(player)
    if ('setup' in who) return tell(player, 'Vote rewards are not set up on this server yet.')
    if ('signin' in who) return tell(player, `Sign in to your account on this server first, then type /${config.command} again.`)
    const name = who.name
    const state = await check(name)
    if (!state.voted) {
      return tell(player, `Vote for us at ${config.voteUrl} and enter "${name}" as your name, then type /${config.command} again.`)
    }
    if (state.claimed) return tell(player, `You already got a reward today. Try again ${until(state.claimableAt ?? state.nextVoteAt)}.`)
    const result = await claim(name)
    if (!result.claimed) {
      return tell(player, result.reason === 'alreadyClaimed' ? 'This vote was already rewarded.' : `No vote found for "${name}". Vote at ${config.voteUrl}.`)
    }
    const event: RewardEvent = { player, name, votedAt: result.votedAt ?? state.votedAt }
    log(`Vote reward for #${player.id} ${name}`)
    void Events.emit(REWARD_EVENT, event)
    tell(player, 'Thanks for voting. Your reward is on its way.')
  } catch (error) {
    tell(player, failText(error))
  } finally {
    busy.delete(player.id)
  }
}

Events.on('chatCommand', (...args: unknown[]) => {
  const [player, , command] = args as [Player, string, string]
  if (!isPlayer(player) || String(command).toLowerCase() !== config.command) return
  if (config.ui) openCard(player)
  else void chatVote(player)
})

// A short reminder after joining: an unclaimed reward, or (if turned on) an invitation to vote.
Events.on('playerConnect', (...args: unknown[]) => {
  const [player] = args as [Player]
  if (!KEY || !isPlayer(player) || (!config.remindOnJoin && !config.askToVoteOnJoin)) return
  setTimeout(async () => {
    try {
      const who = await whoIs(player)
      if (!('name' in who)) return
      const state = await check(who.name)
      if (state.voted && !state.claimed && config.remindOnJoin) tell(player, `You have a vote reward waiting. Type /${config.command} to get it.`)
      else if (!state.voted && config.askToVoteOnJoin) tell(player, `Enjoying the server? Vote for us at ${config.voteUrl} and type /${config.command} for a reward.`)
    } catch {}
  }, config.joinDelaySeconds * 1000)
})

Events.on('playerDisconnected', (...args: unknown[]) => {
  const [player] = args as [Player]
  if (!isPlayer(player)) return
  busy.delete(player.id)
  lastUse.delete(player.id)
  cards.delete(player.id)
  clearTimeout(retries.get(player.id))
  retries.delete(player.id)
})

// --- Server console: latchvotes [name] ---

Events.on('consoleCommand', (...args: unknown[]) => {
  const [command, rest] = args as [string, string[]]
  if (String(command).toLowerCase() !== 'latchvotes') return
  const name = (Array.isArray(rest) ? rest.map(String).join(' ') : '').trim()
  if (!KEY) return log('LATCH_VOTE_KEY is not set')
  if (!name) return log(`Key set (${KEY.slice(0, 8)}...). Command: /${config.command}. Vote page: ${config.voteUrl}. Check a name: latchvotes <name>`)
  check(name)
    .then((s) => log(`${name}: ${s.voted ? `voted ${s.votedAt}, ${s.claimed ? 'rewarded' : 'not rewarded yet'}` : 'no vote in the last 24 hours'}`))
    .catch((error) => log(`Check failed: ${errText(error)}`))
})

// --- Exports for other resources ---

Exports.register('check', (name: string) => check(String(name)))
Exports.register('claim', (name: string) => claim(String(name)))
Exports.register('voteUrl', () => config.voteUrl)
// Other resources pass a function that returns the player's verified name, or null while they are not signed in.
Exports.register('setNameResolver', (fn: unknown) => {
  if (fn !== null && typeof fn !== 'function') return warn('setNameResolver needs a function (or null to remove it).')
  resolver = (fn as NameResolver | null) ?? null
  log(resolver ? 'Name resolver set. Rewards use verified names.' : 'Name resolver removed.')
})

if (KEY && !config.nameExport) {
  setTimeout(() => {
    if (resolver) return
    if (config.trustNickname) {
      warn('*** trustNickname is on: rewards go by nickname, and anyone can join under another player\'s nickname to take their reward. Use a name resolver instead (see the README). ***')
    } else {
      warn('*** Vote rewards are off: no name resolver is set. Call setNameResolver or set nameExport in config.json (see the README). ***')
    }
  }, 15_000)
}

log(`Ready. Players type /${config.command}${config.ui ? ' to open the vote card' : ''}; rewards fire the "${REWARD_EVENT}" event.`)
