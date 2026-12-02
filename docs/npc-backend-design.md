# NPC Backend Design

Backend design notes for the AI Town Guide (NPC) feature. The UI source of truth is the team's
Figma Make design "Wizard of Oz Demo (Empty Town)" v26.

## Task 1.4: Town persistence, auth and shared NPC schemas

User Story 1: the town owner sets up an "AI Town Guide" when creating a town.

### How towns are stored

- Towns are **not persisted**. `TownsStore` (`townService/src/lib/TownsStore.ts`) is an
  in-memory singleton that holds a `Town[]`. It is created once by
  `TownsStore.initializeTownsStore(emitterFactory)` in `Server.ts`; after that, every caller
  uses `TownsStore.getInstance()`.
- `createTown` builds a `Town`, loads the Tiled map, and pushes the town into the array.
  `getTownByID` does a linear search over that array.
- `deleteTown` filters the town out of the array and calls `disconnectAllPlayers()`. Nothing
  else holds a reference to the town, so it gets garbage collected.
- **Consequence for NPCs:** if the NPC config lives on the `Town` object (or on an object that
  only the `Town` references), deleting the town removes it too. There is no separate cleanup
  step, and restarting the server clears every town and every NPC config.

### Password lifecycle

1. The `Town` constructor generates `townUpdatePassword = nanoid(24)`. The town cannot exist
   without one.
2. `POST /towns` returns `{ townID, townUpdatePassword }`, and only the creator receives this
   password. The frontend keeps it so that the owner can edit or delete the town later.
3. `PATCH /towns/{townID}` (update) and `DELETE /towns/{townID}` read the
   `X-CoveyTown-Password` header and check it with `passwordMatches(provided, expected)`.
4. `passwordMatches` also accepts `process.env.MASTER_TOWN_PASSWORD` when that variable is
   set. **Bug fixed in this task:** the comparison read `MASTER_TOWN_PASWORD` (typo), so the
   master password never matched. New tests in `TownsController.test.ts` under
   `updateTown > MASTER_TOWN_PASSWORD` cover:
   - the master password is accepted;
   - a wrong password is still rejected when a master password is set;
   - an empty password is rejected when no master password is set.

### Authorization decision

- **Creating:** the NPC config goes in the `POST /towns` body (`TownCreateParams.npcConfig`)
  **with no password**. The update password is only generated inside the `Town`
  constructor, so the person creating the town is its owner by definition.
- **Set at creation only:** the final plan does not let the owner edit the guide after the
  town exists, so there is no edit-after-creation route. The config is written once, by the
  `Town` constructor.
- **Not in `TownSettingsUpdate`:** the `Town` setters for `friendlyName` and
  `isPubliclyListed` broadcast each change to every client through `townSettingsUpdated`, so
  anything added there would reach every player.
- **IDs, not labels:** the API stores IDs such as `'sky-explorer-female'`. The frontend maps
  IDs to display labels and sprites.
- Clients only ever receive `NpcModel` (in `TownJoinResponse.npc` and `npcUpdated`), never
  the stored `NpcConfig`.

### Figma design element to backend field

| Design element (town-creation form) | Backend field | Notes |
| --- | --- | --- |
| "Customize AI Town Guide" toggle (on by default) | presence of `npcConfig` | OFF means "use the default guide", not "no guide". The frontend can omit `npcConfig`, and the server creates the default guide |
| "AI Town Guide Name" text box | `NpcConfig.name` | 1–24 characters |
| Character Model picker (6 models) | `NpcConfig.appearance: NpcAppearanceID` | Picker order: `sky-explorer-male`, `cozy-guide-male`, `tech-friend-male`, `sky-explorer-female`, `cozy-guide-female`, `tech-friend-female` |
| "Personality Type" dropdown | `NpcConfig.personality: NpcPersonality` | `friendly-helper` "Friendly Helper", `curious-explorer` "Curious Explorer", `witty-sidekick` "Witty Sidekick", `calm-mentor` "Calm Mentor" |
| Guide name and model seen by joining players | `TownJoinResponse.npc: NpcModel` (`name`, `appearance`) | |
| Chat header "● Online · &lt;personality&gt;" | `NpcModel.personality` | The frontend maps the ID to its label |
| NPC walking / stopping for a player | `NpcModel.state: NpcActivityState` | `'patrolling'` or `'facing-player'`, pushed with the `npcUpdated` event |

### Defaults

These apply when the toggle is off, `npcConfig` is omitted, or any field is left out:

| Field | Default |
| --- | --- |
| `name` | `"Jane Doe"` |
| `appearance` | `'sky-explorer-female'` (picker index 3) |
| `personality` | `'friendly-helper'` |

`shared/` contains types only, so the runtime default object belongs in `townService` (and
in `frontend` for the form's initial values).

### New shared types (`shared/types/CoveyTownSocket.d.ts`)

| Type | Definition |
| --- | --- |
| `NpcID` | `string` |
| `NpcAppearanceID` | the six character-model IDs above |
| `NpcPersonality` | the four personality IDs above. Because the list is fixed, the owner can't inject free text into the persona part of the prompt |
| `NpcConfig` | `{ name; appearance; personality }`, with tsoa `@minLength`/`@maxLength` on `name` |
| `NpcConfigInput` | `Partial<NpcConfig>`. tsoa emits it as `Partial_NpcConfig_` and keeps the enums and limits |
| `NpcActivityState` | `'patrolling' \| 'facing-player'` |
| `NpcModel` | `{ id; name; appearance; personality; location: PlayerLocation; state }`. This is the public view |
| `TownJoinResponse.npc?` | `NpcModel`. Optional so that existing fixtures compile |
| `ServerToClientEvents.npcUpdated` | `(npc: NpcModel) => void` |

`townService/src/api/Model.ts` adds `npcConfig?: NpcConfigInput` to `TownCreateParams`. The
generated routes validate it, so a bad enum value or a string that breaks a length limit
makes tsoa throw `ValidateError`, and the error middleware turns that into a **422**.
Storing `npcConfig` is Task 2.5, below.

## Task 1.5: Activity and occupant tracking, recommendation schemas

User Story 2: the guide recommends live activities that have players in them. This task only
adds types and docs. The routes and server logic come in Task 3.3.

### Trace

- **Every activity is an `InteractableArea`** in `Town._interactables`.
  `Town.initializeFromMap` builds them from the tilemap's `Objects` layer:
  `ViewingArea.fromMapObject`, `ConversationArea.fromMapObject`, and `GameAreaFactory` (which
  reads the `type` property, `TicTacToe` or `ConnectFour`). The area's ID is the map
  object's name, so the display name and the ID are the same today.
- **Occupants are kept current by `Town._updatePlayerLocation`** on every `playerMovement`.
  It removes the player from the area they left and adds them to the area they entered.
  The server holds everything a snapshot needs (areas, occupants, game state, players'
  `userName`s), so **no data is needed from the frontend**.
- **Correction 1 to the earlier read:** `_updatePlayerLocation` only adds a player to an
  area that is already `isActive`. Conversation and viewing areas count as active only when
  they have occupants, so walking into an empty one does not make you an occupant. You become
  one when someone sets the topic or video (`Town.addConversationArea` /
  `addViewingArea` call `addPlayersWithinBounds`). For recommendations, this means
  conversation and viewing occupants are the players who are actually taking part.
- **Correction 2 to the earlier read:** `GameArea.isActive` is always `true`, and the game
  object stays around after its players leave. If the last player leaves before a game
  starts, Connect Four stays at `WAITING_FOR_PLAYERS` and Tic Tac Toe resets to
  `WAITING_TO_START`, in both cases with **no players**. So status alone is not enough; the
  game must also have at least one player.
- `ConversationArea.remove()` clears the topic, and `ViewingArea.remove()` clears the video,
  when the last occupant leaves.
- The map's `video` property on viewing areas is ignored by `ViewingArea.fromMapObject`, so
  every viewing area starts with no video.

### Inclusion rules ("active")

| Area type | Active when | `playerNames` from |
| --- | --- | --- |
| `ConversationArea` | `topic` is set and occupants > 0 | area occupants |
| `ViewingArea` | `video` is set and occupants > 0 | area occupants |
| `GameArea` | `game` exists, `game.state.status` is `WAITING_FOR_PLAYERS`, `WAITING_TO_START` or `IN_PROGRESS` (not `OVER`), **and** `game.players.length > 0` | the game's players (the area's occupants also include spectators) |

For games, `hasOpenSeat` is true while the game has fewer than 2 players.

### Tilemap (`frontend/public/assets/tilemaps/indoors.json`)

There are no rooms. The `Objects` layer contains:

| Name | Type |
| --- | --- |
| Foyer Table 1–7 | ConversationArea |
| Basement Dining Table 1 | ConversationArea |
| Tic Tac Toe 1 | GameArea (`TicTacToe`) |
| Basement Dining Table 2 (formerly "Tic Tac Toe 2") | ConversationArea |
| Connect Four 1, Connect Four 2 | GameArea (`ConnectFour`) |
| Fish tank, Basement TV | ViewingArea |

