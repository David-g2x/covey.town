/**
 * The video-call domain model the UI is written against.
 *
 * Covey.Town's video UI grew up around one vendor's SDK, so every component imported its types
 * straight from that SDK's package while the objects they actually received at runtime came from
 * `Agora/agoraAdapter`. That was a dependency on a package for nothing but names, and worse, it was
 * a *lie the typechecker believed*: a vendor's published interfaces are far wider than the adapter
 * implements, so a component could call a method that does not exist here and compile cleanly,
 * failing only when a user hit that path.
 *
 * These interfaces describe what the adapter really provides and nothing else. The `Adapted*`
 * classes declare `implements` against them, so the contract is checked in both directions: a
 * component cannot reach for a member the adapter lacks, and the adapter cannot drop one the UI
 * needs. Adding a member here is a deliberate act that fails to compile until the adapter has it.
 *
 * Names are kept as the components already spell them (`Room`, `LocalVideoTrack`,
 * `RemoteTrackPublication`) because they are ordinary WebRTC-domain words rather than any one
 * vendor's branding, so the model reads the same whoever carries the media underneath.
 */

/** Which stream a track carries. */
export type TrackKind = 'audio' | 'video';

/**
 * How much the UI wants a track protected when bandwidth runs short.
 *
 * The adapter records it and acts on none of it: Agora configures stream
 * fallback on the client rather than per track. `MainParticipantInfo` still sets
 * 'high' on the track it enlarges, which is harmless and worth reading back when debugging which
 * track the UI considers primary.
 */
export type TrackPriority = 'low' | 'standard' | 'high';

/** Carried through publish options; nothing reads it. */
export type VideoLogLevel = 'debug' | 'info' | 'warn' | 'error' | 'off';

/**
 * The bandwidth-profile knobs `ConnectionOptionsDialog` still exposes, replacing
 * `BandwidthProfileMode` and `['trackSwitchOffMode']`.
 *
 * Inert, and were already inert before this change: the only code that ever assembled them into
 * connect options was `useConnectionOptions`, which had no callers and is now deleted. The dialog
 * is kept, and typed, because taking it out is a visible change to the pre-join settings screen
 * and has nothing to do with which provider carries the media. The values match the dialog's own
 * menu items.
 */
export type BandwidthProfileMode = 'grid' | 'collaboration' | 'presentation';
export type TrackSwitchOffMode = 'predicted' | 'detected' | 'disabled';

/**
 * An error from the video provider, as distinct from a plain `Error`.
 *
 * The UI only ever narrows on the presence of `code`, so that is the whole difference that
 * matters; `MediaErrorSnackbar` and `ErrorDialog` read `message` off the base.
 *
 * Deliberately not `extends Error`: `VideoFrontend/types.ts` augments the global `Error` with
 * `code: undefined` so that `VideoError | Error` is discriminable, and `number` is not assignable
 * to `undefined`. The SDK type this replaces had the same clash, visible only to anyone who
 * switched `skipLibCheck` off.
 */
export interface VideoError {
  name: string;
  message: string;
  code: number;
  explanation?: string;
}

/** Options accepted when asking for a camera or microphone track. */
export interface CreateLocalTrackOptions {
  deviceId?: ConstrainDOMString;
  name?: string;
  audio?: boolean | MediaTrackConstraints;
  video?: boolean | MediaTrackConstraints;
  width?: ConstrainULong;
  height?: ConstrainULong;
  frameRate?: ConstrainULong;
}

/**
 * The event plumbing shared by every video object.
 *
 * Every method returns `this` because the components chain them -- `useRoomState` does
 * `room.on('disconnected', f).on('reconnected', f)`, which is a `TypeError` at runtime rather than
 * a type error if `on` returns void. Event names and payloads are untyped here for the same reason
 * they are untyped in the adapter: there are roughly twenty of them across five objects, and
 * enumerating them buys less than it costs while the adapter is the only emitter.
 */
export interface VideoEventEmitter {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: string, listener: (...args: any[]) => void): this;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  off(event: string, listener: (...args: any[]) => void): this;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  once(event: string, listener: (...args: any[]) => void): this;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  emit(event: string, ...args: any[]): boolean;
  setMaxListeners(count: number): this;
  removeAllListeners(): this;
}

/**
 * One media track.
 *
 * `attach`/`detach` are the load-bearing pair: the component hands over an element and the track
 * points it at the media, which is what preserves the app's own layout, object-fit and mirroring
 * instead of letting the SDK build DOM of its own.
 */
