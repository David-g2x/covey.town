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
- Moving to another area remounts the panel (it is keyed by area ID), so the new area's chat
  starts empty and never shows the old area's messages.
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
the town-wide log, so `GET chatMessages` returns nothing for a conversation area. Per-area
history and clearing belong to Task 2.8 (#23). Server-stamped authors belong to Task 2.10 (#25).
A refresh mid-session therefore shows an empty area chat until those tasks provide history.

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
| "● Online · Friendly helper" | `personalityLabels[npc.personality]` |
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

### The two pickers (placeholders until the backend routes exist)

| Picker | Today | Later |
| --- | --- | --- |
| Find an Activity | Sends `recommendationPrompt(request)` through `/llm/stream` as a normal message, e.g. "Can you recommend an activity for me? I'm interested in: …" | `TODO(Task 3.5)`: call `POST /towns/{townID}/npcs/{npcID}/recommendation` |
| Catch Up on a Conversation | Adds a local exchange: "Catch me up on "&lt;topic&gt;"" and `CATCH_UP_PENDING_MESSAGE` ("I can't summarize conversations just yet…"). The LLM is **not** called | `TODO(Task 3.10)`: call `POST /towns/{townID}/npcs/{npcID}/catchUp` |

Catch-up does not go through `/llm/stream`, on purpose. That route has no chat history, so the
LLM could only make a summary up.

The catch-up dropdown is built from `useActiveConversationAreas()`, which gives areas with a
topic, and their occupants' `userName`s. With no active areas, it shows the design's "There
are no current conversations yet." copy. When the backend route lands, this list should come
from `GET .../conversationAreas` instead, so it follows `areasServedBy`.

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
   `town_quiet`, `turn_limit`, `rate_limited`, …) are not handled yet. Several of them have no
   design copy, so the copy needs deciding before the UI can show them.
3. **Area chat history after a refresh.** The area chat panel loads history from
   `GET chatMessages`, which returns nothing for conversation areas today. It should switch to
   the per-area buffer (Task 2.8) once that is readable from a route.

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

`TownGameScene._tryOpenNpcChat` emits one `playerMovement` with the sprite's current
`getBounds().centerX/centerY` just before opening the chat. `update()` only emits when the
rotation or the moving flag changes, never on position alone, so a player who walks to the NPC
in a straight line and presses **E** while still moving would otherwise leave the server holding
the position from where that walk began — and the server's range check would reject them. It goes
out on the same socket as `npcChatStarted`, so it arrives first. `update()`'s emit rule is
unchanged.
