// latchVotes: vote rewards for servers listed on latchMetrics (heylatch.app/metrics).
//
// Players vote for your server on its latchMetrics page and enter their in-game name. In game they type /vote:
// this resource asks Latch whether that name voted in the last 24 hours, marks the vote as rewarded (once per
// vote) and fires the "latchVotes:reward" event. Give the actual reward (money, items, XP) from your own
// resource by listening to that event, so it works with any economy.
//
// The vote key (lmv_...) comes from the owner panel on your server's latchMetrics page. Put it in server.env as
// LATCH_VOTE_KEY, never in config.json, so it isn't shared by accident.

import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const RESOURCE = 'latchVotes'
const API = 'https://api.heylatch.app/public/v1/metrics/votes'
const TAG = '[latchVotes]'
export const REWARD_EVENT = 'latchVotes:reward'

interface Config {
  command: string
  voteUrl: string
  remindOnJoin: boolean
  joinDelaySeconds: number
  askToVoteOnJoin: boolean
}

const DEFAULTS: Config = {
  command: 'vote',
  voteUrl: 'https://heylatch.app/metrics',
  remindOnJoin: true,
  joinDelaySeconds: 30,
  askToVoteOnJoin: false,
}

// Answers from the Latch API.
export interface CheckResult {
  voted: boolean
  votedAt: string | null
  claimed: boolean
  nextVoteAt: string | null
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
const nameOf = (player: Player) => {
  try {
    return String(player.nickname ?? '').trim()
  } catch {
    return ''
  }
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

// One /vote per player every 10 seconds, and never two at once.
const busy = new Set<number>()
const lastUse = new Map<number, number>()

async function handleVote(player: Player) {
  if (!KEY) return tell(player, 'Vote rewards are not set up on this server yet.')
  const now = Date.now()
  if (busy.has(player.id) || now - (lastUse.get(player.id) ?? 0) < 10_000) return
  busy.add(player.id)
  lastUse.set(player.id, now)
  const name = nameOf(player)
  try {
    if (!name) return tell(player, 'Your in-game name could not be read. Try again in a moment.')
    const state = await check(name)
    if (!state.voted) {
      return tell(player, `Vote for us at ${config.voteUrl} and enter "${name}" as your in-game name, then type /${config.command} again.`)
    }
    if (state.claimed) return tell(player, `You already got the reward for your last vote. You can vote again ${until(state.nextVoteAt)}.`)
    const result = await claim(name)
    if (!result.claimed) {
      return tell(player, result.reason === 'alreadyClaimed' ? 'This vote was already rewarded.' : `No vote found for "${name}". Vote at ${config.voteUrl}.`)
    }
    const event: RewardEvent = { player, name, votedAt: result.votedAt ?? state.votedAt }
    log(`Vote reward for #${player.id} ${name}`)
    void Events.emit(REWARD_EVENT, event)
    tell(player, 'Thanks for voting. Your reward is on its way.')
  } catch (error) {
    const status = error instanceof VoteApiError ? error.status : 0
    if (status === 401) warn('Latch rejected LATCH_VOTE_KEY. Create a new key on your latchMetrics page.')
    else warn(`Vote check failed for #${player.id}: ${errText(error)}`)
    tell(player, 'Votes could not be checked right now. Try again in a minute.')
  } finally {
    busy.delete(player.id)
  }
}

Events.on('chatCommand', (...args: unknown[]) => {
  const [player, , command] = args as [Player, string, string]
  if (!isPlayer(player) || String(command).toLowerCase() !== config.command) return
  void handleVote(player)
})

// A short reminder after joining: an unclaimed reward, or (if turned on) an invitation to vote.
Events.on('playerConnect', (...args: unknown[]) => {
  const [player] = args as [Player]
  if (!KEY || !isPlayer(player) || (!config.remindOnJoin && !config.askToVoteOnJoin)) return
  setTimeout(async () => {
    const name = nameOf(player)
    if (!name) return
    try {
      const state = await check(name)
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

log(`Ready. Players type /${config.command}; rewards fire the "${REWARD_EVENT}" event.`)