export interface Track extends VideoEventEmitter {
  kind: TrackKind;
  name: string;
  /** The same string as `name`. Both spellings are read across the components. */
  trackName: string;
  isEnabled: boolean;
  isSwitchedOff: boolean;
  mediaStreamTrack: MediaStreamTrack;
  priority: TrackPriority | string | null;
  setPriority(priority: TrackPriority | string | null): this;
  attach(element?: HTMLMediaElement): HTMLMediaElement;
  detach(): HTMLMediaElement[];
  detach(element: HTMLMediaElement): HTMLMediaElement;
  stop(): this;
  restart(constraints?: MediaTrackConstraints): Promise<void>;
  enable(): Promise<void>;
  disable(): Promise<void>;
}

/**
 * A track carrying audio. `setSinkId` lives on the element, not here.
 *
 * `kind` is not narrowed to 'audio' here, nor to 'video' below, because one adapter class backs
 * both and a class cannot declare two literal types for one property. Nothing is lost: every
 * component that cares filters on `kind` and then casts, rather than relying on the union
 * discriminating itself.
 */
export type AudioTrack = Track;

/** A track carrying video. Dimensions come off the underlying `MediaStreamTrack`. */
export interface VideoTrack extends Track {
  dimensions: { width: number | null; height: number | null };
}

// Aliases rather than empty extending interfaces: local and remote tracks are the same object
// here, and the adapter does not know which side a track came from once it is wrapped. The four
// names are kept because the components already read as documentation with them.
export type LocalAudioTrack = AudioTrack;
export type LocalVideoTrack = VideoTrack;
export type RemoteAudioTrack = AudioTrack;
export type RemoteVideoTrack = VideoTrack;

/** Either kind of locally captured track, as `createLocalTracks` returns and `connect` accepts. */
export type LocalTrack = LocalAudioTrack | LocalVideoTrack;

/**
 * "This participant has a track of this kind", whether or not it is currently subscribed.
 *
 * `track` is null while unsubscribed, which is why the components go through publications rather
 * than holding tracks directly.
 */
export interface TrackPublication extends VideoEventEmitter {
  kind: TrackKind;
  trackName: string;
  trackSid: string;
  track: Track | null;
  isTrackEnabled: boolean;
  isSubscribed: boolean;
  priority: TrackPriority | string | null;
  setPriority(priority: TrackPriority | string | null): this;
}

export type LocalTrackPublication = TrackPublication;
export type RemoteTrackPublication = TrackPublication;

/**
 * Somebody in the call. `identity` is the Covey.Town playerID, which is what lets the UI match a
 * video tile to a player without a mapping table on either side.
 */
export interface Participant extends VideoEventEmitter {
  identity: string;
  sid: string;
  tracks: Map<string, TrackPublication>;
  videoTracks: Map<string, TrackPublication>;
  audioTracks: Map<string, TrackPublication>;
  /** 0 is "unknown"; otherwise 1 (worst) to 5 (best), as `NetworkQualityLevel` renders it. */
  networkQualityLevel: number | null;
}

export type RemoteParticipant = Participant;

/** This browser's participant, the only one that can publish. */
export interface LocalParticipant extends Participant {
  publishTrack(
    track: LocalTrack | MediaStreamTrack,
    options?: PublishTrackOptions,
  ): Promise<LocalTrackPublication>;
  unpublishTrack(track: LocalTrack | MediaStreamTrack): LocalTrackPublication | undefined;
}

/** Options `useScreenShareToggle` passes when publishing the display stream. */
export interface PublishTrackOptions {
  name?: string;
  priority?: TrackPriority;
  logLevel?: VideoLogLevel;
}

/** The three strings `useRoomState` understands. */
export type RoomState = 'connected' | 'disconnected' | 'reconnecting';

/**
 * The call itself: one channel, one local participant, and everybody else.
 *
 * Events, all untyped through `VideoEventEmitter`: `participantConnected`,
 * `participantDisconnected`, `dominantSpeakerChanged`, `reconnecting`, `reconnected`,
 * `disconnected` and `videoSessionEnded`.
 *
 * The last two are deliberately separate. `disconnected` means "leave the town" -- App.tsx
 * routes it to `townController.disconnect()`. `videoSessionEnded` means only that the media
 * is over, which is what an expired video token causes: the local devices are released but the
 * player stays in the town. Anything that leaves the town must listen for `disconnected`;
 * anything that just tears down media should listen for both.
 */
export interface Room extends VideoEventEmitter {
  sid: string;
  /** The channel, which is the townID. `MobileTopMenuBar` renders it. */
  name: string;
  state: RoomState;
  isRecording: boolean;
  dominantSpeaker: Participant | null;
  participants: Map<string, RemoteParticipant>;
  localParticipant: LocalParticipant;
  disconnect(): this;
}
