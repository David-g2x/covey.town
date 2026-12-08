# Twilio to Agora migration

The Twilio contract ended 7 December, so the video layer moved to Agora. Twilio is now gone
entirely: no `twilio`, `twilio-video` or `@twilio/*` package is a dependency of either half of
this repository, and there is no fallback to it.

## Status: migrated, server and frontend

The migration shipped as two pull requests, the server first, because the browser needs
`providerVideoAppId` and only the server PR starts sending it.

The server PR was squash-merged before review on the frontend PR was finished, so one
server-side change arrives with the frontend instead: the `videoTokenRequested` /
`videoTokenRenewed` socket pair described under "The token has to be renewed" below. The
frontend cannot renew a token without it.

| Layer | Provider | State |
| --- | --- | --- |
| `townService` (token minting) | Agora only | done, verified |
| `frontend` (the call itself) | Agora only, under the vendored UI | done, verified live |

A first attempt at the frontend replaced Twilio's whole component tree with a lean
Agora overlay. That was thrown away, because it changed far more than the provider: it
dropped Twilio's layout, its device dialogs and its pre-join screen, and it routed
media errors into the app-level blocking `ErrorDialog` instead of Twilio's
non-blocking `MediaErrorSnackbar`.

The redo is a **provider swap**. The vendored components, layout, menus and dialogs keep their
behaviour; only the thing producing the room and the tracks changed. The functional changes
inside `VideoFrontend` are three files in `VideoProvider` plus the browser-support gate.

Removing Twilio afterwards touched more files than that, but not behaviour. Two kinds of edit:
every file that imported a *type* from `twilio-video` now imports it from
`components/VideoCall/videoTypes.ts` — 41 files, an import path and nothing else — and the dead
Twilio-only code came out. What was deleted was either unreachable from `pages/` (checked with
an import-graph walk, not by eye: `LoginPage`, `RecordingNotifications`,
`ParticipantConnectionIndicator`, `usePublicationIsTrackEnabled`, `useConnectionOptions`,
`TwilioLogo`, two `LocalStorage/Twilio*` classes) or already commented out upstream (the whole
virtual-background feature). Nothing that renders was removed.

## What changed in townService

| File | Change |
| --- | --- |
| `src/lib/AgoraVideo.ts` | new: mints Agora RTC tokens, channel = town ID |
| `src/lib/AgoraVideo.test.ts` | new: 8 tests |
| `src/lib/IVideoClient.ts` | added optional `publicAppId?()` |
| `src/town/Town.ts` | builds `AgoraVideo`; exposes `videoAppId` |
| `src/town/TownsController.ts` | sends `providerVideoAppId` in `initialize` |
| `shared/types/CoveyTownSocket.d.ts` | added optional `providerVideoAppId` |
| `scripts/agoraTokenCheck.mjs` | new: credential and ESM smoke check (local, needs secrets) |
| `scripts/agoraEsmImportCheck.mjs` | new: credential-free ESM import check, wired into CI |
| `.github/workflows/main.yml` | runs `agora:esm-check` before the server's prestart |

`src/lib/TwilioVideo.ts` is deleted and the `twilio` dependency is gone. `Town._videoClient` is
`AgoraVideo.getInstance()` with no branch; the declared type stays `IVideoClient` so swapping
providers again is a one-line change in one place.

### Identity: the token is minted against the playerID itself

Twilio's components match a video participant to a town player by string identity —
`ParticipantList` does `nearbyPlayers.find(p => p.id == participant.identity)`. Keeping
that working is what makes the frontend swap small.

Agora's web SDK types a UID as `UID = number | string`, and `agora-token` can build a
token against a string *user account*, so the channel identity can just be the
Covey.Town `playerID`:

```ts
agoraToken.RtcTokenBuilder.buildTokenWithUserAccount(
  appID, appCertificate, coveyTownID, clientIdentity, RtcRole.PUBLISHER, 3600, 3600,
)
```

Proven against live Agora: joining with such a token and passing the playerID as the
uid returns that exact string back, so `participant.identity === playerID` holds just
as it did under Twilio.

