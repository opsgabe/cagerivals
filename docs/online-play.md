# Online play

Two players, two browsers, over the internet. One player is the **host**: their browser runs the real fight (the same `fight.js` as
offline, so every hit, takedown and counter works exactly as it does against the CPU). The other is the **guest**: their browser
runs no fight, it draws the host's fight and sends its keys. The fight itself travels directly between the two browsers over
WebRTC; the server only helps them find each other.

## How it works

| Piece | Where | What it does |
|---|---|---|
| Signalling relay | `api/signal.js`, `api/_store.js` | A few requests per match (offer, answer, network candidates), kept in Upstash Redis for 10 minutes |
| Connection helpers | `api/ice.js`, `loadIceServers` in `src/gameplay/net-transport.js` | Google's public STUN, plus a TURN relay when `TURN_URL`, `TURN_USERNAME` and `TURN_CREDENTIAL` are set |
| The wire | `src/gameplay/net-transport.js` | Two data channels: `snap` (newest wins, may drop) and `evt` (reliable, in order) |
| Snapshots | `src/gameplay/net-sync.js` | The host sends both fighters' poses (root, hips and every bone's rotation, 16 bit), the fight state and what happened (sounds, sparks, messages, events) 30 times a second |
| The guest's picture | `src/gameplay/net-buffer.js` | Interpolates between two snapshots about 40 to 100 ms behind the newest: one and a fifth snapshot intervals plus three times the measured jitter, never over 100 ms |
| Keys | `fight.js` (`remoteKey`, `pressFor`) | The guest sends key down and up; the host plays them as the second fighter's own keys. Only the fight keys leave the guest |

The host's own player sees no extra delay at all. The guest's strikes, guard and movement go to the host and come back as pictures,
so they show one round trip plus about 50 to 100 ms late. There is no prediction on purpose: it would put a second copy of the fight
rules on the guest, and the two copies would disagree now and then.

## Measured (`node tools/net-sim.mjs --matrix`)

The host and the guest each run the real fight in their own process, and a relay between them delays every message (half the round trip
each way, plus jitter) and drops snapshots. All three processes share one computer, so these are upper bounds on the guest's frame
rate. "Jab on host" is how long after the guest presses Q the host's second fighter's lead hand is 12 cm out; "jab on guest" is when
the guest sees it.

| Round trip | Snapshot loss | Jab on host | Jab on guest | Guest later by | Guest's picture stood still for (worst) | Health agrees |
|---|---|---|---|---|---|---|
| 20 ms | 0 % | 95 ms | 200 ms | 104 ms | 85 ms | yes |
| 20 ms | 5 % | 90 ms | 180 ms | 90 ms | 92 ms | yes |
| 60 ms | 0 % | 113 ms | 252 ms | 140 ms | 52 ms | yes |
| 60 ms | 5 % | 106 ms | 262 ms | 156 ms | 105 ms | yes |
| 120 ms | 0 % | 138 ms | 297 ms | 159 ms | 57 ms | yes |
| 120 ms | 5 % | 143 ms | 297 ms | 154 ms | 107 ms | yes |

What it took to get there: 30 snapshots a second instead of 20 (the timer kept the remainder instead of resetting, which had made it
15), the buffer shrinks to what the connection needs, and the frame a guest key shows up in is sent at once instead of waiting for the
next snapshot. `tools/tests/net-sim.test.mjs` runs a shorter version of this on every test run.

## Try it on one computer

```
node tools/dev-relay.mjs 8800
```

Open `http://127.0.0.1:8800/tools/fight-in-arena.html?net=host&room=ABC346&ice=none` in one browser tab and
`...?net=guest&room=ABC346&ice=none` in another, pick the same fighters in both menus, and press FIGHT in both. The blue corner
belongs to the guest. (`ice=none` skips the STUN server: one machine needs none.)

## What the deployed game needs

1. **Redis for the relay.** Create a free Upstash Redis database and add `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (or
   Vercel's `KV_REST_API_URL` and `KV_REST_API_TOKEN`) to the Vercel project's environment variables. Without them the relay keeps
   messages in the memory of one serverless instance, which is fine to test but loses joins when Vercel runs two.
2. **TURN, optional.** STUN alone connects most home networks. A strict network needs a TURN relay: set `TURN_URL`
   (comma separated), `TURN_USERNAME` and `TURN_CREDENTIAL` in the same place. Never put them in the repository.
3. **Quick Play and codes (done).** The Gym's Quick Match also looks for a player on another computer through `api/match.js` (the CPU still steps in after 8 seconds), and the Online hub has *Play over the internet*: *Host a match* shows a code, *Join match* takes it. `src/shell/internet-match.js` connects, swaps fighters and starts the fight. There are no rooms, ratings, records or rematch vote on this path; the guest plays the blue corner.
4. **The lobby, not done.** The Gym's room screens (`src/services`, `src/shell/online-match.js`, arena's code) still run on the local fake
   service. Starting a match from a room needs: the host's page to pass `net: await createPeerTransport(...).ready` to `createFight`
   when the match starts, the guest's page to do the same with `role: 'guest'`, and the forfeit (`RECONNECT_GRACE_SECONDS`) when
   the link drops (`fight.onEvent` reports `netClosed`). That is a change to arena's files and goes through an issue.

## Limits

- The host's browser decides everything, so a modified host could cheat. Fine for friends, not for ranked play.
- The guest does not see the head and upper-body weave (a cosmetic layer computed from the pose on each side): it draws the sent pose.
- A guest on a very slow connection (over 250 ms round trip) sees the fight about a quarter of a second late; nothing in this design
  lowers that.
- There is no rematch, and a lost link is not rebuilt: a drop that does not come back by itself within `RECONNECT_GRACE_SECONDS`
  (20 s) ends the match. A link that fails before it opens (no route between the two networks, which a TURN relay fixes) ends the
  wait at once with a message, and a Quick Play host waits for the link as long as the guest does (30 s), not the 5 minutes a code
  host waits for a friend.
