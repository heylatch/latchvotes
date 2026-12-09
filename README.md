# latchVotes

Vote rewards for Arcane MP servers listed on [latchMetrics](https://heylatch.app/metrics). Players vote for your
server once a day on its latchMetrics page, type `/vote` in game and get a reward that you hand out from your own
scripts, so it works with any economy.

- **A vote card.** `/vote` opens a small card with your vote link, a QR code to vote from a phone, the name
  to enter, and a **Claim reward** button once the vote is in. After claiming it counts down to the next vote.
- **One reward per vote.** Latch marks each vote as rewarded, so a vote can't be claimed twice, and a player name
  gets at most one reward a day.
- **Your economy.** latchVotes fires a `latchVotes:reward` event; give money, items or XP from your own resource.
- **Reminders.** Players with an unclaimed reward are reminded 30 seconds after they join (`joinDelaySeconds`).
- **No database.** Latch keeps the votes; this resource only asks and marks.

![The vote card](docs/vote-card.png)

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
4. Tell latchVotes who each player is, with a name your server has verified ([below](#who-gets-the-reward)).
   Rewards stay off until you do.
5. Give the reward from your own resource ([below](#giving-the-reward)).

Keep the key out of `config.json` and out of public repositories: anyone with it can mark your server's votes as
rewarded. If it leaks, create a new key on your server page; the old one stops working at once.

## Who gets the reward

> [!IMPORTANT]
> A vote belongs to a name, and the in-game nickname is whatever the player typed when joining. If rewards went by
> nickname, anyone could join under another player's nickname and claim their reward. latchVotes therefore needs a
> **verified name** from your account or character script, and gives no rewards until it has one.

Pass a function that returns the player's verified name (the account or character name players enter on the vote
page), or `null` while they are not signed in yet:

```ts
Imports.get('latchVotes').setNameResolver((player) => {
  const account = Imports.get('my-accounts').accountOf(player)
  return account ? account.username : null // null: the card asks the player to sign in first
})
```

Or name an export in `config.json` instead, and latchVotes calls it with the player:

```json
{ "nameExport": "my-accounts.verifiedName" }
```

The function may return a promise. On servers with no logins at all you can fall back to nicknames with
`"trustNickname": true`, knowing that anyone can take another player's reward that way; the console warns about it
on every start.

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

1. The player types `/vote`. The card opens with your vote link, a QR code and the name to enter. Both can
   be copied with one click.
2. On your server's latchMetrics page they sign in to Latch (Discord, Google or email), click **Vote** and enter that
   name.
3. Back in game they press **I voted, check**, then **Claim reward**. The card shows when they can vote again.

Esc or **Done** closes the card. With `"ui": false` in `config.json` everything happens in chat instead: `/vote`
sends the link, and once the player has voted, `/vote` gives the reward.

## Configuration (`config.json`)

| Key | Default | |
|---|---|---|
| `command` | `"vote"` | The chat command, without the slash. |
| `voteUrl` | `"https://heylatch.app/metrics"` | Your server's latchMetrics page. Shown to players. |
| `remindOnJoin` | `true` | Tell players with an unclaimed reward to type the command. |
| `joinDelaySeconds` | `30` | How long after joining the reminder is sent. |
| `askToVoteOnJoin` | `false` | Also invite players who haven't voted today. |
| `ui` | `true` | Open the vote card. `false` uses chat messages only. |
| `serverName` | `""` | Shown in the card title ("Vote for ..."). Empty shows "this server". |
| `nameExport` | `""` | `"resource.export"`: a function in another resource that returns the player's verified name, or `null` while they are not signed in. See [Who gets the reward](#who-gets-the-reward). |
| `trustNickname` | `false` | Without a resolver, reward by nickname. Anyone can join under another player's nickname and take their reward, so use this only on servers without logins. |
| `reward` | `""` | What players get, shown in the card, e.g. `"500 coins and a vote crate"`. Text only; the actual reward is your event handler. |

## Server API

```ts
const votes = Imports.get('latchVotes')
```

| Function | Returns |
|---|---|
| `check(name)` | `{ voted, votedAt, claimed, nextVoteAt, claimableAt }` for the last 24 hours. `claimed` is also true when the name already got a reward in the last 24 hours; `claimableAt` then says when this vote can be rewarded. |
| `claim(name)` | `{ claimed: true, votedAt }`, or `{ claimed: false, reason: 'noVote' \| 'alreadyClaimed' }`. Marks the vote as rewarded. |
| `voteUrl()` | The vote link from `config.json`. |
| `setNameResolver(fn)` | Sets the function that returns a player's verified name (or `null`). `/vote`, the card and the join reminder use it. Pass `null` to remove it. |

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

The built files (`dist/` and `web/app.js`) are included in the repository, so a server needs no build step. The card
is written in `web-src/`; open `web/index.html` in a browser to preview it with sample states.

## License

MIT, see [LICENSE](LICENSE).
