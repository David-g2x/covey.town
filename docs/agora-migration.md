# Twilio to Agora migration

The Twilio contract ends 7 December, so the video layer moves to Agora.

## Status

This document covers the whole migration, which ships as two pull requests. The second
depends on the first: the browser needs `providerVideoAppId`, which the server only
starts sending in the server PR.

| Layer | Provider | Ships in |
| --- | --- | --- |
| `townService` (token minting) | Agora, with a Twilio fallback | the server PR |
| `frontend` (the call itself) | Agora, under Twilio's UI | the frontend PR |

A first attempt at the frontend replaced Twilio's whole component tree with a lean
Agora overlay. That was thrown away, because it changed far more than the provider: it
dropped Twilio's layout, its device dialogs and its pre-join screen, and it routed
media errors into the app-level blocking `ErrorDialog` instead of Twilio's
non-blocking `MediaErrorSnackbar`.

The redo is a **provider swap**. Twilio's components, layout, menus and dialogs are
untouched; only the thing producing the room and the tracks changed. Three files
inside `VideoFrontend` differ from upstream, all of them in `VideoProvider`, plus the
browser-support gate. No component, no layout, no dialog.

## What changed in townService

| File | Change |
| --- | --- |
| `src/lib/AgoraVideo.ts` | new: mints Agora RTC tokens, channel = town ID |
| `src/lib/AgoraVideo.test.ts` | new: 8 tests |
| `src/lib/IVideoClient.ts` | added optional `publicAppId?()`, so Twilio is unaffected |
| `src/town/Town.ts` | picks the client by `VIDEO_PROVIDER`; exposes `videoAppId` |
| `src/town/TownsController.ts` | sends `providerVideoAppId` in `initialize` |
| `shared/types/CoveyTownSocket.d.ts` | added optional `providerVideoAppId` |
| `scripts/agoraTokenCheck.mjs` | new: credential and ESM smoke check (local, needs secrets) |
| `scripts/agoraEsmImportCheck.mjs` | new: credential-free ESM import check, wired into CI |
| `.github/workflows/main.yml` | runs `agora:esm-check` before the server's prestart |

`TwilioVideo` is untouched and still selected by `VIDEO_PROVIDER=twilio`.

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
| `components/VideoCall/Agora/agoraAdapter.ts` | new: the Twilio-shaped facade over Agora |
| `components/VideoCall/Agora/agoraAdapter.test.ts` | new: 26 tests |
| `.../VideoProvider/useRoom/useRoom.tsx` | gets `connect` from the adapter |
| `.../VideoProvider/useLocalTracks/useLocalTracks.ts` | gets the track factories from the adapter |
| `.../VideoProvider/index.tsx` | `connect` now also takes App ID, channel and uid |
| `.../UnsupportedBrowserWarning/…tsx` | checks Agora's support matrix, not Twilio's |
| `.../AboutDialog/AboutDialog.tsx` | reports the Agora SDK version |
| `classes/TownController.ts` | carries `providerVideoAppId` |
| `components/Login/TownSelection.tsx` | passes the join parameters to `connect` |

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
`agora-rtc-sdk-ng` and returns Twilio-shaped objects. TypeScript is structural, but
Twilio's interfaces are much wider than the subset in use, so the adapter casts once
at its own boundary rather than loosening the types of every component.

The adapter implements exactly the members that were measured to be consumed; the file
header lists them.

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

### Deliberately not carried over

- **Background blur / virtual backgrounds.** `useBackgroundSettings` depends on
  `@twilio/video-processors`; Agora's equivalent is a separate extension package. This
  is already dead UI in this fork — the Backgrounds menu item in `MenuBar/Menu/Menu.tsx`
  is commented out and the hook's room-using effect is commented out too.
- **`@twilio/video-room-monitor`**, which only understands a real Twilio Room.
- **Twilio's `connectionOptions`** from `App.tsx` (bandwidth profiles, dominant-speaker
  and network-quality config). Agora configures the equivalents on the client.

Screen share does still work: `publishTrack` accepts the raw `MediaStreamTrack` that
`useScreenShareToggle` hands it and wraps it with `createCustomVideoTrack`.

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
| Server tests | `cd townService && npm test` | 839 pass, 30 suites |
| ESM import, no secrets | `cd townService && npm run agora:esm-check` | all checks pass |
| Credentials + ESM | `cd townService && npm run agora:check` | all checks pass |
| Frontend types | `cd frontend && npx tsc --noEmit` | clean |
| Frontend lint | `cd frontend && npm run lint` | clean (1 pre-existing warning) |
| Frontend tests | `cd frontend && npm test` | 533 pass, 27 suites |

### Proven against the live service

Two browsers in one town, against real Agora:

- Both joined channel `1DCD83A7` — the town ID — with string uids that were the
  Covey.Town playerIDs, from tokens this server minted.
- Twilio's untouched `ParticipantList` rendered a tile per player, keyed by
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

## Rollback

Set `VIDEO_PROVIDER=twilio` in `townService/.env` and restart. `Town` then builds
`TwilioVideo.getInstance()`, `videoAppId` is `undefined`, and the frontend — still
Twilio — is unaffected. Covered by a test in `Town.test.ts`.

## Credentials

`AGORA_APP_ID` and `AGORA_APP_CERTIFICATE` live in `townService/.env`, which is
gitignored, and in the repository's GitHub Actions secrets. The App Certificate must be
enabled in the Agora console for token auth to work. The App ID is public and ships to
every browser via `providerVideoAppId`; the certificate never leaves the server.