The map also has two transporters ("Stairs to basement" / "Stairs Up"), a spawn point and
two unnamed objects. The only hint of rooms is in the area names ("Foyer…", "Basement…"), so
`ActivityLocation.zone` needs an explicit area-to-room config (built in Task 2.7 (#22),
below).

**Resolved: "Tic Tac Toe 2".** The starter map named this conversation area "Tic Tac Toe 2"
and gave it a stray `type: TicTacToe` property, so it looked like a game it could never
host. The team kept it as a conversation area and renamed it **Basement Dining Table 2**
(the name `townService/testData/indoors.json` already used), removing the stray property.

### Design flow (Figma "Wizard of Oz Demo (Empty Town)" v26)

1. The guide greets the player and offers two buttons: **"Find an Activity"** and **"Catch Up
   on a Conversation"** (the second is Task 1.7).
2. "Find an Activity" lists live activities as `"<areaName> · <playerNames>"`, e.g.
   "Connect Four 2 · Alex & Sam", "Tic Tac Toe 1 · Priya & Jordan", "Basement Dining Table 1
   · Taylor & Morgan". The sidebar shows "3 ongoing activities"
   (`TownActivitySnapshot.activities.length`).
3. Picking one sends `RecommendationRequest.interactableID`, and the reply names the players,
   e.g. "Alex and Sam are playing Connect Four. This is a good choice if you want a quick
   strategy game...".
4. The player can also type a free-text question (`RecommendationRequest.interests`).
5. In an empty town, the guide says: "There are no ongoing activities yet. Please check back
   when more players join the town." (`status: 'town_quiet'`).

**Team decision:** player `userName`s appear in both the UI list and the LLM prompt, because
everyone in the town can already see them. Player IDs and session tokens are never included.
`interests` is player-written text that will go into the prompt, so Task 3.3 should treat it
as untrusted (keep it to 300 characters and clearly separate it from the instructions).

### Schema (`shared/types/CoveyTownSocket.d.ts`)

| Type | Definition |
| --- | --- |
| `ActivityKind` | `'conversation' \| 'video' \| 'game'` |
| `GameKind` | `'TicTacToe' \| 'ConnectFour'` |
| `ActivityLocation` | `{ zone; center: XY }` |
| `ActivitySummary` | `{ interactableID; kind; areaName; description?; occupantCount; playerNames; gameKind?; gameStatus?; hasOpenSeat?; location }` |
| `TownActivitySnapshot` | `{ townID; generatedAt (ISO string); totalPlayers; activities }`. Contains active areas only, sorted by `occupantCount` descending |
| `RecommendationRequest` | `{ interactableID?; interests? (max 300 characters) }`. If neither is set, the guide picks the best overall activity |
| `RecommendationStatus` | `'ok' \| 'follow_up' \| 'town_quiet' \| 'no_longer_active' \| 'turn_limit' \| 'llm_unavailable'` |
| `RecommendationResponse` | `{ status; text (one chat bubble); activity? }` |

Planned routes (Task 3.3; not added yet):

```
GET  /towns/{townID}/npcs/{npcID}/activities      -> ActivitySummary[]
POST /towns/{townID}/npcs/{npcID}/recommendation  body RecommendationRequest
                                                  -> RecommendationResponse
```

### Status to Story 2 conditions of satisfaction

| `RecommendationStatus` | Story 2 condition of satisfaction | Design |
| --- | --- | --- |
| `ok` | The guide recommends a live activity that has players in it, naming them | "Alex and Sam are playing Connect Four. This is a good choice if…" |
| `ok` (no pick, no clear interest) | **Most-popular fallback:** recommend `activities[0]` | Same bubble, for the most popular activity |
| `follow_up` | **Follow-up question** when nothing live matches what the player asked for | Guide bubble asking a question; the player can type a reply |
| `town_quiet` | **Town quiet:** no active areas | "There are no ongoing activities yet. Please check back when more players join the town." |
| `no_longer_active` | The picked activity ended between listing and picking (the snapshot is out of date) | Bubble saying it has ended, and the list is refreshed |
| `turn_limit` | **8-turn cap** per conversation with the guide (Task 4.3) | Final bubble; the player can start over |
| `llm_unavailable` | **LLM timeout (> 5 s)** or error: fail gracefully | Apology bubble (the design has no copy for this yet) |

## Task 1.7: Conversation-area catch-up endpoints, types and socket events

User Story 3: a player who arrives late asks the guide to summarise a conversation area's
text chat. This task only adds types and docs; no routes or server logic.

### Trace

All of the earlier findings were confirmed:

- **Area chat already works.** `frontend/src/classes/TextConversation.ts` tags each message
  with `interactableID` and keeps only matching messages. `Town.ts` handles the
  `chatMessage` socket event: it broadcasts the message to the **whole town**, then pushes it
  into a single town-wide `_chatMessages` array capped at **200** (`shift()` drops the
  oldest). `GET /towns/{townID}/chatMessages?interactableID=` (requires `X-Session-Token`)
  returns `Town.getChatMessages(interactableID)`, which filters that array.
- **`ChatMessage.author` is set by the client** (`TextConversation` uses its own
  `userName`), and the server stores it unchanged, so it can be spoofed. The same goes for
  `dateCreated` and `sid`. The server needs to stamp the author **and the time** itself
  (Task 2.10 (#25)); otherwise attribution and the summary window can't be trusted.
- **The 200 cap applies to the whole town**, so in a busy town a quiet area's history gets
  pushed out by other areas. Task 2.8 (#23) needs a separate buffer per area.
- **Nothing records when a topic was set.** `Town.addConversationArea` only assigns
  `area.topic`. `topicSetAt` (and each player's entry time into the area) need to be tracked
  on the server.
- **`ConversationArea.remove()` clears the topic when the last occupant leaves.** This is
  where a session ends. Today the area's old messages stay in `_chatMessages` and get mixed
  into the next session under the same `interactableID`, which is why
  `conversationAreaChatCleared` is added.
- **`InteractableArea.handleCommand` is synchronous.** `Town`'s `interactableCommand`
  handler calls it and immediately emits `commandResponse`. An LLM summary is async, so it
  should be a REST route, not an `interactableCommand`.
- **FYI (frontend bug):** `TextConversation.close()` calls
  `removeAllListeners('chatMessage')` on the shared `TownController`. When `ChatProvider`
  closes one conversation, every other conversation's listeners are removed as well.
  `offMessageAdded`-style cleanup that removes only its own listener would fix it.
- **Additional findings:** the server doesn't check that the sender of a `chatMessage` is
  actually in the `interactableID` they tagged, and `GET chatMessages` doesn't check that the
  reader is in that area. Any player can post to or read any area's chat.

### Design alignment (Figma "Wizard of Oz Demo (Empty Town)" v26)

| Design | Backend |
| --- | --- |
| "Catch Up on a Conversation" list: `"<topic> · <playerNames>"`, e.g. "Software Engineering Project · Taylor & Morgan" | `ActiveConversationAreaInfo.topic`, `.playerNames` |
| One paragraph naming who said what: "Catch-up — Software Engineering Project: Taylor and Morgan discussed their project. They agreed to keep the demo simple…" | `CatchUpResponse.topic` + `.summary` |
| Structured highlights below the summary, labeled Point, Decision or Question with author names | `CatchUpResponse.bullets`: up to 5 `CatchUpBullet`s with `raisedBy`, also used to test attribution (Story 3) |
| "There are no current conversations yet." | an empty `ActiveConversationAreaInfo[]` |

**Team decision:** the response includes **both** the `summary` paragraph (for the UI)
**and** up to 5 structured bullets with `raisedBy`. Every name in `summary` must appear in
some bullet's `raisedBy`, and `raisedBy` may contain only server-stamped authors from the
window. Task 3.x should reject or retry any LLM output that breaks this rule.

### Schema (`shared/types/CoveyTownSocket.d.ts`)

| Type | Definition |
| --- | --- |
| `ActiveConversationAreaInfo` | `{ interactableID; areaName; topic; occupantCount; playerNames; topicSetAt (epoch ms); messageCount }` |
| `CatchUpRequest` | `{ interactableID }` |
| `CatchUpBullet` | `{ kind: 'point' \| 'decision' \| 'question'; text (max 300 characters); raisedBy: string[] }` |
| `CatchUpStatus` | `'ok' \| 'nothing_missed' \| 'no_active_area' \| 'rate_limited' \| 'llm_unavailable'` |
| `CatchUpResponse` | `{ status; interactableID; topic?; summary?; bullets (max 5); windowStart?; windowEnd?; retryAfterSec? }` |
| `ServerToClientEvents.conversationAreaChatCleared` | `(interactableID: InteractableID) => void` |

`topicSetAt` is deliberately **not** added to the `ConversationArea` model, because clients
POST that type to create conversation areas. A client-supplied `topicSetAt` couldn't be
trusted, and adding the field would change the request schema.

### Planned routes (not added yet)

```
GET  /towns/{townID}/npcs/{npcID}/conversationAreas -> ActiveConversationAreaInfo[]
POST /towns/{townID}/npcs/{npcID}/catchUp  body CatchUpRequest -> CatchUpResponse
```

Both routes require:
- a valid `X-Session-Token` (the player must be in the town);
- the player to be **within 3 tiles of the NPC**;
- the area to be **served by the NPC** (`areasServedBy`, from the Task 2.7 (#22) config
  below). That helper currently returns every zone, so catch-up covers the whole town until
  the team narrows it; see "The two open decisions".

### Status to Story 3 conditions of satisfaction

| `CatchUpStatus` | Story 3 condition of satisfaction | Design copy |
| --- | --- | --- |
| `ok` | A late player gets a summary of the area's text chat that says who said what | "Catch-up — &lt;topic&gt;: Taylor and Morgan discussed…" |
| `nothing_missed` | No messages in the window, so there is nothing to summarise | No copy yet (e.g. "Nothing has been said yet in &lt;topic&gt;.") |
| `no_active_area` | Only active conversation areas (topic set and occupants > 0) can be summarised | "There are no current conversations yet. Please check back when players join the town." (when the list is empty) |
| `rate_limited` | At most 1 catch-up every 30 s per player | No copy yet ("Please wait &lt;retryAfterSec&gt; s") |
| `llm_unavailable` | The LLM failed or took longer than 5 s: fail gracefully | No copy yet (apology bubble) |

### Summary window

The window starts at the area's `topicSetAt` and ends at the **earlier of the player's entry
time into the area or now**. This covers what the player missed before arriving. If the
player never entered the area, it covers everything up to now. Only server-stamped messages
tagged with that area's `interactableID` are included. `windowStart`/`windowEnd` are returned
so the UI and tests can check the range.

### Rate limit

Each player can make **1 catch-up request every 30 s**. A request inside that window gets
`status: 'rate_limited'` with `retryAfterSec` set, and the LLM isn't called.

### Why REST and not sockets

- `handleCommand` is synchronous and can't wait for an LLM call.
- A request/response pair gives a clear per-request status, timeout handling and a
  rate-limit reply, and tsoa validates the body and generates the frontend client
  automatically.
- The summary is meant for one player. Socket chat in this codebase is broadcast to the
  whole town.
- Sockets are still used for the push-only event `conversationAreaChatCleared`.

### Open questions

1. **Scope:** does catch-up cover every conversation area in the town, or only those in the
   guide's room? The plan has a single NPC, so restricting it to the guide's room would hide
   most of the town.
2. ~~**"Tic Tac Toe 2" map bug**~~ Resolved: renamed to "Basement Dining Table 2" and kept
   as a conversation area, so it appears in the catch-up list. See Task 1.5.

## Task 2.5: Storing the NPC config

### Where the config lives

- `townService/src/town/NpcConfig.ts` holds `defaultNpcConfig` (the single server-side source
  of the default guide) and `resolveNpcConfig(input?, base?)`, a pure function that merges a
  request over a base config and returns a new object.
- A field that is **absent or explicitly `undefined`** keeps the base value. tsoa does not
  strip `undefined` properties, so a plain spread would let `{ name: undefined }` erase a name.
- `Town` resolves its config in the constructor (`resolveNpcConfig(npcConfig)`, so the
  defaults apply) and keeps it in `_npcConfig`. This is the only write: nothing changes
  `_npcConfig` after the town is constructed. The `npcConfig` getter returns a **copy**, so a
  caller cannot reach in and change a town's stored config.
- Because the config hangs off the `Town`, `deleteTown` removes it with the town. There is no
  separate cleanup step; `TownsController.test.ts` has a regression test for this.

### Routes

| Route | Auth | Body | Merged over |
| --- | --- | --- | --- |
| `POST /towns` | none (creator is the owner) | `TownCreateParams.npcConfig?` | the defaults |

That is the only route that touches the guide. The owner sets it when the town is created and
cannot change it afterwards, so there is no `PATCH /towns/{townID}/npc` and no password check
of its own. `TownsStore.createTown` passes `npcConfig` straight to the `Town` constructor.

### Still server-side only

Nothing here sends the NPC config to clients. `Town.npcConfig` exists so that later work can
read it; putting the public `NpcModel` into the join response and broadcasting `npcUpdated`
belongs to the NPC runtime issues (#26/#27).

### Status codes: `InvalidParametersError` now returns 400

This replaces the "returns 500, not 400" gotcha recorded under Task 1.4.

`TownsController` documents `@Response<InvalidParametersError>(400, ...)`, but
`InvalidParametersError` is a plain `Error` subclass, so the error middleware used to fall
through to its generic `Error` case and return **500**.

The middleware now lives in `townService/src/lib/errorHandler.ts` (`Server.ts` just does
`app.use(errorHandler)`) and maps, in order:

| Thrown value | Status | Body |
| --- | --- | --- |
| tsoa `ValidateError` | 422 | `{ message: 'Validation Failed', details }` |
| `InvalidParametersError` | 400 | `{ message }` from the error |
| any other `Error` | 500 | `{ message: 'Internal Server Error' }`, logged server-side |
| anything else | — | passed to `next` |

Order matters: all three are `Error` subclasses, so the most specific case has to come first.
The middleware was moved out of `Server.ts` because importing that module starts a listening
server, which makes it untestable; `errorHandler.test.ts` covers each row above.

## Task 2.7: Area-to-zone configuration loader

User Story 3: the guide needs to say *where* an activity is, and which areas it may talk
about at all. The tilemap has no room concept, so that knowledge lives in a config file
instead of in code or in the map.

### Where it lives

| File | Purpose |
| --- | --- |
| `townService/src/town/npc/areaConfig.ts` | the data: zones, NPCs, exclusions |
| `townService/src/town/npc/NpcAreaConfig.ts` | types, validation, and the lookups |
| `townService/src/town/npc/NpcAreaConfig.test.ts` | tests, including a check against the real tilemap |

Server-side only. The tilemap is never edited to add zones.

### Format

```jsonc
{
  "notes": "...ignored by the loader, read by whoever edits the file...",
  "mapFile": "frontend/public/assets/tilemaps/indoors.json",
  "zones":  [{ "name": "Foyer", "areas": ["Foyer Table 1", "..."] }],
  "npcs":   [{ "id": "town-guide", "spawnZone": "Basement", "servesZones": ["Foyer", "Basement"] }],
  "excludedAreas": []
}
```

`mapFile` says which tilemap the file describes, and is matched against the path a town was
built from by suffix, so `../frontend/public/assets/tilemaps/indoors.json` matches. The real
`indoors.json` has 14 interactable areas: the seven Foyer tables in **Foyer**, and
`Basement Dining Table 1`, `Basement Dining Table 2`, `Basement TV`, `Connect Four 1`,
`Connect Four 2`, `Fish tank` and `Tic Tac Toe 1` in **Basement**.

The guide spawns in the **Basement**, because that is where players spawn: the map's
`Spawn Point` sits at (3111, 855), among `Connect Four 1`/`2`, `Fish tank`, `Basement TV`,
`Tic Tac Toe 1` and `Basement Dining Table 1`. The Foyer tables are about 2000px west of it,
at y≈1104.

### Loading and validation

`Town.initializeFromMap(map, mapFilePath?)` resolves the config right after it builds the
areas, so a config that disagrees with the map stops **town creation** with a clear message
instead of failing later inside a guide conversation. `TownsStore.createTown` passes the map
path it just read.

`loadAreaConfig` throws when the config describes this map but is wrong:

| Condition | Example message |
| --- | --- |
| not a JSON object, or a missing/empty `mapFile`, `zones` or `npcs` | `expected a JSON object` |
| a zone names an area the tilemap does not have | `zone "Foyer" lists area "Nowhere", which the tilemap does not contain` |
| one area in two zones | `area "Area A" is in two zones: "North" and "South"` |
| two zones with the same name | `zone "North" is defined twice` |
| an NPC spawning in or serving an unknown zone | `npc "town-guide" serves unknown zone "Atlantis"` |
| two NPCs sharing an id | `npc id "guide" is used twice` |

It *warns* rather than throwing when a map area is in no zone (the guide simply never
mentions it) and when `excludedAreas` names an area the map does not have (most likely a
typo). Neither should stop a town from starting.

**Fallback.** A town built from any other map — the synthetic maps in `Town.test.ts`, or
`testData/indoors.json`, whose areas differ from the real map's — gets one zone named `Town`
holding every area, served by `town-guide`. This is why tests can create towns from any map
without a config. `NpcAreaConfig.isFallback` says which case a town is in.

### Lookups

| Method | Returns |
| --- | --- |
| `zoneForArea(areaID)` | the zone name for `ActivityLocation.zone`, or `undefined` if no zone holds it |
| `areasServedBy(npcID)` | every area of every zone that NPC serves, minus `excludedAreas` |
| `spawnZoneFor(npcID)` | the zone the NPC spawns in and patrols |

`areasServedBy` is the gate for the catch-up list; `zoneForArea` fills in
`ActivityLocation.zone`. Both NPC lookups throw on an unknown NPC id, which would be a bug
rather than bad data.

### The two open decisions

Both are data, so flipping them is a one-line edit to `areaConfig.ts` with no code change
and no new deploy of logic:

1. **Does catch-up cover the whole town, or only the guide's room?** Today
   `"servesZones": ["Foyer", "Basement"]` means the whole town. For the guide's room only,
   change it to `["Basement"]` — the guide's room is the Basement, where it spawns — and
   `areasServedBy` then returns just the basement areas.
2. **"Tic Tac Toe 2"** (resolved). It was a conversation area with a game's name, so it was
   briefly in `excludedAreas`. It is now renamed "Basement Dining Table 2" in the tilemap,
   zoned in the Basement, and no longer excluded; `excludedAreas` is empty.

## Task 2.8: Per-area chat buffer (#23)

User Story 3 needs the text of one conversation area over a known time window. The town-wide
`Town._chatMessages` cannot give that: it caps the **whole town** at 200 messages, so a busy
area pushes a quiet area's history out, and its `author` and `dateCreated` come from the
client. `ConversationChatBuffer` (`townService/src/town/ConversationChatBuffer.ts`) holds one
session per conversation area instead. One instance per `Town`, reachable as
`town.conversationChatBuffer`.

`Town._chatMessages` and `GET /towns/{townID}/chatMessages` are unchanged, so today's chat
keeps working.

### A session

Starts when a conversation area's topic is set **and somebody is inside it**, ends when the
last occupant leaves. It holds:

| Field | Meaning |
| --- | --- |
| `topicSetAt` | epoch ms, for `ActiveConversationAreaInfo.topicSetAt` |
| `messages` | server-stamped messages, capped at `MAX_MESSAGES_PER_AREA` (500), oldest dropped first |
| `entryTimes` | entry time of each player currently inside |

A topic set on an **empty** area starts no session. `Town._updatePlayerLocation` only admits a
player to an area that already has occupants, so such an area can never be entered, and a
session there could never be cleared by an exit.

### What is wired, and what #25 must call

| Event in `Town` | Buffer call |
| --- | --- |
| `addConversationArea` succeeds with occupants | `startSession`, then `recordEntry` for each occupant |
| a player enters an area (`_updatePlayerLocation`) | `recordEntry` |
| a player leaves an area (`_updatePlayerLocation`, `_removePlayerFromInteractable`) | `recordExit` |
| the last occupant leaves | `clear`, then emit `conversationAreaChatCleared(areaID)` once |

**Message capture is wired by Task 2.10 (#25).** The `chatMessage` socket handler first
rebuilds every incoming message on the server (`Town._stampChatMessage`): `author` becomes the
sender's session `userName`, `dateCreated` becomes the town clock, and only `body`, `sid` and
`interactableID` are kept from the client. A message for a conversation area is accepted only
if the sender is physically in it (an occupant **and** `player.location.interactableID`
matches). The handler then delivers the stamped copy to the area's occupants and calls
`town.captureStampedMessage(areaID, stampedMessage)` with a `StampedChatMessage` —
`{ author, playerID, body, timestamp }`. The raw client payload is never passed in: its author
and time can be faked. Stamping uses the same injectable clock as the buffer, so message
timestamps and entry times are comparable.

**`captureStampedMessage` never throws; it returns `false` instead.** #25 calls it from the
`chatMessage` socket handler, and socket.io does not catch exceptions thrown inside a handler:
an unhandled throw there becomes an `uncaughtException` and takes the whole town service down.
A message can legitimately arrive for an area with no session — a conversation area whose
topic was never set, a viewing or game area, or an area that emptied and was cleared between
the client sending and the server receiving — so `Town` checks `hasSession` and drops the
message, rather than letting the buffer's own `captureMessage` throw. #25 does not need its
own guard or try/catch, and should not call the buffer directly.

### The buffer is read-only from outside `Town`

`Town.conversationChatBuffer` is typed as `ConversationChatBufferView`, which exposes only
`hasSession`, `getWindow`, `topicSetAt` and `messageCount`. `startSession`, `clear`,
`recordEntry`, `recordExit` and `captureMessage` are on the class but not on the view, so they
cannot be reached from outside: the session lifecycle is driven only by the `Town` hooks in the
table above, and messages only by `captureStampedMessage`. `getWindow` also returns shallow
copies of its messages, so a caller cannot edit an area's stored history through the window it
gets back.

`Town`'s clock is injectable (an optional last constructor argument, defaulting to `Date.now`)
so that these lifecycle tests are deterministic.

### The window

`getWindow(areaID, playerID, now)` returns `{ start, end, messages }`, or `undefined` if the
area has no session:

- `start` is `topicSetAt`;
- `end` is the earlier of the player's entry time and `now`, never before `start`;
- `messages` are those stamped within `[start, end]`, **both ends inclusive**: a message
  stamped at exactly the entry time counts as missed, since it cannot be known whether the
  player saw it.

These feed `CatchUpResponse.windowStart` / `windowEnd`.

A player who is in the area gets what was said before they walked in. A player outside it gets
everything so far. A player who was already there when the topic was set gets an empty window,
which is the "you have not missed anything" case.

**Re-entry keeps the latest entry.** A player who leaves and comes back has their entry time
replaced, so the window runs from `topicSetAt` to the *most recent* entry. That re-summarises
what they already read before leaving. The alternative — keeping the first entry — would stop
them from ever catching up on what they missed while away, which is the case Story 3 is about.
The buffer does not track what a player has read.

## Task 3.9: Conversation area catch-up list route (#47)

User Story 3: the guide shows the player a list of active conversations to catch up on, and
the player picks one. This task adds the route for that list. The summary itself
(`POST .../catchUp`) is not part of it; see Task 3.10 (#48).

| File | Purpose |
| --- | --- |
| `townService/src/town/npc/ConversationAreaList.ts` | `listActiveConversationAreas`: builds the list from a town |
| `townService/src/town/npc/CatchUpController.ts` | the REST route |
## Task 3.5: Activity snapshot, interest parsing and activity filtering (#43)

User Story 2: the guide recommends live activities that fit what the player asked for. This
task adds the two pieces that decide *which* activities fit. It adds no route and makes no LLM
call: Task 3.6 (#44) decides what to recommend from these results, and adds the route.

| File | Purpose |
| --- | --- |
| `townService/src/town/npc/ActivitySnapshot.ts` | `buildActivitySnapshot`: the town's live activities |
| `townService/src/town/npc/InterestMatcher.ts` | `parseInterests` and `filterActivities` |

### The snapshot

`buildActivitySnapshot(town, now?)` returns a `TownActivitySnapshot`. It takes any object with
`townID`, `players`, `interactables` and `npcAreaConfig`, so a `Town` can be passed as is.

An area is included only if all of these hold:

- it is active, by the "Inclusion rules" table under Task 1.5;
- the guide serves it: it is in `areasServedBy('town-guide')`, which also drops the config's
  `excludedAreas` (currently none);
- the config places it in a zone, which becomes `location.zone`.

Activities are sorted by `occupantCount`, highest first, so `activities[0]` is the most popular.
Ties are ordered by area name, so the order does not depend on the order of the tilemap.

For a game, `playerNames` are the people playing and `occupantCount` also counts spectators.
`hasOpenSeat` is true while the game has fewer than 2 players.

The snapshot is built on demand and is not cached. It reads state the server already holds, so
it is cheap, and a cached copy could list an activity that has already ended.

### Keywords

`parseInterests(text)` turns `RecommendationRequest.interests` into keywords:

1. Only the first 300 characters are read.
2. The text is lowercased and split on anything that is not a letter or a digit. Apostrophes
   are removed first, so "I'm" becomes "im".
3. Single characters are dropped.
4. A trailing "s" is removed from words of 4 or more letters that do not end in "ss", so
   "games" becomes "game".
5. Filler words are dropped ("the", "want", "something", "fun", "activity", ...).
6. Repeated keywords are dropped.

"I'm in the mood for a quick strategy game" gives `['quick', 'strategy', 'game']`. A request
made only of filler words ("I want to do something fun") gives no keywords.

### Matching

`filterActivities(activities, keywords)` returns `{ activity, matchedKeywords }` for every
activity that matches at least one keyword. A keyword matches when it equals a whole word of:

| Source | Example |
| --- | --- |
| the area name | "basement" matches "Basement TV" |
| the topic, for a conversation | "music" matches the topic "Music and concerts" |
| the game's name | "connect" matches a Connect Four game |
| a word for the activity's kind | "watch" matches any video, "chat" any conversation, "play" any game |

The words for each kind are a fixed list in `InterestMatcher.ts` (`kindWords`).

Results are ordered by the number of keywords matched, then by `occupantCount`, then by area
name. With no keywords, or when nothing matches, the result is empty: choosing a fallback is
Task 3.6.

### Decisions

- **Matching is done in code, not by the LLM.** It is deterministic, costs nothing and can be
  unit tested. The LLM is only needed to word the reply.
- **Whole words only.** "cook" does not match "Cooking tips". This rules out false matches such
  as "art" inside "party", and misses some near matches. Word forms that matter ("chatting",
  "watching") are listed in `kindWords`.
- **Player names are never matched.** "Alex" is not an interest.
- **A video's URL is never matched.** It says nothing about what the video is, so a video can
  only match by its area name or by a word for its kind.
- **Keywords are safe to reuse.** They contain only letters and digits, so text typed by a
  player cannot carry punctuation or markup into a later prompt through them. The raw
  `interests` text is still untrusted and must go through `sanitizeUntrustedText` if it is
  ever put in a prompt.

## Task 3.6: Fallback decision engine and the recommendation route (#44)

User Story 2's fallback hierarchy: what the guide recommends when something matches, when
nothing does, and when the town is empty. This task also adds the route the chat window calls.

| File | Purpose |
| --- | --- |
| `townService/src/town/npc/RecommendationEngine.ts` | `decideRecommendation`: what to recommend, with no LLM call |
| `townService/src/llm/RecommendationService.ts` | `recommendActivity`: snapshot, decision, and the LLM's wording |
| `townService/src/town/npc/NpcController.ts` | the REST route |

### The route

```
GET /towns/{townID}/npcs/{npcID}/conversationAreas -> ActiveConversationAreaInfo[]
```

It requires the `X-Session-Token` of a player in that town. An unknown town, an invalid token
or an NPC id the town does not have returns 400. The only NPC id today is `town-guide`.

Each entry is one conversation:

| Field | From |
| --- | --- |
| `interactableID`, `areaName` | the area's ID (the tilemap object's name) |
| `topic` | the area's topic |
| `occupantCount`, `playerNames` | the area's occupants and their `userName`s |
| `topicSetAt` | `town.conversationChatBuffer.topicSetAt(areaID)` |
| `messageCount` | `town.conversationChatBuffer.messageCount(areaID)` |

The list is sorted by `occupantCount`, highest first, then by area name. It is empty when no
conversation is active, which is Story 3's "No Active Area" case.

### Which areas are listed

A conversation area is listed only if all of these hold:

- it has a topic and at least one occupant;
- it has a live chat session (Task 2.8), which starts when the topic is set with someone
  inside and ends when the last occupant leaves;
- it is in `areasServedBy(npcID)`, which also drops the config's `excludedAreas`
  (currently none).

The player who asks does not have to be in the conversation: the point is to catch up before
joining.

`messageCount` counts every message of the session, not only the ones the asking player missed.
A count of 0 means nothing has been said since the topic was set, which is Story 3's "Nothing
Missed" case. What one player missed is `getWindow(areaID, playerID)`, used by the summary.

### Decisions

- **The whole town, not only the guide's room.** Story 3 says the guide lists the conversations
  "in that room". The list follows `areasServedBy`, and `town-guide` serves every zone today,
  so it covers the whole town. The guide's room is the Basement, which has a single usable
  conversation area, so a list limited to it could only ever show one table. Changing
  `servesZones` to `['Basement']` would limit the list to the room, but it would limit Story
  2's recommendations too, because both read the same setting. Limiting only catch-up needs a
  filter of its own here, by `spawnZoneFor(npcID)`.
- **No check that the player is within 3 tiles of the NPC.** Task 1.7 planned one. The NPC does
  not stop for a nearby player yet (#45), so a check against a walking NPC would reject requests
  at random, and most towns have no spawned NPC yet (#41). The chat window can only be opened
  near the NPC, so the client enforces the range for now.
- **Its own controller.** `CatchUpController` holds the catch-up routes, so `POST .../catchUp`
  can be added to it.
POST /towns/{townID}/npcs/{npcID}/recommendation   body RecommendationRequest
                                                   -> RecommendationResponse
```

It requires the `X-Session-Token` of a player in that town. An unknown town, an invalid token
or an NPC id the town does not have returns 400. `interests` longer than 300 characters returns
422. The only NPC id today is `town-guide`.

The route does not require the NPC to have been spawned in the town (#41), and it does not
check that the player is within 3 tiles of it. The chat window can only be opened near the NPC,
so the range rule is enforced by the client for now.

### Decision order

`decideRecommendation(snapshot, request)` checks these in order. The snapshot is built when the
request arrives, so only activities that are live at that moment can be recommended.

| # | Situation | `status` | `activity` |
| --- | --- | --- | --- |
| 1 | No live activities | `town_quiet` | none |
| 2 | `interactableID` is set and that activity is live | `ok` | the picked activity |
| 3 | `interactableID` is set and that activity has ended | `no_longer_active` | none |
| 4 | A live activity matches `interests` (Task 3.5) | `ok` | the best match |
| 5 | `interests` has keywords, nothing matches, `isFollowUp` is not set | `follow_up` | the most popular activity, as the alternative being suggested |
| 6 | Nothing matches and `isFollowUp` is set | `ok` | the most popular activity |
| 7 | No keywords in `interests`: none given, or only filler words ("anything fun?") | `ok` | the most popular activity |

Rows 5, 6 and 1 are the three fallbacks of Story 2: a follow-up question that suggests an
alternative, then the most popular activity, then "the town is quiet".

**Most popular** is the activity with the most occupants. Among activities with the same
number of occupants, a game in progress wins; after that, the snapshot's order (area name).

### The follow-up question

The server keeps no state between requests. When the client gets `follow_up`, it sends the
player's reply as `interests` with `isFollowUp: true`:

| The player's reply | Result |
| --- | --- |
| matches a live activity ("no, I'd rather chat") | `ok` with that activity (row 4) |
| anything else ("yes", "no", "whatever") | `ok` with the most popular activity (row 6) |

So the guide asks at most one follow-up question. A client that never sets `isFollowUp` can
be asked the question again, which costs it nothing but its own time.

### Wording the reply

| `status` | Text |
| --- | --- |
| `town_quiet`, `no_longer_active` | fixed text written by the server; the LLM is not called |
| `ok`, `follow_up` | written by the LLM in the town's NPC persona |
| `llm_unavailable` | "I lost my train of thought! Ask me again in a moment." |

For `ok` and `follow_up`:

- The system prompt is `buildSystemPrompt(town.npcConfig, snapshot)` with **only the chosen
  activity** in the snapshot, so the LLM cannot recommend a different one. A line of
  instructions for this reply is added after it (recommend it, or ask whether it would do).
- The player's `interests` are sent as the player's message, after `sanitizeUntrustedText`.
  They are never put in the system prompt.
- The reply is checked before it is returned. Story 2 requires a recommendation to give the
  activity's name and where it is, so an `ok` reply that leaves out the area name or the zone
  is replaced by a sentence the server writes ("There is a game of Connect Four at Connect
  Four 1 in the Basement, with Alex and Sam."). A `follow_up` reply with no question mark is
  replaced by the server's own question. An area name that contains its zone ("Foyer Table 1")
  counts as giving both.

### Timeout

The whole reply must finish within 5 seconds. `streamClaudeReply`'s own timeout restarts on
every chunk, which suits a stream shown as it arrives but would let a slow trickle run far past
5 seconds here, so the service sets one deadline for the whole call. If the LLM fails, replies
with nothing, or misses the deadline, the response is `llm_unavailable` with the fallback
message.

### Not in this task

- `turn_limit` (the 8-turn cap) was added by Task 4.3 (#62).
- `GET .../activities`, the list for an activity picker, is not added. Nothing in Story 2
  needs it, and the chat window has no picker.
- The chat window still sent "Find an Activity" through `/llm/stream`. Task 4.10 (#69)
  switched it to this route.
## Task 3.7: Proximity session lifecycle (#45)

User Stories 2 and 3: the NPC stops to talk while a player is next to it, and goes back to its
route when they walk away. The conversation itself still lives on the client; the server only
tracks **who is chatting**, because that is what decides whether the NPC moves.

### Events

| Event | Direction | Meaning |
| --- | --- | --- |
| `npcChatStarted(npcID)` | client → server | The player opened their chat window. Advisory: the server checks range itself |
| `npcChatEnded(npcID)` | client → server | The player closed their chat window |
| `npcChatClosed(npcID)` | server → **that one socket** | The server ended this player's chat. The client closes its window and answers with `npcChatEnded`, which the server ignores when that player is not chatting |

`npcChatClosed` is the only NPC event sent to a single socket rather than broadcast; `npcUpdated`
stays a town-wide broadcast, because the NPC stopping is visible to everyone.

### The range rule

`Town` keeps `_npcChatters`, a `Set` of player IDs, and judges range from its **own** copy of the
player and NPC locations — never from anything the client sends:

- `NPC_CHAT_RADIUS_PX` is `3 * 32 = 96`, matching `NPC_CHAT_RADIUS_PX` in the frontend's
  `TownController`.
- Both sides measure the same two points. The client compares `getCenter()` of the player and NPC
  sprites, and both sprites are created with Phaser's default `(0.5, 0.5)` origin, so each
  sprite's center *is* the `x`/`y` the client sends in `playerMovement` and the server stores for
  the NPC. There is **no** sprite-center vs. top-left offset to correct for.
- `NPC_CHAT_RADIUS_TOLERANCE_PX` (half a tile) is added on the server only. The two checks can
  still disagree by a few pixels at the boundary: the client tweens the NPC sprite toward each
  broadcast position over 100ms, so it compares against a position slightly behind the server's,
  and a player's `playerMovement` is in flight while they keep walking. Without the slack, a
  player standing on the line could see the prompt, open the chat, and be rejected.

A rejected `npcChatStarted` — no NPC, wrong `npcID`, or out of range — ends any chat that player
already had and is answered with `npcChatClosed` on their socket. Rejecting while still holding
them in `_npcChatters` would stop the NPC with no way to release it. Otherwise a rejection changes
nothing: no pause, no state change, no broadcast.

The client answers `npcChatClosed` with `npcChatEnded` rather than staying silent, because a
rejection of an earlier `npcChatStarted` can arrive after the player has closed and reopened the
window. Closing silently there would leave the server holding them in `_npcChatters` with the NPC
stopped for the whole town. `_endNpcChat` is a no-op for a player who is not chatting, so the
redundant case costs nothing.

### The pause/resume rule

| When | What the town does |
| --- | --- |
| first chatter accepted | remember whether the patrol timer was running, `stopNpcPatrol()`, then `updateNpcMovement({...location, moving: false}, 'facing-player')` so `npcUpdated` is broadcast |
| another chatter joins | nothing: the NPC is already stopped |
| one of several leaves | nothing: still stopped, no broadcast |
| last chatter leaves | state back to `'patrolling'`, and `startNpcPatrol()` **only if** the timer was running before the pause |

A chat ends on any of four paths, and they are independent — `_endNpcChat` is a no-op for a player
who is not chatting, so two of them firing for the same walk-away is harmless:

1. `playerMovement` puts the player out of range (also emits `npcChatClosed`);
2. `npcChatEnded` from the client;
3. the socket disconnects (no emit: the socket is gone);
4. `disconnectAllPlayers` clears the whole set.

**The route resumes where it stopped.** `stopNpcPatrol` only clears the timer, and
`initializeNpcPatrol` keeps an existing `NpcPatrol` with its progress, so no position is lost.
Time spent stopped is not credited to the route either: `startNpcPatrol` re-reads
`performance.now()` into a fresh `lastUpdateMs`, so the first tick after resuming is worth one
interval, not the whole conversation.

`disconnectAllPlayers` clears `_npcChatters` **before** disconnecting the sockets. Otherwise the
last chatter's `disconnect` handler would call `_endNpcChat`, see an empty set, and start the
patrol timer again on a town that is closing.

### Left for other tasks

- `npcChatEnded` ends the sender's chat whatever `npcID` it names. A town has one NPC, and
  refusing a mismatched ID would leave the NPC stopped with no way for that player to release it.

## Task 3.3: Normal town guide spawning

After the map loads, TownsStore creates exactly one `town-guide`. Town combines its
resolved owner configuration (including defaults) with the runtime snapshot. Demo towns
use this same path; NPC_PATROL_DEMO is no longer needed. The indoors map starts at the
existing first patrol checkpoint and starts the server timer. Other maps use their
Spawn Point and remain stationary because the indoors route is map-specific.
Joining and refreshing consume the current snapshot; neither initializes a guide nor
resets patrol progress. Duplicate initialization still throws. Chat pauses and resumes
an existing patrol, and town deletion clears its timer. Timers do not keep Node alive.

## Task 3.4: Facing the active chatter

The server faces the first accepted active chatter using current center coordinates.
The dominant axis determines the direction; diagonal ties prefer horizontal, and
identical coordinates preserve rotation. Turning changes neither character's x/y.
The NPC stays moving:false and facing-player. Additional chatters do not take over.
On movement, the server first removes out-of-range chatters, then updates facing.
Closing, walking away, or disconnecting hands off to the earliest remaining joiner
(Set insertion order). Only the last departure resumes the existing patrol progress.
Unchanged facing/state produces no additional npcUpdated broadcast. No server event
rotates a player; each client controls only its own opening turn.

## Tasks 3.9 and 3.10: Conversation list and catch-up summaries

The conversation-list route lists eligible active conversations served by the guide.
The catch-up route summarizes the selected conversation's retained messages within
the requesting player's missed-message window.

Both routes use the existing town session authentication and configured NPC IDs:

```text
GET  /towns/{townID}/npcs/{npcID}/conversationAreas
POST /towns/{townID}/npcs/{npcID}/catchUp   { "interactableID": "Foyer Table 1" }
Header: X-Session-Token
```

Invalid town/token/NPC returns 400; malformed bodies or missing headers return 422
through generated tsoa validation. The list includes only conversation areas with a
topic, occupants, and a live buffer session, served by the requested guide. It sorts
by occupant count descending, then name. Configured exclusions still apply. The
guide currently serves the whole town; the list is not restricted to its spawn zone.
`messageCount` is retained history, at most 500 messages, not the full session or a
particular player's missed count.

Range: PR #52 explicitly omitted an additional REST range check. Tasks 3.7/3.4 now
enforce proximity when opening/maintaining NPC chat and handle walk-away closure.
The catch-up routes preserve that interaction behavior and existing recommendation
route authentication; they do not introduce the extra range check from Task 1.7's
older proposal. Authenticated direct REST callers may request from outside NPC range.

`CatchUpService` selects the eligible area and calls `ConversationChatBuffer.getWindow`.
Start is topicSetAt, end is min(latest current entry, now), clamped to start by the
buffer. Outside-area requests end at now. Both boundaries are inclusive. Re-entry
replaces the entry time, and can re-summarize messages already seen. Only retained
recorded text is available; neither audio nor a complete session is implied.

After the LLM finishes, the service rechecks eligibility, topic and the buffer's
server-only sessionVersion. A replaced/ended session returns no_active_area without
the old summary. Versions distinguish even sessions restarted at the same millisecond
with the same topic; getWindow's selection and boundary behavior are unchanged.

The controller shares one service instance across requests. Its weak town keys and
per-player timestamps scope cooldown to a town/player, across NPCs. Every authenticated
attempt reserves 30 seconds synchronously, including inactive, empty, and failed attempts.
Expired entries are pruned on requests. This is in-memory state for the repository's
single-process architecture; it resets on restart and is not a distributed limiter.

| Status | Behavior |
| --- | --- |
| `ok` | one summary paragraph and at most five distinct attributed bullets |
| `nothing_missed` | empty selected window, no LLM call |
| `no_active_area` | selected area is not eligible, no LLM call |
| `rate_limited` | rounded-up `retryAfterSec`, no LLM call |
| `llm_unavailable` | model/API/validation failure or total 20-second deadline |

All non-ok replies have empty bullets. Topic/window metadata is added by the server
when a window exists. All catch-up statuses include retryAfterSec, rounded up from
the remaining cooldown at response time after subtracting request processing time.
Empty/inactive/failure results still consume the same cooldown; they now tell the
client how long to wait. A value of 0 means the cooldown has expired. Rate-limited
attempts report the existing reservation's remaining time without restarting it.
Claude returns only summary/bullets. `CatchUpPrompt.ts` uses the configured fixed
personality text from PromptBuilder, followed by the six recap rules. Rule 1 now allows
the selected personality's brief introductions, light jokes, and questions to the player
inside summary, replacing the original neutral-voice restriction. Rule 2 still grounds
all claims about the conversation and all bullets in the transcript; personality remarks
must not invent participant actions or facts, answer unresolved questions, or add opinions,
advice, or judgments about the discussion. Remarks must be distinguishable from what
participants actually said and count toward the summary's three-sentence maximum.
Introductions, jokes, and questions are optional; they must not pad a short recap.
Conversational remarks follow the same name-attribution rules as the recap, and the
requesting player is addressed as "you" rather than given an inferred name. Each bullet
attributes only authors whose messages support it. Greetings examples illustrate valid
JSON rather than mandatory wording; a single greeting must not imply a reply. All recap
claims concern the supplied recorded window, without implying a complete session.
Recommendation instructions are not imported. Topic and `{author, body}` messages are JSON in a separate user turn.
Player IDs, tokens, internal area/window metadata and API keys are not serialized.

The prompt requests a single summary paragraph of at most three sentences.
One or two sentences are valid, and padding is forbidden.
Sentence count is a model instruction, not a runtime sentence-count check; the existing
response validation and output-buffer limit remain in place.

The validator rejects malformed JSON, extra/missing fields, empty/multiline summaries,
invalid/duplicate/empty bullets, excessive count, invalid kinds, text over 300 characters,
and missing/unknown/duplicate raisedBy names. Names in raisedBy must exactly match
server-stamped authors in the selected window. Literal names of those authors in prose
must also occur in raisedBy. Matching uses Unicode word boundaries and literal escaping.
Prose name matching is case-sensitive to reduce false matches between author names
and ordinary words (for example, Will and will); raisedBy still requires exact stamped names.
Unicode line/paragraph separators are rejected alongside ordinary newlines.
The prompt identifies speakers from author fields, never from claims inside message
bodies. Named participants must use their exact author names and appear in raisedBy.
When bullets is empty, the summary must omit participant names. A nameless greeting
recap is appropriate only when the recorded messages actually contain greetings;
other transcripts must be described according to their content without assuming greetings.
Recorded greetings still require a non-empty nameless summary with empty bullets;
Rule 6's instruction to omit greetings applies to bullets, not to the summary paragraph.
Rule 6 explicitly delegates greetings-only transcripts to Rule 4. Harmless wordplay is
allowed in summary, while factual claims and all bullets remain grounded; the correction
prompt retains all six rules and never asks for unsupported attribution to preserve a name.
Only an actually empty selected message window returns nothing_missed without an LLM call.
If a reply names a recorded author without corresponding bullet attribution, the service
allows one corrective generation from the same selected transcript. The correction prompt
explains the attribution rule and greetings-only JSON format; invalid model text is not
inserted into system instructions. Both attempts share the original 20-second deadline
and one cooldown reservation. The correction is fully validated and the session rechecked.
Other validation failures and API errors are not retried; invalid corrections still return
llm_unavailable. This can add one provider request, but never a third attempt.
Free prose still has a semantic limitation: structural checks cannot reliably recognize
every invented person name or establish that each statement is grounded. Mocked tests
do not prove Claude will always obey the semantic or prompt-injection rules. Real-model
evaluation of grounding, unfamiliar names, disagreements and corrections remains needed.

The collector races the entire stream against a 20-second timer and aborts the provider;
the deadline does not restart on chunks and can return even if an injected stream ignores
abort. It also limits collected output to 16,000 characters. The existing Claude client
and its `ANTHROPIC_API_KEY` environment variable are reused without changing recommendations.

The timer is supplemented by monotonic elapsed-time checks so delayed timer callbacks
cannot accept a reply already past the deadline. Injected test deadlines can be shorter,
but cannot extend the production maximum. CatchUpLimits.ts owns the 30-second cooldown,
five-bullet/300-character limits, allowed kinds, time conversion and response-buffer cap.
Prompt limits interpolate these constants and the existing MAX_MESSAGES_PER_AREA; the
`CATCH_UP_TIMEOUT_MS` there supplies the 20-second duration. Shared declaration
comments retain the team's literal limits for tsoa schema generation.

Regenerate locally with `npm run prestart` in townService, then `npm run client` in frontend.
Generated routes, OpenAPI and client directories are ignored by the repository.

## Task 4.8: memory audit

Sprint 4, User Stories 1–3: "verify that memory is released properly when towns and sessions
close." Every structure below was read in the code, not assumed.

### What actually keeps a town alive

A `Town` is reachable from exactly one place, `TownsStore._towns`. Every other holder —
`TownsController`, `NpcController`, `CatchUpController`, `LLMRouter` — looks a town up per
request through `getTownByID` and keeps no reference, so once `deleteTown` filters a town out of
`_towns` the whole object graph under it is collectable. That makes most of the table below
"collected with the town" rather than "explicitly cleared", which is fine.

The one long-lived structure that is keyed *by* a town is `CatchUpService._requests`, and it is a
`WeakMap`, so it holds no strong reference either: its entry disappears when the town does.

There are two exceptions, and they are the only places a leak can actually hide:

1. **A live `setInterval`.** The event loop holds the callback, and the callback closes over the
   `Town`, so a town whose patrol timer is still running can never be collected, deleted or not.
   `disconnectAllPlayers` calls `stopNpcPatrol`, and `deleteTown` is the only thing that removes
   a town and always calls it.
2. **Anything holding a socket object.** A socket's listeners close over `newPlayer` and the
   `Town`, so an entry left in `_connectedSockets` or `_socketsByPlayerID` pins both for the life
   of the town, and nothing can remove it afterwards.

### Inventory

| Structure | Owner | Released on disconnect | Released on town delete | Test |
| --- | --- | --- | --- | --- |
| `_towns` | `TownsStore` | n/a | `deleteTown` filters it out | *Leaves no patrol timer and no town in the store* |
| `_players` | `Town` | `_removePlayer` filters it | collected with the town | *Empties the players list and both socket structures* |
| `_connectedSockets` | `Town` | `delete(socket)` in the `finally` | collected with the town | *Empties…* / *Drops the socket bookkeeping even when removing the player throws* |
| `_socketsByPlayerID` | `Town` | `delete(player.id)` in the `finally` | collected with the town | same two |
| `_npcChatters` | `Town` | `_endNpcChat` before `_removePlayer` | `disconnectAllPlayers` clears it first | *Releases a chatting player from the NPC…* |
| `_npcPatrolTimer` | `Town` | not touched: the NPC patrols an empty town by design | `disconnectAllPlayers` → `stopNpcPatrol` | *Leaves no patrol timer…* / *Stops a patrol that a chat had paused* |
| `_npcPatrol` | `Town` | n/a | collected with the town | — |
| `_chatMessages` | `Town` | not per-player; bounded at 200, oldest dropped | collected with the town | — |
| `_conversationChatBuffer` | `Town` | `_onInteractableExit` clears an area's session when its last occupant leaves; bounded at `MAX_MESSAGES_PER_AREA` (500) per area | collected with the town | *Empties the per-area occupants and clears that area chat session* |
| area `_occupants` | `InteractableArea` | `area.remove(player)` via `_removePlayerFromInteractable` | collected with the town | *Empties the per-area occupants…* |
| socket listeners from `addPlayer` | the socket | socket.io drops the socket and its listeners | sockets are disconnected, then dropped | covered indirectly: the two socket structures are what retain them |
| `_interactables`, `_npcAreaConfig`, `_npcConfig`, `_npc` | `Town` | n/a | collected with the town | — |
| `LLMRouter`, `PromptBuilder` | module | no state. Since #71 there is no module-level `SYSTEM_PROMPT`: `LLMRouter` builds the prompt per request from the town (`buildSystemPrompt(town.npcConfig, buildActivitySnapshot(town))`), so nothing is retained between requests | n/a | — |
| `ClaudeClient` | per call | `finally` clears the stream timeout, removes the caller's abort listener and aborts the connection | n/a | — |
| `RecommendationService` | per call | `finally` clears the deadline timeout | n/a | — |
| `RecommendationEngine`, `ActivitySnapshot`, `InterestMatcher` | module | no state; `fillerWords` is a module constant, the rest build short-lived locals | n/a | — |
| `CatchUpService._requests` | one module-level `CatchUpService` in `CatchUpController` | not per-socket: a player's entry is their 30s cooldown, and it is pruned on the next catch-up request in that town | the `WeakMap` key is the town, so the whole per-town map goes with it | *Prunes an expired catch-up cooldown entry on the next request in that town* |
| `CatchUpService` deadline timer | per call | `finally` clears the `setTimeout` | n/a | — |
| `NpcController`, `TownsController`, `CatchUpController` | module | hold only the `TownsStore` singleton, a function, and (for catch-up) the one `CatchUpService` | n/a | — |

**One module-level structure holds per-town and per-player state: `CatchUpService._requests`**,
through the single `CatchUpService` that `CatchUpController` keeps (tsoa builds a controller per
request, so the limiter has to outlive them). It is a `WeakMap` from the town to a `Map` of player
id to the time of that player's last catch-up request, and it is released on both axes:

- **per town**, by the `WeakMap` key. Nothing else holds the town after `deleteTown`, so the
  town's whole cooldown map becomes collectable with it; no explicit cleanup is needed, and none
  exists.
- **per player**, by pruning. Every `summarize` call for a town first deletes every entry in that
  town older than `CATCH_UP_COOLDOWN_MS` (30s), so a player who asks once and leaves is forgotten
  by the next request anyone makes in that town. A player's entry can therefore only outlive its
  cooldown in a town where nobody asks again, and that whole map goes when the town does.

Everything else at module level is a non-growing constant, built once when the module loads:
`personalityPrompts`, `appearanceIDs`, `kindWords`, `gameNames` (one in `RecommendationService`
and one in `InterestMatcher`), `fillerWords`, `gameKinds`, `areaConfig`,
`DEFAULT_NPC_WAYPOINTS`, `CATCH_UP_BULLET_KINDS` and `missingAuthorAttributionError`. Only one of
those is a collection at all — `fillerWords`, a `Set` built from a literal — and there is no
module-level `let` anywhere in `townService/src`. The 200-town loop test asserts the reachable
facts — no towns in the store, no timers — rather than inspecting any module map.

### Re-checked after #59, #71 and #76

Everything added since the first pass was re-read for new Maps, Sets, caches or timers:

- **#59 / catch-up** added `CatchUpService` (the row above), `CatchUpPrompt.ts` (no state) and
  `ConversationAreaList.ts` (one per-call `Set` of served areas, nothing retained).
- **#71 / live activities** removed `LLMRouter`'s module-level `SYSTEM_PROMPT` in favour of
  building the prompt per request, which removes state rather than adding any.
  `ActivitySnapshot.ts` keeps a constant `gameKinds` record and builds its `Set` per call.
- **#76 / area chat history** adds no stored state. `ConversationChatBuffer.getMessages` returns
  fresh shallow copies of the session's messages, like `getWindow`, and the only new field is an
  optional `sid` on `StampedChatMessage`, which lives inside the existing per-session array that
  `MAX_MESSAGES_PER_AREA` already caps and `_onInteractableExit` already clears. `getChatMessages`
  builds its reply per call and keeps nothing.

### Still to check

Two open PRs touch state this audit covers, so this section is worth a second look when they
merge:

- **#73 / transcript trimming** changes `CatchUpService`, `CatchUpPrompt` and `CatchUpLimits`.
- **#72 / the 8-turn cap** adds `Town._npcTurns`, an `NpcTurnLimiter` holding one turn count per
  player. It is a `Town` instance field, so it cannot outlive the town; what wants checking is
  the per-player entries inside a long-lived town. By that PR's own description the count is
  reset whenever a chat session starts or ends — which includes `_endNpcChat` on disconnect —
  and `disconnectAllPlayers` clears every count, so the expectation is that it releases on the
  same path as `_npcChatters`.

### Two leaks fixed

**1. The disconnect handler dropped its socket bookkeeping only on the happy path.**
`_removePlayer` calls the interactable exit hooks with no `try/catch`, and the two `delete` calls
came after it, so a throw anywhere in a hook or in a `_broadcastEmitter.emit` left the socket in
`_connectedSockets` and `_socketsByPlayerID` with nothing able to remove it. Both calls now sit in
a `try`, with the deletes in a `finally`. **The throw is not swallowed** — `finally` without
`catch` still re-throws, so a genuine fault stays as visible as it was. `_endNpcChat` is inside
the same `try`, keeping the ordering #53 established.

**2. `addConversationArea` started a chat session on a non-conversation area.** The lookup ends in
an unchecked `as ConversationArea`, so an `id` naming a viewing or game area passed every check:
`area.topic` is `undefined` there, so a stray `topic` property was set and
`_conversationChatBuffer.startSession` ran. `_onInteractableExit` returns early for anything that
is not a `ConversationArea`, so that session was never cleared when the area emptied — it was held,
with up to 500 messages, for the life of the town. The condition now tests
`area instanceof ConversationArea`, which rejects the request instead. Reachable from
`POST /towns/{townID}/conversationArea`, whose body is client-supplied.

### Considered and not fixed

- **`_endNpcChat` throwing skips `_removePlayer`.** Inside the new `try`, a throw from
  `_endNpcChat` still means `_players` and the area occupants keep this player. The socket
  structures — the only ones that can outlive the town — are cleaned either way, and the stale
  entries go when the town is deleted, so fixing it would mean per-stage error handling for no
  reachable gain.
- **`disconnectAllPlayers` does not clear `_players` or `_socketsByPlayerID` itself.** It relies
  on each socket's own `disconnect` handler. A socket that never fires one leaves entries behind,
  but the town has already left `_towns` by then, so the whole graph is collectable regardless.
  Clearing them would be duplicate bookkeeping.
- **Towns that are never deleted accumulate in `_towns`.** That is the intended lifetime — a town
  lives until someone deletes it — not a leak.
- **`_chatMessages` keeps up to 200 messages per town for the town's life.** Bounded and
  deliberate; per-area history is the buffer's job.

## Task 4.10: Town NPC config and live activities in chat (#69)

User Stories 1 and 2: free chat should sound like the guide the owner set up, and know what
is happening in the town. Until this task, `/llm/stream` built one system prompt when the
server started, with the default config and no activities, so every town got "Jane Doe" the
friendly helper, who said there was no live activity data.

| File | Change |
| --- | --- |
| `townService/src/llm/LLMRouter.ts` | `systemPromptFor(town)`: the prompt for each request |
| `frontend/src/components/Town/npc/useNpcRecommendation.ts` | "Find an Activity" calls the recommendation route |

### The chat route

`POST /llm/stream` already looked up the town to check the player is in it. It now builds the
prompt from that town for every request:
`buildSystemPrompt(town.npcConfig, buildActivitySnapshot(town))`. The snapshot is cheap (one
pass over the town's areas), so it is not cached: the guide sees the town as it is when the
player sends each message. The prompt keeps the limits from Task 2.2, such as at most 20
activities.

The chat history does not change when the town does. Without help, the model saw its earlier
reply recommending a game that is no longer listed and apologized for being wrong. The prompt
now says that `<town_activities>` is refreshed before each reply, that what the guide said
earlier was true when it said it and must not be retracted, and that an ended activity is only
mentioned when the player asks (then it "just wrapped up"). Against Claude Haiku, a replay of
that chat apologized in 2 of 9 replies with a single softer rule, and in 0 of 15 with these
three.

### The recommendation button

"Recommend an activity" now calls `POST .../recommendation` (Task 3.6) instead of sending a
chat message. The chat shows `recommendationPrompt(request)` as the player's message and the
response's `text` as the guide's reply, with "Finding an activity..." while it waits.

- **Chat history.** The exchange is sent back to `/llm/stream` as normal history, so the
  player can ask "where is that?" in free chat afterwards. Unlike catch-up summaries, a
  recommendation is one plain-text reply. Both messages are cut to `MAX_MESSAGE_LENGTH`, which
  the route enforces on history. An `llm_unavailable` reply or a failed request shows the
  fallback message and stays out of the history, like a failed stream.
- **Follow-up questions.** After a `follow_up` reply, the player's next typed message goes back
  to the route with `isFollowUp: true`, cut to the route's 300-character `interests` limit.
  The guide asks only one follow-up, so the message after that goes to free chat again. A
  typed catch-up command, or a new request from the picker, drops the pending follow-up.
- **Cancelling.** Closing or reopening the chat cancels a request in flight, and a late reply
  is dropped, the same way as catch-up.
- **`turn_limit`** replies are handled by Task 4.3 (#62).

## Task 4.3: 8-turn cap and 30-second summary rate limit (#62)

User Story 2's conditions of satisfaction cap a conversation with the guide at 8 turns, and the
summary acceptance criteria allow one catch-up summary per player every 30 seconds.

| File | Purpose |
| --- | --- |
| `townService/src/town/npc/NpcTurnLimiter.ts` | `NpcTurnLimiter`: each player's turns in their current conversation |
| `townService/src/town/Town.ts` | `takeNpcTurn`, `npcTurnsUsed`; resets the count with the chat session |
| `townService/src/llm/LLMRouter.ts`, `townService/src/town/npc/NpcController.ts` | Take a turn before answering |
| `frontend/src/components/Town/npc/NPCChatModal.tsx` | The "Start over" button |

### What a turn is

A turn is one player message the guide answers: a free chat message (`POST /llm/stream`) or a
recommendation request (`POST .../recommendation`), including the answer to a follow-up
question. Both routes share one count. Catch-up summaries are not turns, since they have their
own cooldown (below).

A turn the guide did not answer is given back: a stream that fails or ends empty, or an
`llm_unavailable` recommendation. Invalid requests are rejected before a turn is taken.

### Where the count lives

The count is kept on the server, in `Town`, because the client sends its own chat history and
could not be trusted to count. The issue asked for Express middleware, but the recommendation
route is a tsoa controller rather than an Express route, so both routes call
`town.takeNpcTurn(playerID)` instead.

A conversation is the chat session from Task 3.7: the count starts over whenever the player's
chat with the guide starts or ends (opening the window, closing it, walking away or
disconnecting), and `disconnectAllPlayers` clears every count. So the cap limits each
conversation, as Story 2 says, not a player's total use; a player can always start over.

`takeNpcTurn` is synchronous, so two requests sent at once can not both take the 8th turn. It
returns a function that refunds that turn. A refund only applies to the conversation the turn
was taken in, so a reply that fails after the player started over does not credit the new
conversation.

### At the cap

Turns 1 to 8 are answered. The 9th message is not sent to the LLM:

- `/llm/stream` responds with a single `turn_limit` event, `{ message: TURN_LIMIT_MESSAGE }`.
- The recommendation route returns `{ status: 'turn_limit', text: TURN_LIMIT_MESSAGE }`.

The chat window shows that message as the guide's last bubble (kept out of the chat history),
disables the quick actions, and replaces the message box with a **Start over** button. Start
over closes and reopens the chat, which sends `npcChatEnded` and `npcChatStarted` and so resets
the server's count, and clears the window. The player must still be in range for the chat to
reopen.

An 8-turn conversation has at most 15 messages of history, within `/llm/stream`'s limit of 20.

### The 30-second summary rate limit

This was already done by Task 3.10 (#48): `CatchUpService` allows one summary per player per
town every `CATCH_UP_COOLDOWN_MS` (30 seconds). The cooldown is reserved before the LLM is
called, so simultaneous requests share it, and every attempt counts, including failed ones. A
`rate_limited` response carries `retryAfterSec`, which the chat window shows. Task 4.3 adds no
code for it.

## Task 4.4: Catch-up transcript truncation (#63)

The catch-up summary sends a conversation area's chat log to the LLM. That log was unbounded:
up to `MAX_MESSAGES_PER_AREA` (500) messages, and chat messages have no length limit at all. One
player could paste enough text to make the summary slow, expensive, or larger than the context
window. The other LLM calls were already bounded: free chat accepts at most 20 messages of 2,000
characters (and the 8-turn cap of Task 4.3 keeps it to 15), and a recommendation sends at most
300 characters of interests.

| File | Purpose |
| --- | --- |
| `townService/src/llm/CatchUpLimits.ts` | `MAX_TRANSCRIPT_MESSAGE_LENGTH` (500), `MAX_TRANSCRIPT_LENGTH` (20,000), `CATCH_UP_TIMEOUT_MS` (20 seconds) |
| `townService/src/llm/CatchUpPrompt.ts` | `excerptCatchUpWindow`, `cutText`; the transcript and prompt rule |

### The rules

`excerptCatchUpWindow(topic, window)` runs just before the transcript is serialized:

1. Each message body is cut to 500 characters, ending in "…", so one long paste can not crowd
   out the rest of the conversation. The topic is cut the same way.
2. Starting from the newest message, messages are kept while the whole serialized transcript
   (topic, omitted count and escapes included) fits in 20,000 characters, about 5,000 tokens.
   The oldest are dropped first, the same way the buffer drops its oldest messages.
3. When messages were dropped, the transcript carries `omittedEarlierMessages`, and the system
   prompt tells the guide not to describe how the conversation began, and not to guess how a
   cut message continues.

Only what is sent to the LLM is cut. Players still see every message in full, and the buffer
stores them unchanged.

Author names are never cut, because the reply's `raisedBy` names are checked against them. The
set of valid authors is built from the excerpt, not the whole window, so the guide can not
credit someone whose messages it never saw. Usernames have no length limit, so one could be too
long for even the newest message to fit; the reply is then `llm_unavailable`, with no LLM call.

### The timeout

Catch-up has its own 20-second deadline, `CATCH_UP_TIMEOUT_MS`, because short conversations were
missing the 5 seconds it used to share with the other LLM calls. Free chat only fails after 5
seconds of silence, but a summary has to arrive whole, and be checked, before any of it is shown.
The deadline covers the corrective attempt too. It stays below the 30-second cooldown, which
starts with the request, so a player can not have two summaries running at once.

### Not in this task

Chat messages still have no length limit when they arrive, so the buffer can hold up to 500
messages of any size in memory. Capping them on arrival would also change what players see, so
it is left to the memory audit (#67).
