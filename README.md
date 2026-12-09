# latchVotes

Vote rewards for Arcane MP servers listed on [latchMetrics](https://heylatch.app/metrics). Players vote for your
server once a day on its latchMetrics page, type `/vote` in game and get a reward that you hand out from your own
scripts, so it works with any economy.

- **One command.** `/vote` shows the vote link, or gives the reward when the player has voted.
- **One reward per vote.** Latch marks each vote as rewarded, so a vote can't be claimed twice, and a player name
  gets at most one reward a day.
- **Your economy.** latchVotes fires a `latchVotes:reward` event; give money, items or XP from your own resource.
- **Reminders.** Players with an unclaimed reward are reminded a few seconds after they join.
- **No database.** Latch keeps the votes; this resource only asks and marks.

## Before you start

1. Find your server on [heylatch.app/metrics](https://heylatch.app/metrics) and claim it ("Own this server?" on the
   server page). Our team reviews claims, usually within a day.
2. When the claim is approved, open your server page while signed in. In **Owner settings**, create a **vote reward
   key**. It starts with `lmv_` and is shown only once.

## Installation

1. Download this repository as a zip (or clone it) into your server's `resources` folder as `latchVotes`. The built
   file is included, so there's nothing to build.
2. Add the key to `server.env` in your server's root folder (next to `server.json`):

   ```
   LATCH_VOTE_KEY=lmv_your_key_here
   ```

3. Start the server. On the first start, `config.json` is written next to `package.json`. Set `voteUrl` to your
   server's latchMetrics page and restart the resource.
4. Give the reward from your own resource (below).

Keep the key out of `config.json` and out of public repositories: anyone with it can mark your server's votes as
rewarded. If it leaks, create a new key on your server page; the old one stops working at once.

## Giving the reward

latchVotes doesn't know your economy. Listen to the event in any server resource:

```ts
Events.on('latchVotes:reward', ({ player, name, votedAt }) => {
  // Your own code: money, items, XP...
  Imports.get('my-economy').addMoney(player, 500)
})
```

The event fires once per vote, after Latch has marked the vote as rewarded.

## How players vote

1. The player types `/vote`. If they haven't voted in the last 24 hours, they get your vote link and the in-game
   name to use.
2. On your server's latchMetrics page they sign in to Latch (Discord, Google or email), click **Vote** and enter that
   in-game name.
3. Back in game they type `/vote` again and get the reward.

The name is the player's in-game name (`player.nickname`). If your server uses character names instead, call the
API with your own name from your resource (below).

## Configuration (`config.json`)

| Key | Default | |
|---|---|---|
| `command` | `"vote"` | The chat command, without the slash. |
| `voteUrl` | `"https://heylatch.app/metrics"` | Your server's latchMetrics page. Shown to players. |
| `remindOnJoin` | `true` | Tell players with an unclaimed reward to type the command. |
| `joinDelaySeconds` | `30` | How long after joining the reminder is sent. |
| `askToVoteOnJoin` | `false` | Also invite players who haven't voted today. |

## Server API

```ts
const votes = Imports.get('latchVotes')
```

| Function | Returns |
|---|---|
| `check(name)` | `{ voted, votedAt, claimed, nextVoteAt }` for the last 24 hours. |
| `claim(name)` | `{ claimed: true, votedAt }`, or `{ claimed: false, reason: 'noVote' \| 'alreadyClaimed' }`. Marks the vote as rewarded. |
| `voteUrl()` | The vote link from `config.json`. |

If you call `claim` yourself, give the reward only when it returns `claimed: true`. `/vote` and the event are not
needed then.

## Server console

`latchvotes` shows the setup; `latchvotes <name>` shows whether that name voted today.

## The Latch API

latchVotes is a thin wrapper around two endpoints. You can call them from any language:

```
GET  https://api.heylatch.app/public/v1/metrics/votes/check?player=<name>
POST https://api.heylatch.app/public/v1/metrics/votes/claim     {"player": "<name>"}
Authorization: Bearer lmv_...
```

Names are matched without regard to case. More in the [latchMetrics docs](https://heylatch.app/docs/metrics).

## Building from source

```
npm install
npm run check   # typecheck and build
```

`dist/server.js` is included in the repository, so a server needs no build step.

## License

MIT, see [LICENSE](LICENSE).
