# NPC Frontend Design

Frontend design notes for the AI Town Guide (NPC) feature.

## Task 2.9: Conversation-area text chats (#24)

User Story 3 needs each conversation area to have its own text chat, which the guide can later
summarize. Before this task, the only chat was the town-wide one. Messages tagged with an
`interactableID` were broadcast to the whole town, and nothing in the UI showed an area's chat.

### What the player sees

- When the player stands in a conversation area **that has a topic**, a chat panel opens at the
  bottom-left of the browser window. Its header shows the topic and "Conversation at
  &lt;area&gt;".
- Leaving the area closes the panel. The panel also closes when the session ends, which happens
  when the last occupant leaves and the topic is cleared.
- Moving to another area remounts the panel (it is keyed by area ID), so it never shows the old
  area's messages. It loads the new area's conversation so far instead (see Task 4.1 below).
- When the town-wide chat aside (250px) is open, the panel moves right to stay out of its way.

### Files

| File | Change |
| --- | --- |
| `frontend/src/components/Town/interactables/ConversationAreaChat.tsx` | **New.** A panel fixed to the bottom-left (300×360px, `zIndex` 1000). Reuses the video-call `ChatProvider`, `MessageList` and `ChatInput`, scoped with `interactableID={area.id}` |
| `frontend/src/components/Town/TownMap.tsx` | Mounts `<ConversationAreaChat townChatOpen={isChatWindowOpen} />` |
| `frontend/src/classes/TownController.ts` | New `useOurConversationArea()` hook; forwards the socket's `conversationAreaChatCleared` as a controller event |
| `frontend/src/classes/TextConversation.ts` | `onCleared` / `offCleared`; `close()` removes only its own listeners |
| `frontend/src/components/VideoCall/VideoFrontend/components/ChatProvider/index.tsx` | Resets the message list when the channel changes or is cleared, and ignores late history responses |
| `frontend/src/classes/interactable/ConversationAreaController.ts` | Stores the new topic **before** emitting `topicChange` |
| `ConversationAreaChat.test.tsx`, `TextConversation.test.ts`, `TownController.test.ts` | Tests (below) |
| `townService/scripts/chatAreaSmokeTest.mjs` | Manual end-to-end check of the routing (`npm run smoke:chat`) |

### `useOurConversationArea()`

The hook returns the conversation area our player is in, if that area has a topic, and
`undefined` otherwise. Membership comes from each area's `occupants`, which the server manages.
That is the same rule the server uses for who may send to and receive from an area's chat.

`ConversationAreaController` used to emit `occupantsChange` and `topicChange` **before** it
updated its own fields. So the hook's listeners read the event arguments rather than the
controller. This also covers both orders in which a session can start: occupants first, then
topic, or the other way round.

### Bug fixes found along the way

- **`TextConversation.close()` removed every `chatMessage` listener.** It called
  `removeAllListeners('chatMessage')` on the shared `TownController`. So closing an area's
  channel also silenced the town-wide chat. It now keeps its own listener functions and removes
  only those. This was the "FYI (frontend bug)" in the backend doc's Task 1.7 trace.
- **A player saw "(No topic)" when the session started around them.** The topic was emitted
  before it was stored, so a component that mounted in response read the old value. The
  controller now stores first, then emits. `useConversationAreaTopic` also re-reads the topic
  after it subscribes, to catch a change made between render and effect.
- **A stale history could appear when switching channels.** `ChatProvider` now clears its list
  before loading the new channel's history, and drops a history response that arrives after the
  channel was replaced.

### Server side (context)

