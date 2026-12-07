# End-to-end testing (Task 4.7)

`townService/scripts/e2eTest.mjs` plays three fake players against a **running** townService over
socket.io and REST, with no frontend. It covers the three NPC user stories as a whole system,
where the unit tests each cover one piece.

It is modelled on `townService/scripts/chatAreaSmokeTest.mjs` and shares its helpers and style.

## Running it

The server has to be up first, in its own terminal:

```bash
cd townService && npm start
```

Then, in another terminal:

```bash
cd townService && npm run e2e
```

Against a server somewhere else:

```bash
TOWN_SERVICE_URL=http://localhost:8081 node scripts/e2eTest.mjs
```

Every check prints `PASS`, `FAIL` or `SKIP`. The script **exits non-zero if anything FAILed**, and
it deletes the towns it created in a `finally`, so they go even when a check fails or throws.

### Node version

Use **Node 18** (`frontend/package.json` and `townService/package.json` both declare
`engines.node: 18.x.x`). On Node 22 the server's `npm start` fails before it listens:

```
TypeError [ERR_UNKNOWN_FILE_EXTENSION]: Unknown file extension ".ts" for src/Server.ts
```

`townService` is an ESM package (`"type": "module"` plus `ts-node.esm` in `tsconfig.json`), and
ts-node's ESM loader does not work on the Node versions that moved loader hooks off-thread. With
`nvm`:

```bash
nvm use 18
```

### Environment

No video credentials are needed. Joining a town still mints a video token, but since the move to
Agora a server with no credentials returns the placeholder `"missing"` instead of failing, so
`npm start` on its own is enough:

```bash
npm start
```

Supplying real `AGORA_APP_ID` and `AGORA_APP_CERTIFICATE` values changes nothing the script
checks: it asserts no video field, because the frontend is what consumes the token and the UID.
Use `npm run agora:check` to exercise those instead.

`ANTHROPIC_API_KEY` is **optional**, and it is the **server's** copy that matters: townService
loads one from `townService/.env` through `dotenv`. The script runs in a different process and
cannot see it, so it never asserts which way things should go — it accepts either `ok` or
`llm_unavailable` for the two LLM-backed replies and prints the path the server actually took.
The statuses that decide routing — `town_quiet`, `no_longer_active`, `nothing_missed`,
`rate_limited`, `no_active_area` — are all decided before the LLM is called, so they are checked
either way.

Three sub-checks only exist on the worded path and `SKIP` themselves otherwise: the recommended
activity and the follow-up question (both only returned when the reply was worded) and the
catch-up window and bullets.

## What each check covers

### [1] Story 1 — the owner configures the guide

Creates one town with a full `npcConfig` (`Guide Gwen` / `tech-friend-male` / `witty-sidekick`)
and one with none. Three players join the configured town.

- all three receive an NPC in the `initialize` payload, and
- all three see the **same** name, model and personality, and
- those are the owner's values, not the defaults, and
- the town created without an `npcConfig` gets `Jane Doe` / `sky-explorer-female` /
  `friendly-helper`, matching `defaultNpcConfig`.

### [2] Patrol

`npcUpdated` arrives with `state: 'patrolling'` and `location.moving: true`, and the guide's
position actually changes across updates (two distinct positions, not just one).

### Why "patrolling" alone is not enough

`Town._endNpcChat` broadcasts `'patrolling'` with `moving: false` from wherever the guide
stopped, and *only then* calls `startNpcPatrol`. So waiting for `state === 'patrolling'` passes
even if the patrol never restarts — the state is already right in that first broadcast, and a
patrol that stayed dead would look identical.

`waitForPatrolResumed(player, stoppedAt, since)` closes that hole: it waits for a **later**
`npcUpdated` (later than the `since` index, so movement from before the chat cannot satisfy it)
that is `patrolling`, has `moving: true`, and is at a position other than `stoppedAt`. [3a] and
[3c] both use it on top of the plain state check.

### [3] Story 2 — the chat lifecycle

The guide's position is only knowable from the last `npcUpdated`, so the script reads it and
places the player 60px east of it: inside the 96px radius, and far enough that "facing the
player" has exactly one correct answer.

- `npcChatStarted` in range switches the guide to `facing-player` and stops it moving;
- the stop is broadcast to **every** player, not only the chatter;
- the guide's rotation is the direction from the guide to the player;
- **[3a]** walking away sends `npcChatClosed` **to that player only**, the guide returns to
  `patrolling`, and the patrol is moving again away from where it stopped;
- **[3b]** a second chatter changes nothing, and with one chatter left the guide is still stopped;
- **[3c]** the last chatter disconnecting releases the guide, patrol included.

### [4] Story 2 — recommendations

`POST /towns/{townID}/npcs/{npcID}/recommendation`.