An earlier version hashed the playerID into a 32-bit integer UID and broadcast it as
`Player.videoUid` / `providerVideoUid`. That is all gone: it was a second identity to
keep in sync, and it carried a birthday-collision risk in a large town. If you find a
reference to `videoUid`, `providerVideoUid` or `uidForClient` anywhere, it is stale.

### The token has to be renewed, because Agora keeps checking it

This is the one place where Agora needs a mechanism Twilio did not. Twilio validated the
token when you joined and never looked at it again, so a 3600-second token placed no limit
on how long a session could run. Agora enforces it for the whole session: it fires
`token-privilege-will-expire` thirty seconds out, and if nothing calls `renewToken` it
**disconnects the client** (`rtc-sdk_en.d.ts`: "Otherwise the SDK disconnects from the
server"). Left alone, that is worse than video simply stopping — the frontend routes a room
disconnect to `townController.disconnect()`, so the player is thrown back to the login
screen an hour into a session.

So there is a socket round trip for it:

| Direction | Event | Payload |
| --- | --- | --- |
| client → server | `videoTokenRequested` | none |
| server → client | `videoTokenRenewed` | the new token |

The request carries no arguments **on purpose**. The town and the player are both fixed by
the socket it arrives on, so the handler mints with `(this._townID, newPlayer.id)` — exactly
the arguments `addPlayer` used — and emits on `socket` alone, never on the town emitter. A
client therefore cannot ask for a token bound to another player, and no other player ever
receives one that publishes under this player's identity. Both of those are covered by
tests, and both tests fail under the obvious mutations (hard-wiring the channel; swapping
`socket.emit` for `this._broadcastEmitter.emit`).

A renewal that fails is logged and dropped rather than rethrown. The player keeps the town
and the token they already hold, so the worst case is the behaviour that existed before
renewal did: video expires, the town does not.

Keeping the town takes one more thing on the client, because Agora disconnects a client
whose token has lapsed and the UI reads *any* room disconnect as "leave the town". The
`connection-state-change` handler in `agoraAdapter.ts` therefore withholds the
`disconnected` event for the single reason `TOKEN_EXPIRE`, and for that reason only —
`NETWORK_ERROR`, `SERVER_ERROR` and the rest still route through to
`townController.disconnect()` exactly as they did before the migration.

Raising `MAX_ALLOWED_SESSION_DURATION` (Agora permits up to 24 hours) would have hidden the
problem for any realistic session without fixing it. Renewal is the fix.

### Comparing two tokens proves nothing

`AccessToken2` mixes a random salt into every token it builds —
`this.salt = Math.floor(Math.random() * 99999999) + 1` — so two tokens differ even when
built from byte-identical inputs. An assertion of the form `tokenA !== tokenB` is therefore
empty: hard-wiring the channel and the user account to constants still passes it. Measured,
not assumed — under exactly that mutation the two original "issues a different token per
town/player" tests both still passed, and only the builder-argument test failed.

`AgoraVideo.test.ts` now asserts on the arguments `buildTokenWithUserAccount` received, call
by call. Under the same mutation 3 of 3 of those tests fail. `agoraTokenCheck.mjs` had the
same flawed comparison and no longer makes it; the binding is proven against the live
service instead, which is the only thing that can actually reject a mismatched token.

### Missing credentials disable video instead of breaking joins

With no `AGORA_APP_ID` / `AGORA_APP_CERTIFICATE`, `getTokenForTown` logs and returns
the string `"missing"` rather than throwing, and `publicAppId()` returns `undefined`.
Joining a town still works; only video is dead. That is what lets the e2e suite and
CI run without video credentials.

It takes both halves to hold. The server degrades, and the frontend has to *act* on
that: `TownSelection` skips the video join when the App ID is absent or the token is
the `"missing"` sentinel, rather than asserting on them. An earlier revision of this
branch asserted, which threw into `handleJoin`'s catch — so the player got "Unable to
connect to Towns Service", `setTownController` never ran, and because
`newController.connect()` had already put them in the town on the server, every attempt
left an orphaned socket behind. Nobody could join at all without Agora credentials. Four tests
in `TownSelection.test.tsx` pin it; all four fail if the assert comes back.

### The ESM import trap

`agora-token` is CommonJS and publishes no `exports` map. Under the native ESM the
server actually runs (`"type": "module"` plus `ts-node/esm`):

```ts
import { RtcRole, RtcTokenBuilder } from 'agora-token';  // SyntaxError at startup
import agoraToken from 'agora-token';                    // correct
```

Jest transpiles to CommonJS and accepts the named form, so **no unit test can catch
this** — the whole suite passed while the server could not boot.

Two scripts guard it, and the difference between them matters:

| Script | Needs credentials | Runs in CI |
| --- | --- | --- |
| `npm run agora:esm-check` | no | **yes**, before `prestart` |
| `npm run agora:check` | yes, and exits 1 without them | no — PRs have no Agora secrets |

`agora:esm-check` imports `AgoraVideo.ts` under real ESM and asserts only that the module
loads and that `RtcRole` / `RtcTokenBuilder` are reachable off the default import. It
touches no credentials, no network and no generated code, so it runs on every PR. Proven
against the real regression: with the named import restored, jest still reports 8/8 passing
while this check exits 1 with `Named export 'RtcRole' not found`.

## What changed in the frontend

| File | Change |
| --- | --- |
| `components/VideoCall/videoTypes.ts` | new: the interfaces the whole UI is typed against |
| `components/VideoCall/Agora/agoraAdapter.ts` | new: the facade over Agora, implementing them |
| `components/VideoCall/Agora/agoraAdapter.test.ts` | new: 40 tests |
| `.../VideoProvider/useRoom/useRoom.tsx` | gets `connect` from the adapter |
| `.../VideoProvider/useLocalTracks/useLocalTracks.ts` | gets the track factories from the adapter |
| `.../VideoProvider/index.tsx` | `connect` now also takes App ID, channel and uid |
| `.../UnsupportedBrowserWarning/…tsx` | checks Agora's support matrix |
| `.../AboutDialog/AboutDialog.tsx` | reports the Agora SDK version |
| `classes/TownController.ts` | carries `providerVideoAppId`; adds `renewVideoToken()` |
| `components/Login/TownSelection.tsx` | passes the join parameters and the renewer to `connect`, and skips video when it cannot work |

### Why the swap is this small

Twilio's tree is large but reaches the SDK through a narrow waist. Measured by grep
over `frontend/src`, the only runtime calls into `twilio-video` were four functions,
all in `VideoProvider`:

```
Video.connect(token, { ...options, tracks })
Video.createLocalAudioTrack(options)
Video.createLocalVideoTrack(options)
Video.createLocalTracks({ audio, video })
```

Everything else — `Room`, `MenuBar`, `ParticipantList`, `ParticipantInfo`,
`VideoTrack`, `AudioTrack`, `PreJoinScreens`, `DeviceSelectionDialog` — only consumes
the objects those return. `agoraAdapter.ts` supplies those four functions backed by
`agora-rtc-sdk-ng` and returns objects of the same shape.

That shape is written down in `components/VideoCall/videoTypes.ts`. Every component imports
its types from there and all five `Adapted*` classes declare `implements` against it, so the
contract is checked in both directions: a component cannot reach for a member the adapter
lacks, and the adapter cannot drop one the UI needs.

It did not start that way. The components originally imported from `twilio-video` while
receiving adapter objects at runtime, and the adapter bridged the gap with `as unknown as`.
That compiled, but Twilio's interfaces are far wider than the subset in use, so the
typechecker was being asked to vouch for members that did not exist. It cost a real bug:
`MobileTopMenuBar` renders `room.name`, which `AdaptedRoom` never defined, so that label was
empty on narrow viewports from the migration until the interfaces became honest and `tsc`
pointed at it. There are now no casts in the facade.

### Translation decisions worth knowing

- **`attach`/`detach` go through `el.srcObject`**, not Agora's `play()`, which builds
  its own DOM inside a container. Keeping the element under the component's control is
  what preserves `VideoTrack`'s object-fit and mirroring and `AudioTrack`'s `setSinkId`
  output-device switching. The adapter deliberately does **not** play remote audio —
  `AudioTrack` attaches it, and doing both would double every voice.
- **`enable`/`disable` map to `setMuted`, not `setEnabled`.** Twilio's `disable()`
  keeps the track published and sends silence; `setEnabled` releases the device, which
  would blink the camera light on every toggle.
- **`restart({ deviceId })` maps to `setDevice`**, so the publication survives a device
  switch instead of renegotiating. This is what keeps `AudioInputList`, `VideoInputList`
  and flip-camera working.
- **`Room.on` returns the room.** `useRoomState` chains three calls onto it; a void
  return is a `TypeError`, not a type error.
- **`createLocalTracks` uses `allSettled`.** Chrome can deny the camera and allow the
  microphone. Twilio returns what was granted and lets `MediaErrorSnackbar` explain the
  rest; failing both would put a blocking modal over the whole town.
- **Participants are seeded from `client.remoteUsers` at join time.** Agora fires
  `user-joined` only for peers who arrive *after* you and does not replay it for peers
  already in the channel, whereas Twilio resolves `connect()` with `room.participants`
  already populated. Without the seeding the second person to join a town sees nobody —
  which is exactly what happened before this was fixed.
- **Remote track names are synthesised** as `camera-<uid>` / `microphone-<uid>`. None
  may contain `screen`: six places use that substring to tell a camera apart from a
  screen share, and a remote Agora publication does not say which it is. A remote screen
  share therefore presents as a camera.
- **`connect` takes the App ID, channel and uid** alongside the token. All three come
  from the server on `initialize`, so a browser cannot be pointed at a different Agora
  project than the one that signed its token.
- **`connect` also takes a `renewToken` callback**, because Agora rechecks the token for
  the whole session. `AdaptedRoom` answers `token-privilege-will-expire` by calling it and
  passing the result to `client.renewToken`; `TownSelection` supplies
  `townController.renewVideoToken`, which asks the townsService over the socket the player
  already holds. It answers `token-privilege-did-expire` the same way, in case the warning
  was missed — but that is a cheap try, not the documented recovery. The SDK's own guidance
  for `did-expire` is to request a new token and call `join` again, which would mean
  rebuilding the publication from scratch; `renewToken` is harmless there and may land if
  the privilege has not finished lapsing, but nothing should rely on it. A renewal that
  fails is swallowed: reporting it through `onError` would put a blocking modal over a town
  that still works. See "The token has to be renewed" above for the server half.
  `useRoom` spreads the join params rather than copying `appId`/`channel`/`uid` one by
  one, because the field-by-field version let a new param typecheck everywhere and then
  silently never arrive.
- **Everything after `client.join` is wrapped so the client leaves on failure.** Without
  it, a failure in seeding or publishing rejected `connect` while leaving the client
  joined, and every other player saw a participant with no tile that never left the
  channel.

### Deliberately not carried over

- **Background blur / virtual backgrounds**, now deleted outright rather than carried over
  inert. It depended on `@twilio/video-processors` plus 11 MB of TensorFlow WASM in
  `public/virtualbackground` and 2.2 MB of background JPEGs, and Agora's equivalent is a
  separate extension package. Deleting it changed nothing on screen because the whole
  feature was already commented out upstream in this fork — the Backgrounds menu item in
  `MenuBar/Menu/Menu.tsx`, the dialog's entire body, and the hook's processor effect. The
  consequence is that `isBackgroundSelectionOpen` could never become true, so `Room`'s
  widened `rightDrawerOpen` grid never applied and the drawer never opened.
- **`@twilio/video-room-monitor`**, which only understood a real Twilio Room.
- **The old `connectionOptions`** from `App.tsx` (bandwidth profiles, dominant-speaker
  and network-quality config). Agora configures the equivalents on the client. The
  `ConnectionOptionsDialog` that sets them is kept, and its two bandwidth types now come
  from `videoTypes.ts`; it was already inert before this work, because the only code that
  assembled those settings into connect options was `useConnectionOptions`, which had no
  callers and is deleted. Removing the dialog is a visible change to the pre-join screen
  and has nothing to do with dropping Twilio.

### The Twilio packages that are gone, and what they were holding up

`npm uninstall @twilio/conversations @twilio-labs/plugin-rtc twilio @twilio/video-room-monitor`
takes 320 entries out of the lockfile. Three things this frontend actually depends on were
only present as transitive dependencies of those packages, so removing them broke the build
until each was declared:

| What | Who needs it | Fix |
| --- | --- | --- |
| `form-data` | `src/generated/client/core/request.ts` imports it | declared in `package.json` |
| `is-plain-object` | `VideoFrontend/utils/index.ts` imports it | declared in `package.json` |
| `buffer` | `@twilio/video-processors` requires it without declaring it | declared in `package.json` |
| node's global types | `process.env`, `global`, `NodeJS.Timeout`, `crypto`, `events`, `util` | `"node"` added to `types` |

`@types/node` was already in `package.json`, but `tsconfig.json` sets `"types": ["jest"]`,
which turns off automatic `@types` inclusion — so node's globals were only in the program
because a `/// <reference types="node" />` inside a removed package's typings pulled them
in. Nothing first-party asked for them. Both `tsconfig.json` and `tsconfig.jest.json` now
list `"node"` explicitly, which is what the code assumed all along. Without it `tsc` reports
about a hundred errors that look unrelated to video.

#### The last two, and the phantom they were hiding

`twilio-video` and `@twilio/video-processors` were kept for a while — the first because 45
files took their *types* from it, the second for the commented-out backgrounds UI. Both are
now gone, which took `videoTypes.ts` for the types and deleting the backgrounds feature for
the other.

Uninstalling them exposed one more phantom dependency, and it is the sharpest example of the
pattern in this file:

| What | Who needs it | Fix |
| --- | --- | --- |
| `events` | `TownController.ts` and `PlayerController.ts` do `import EventEmitter from 'events'` | declared in `package.json` |

`events` was installed only as a transitive dependency of `twilio-video`. Our own code imports
it directly, and in a browser bundle webpack resolves the bare specifier `events` to that npm
package. So removing Twilio broke `next dev` and `next build` with
`ENOENT ... node_modules/events/events.js` — while **every one of the 555 tests still passed**,
because jest runs in Node, where `events` is a builtin. Exactly the same blind spot as `buffer`,
in the opposite direction.

The same audit found the unused `import { generateKey } from 'crypto'` in `TownController.ts`.
`crypto` is not declared and not installed; that line bundles today only because TypeScript
elides an import whose every binding is unused, so the first real use of `generateKey` would
have failed the browser build. It is removed, which also clears the repository's only lint
warning.

`buffer` is worth singling out, because **no amount of `tsc`, `lint` or `jest` catches it.**
`@twilio/video-processors` does a runtime `require('buffer')` and lists only TensorFlow in
its own dependencies, so the module was reaching it purely through the hoisted copy that
`@twilio-labs/plugin-rtc` dragged in. Nothing type-checks it and no test bundles it; the
first sign is webpack failing in `next dev` with `ENOENT ... node_modules/buffer/index.js`.
CI would not have caught this either — it runs `prestart && lint && test` and never builds.
**Run `npx next build` after touching frontend dependencies.** This is not optional advice:
it is the only check in the repository that catches this class of bug, and it has now caught
two (`buffer`, then `events`). `@twilio/video-processors` has since been dropped, so `buffer`
is no longer needed for it — the declaration stays because `next build` is what proves whether
anything else reaches for it.

### Screen share: one video track at a time

Screen share works, but not the way Twilio did it, and this is the one place where the
adapter has to do more than translate.

Agora is explicit: an `AgoraRTCClient` "can publish **only one video track**. If you want
to switch the published video track, for example, from a camera video track to a
scree-sharing video track, you must unpublish the published video track"
(`rtc-sdk_en.d.ts`, typo theirs). `client.publish` rejects a second video track with
`CAN_NOT_PUBLISH_MULTIPLE_VIDEO_TRACKS`. Twilio allowed both at once, so
`useScreenShareToggle` simply publishes the screen on top of the camera — which, with the
camera on, meant clicking Share Screen put a blocking `ErrorDialog` over the town, because
`useScreenShareToggle` hands the rejection to `onError`.

So `AdaptedLocalParticipant.publishTrack` swaps them: a video track that arrives while
another video track is published unpublishes that one first, remembers it, and publishes
again when the share stops. **Nothing visible is lost**, because the Twilio UI already
renders at most one video per participant — `ParticipantTracks` filters every non-`screen`
video out as soon as a `screen` publication exists, and `MainParticipantInfo` prefers the
screen publication the same way. The camera tile was never on screen during a share.

Two smaller things fell out of the same bug:

- **Publication sids are keyed on the track name, not its kind.** Both used to be
  `${identity}-video`, so the screen publication silently *replaced* the camera in the
  `tracks` map that every component reads.
- **`unpublishTrack` matches the exact track**, falling back to kind only where that
  cannot pick the wrong video. Matching by kind alone meant that turning the camera off
  during a share stopped the share — `MenuBar` hides `ToggleScreenShareButton` while
  sharing but keeps `ToggleVideoButton`, and `useLocalVideoToggle` calls `unpublishTrack`
  with the camera track. Turning the camera off mid-share now also means it stays off
  afterwards.
- **A camera published *during* a share is parked, not published**, and goes up when the
  share stops. Ending the share instead would strand `useScreenShareToggle`, whose
  `isSharing` is local React state rather than something read back from the publications:
  `MenuBar` would keep hiding the stop button while the display capture stayed live with
  nothing published, and `MediaStreamTrack.stop()` does not fire `ended`, so nothing would
  reset it. Reachable in three clicks — share, camera off, camera on.

Still true, and unchanged by any of this: a *remote* screen share presents as a camera,
because Agora does not say which a remote publication is (see the synthesised track names
above). The sharer's own tile is correct; the viewers' is styled `object-fit: cover`
instead of `contain`.

## Verification

Run everything on **Node 18.12.0** (`nvm use 18.12.0`). Node >= 18.20.8 moved ESM loader
hooks off-thread, which breaks `ts-node/esm`; on Node 22 `jest.useFakeTimers()` also
fails with `Cannot assign to read only property 'performance'`, giving three spurious
`CatchUpService` failures unrelated to this work.

Use `npm test` in each package — the same command CI runs. The frontend does **not**
use create-react-app: `react-scripts` is not installed, and `npm test` runs plain jest
against `frontend/jest.config.cjs`. Running `npx react-scripts test` instead fetches
create-react-app on the fly and applies its default config, which ignores this project's
`transformIgnorePatterns` and makes 21 of the 27 suites die on `nanoid`'s ESM entry
point. That is an artifact of the wrong runner, not a problem with the repo;
`jest.config.cjs` already lists `nanoid` as a module to transform.

| What | Command | Last result |
| --- | --- | --- |
| Server types | `cd townService && npx tsc --noEmit` | clean |
| Server lint | `cd townService && npm run lint` | clean |
| Server tests | `cd townService && npm test` | 843 pass, 30 suites |
| ESM import, no secrets | `cd townService && npm run agora:esm-check` | all checks pass |
| Credentials + ESM | `cd townService && npm run agora:check` | all checks pass |
| Frontend types | `cd frontend && npx tsc --noEmit` | clean |
| Frontend lint | `cd frontend && npm run lint` | clean, zero warnings |
| Frontend tests | `cd frontend && npm test` | 555 pass, 27 suites |
| Frontend bundle | `cd frontend && npx next build` | compiles successfully |
| No Twilio left | `grep -ri twilio frontend/.next/static \| wc -l` | 0 |
| No Twilio packages | `grep -i twilio */package.json */package-lock.json` | no matches |

### Proven against the live service

Two browsers in one town, against real Agora:

- Both joined channel `1DCD83A7` — the town ID — with string uids that were the
  Covey.Town playerIDs, from tokens this server minted.
- The vendored `ParticipantList`, unchanged, rendered a tile per player, keyed by
  `participant.identity`. A tile only appears if its
  `nearbyPlayers.find(p => p.id == participant.identity)` match succeeded, so this is
  the end-to-end identity proof.
- Media end to end: a video track published from one tab through the adapter arrived in
  the other with `videoWidth` 320, `readyState` 4 and `currentTime` advancing, and the
  adapter's `dimensions` getter agreed at 320x240.
- Media errors rendered in the non-blocking `MediaErrorSnackbar`, not the app-level
  `ErrorDialog`.
- Earlier, a token built by `buildTokenWithUserAccount` for playerID
  `PnT3sdIAxDrL0nqrfMIXS` joined and Agora returned that string back unchanged.

Mutation checks: ten mutations were applied and each failed exactly the intended tests
— identity to a hash, `on()` made non-chainable, `setMuted` to `setEnabled`,
`allSettled` to `all`, `stop()` without `close()`, the join channel and uid miswired in
`TownSelection`, and three on the server.

### What is still unproven

- **A real camera and microphone.** Device capture is blocked at the browser-pane level
  in the environment this was verified in, so the live media test used a canvas capture
  stream through the same code path rather than a webcam. The device-acquisition path
  (`useLocalTracks`, `getDeviceInfo`, the permission handling) is therefore covered by
  unit tests only.
- **Audio actually being heard**, for the same reason.
- **More than two participants**, and the slot-assignment behaviour in `useParticipants`
  under churn.
- **Token renewal against live Agora.** The warning fires thirty seconds before a
  one-hour token expires, so exercising it for real means holding a session open for
  59.5 minutes. The socket round trip, the adapter's response to both expiry events, and
  the failure path are covered by unit tests on both sides, each verified by mutation;
  what is untested is Agora actually accepting the renewed token.
- **The camera↔screen swap against live Agora.** The one-video-track rule and the error
  code come from the SDK's own typings, and the swap is covered by eight adapter tests,
  but the sequence has not been run against a real channel with a real display stream.

## Rollback

There is none, by design. The Twilio contract ended on 7 December, so the one scenario a
fallback existed for is the scenario in which it could not work. `VIDEO_PROVIDER` is no longer
read; any stale `VIDEO_PROVIDER` value left in someone's `.env` is ignored rather than fatal,
which is what the inverted test in `Town.test.ts` pins — it sets the variable to an arbitrary
provider name and asserts a token is still minted, so restoring the ternary fails it.

What remains is graceful degradation, which is the useful half: with no Agora credentials the
server returns the `'missing'` token sentinel and reports no App ID, and `TownSelection` joins
the town without video instead of failing the join.

## What is deliberately kept, and what was stripped

Exactly one file still says "Twilio": **`VideoFrontend/LICENSE`**. The chat window, theme,
layout, device dialogs and pre-join screen are vendored from
[Twilio's React starter app](https://github.com/twilio/twilio-video-app-react) and reused
under the Apache License 2.0, and that file is its copyright notice. §4(c) requires retaining
it for as long as the licensed source ships, so deleting it to make a grep come back clean
would be a licence violation, not a cleanup.

Everything else is gone, including the code comments. No `.ts` or `.tsx` file in either half
of the repository names the old provider. Three groups were reworded rather than deleted,
because each carried a reason a reader still needs:

- **Workaround comments in the vendored components** — `AudioTrack`, `VideoTrack`,
  `ChatInput`, `ParticipantTracks`, `useIsTrackSwitchedOff`, `useLocalVideoToggle`. These cited
  `twilio-video.js` issue numbers. The browser behaviour each works around is still real
  (Chrome's `WebMediaPlayer` limit, Firefox's textarea padding), so the explanation stays and
  the citation does not. The upstream issues are recoverable from this file's git history if
  anyone needs them.
- **The behavioural notes in `agoraAdapter.ts` and `agoraAdapter.test.ts`** — the places where
  Agora differs from what the UI was written against (`setMuted` vs `setEnabled`, participant
  seeding, mid-session token expiry, one video track at a time). Those differences are the
  whole content of this migration, so the notes describe the constraint the UI imposes rather
  than naming the vendor that used to satisfy it.
- **The header of `videoTypes.ts`**, which explains why these interfaces exist at all: the
  components used to import types from a package they did not get their objects from, which
  the typechecker believed. That is a durable argument for the file, independent of which
  package it was.

A comment is not a dependency, so none of this was required — it was asked for, on the
grounds that a reader six months from now should not have to know the old vendor's name to
read this code.

## Credentials

`AGORA_APP_ID` and `AGORA_APP_CERTIFICATE` live in `townService/.env`, which is
gitignored, and in the repository's GitHub Actions secrets. The App Certificate must be
enabled in the Agora console for token auth to work. The App ID is public and ships to
every browser via `providerVideoAppId`; the certificate never leaves the server.