The routing is in `Town.ts`'s `chatMessage` handler. A message for a conversation area is
accepted only from a current occupant and delivered only to occupants. It is never stored in
the town-wide log. Per-area history and clearing belong to Task 2.8 (#23). Server-stamped
authors belong to Task 2.10 (#25). Since Task 4.1, `GET chatMessages` reads a conversation
area's history from that per-area buffer, so a late joiner or a refresh mid-session shows the
conversation so far.

### Tests

`ConversationAreaChat.test.tsx` checks that the panel:

- renders nothing outside a conversation area, or in an area with no topic;
- shows the topic when we are already in an area that has one;
- appears when a session starts around us, whichever order occupants and topic arrive in, and
  shows the new topic, not "(No topic)";
- disappears when we leave, and when the session ends;
- ignores occupant changes in other areas;
- moves aside when the town-wide chat is open.

## Task 2.1: NPC chat window and "Press [E] to Chat" HUD (#16)

User Stories 2 and 3 both start with the player walking up to the guide and opening a chat.
This task builds that whole frontend path: proximity, the prompt, the chat window, and
streaming replies from the existing `POST /llm/stream` route.

### Flow

1. Each frame, `TownGameScene.update()` measures the distance between our player and the NPC
   and calls `townController.setNearNpc(...)`.
2. While the player is near and the chat is closed, a **"Press [E] to Chat"** label floats above
   the guide's name.
3. Pressing **E**, or clicking the label, calls `townController.openNpcChat()`. It returns
   `false`, and does nothing, if there is no NPC or the player is out of range.
4. `NPCChatModal` listens for `npcChatChanged` and opens.
5. The window closes from its Close button, from Escape, or when the controller closes it. The
   controller does that when the NPC goes away or the town disconnects. Closing cancels any
   reply in flight and resets the conversation.

### Proximity and chat state (`TownController.ts`)

| Addition | Meaning |
| --- | --- |
| `TILE_SIZE_PX = 32`, `NPC_CHAT_RADIUS_PX = 96` | The chat range is **3 tiles**. This matches the backend's "within 3 tiles of the NPC" rule for the catch-up routes |
| `isWithinNpcChatRange(a, b, radius?)` | A pure distance check, tested on its own |
| `isNearNpc` / `setNearNpc(isNear)` | Emits `npcProximityChange` only when the value changes, and is always `false` without an NPC |
| `npcChatOpen` / `openNpcChat()` / `closeNpcChat()` | Emit `npcChatChanged`. `openNpcChat` requires an NPC and the player in range |
| Clearing the NPC, `disconnect()` | Reset proximity and close the chat |

The state lives on the controller, not in React, so the Phaser scene and the React window
share one source of truth. Hooks in `frontend/src/hooks/useNpc.ts` (`useNpc`, `useIsNearNpc`,
`useNpcChatOpen`) subscribe to it.

### HUD prompt (`TownGameScene.ts`)

- The prompt (`NPC_PROMPT_TEXT`) sits `NPC_PROMPT_OFFSET_Y = 66`px above the NPC, over its name
  label (40px). It follows the NPC as the NPC patrols.
- It is shown only when the player is near **and** the chat is closed.
- The E key is added with `addKey(E, false)` (not captured), so typing "e" in any text box still
  works. The scene ignores E while the game is paused or a text field has focus.
- Listeners are removed when the scene shuts down.

### Chat window (`frontend/src/components/Town/npc/`)

| File | Purpose |
| --- | --- |
| `NPCChatModal.tsx` | The window: header, info banner, feed, input or picker, footer |
| `useNpcChatStream.ts` | The feed's state and the streaming logic |
| `FindActivityView.tsx` | The "Find an Activity" picker: optional interests, at most 300 characters (`RecommendationRequest.interests`) |
| `CatchUpView.tsx` | The "Catch Up on a Conversation" picker: a dropdown of active conversation areas, `"<topic> · <playerNames>"` |
| `npcDisplay.tsx` | Labels and copy for the personality and character-model IDs, and `NpcModelSprite` (a model's front frame from `/assets/npc/npc-atlas.png`, which `frontend/scripts/gen_npc_models.py` builds) |
| `NPCChatModal.test.tsx` | 17 tests, using a controllable fake `fetch` |

`TownMap.tsx` mounts `<NPCChatModal rightOffsetPx={sidebarWidthPx + NPC_CHAT_PANEL_MARGIN_PX} />`.

### Design element to implementation

| Design element | Implementation |
| --- | --- |
| Avatar, "Jane Doe **AI**" | `NpcModelSprite` for `npc.appearance`, `npc.name` |
| "● Online · Friendly Helper" | `personalityLabels[npc.personality]` |
| Info banner | "✧ &lt;name&gt; knows about this town and the people in it" |
| Greeting | `greetingFor(npc, townName)`: "Hey! Welcome to &lt;town&gt;! I'm &lt;name&gt;, your town guide…" |
| "Find an Activity" / "Catch Up on a Conversation" buttons | Quick actions under the greeting. Each one swaps the input for its picker |
| "Ask anything..." input | Sends the message and streams the reply |
| "AI can make mistakes. Check important information." | Footer |

### Layout decisions

- **Fixed to the browser window, bottom-right**, like the conversation-area chats on the
  bottom-left. So it is always fully visible, however far the page is scrolled. It is 340×480px,
  with `maxWidth` and `maxHeight` so it shrinks on small screens.
- **It clears the social sidebar.** The sidebar's width depends on its contents, so `TownMap`
  measures `#social-container` with a `ResizeObserver` (with a `resize` fallback) and passes the
  offset in.
- **It is not modal.** The player can keep walking while the window is open. The game is paused
  only while one of the window's text fields has focus, so typing doesn't move the player. A
  `pausedByUs` ref makes sure the window only undoes its own pause, including when a focused
  field disappears without firing `blur`.
- **One conversation, not tabs.** An earlier version had three tabs (Chat, Activity, Catch Up).
  They split one conversation into three places. Now the feed stays the same, and only the
  bottom area switches between the message box and a picker, with "← Back to chat".
- **The feed scrolls itself.** It sets its own `scrollTop`. An earlier version used
  `scrollIntoView`, which also scrolled the page.
- **All guide bubbles are the same gray** (`gray.100`), including the fallback reply. Player
  bubbles are blue.

### Streaming (`useNpcChatStream.ts`)

- `send(text)` trims the text, cuts it to `MAX_MESSAGE_LENGTH` (2000), adds the player bubble
  and an empty guide bubble, and calls `streamNpcReply` from `NpcChatClient.ts`. Each token is
  appended to the guide bubble as it arrives, so the reply types itself out. A blinking cursor
  shows while it streams.
- **Only one reply at a time.** `send` is ignored while streaming, and the Send button is
  disabled.
- **History.** `chatHistory()` sends the conversation so far, but leaves out local bubbles,
  failed or empty replies, and the reply still streaming. `NpcChatClient` then keeps it within
  the server's 20-message limit.
- **Failures.** If the stream errors or goes quiet for 10s, the bubble shows `FALLBACK_MESSAGE`
  ("I lost my train of thought! Ask me again in a moment.") and is marked local, so it is never
  sent back to the LLM.
- **Cancelling.** Closing the window calls `reset()`, which aborts the request through an
  `AbortController`. A `mountedRef` guard stops state updates after unmount.

### The two pickers

Both pickers started as placeholders; both now call their backend routes.

| Picker | Today |
| --- | --- |
| Find an Activity | Calls `POST /towns/{townID}/npcs/{npcID}/recommendation` through `useNpcRecommendation` (Task 4.10). The chat shows `recommendationPrompt(request)`, e.g. "Can you recommend an activity for me? I'm interested in: …", and the guide's reply. See Task 4.10 in `npc-backend-design.md` |
| Catch Up on a Conversation | Calls `POST /towns/{townID}/npcs/{npcID}/catchUp` through `useNpcCatchUp` (Task 3.10). The chat shows "Catch me up on "&lt;topic&gt;"" and the guide's structured summary. See Task 3.10 below |

Catch-up does not go through `/llm/stream`, on purpose. That route has no chat history, so the
LLM could only make a summary up.

The catch-up dropdown comes from `GET .../conversationAreas` (Task 3.9), so it follows
`areasServedBy` and the config's `excludedAreas`. Each option shows
`"<topic> · <playerNames>"`. With no active areas, it shows the design's "There are no
current conversations yet." copy.

### Tests

- `TownController.test.ts`: `npcProximityChange` firing only on change, never being near a
  missing NPC, `openNpcChat` working only in range, the chat and proximity ending when the NPC
  goes away (but not when it moves), and `isWithinNpcChatRange`.
- `NPCChatModal.test.tsx`: opening and closing (Close, Escape, controller), the header and
  greeting, pausing only while a text field has focus (and unpausing when closed mid-typing),
  the fresh state on reopen, streaming tokens into one bubble, history sent with the next
  message, the fallback bubble, the single feed and picker swapping, the activity request, and
  the catch-up list and empty state.

## Open questions

1. **Recommendation picker.** The design lists live activities to pick from
   (`RecommendationRequest.interactableID`). The current picker only takes free-text interests,
   because `GET .../activities` doesn't exist yet. Add the list when it does.
2. **Response statuses.** `RecommendationStatus` and `CatchUpStatus` (`follow_up`,
   `town_quiet`, `turn_limit`, `rate_limited`, …) had no UI here. The `CatchUpStatus` values
   are now handled (Task 3.10 below).
3. ~~**Area chat history after a refresh.**~~ Resolved in Task 4.1: `GET chatMessages` now
   reads a conversation area's history from the per-area buffer.

## Task 3.1: Town creation NPC form inputs (#39)

User Story 1: the town owner sets up the AI Town Guide while creating the town. This task adds
the guide's inputs to the "Create a New Town" card, following the Figma prototype. The server
side already existed: `POST /towns` accepts an optional `npcConfig`, and fills in any missing
field with the default guide (see [npc-backend-design.md](npc-backend-design.md)).

### What the owner sees

Under the town name and "Publicly Listed" checkbox:

- **AI Town Guide Name**, prefilled with "Jane Doe" and limited to 24 characters, the server's
  limit. It shows "This name will appear in your town and guide chat." or, when blank, "Please
  enter a name for your guide."
- **Customize AI Town Guide**, a checkbox with a "New" badge, on by default as in the design.
  Unchecking it collapses the panel below and disables the guide inputs.
- **The Character Select panel**:
  - a header with the guide's avatar and name;
  - a preview card with the chosen model and personality: the personality's label, tagline,
    description (which uses the guide's name) and trait tags, all updating as the owner chooses;
  - the character model picker (a dropdown in this task; Task 3.2 replaced it with sprite cards);
  - the **Personality Type** dropdown.
- **Create** at the bottom right.

### Files

| File | Change |
| --- | --- |
| `frontend/src/components/Login/NpcPersonaForm.tsx` | **New.** The guide's inputs and the Character Select panel. Controlled: the parent owns the state |
| `frontend/src/components/Login/TownSelection.tsx` | Holds the form's state, checks the name, and sends `npcConfig` with `createTown`. Restyles the Create card to match the design |
| `frontend/src/components/Town/npc/npcDisplay.tsx` | Adds `defaultNpcConfig`, `NPC_NAME_MAX_LENGTH`, the model and personality labels, `PERSONALITY_ORDER`, `APPEARANCE_ORDER` and `personalityProfiles` (the preview card's tagline, description and traits) |
| `shared/types/CoveyTownSocket.d.ts`, `npc-backend-design.md` | The personality labels are capitalized ("Friendly Helper") |
| `frontend/src/setupTests.ts` | Stubs `window.scrollTo`, which jsdom lacks; Chakra's `<Collapse>` calls it while animating |

### Sending the guide's settings (`TownSelection.tsx`)

- **Checkbox on:** `createTown` gets `npcConfig: { name, appearance, personality }`, with the name
  trimmed.
- **Checkbox off:** no `npcConfig` is sent, so the server sets up its default guide (Jane Doe,
  Sky Explorer · Female, Friendly Helper).
- **A blank name** (after trimming) stops Create with the error toast "Please enter a name for
  your AI Town Guide". The town name and username checks run first, as before.
- **Enum types.** The generated API client types the model and personality IDs as string enums,
  while the form uses the shared string unions. `toNpcConfigRequest` converts between them. The
  values are the same strings, so this only changes the TypeScript type.
- The form's defaults in `npcDisplay.tsx` mirror `defaultNpcConfig` in
  `townService/src/town/NpcConfig.ts`. Keep the two in step.

### Tests

- `NpcPersonaForm.test.tsx`: the defaults, every model and personality option, the name limit,
  the blank-name error, the preview card following the personality, and the disabled states
  (checkbox off, and everything while the town is being created).
- `TownSelection.test.tsx`: the chosen settings are sent, nothing is sent with the checkbox off,
  and a blank name is rejected. Because the checkbox starts on, the existing `createTown`
  assertions now include the default `npcConfig`.

## Task 3.2: NPC sprite selector and palette swapping (#40)

Each of the six character models gets its own sprites, recolored from Misa, the sprite the
players use. The owner picks a model from sprite cards on the creation form, and the guide walks
around the town as that model. Before this task, the guide was always drawn as Misa.

### The sprite atlas (palette swapping)

`frontend/scripts/gen_npc_models.py` builds `frontend/public/assets/npc/npc-atlas.png` and
`npc-atlas.json`, a Phaser "JSON hash" atlas:

- **Source:** Misa's 20 frames at 16×32 in `frontend/public/assets/atlas/tuxemon-misa/`: four
  directions, each with a standing frame and four walk frames.
- **Layout:** one row of 16×32 cells per model, in `APPEARANCE_ORDER`. Frames are trimmed to
  their pixels, like TexturePacker's output.
- **Names:** `misa-<rest>` becomes `<appearance>-<rest>`, e.g. `cozy-guide-male-front-walk.000`.
- **Recoloring:** each model swaps Misa's colors by role: hair, skin, outfit and boots. Every
  model keeps Misa's blue eyes and navy headphones. The eyes and headphone cups are different
  blues, so recoloring one never touches the other.
- **Male models** get short hair and the Figma's charcoal shirt over Misa's light grey legs:
  - Front views drop the long side locks at fixed positions (rows 22–25, outer columns).
  - Side and back views cut the hair below a set distance from the top of the head, close the
    outline, and fill any hole in the back view with shirt color.
  - The shirt is recolored only above the waist line, so the legs keep their greys.
- **Both Tech Friend models** share teal hair (`TECH_FRIEND_HAIR`).

To change the art or a color, edit the script and run it from the repository root (needs
Pillow). Pass a file path to also save an 8× preview of every frame:

    python frontend/scripts/gen_npc_models.py [preview.png]

### The sprite selector (creation form)

| Part | Implementation |
| --- | --- |
| `NpcModelSprite` (`npcDisplay.tsx`) | Draws a model's `-front` frame from the atlas as a CSS background, at `scale` times its size. It reads frame positions from `npc-atlas.json`, so the form, the chat window and the game show the same art. Every model is drawn in a box the size of the largest frame, so switching models doesn't shift the layout |
| Model cards (`NpcPersonaForm.tsx`) | Six cards in "Male Models" and "Female Models" rows. They are one Chakra radio group (`useRadioGroup` / `useRadio`), so the keyboard works and exactly one is selected. The selected card has a purple border |
| Live preview | The panel header's avatar (1.3×) and the preview card (4.5×) show the selected model |
| Unknown ID | `NpcModelSprite` falls back to Sky Explorer · Female's frame rather than throwing |

### In town (`TownGameScene.ts`)

- `preload()` loads the atlas as `NPC_ATLAS` (`'npc-atlas'`), next to the players' `'atlas'`.
- `create()` makes four walk animations for every model, `<appearance>-<direction>-walk`, at the
  players' 10 fps.
- `_onNpcUpdated` draws the guide as `<prefix>-<rotation>` and plays `<prefix>-<rotation>-walk`
  while it moves.
  - The prefix is `npc.appearance`, or the default model's ID if the atlas has no frames for it
    (`_npcSpritePrefix`).
  - The sprite is drawn at `NPC_SPRITE_SCALE = 2`, so the 16×32 frames match the 32×64 players.
- Players still use Misa.

### Chat window

The header avatar is now `NpcModelSprite` for `npc.appearance`, replacing the Misa-only
`NpcAvatar`.

### Testing each model locally (`NPC_DEMO_APPEARANCE`)

The demo town is created without a guide config, so it always got the default model.
`townService/src/Server.ts` now reads `NPC_DEMO_APPEARANCE` when creating it:

    DEMO_TOWN_ID=npc-demo NPC_PATROL_DEMO=true NODE_ENV=development \
    NPC_DEMO_APPEARANCE=cozy-guide-male npm start   # in townService/

Then join `npc-demo`. To try another model, stop the town service and start it again with a new
value.

- It only applies when `NODE_ENV=development`.
- The value is checked by `parseNpcAppearance` in `townService/src/town/NpcConfig.ts`. Its list of
  IDs is a `Record<NpcAppearanceID, true>`, so the compiler flags it if the shared type changes.
- An invalid value logs a warning, and the demo town gets the default guide.

### Tests

- `npcDisplay.test.tsx`:
  - the atlas has the standing and walk frames for every model in every direction, and every
    frame lies inside the image;
  - `NpcModelSprite` shows the right frame, and shows the default model, without throwing, for an
    unknown ID.
- `NpcPersonaForm.test.tsx`: the six cards, selecting exactly one, and the header avatar and
  preview following the selected card.
- `TownSelection.test.tsx`: picks the model through the cards.
- `NpcConfig.test.ts`: `parseNpcAppearance` accepts the six IDs (ignoring surrounding
  whitespace) and rejects anything else.

The scene's fallback (`_npcSpritePrefix`) isn't unit tested, because the scene needs a running
Phaser game. It guards against an atlas that is missing a model's frames. An unknown ID can't
reach it through the demo town, because `parseNpcAppearance` rejects it first.

## Task 3.7: Proximity session lifecycle (#45)

`TownController` now tells the server when the NPC chat opens and closes, so the NPC stops and
resumes its patrol: `openNpcChat()` emits `npcChatStarted(npc.id)` when it actually opens, and
`closeNpcChat()` emits `npcChatEnded(npc.id)` when it actually closes. A server-sent
`npcChatClosed` closes the window through the same `closeNpcChat()`, so it answers with
`npcChatEnded` like any other close: a rejection of an earlier `npcChatStarted` can arrive after
the player has reopened the window, and closing silently there would leave the server holding them
as a chatter with the NPC stopped. The server ignores `npcChatEnded` from a player who is not
chatting. `setNearNpc(false)` now also closes an open chat, so walking away
closes the window immediately rather than waiting for the server's answer; the server's own
out-of-range check is idempotent with it. The range rule and the reason for the server's extra
tolerance are in [npc-backend-design.md](npc-backend-design.md), under Task 3.7.

The fresh-location opening path is extended by Task 3.4 below.

## Task 3.3: Configured world guide

The scene and creation preview use the same six appearance IDs and npc-atlas assets.
The scene uses the server rotation for front/back/left/right walk keys; when moving is
false it stops the animation and sets that model's directional standing frame.
Unknown models retain the default appearance fallback. Existing 2x scale, labels,
proximity prompt, snapshot subscription, and scene cleanup are reused.

## Task 3.4: One-time local turn

Both E and the clickable prompt call _tryOpenNpcChat. A new eligible opening stops
physics velocity and animation, sets the player's directional standing frame, and
stores/emits a standing PlayerLocation using the sprite's current center before
npcChatStarted on the same socket. Coordinates are never assigned to the sprite.
The dominant axis wins, horizontal wins ties, and coincidence preserves rotation.
Already-open, paused, typing, and out-of-range attempts do not repeat the turn.
The next normal update honors held movement immediately; there is no movement lock
or key reset. Existing input focus pause/resume remains responsible for typing.
Moving near the NPC or while chatting sends position through the existing movement
event at most every 100ms, in addition to immediate direction/state changes. This
lets the server track facing without changing movement traffic elsewhere. Facing
therefore follows received snapshots (up to 100ms plus network latency), rather than
being continuous between snapshots. Walking out of range uses the existing closure.

## Task 3.10: Catch-up endpoint connection

Explicit typed commands such as `Catch me up on "life"` use the same catch-up flow
as the button. Topics match the server conversation list exactly, ignoring case and
surrounding whitespace/quotes. One matching topic requests its summary; missing or
duplicate matches open the picker instead of guessing. Commands without a topic,
or while the list is loading or unavailable, also open the picker. Recognition covers
`catch me up` and `catch up`, optionally prefixed by `please`; it is not general
natural-language intent detection. Other typed messages retain the streaming chat path.

The existing Catch Up picker now uses the server's conversationAreas route, refreshed
every three seconds while NPC chat is open. Topic/occupant changes no longer rely on
the browser's stale area list. Loading and list failures have explicit UI states.
TownController wraps the generated list and POST catchUp calls; useNpcCatchUp owns
request state and status messages. Successful responses enter the existing chat feed
with structured topic/summary/bullets data on NpcChatFeedMessage.catchUp. The bubble
shows the topic as a short heading, the summary paragraph, then a real unordered list
of the returned bullets. Each item labels its kind as Point, Decision or Question and
shows its raisedBy names. The list is never padded, and zero bullets omit the list.
All fields render as plain React text, including HTML-looking content, without Markdown
or HTML interpretation. Long content wraps within the existing scrolling chat panel.
The exchange remains local and is excluded from free-form LLM history; displaying it
does not call Claude again. Non-success statuses remain ordinary text bubbles.

Pending summaries disable competing submissions and display a loading message. All
five statuses and network failures are handled. Closing chat, walking away, a server
close, or unmount cancels outstanding client requests and invalidates their generation;
late results cannot appear in a fresh chat even if cancellation is ignored. Cancellation
of the browser request does not undo the backend cooldown. Existing focus-based keyboard
pause/resume, facing, patrol, close and streaming-chat behavior are retained.

The hook also subscribes to existing topicChange, occupantsChange and
conversationAreaChatCleared events. Topic changes, last departure or session clearing
cancel the selected pending summary, and cleanup removes all subscriptions. A final
server list check matches the response topic/windowStart to the selected topic/topicSetAt
before displaying ok/nothing_missed, covering session changes while the POST was in transit.
Reopening chat starts a fresh request lifetime even when close/open are batched in one
React render. The list refresh interval is named CONVERSATION_REFRESH_INTERVAL_MS; rate
limit copy uses the backend retry value rather than duplicating the cooldown policy.

Empty-window, inactive-area, service-failure and stale-session messages now include
the remaining wait before another request. The backend supplies retryAfterSec for all
statuses; the frontend also subtracts time spent confirming a session after the POST.
When no wait remains, the message says another catch-up can be requested now. A missing
retry value uses a generic request to wait instead of inventing a duration. Network
failures likewise avoid claiming an exact duration unless a response was received.
This is messaging only: the 30-second per-player policy is unchanged, including empty
and inactive attempts. No countdown timer or automatic retry is added.

## Task 4.1: Catch-up area selection and area chat history

The catch-up area picker and summary were already in place from Task 2.9. They
live in the chat window's quick actions, not in a separate tab (see "One conversation, not
tabs" under Task 2.1). This task fills in two gaps.

### Late joiners see the whole area conversation

Before, a player who walked into a conversation area saw an empty chat panel, even if others
had been talking for a while, because `GET chatMessages` returned nothing for conversation
areas. Now the panel shows the whole conversation so far.

- **Server.** `Town.getChatMessages(interactableID, requester)` returns the area's current
  session messages from `ConversationChatBuffer.getMessages`, oldest first. Area chat stays
  private: history goes only to a requester who is physically in the area (the same rule as
  sending), and anyone else gets an empty list. `TownsController` passes the requesting
  player. Buffered messages now keep the `sid` they were delivered with.
- **No race on entry.** The panel mounts only after the server's occupancy update reaches the
  client (`useOurConversationArea` reads server-managed `occupants`), so the server already
  counts the player as an occupant when the history request arrives.
- **Client.** `ChatProvider` puts the history first, then keeps any live messages that arrived
  while it loaded, dropping duplicates by `sid`. Before, the history response replaced the
  list and could lose those live messages. A history response that lands after the session
  was cleared is ignored, so an ended session's messages never come back.
- **Scope.** History covers the current session only: it starts when the topic is set and is
  deleted when the last occupant leaves, as before.

### "Tic Tac Toe 2" renamed to "Basement Dining Table 2"

The starter map's "Tic Tac Toe 2" was a conversation area with a game's name, so the NPC area config excluded it and the catch-up picker never listed it. It is now named "Basement Dining
Table 2" in `indoors.json`, kept as a conversation area, and no longer excluded. See Task 1.5
in `npc-backend-design.md`.

### Tests

- `ChatProvider.test.tsx` (new): a late joiner sees the conversation so far; live messages
  that arrived before the history are kept without duplicates; a history response after a
  clear is ignored.
- `Town.test.ts`: the history is returned oldest first with the original `sid`s, only for
  that area, only to occupants, and starts empty again after the session ends.
- `CatchUpController.test.ts`, `ActivitySnapshot.test.ts`, `NpcAreaConfig.test.ts`,
  `TownsController.test.ts`: "Basement Dining Table 2" is served, zoned in the Basement and
  listed for catch-up.