- with every player away from the areas, the answer is `town_quiet`;
- with a live conversation area, asking for `board games` against the topic
  `board games and snacks` answers `ok` (or `llm_unavailable`) with that area as the recommended
  `activity.interactableID`. `follow_up` is **not** accepted here: the interest does match, so a
  follow-up would be a bug rather than an alternative;
- an interest nothing matches (`underwater basket weaving`) answers `follow_up`, offering the
  most popular activity as a question instead — or `llm_unavailable`, since that wording is the
  LLM's. `checkedReply` substitutes the server's own `followUpText` unless the model's reply
  contains a question mark, so the reply is a question either way;
- naming an `interactableID` that is **not** a live activity answers `no_longer_active`, which is
  decided before the LLM is called and so is checked whatever the server's key situation;
- naming the live area answers `ok` with that area as the recommendation.

#### The 8-turn cap (#72)

`MAX_NPC_TURNS` is 8. `NpcController` takes a turn **before** calling the LLM and refunds it only
when the reply is `llm_unavailable`, and `Town._endNpcChat` resets the count whenever a chat with
the guide starts or ends.

That makes the cap testable over REST without an API key. A freshly joined player who has never
opened a guide chat starts at zero, and `no_longer_active` is decided before the LLM, so it is
never refunded and spends exactly one turn per request. The script asks that player for a
non-live area (`Foyer Table 2`) eight times, checks each answers `no_longer_active`, and checks
the ninth answers `turn_limit` with text. It uses a separate player because the checks above have
already spent some of the first player's turns.

### [5] Story 3 — area chat, listing and catch-up

- area messages reach both occupants and **not** a player outside the area;
- the delivered `author` is the real sender and the `dateCreated` is the server's, both replacing
  the spoofed values the script deliberately sends;
- **[5a]** `GET .../conversationAreas` lists the active area with its topic, its occupants by
  `userName`, and its retained message count;
- **[5b]** `POST .../catchUp` for a player who joined late returns `ok` with a window and a
  `bullets` array within `MAX_CATCH_UP_BULLETS`, every bullet attributed only to real players, or
  `llm_unavailable` without a key. There is **no minimum**: the validator caps bullets at five
  and sets no floor, so a short transcript legitimately yields none and asserting otherwise would
  be flaky against live model output;
- **[5c]** a second request inside the 30s cooldown returns `rate_limited` with a `retryAfterSec`
  between 1 and 30;
- **[5d]** a player who was in the area when the topic was set gets `nothing_missed`;
- **[5e]** the last player leaving broadcasts `conversationAreaChatCleared`, the area stops being
  listed, and catching up on an area with no conversation returns `no_active_area`.

Each `catchUp` check uses a **different player**, because the cooldown is per player and is
checked before the area's own state.

## Skipped checks

| Check | Why |
| --- | --- |
| A long transcript is trimmed before it reaches the LLM | #73 has merged, but the trimming only shortens the prompt sent to Claude. `CatchUpResponse` has no field that reports it, so there is nothing for a REST-level test to assert |

The turn-cap row is gone: #72 has merged, and it turned out to be enforced **server-side** in
`NpcController`, not client-side as that row claimed, so it is a real check now (above).

PR #71 (live activities in NPC chat and recommendations) changes only `frontend/` and the design
docs, so nothing in it is needed for the server-side checks above and none of them are skipped
for it.

The remaining skip is a limit of what REST exposes rather than something waiting on a merge, so
it will not become a check by itself. Covering it needs a unit test on the prompt builder, which
`CatchUpPrompt.test.ts` already does.

## Manual checklist — three browser windows

The script sees socket events and REST responses. It cannot see anything rendered, so these four
need a person. Open three windows on the same town, as three different users.

1. **Sprites.** All three players appear in every window, each with its own label, and they move
   in every window when one of them walks. The guide's sprite is visible and walks its route
   without a player nearby.
2. **The chat panel.** Walk one player into a conversation area and set a topic: the area chat
   panel opens for that player and not for the others. A second player entering starts receiving
   messages, **and now also sees the messages sent before they arrived** — #76 serves the
   session's history to a late joiner. Check each earlier message appears **exactly once**: the
   history and the live copy share a `sid` so the client can de-duplicate them, and a duplicate
   here means that de-duplication is broken. The panel closes and empties when the last player
   walks out.
3. **The "Press [E] to Chat" prompt.** It appears only within three tiles of the guide, and
   disappears when walking away. Pressing **E** while it shows opens the NPC chat window; pressing
   **Escape** closes it. Walking out of range closes the window on its own.
4. **Facing.** With the chat open, the guide's sprite stops and turns to look at *your* player.
   Approach from each of the four sides and confirm it turns toward you each time, and that the
   other windows see it stop and turn too. When two players chat at once, the guide stays stopped
   until the second one also walks away.

Things worth watching for that only show up visually: the guide's walk animation continuing while
it is meant to be stopped, the sprite sliding instead of stepping (the 100ms tween), labels
drifting away from their sprites, and the chat panel covering the town-wide chat window when both
are open.
