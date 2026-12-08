/**
 * The Agora web SDK, behind the four-function waist the video UI is written against.
 *
 * The video UI reaches its SDK through a remarkably narrow waist: four functions, all of them
 * called from `VideoProvider/useRoom` and `VideoProvider/useLocalTracks`.
 *
 *   connect(token, { tracks })      -> a Room
 *   createLocalAudioTrack(options)  -> a LocalAudioTrack
 *   createLocalVideoTrack(options)  -> a LocalVideoTrack
 *   createLocalTracks({ audio, video })
 *
 * Everything else -- Room, MenuBar, ParticipantList, ParticipantInfo, VideoTrack, AudioTrack,
 * PreJoinScreens, DeviceSelectionDialog -- only ever consumes the objects those four calls return.
 * So changing the video provider did not require touching a single component: it required
 * supplying those four functions, backed by Agora, returning objects of the same shape.
 *
 * That is what this module is. The classes below implement exactly the members the components were
 * measured to use (`docs/agora-migration.md` lists the full surface and how it was derived) and
 * nothing more. That surface is written down as interfaces in `../videoTypes`, which every
 * component imports and every class here declares `implements` against, so the contract is checked
 * in both directions -- a component cannot reach for a member this file lacks, and this file
 * cannot drop one the UI needs. There are no casts at the boundary, deliberately: the previous
 * arrangement laundered these objects into a much wider third-party interface with
 * `as unknown as`, which compiled while letting a component call a method that does not exist
 * here. It cost a real bug -- a `Room.name` the components render and this file never defined.
 *
 * Identity is the load-bearing detail. A video participant is matched to a town player by string
 * identity: `ParticipantList` does `nearbyPlayers.find(p => p.id == participant.identity)`. Agora
 * types a UID as `number | string` and the server mints each token against the playerID itself, so
 * `identity` is just `String(user.uid)` and that match works untouched.
 */
import AgoraRTC, {
  IAgoraRTCClient,
  IAgoraRTCRemoteUser,
  ICameraVideoTrack,
  ILocalTrack,
  IMicrophoneAudioTrack,
  IRemoteTrack,
  UID,
} from 'agora-rtc-sdk-ng';
import {
  CreateLocalTrackOptions,
  LocalAudioTrack,
  LocalParticipant,
  LocalTrack,
  LocalTrackPublication,
  LocalVideoTrack,
  RemoteAudioTrack,
  RemoteParticipant,
  RemoteTrackPublication,
  RemoteVideoTrack,
  Room,
} from '../videoTypes';

/** The UI renders a network quality level of 0-5; Agora reports an uplink/downlink score of 1-6. */
const AGORA_QUALITY_UNKNOWN = 0;

/** Agora's connection states, mapped onto the three strings `useRoomState` understands. */
const roomStateByAgoraState: Record<string, RoomState> = {
  CONNECTED: 'connected',
  CONNECTING: 'connected',
  RECONNECTING: 'reconnecting',
  DISCONNECTING: 'disconnected',
  DISCONNECTED: 'disconnected',
};

type RoomState = 'connected' | 'disconnected' | 'reconnecting';

type TrackKind = 'audio' | 'video';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Listener = (...args: any[]) => void;

/**
 * The event plumbing every adapted object needs.
 *
 * `on` returns `this` because the emitter has to be chainable -- `useRoomState` relies on it:
 * `room.on('disconnected', f).on('reconnected', f).on('reconnecting', f)`. Returning void there
 * is a `TypeError` at runtime, not a type error, so it is worth being deliberate about.
 */
class AdaptedEmitter {
  private _listeners: Map<string, Set<Listener>> = new Map();

  public on(event: string, listener: Listener): this {
    const existing = this._listeners.get(event);
    if (existing) {
      existing.add(listener);
    } else {
      this._listeners.set(event, new Set([listener]));
    }
    return this;
  }

  public off(event: string, listener: Listener): this {
    this._listeners.get(event)?.delete(listener);
    return this;
  }

  public once(event: string, listener: Listener): this {
    const wrapped: Listener = (...args) => {
      this.off(event, wrapped);
      listener(...args);
    };
    return this.on(event, wrapped);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  public emit(event: string, ...args: any[]): boolean {
    const listeners = this._listeners.get(event);
    if (!listeners?.size) {
      return false;
    }
    // Copy first: a listener that removes itself (or another) must not disturb this iteration.
    Array.from(listeners).forEach(listener => listener(...args));
    return true;
  }

  /**
   * `useRoom` raises the listener cap to suppress a Node EventEmitter warning. There is no cap
   * here, so this only records the request, which keeps that call working.
   */
  public maxListeners = Infinity;

  public setMaxListeners(count: number): this {
    this.maxListeners = count;
    return this;
  }

  public removeAllListeners(): this {
    this._listeners.clear();
    return this;
  }
}

/**
 * One media track, local or remote.
 *
 * The important translation is `attach`/`detach`. The components hand an element to the track and
 * expect the track to point it at the media; Agora expects the opposite, a `play(element)` call
 * that builds its own DOM inside a container. Going through `srcObject` instead of `play()` keeps
 * the element under the component's control, which is what preserves the existing layout, its
 * object-fit and mirroring, and `AudioTrack`'s `setSinkId` output-device switching.
 */
export class AdaptedTrack
  extends AdaptedEmitter
  implements LocalAudioTrack, LocalVideoTrack, RemoteAudioTrack, RemoteVideoTrack
{
  public readonly kind: TrackKind;

  public readonly name: string;

  public isSwitchedOff = false;

  private _attached: Set<HTMLMediaElement> = new Set();

  private _enabled = true;

  constructor(
    private _agoraTrack: ILocalTrack | IRemoteTrack,
    kind: TrackKind,
    name: string,
    /**
     * The raw `MediaStreamTrack` this was adapted from, when it was adapted from one.
     *
     * `useScreenShareToggle` holds the output of `getDisplayMedia()` and passes that same object
     * back to `unpublishTrack` to stop sharing, so this is the only way to match its stop call to
     * the publication it created. Undefined for tracks the Agora factories produced.
     */
    private _sourceMediaStreamTrack?: MediaStreamTrack,
  ) {
    super();
    this.kind = kind;
    this.name = name;
  }

  public get sourceMediaStreamTrack(): MediaStreamTrack | undefined {
    return this._sourceMediaStreamTrack;
  }

  /** The same string as `name`. Covey.Town reads both spellings. */
  public get trackName(): string {
    return this.name;
  }

  public get isEnabled(): boolean {
    return this._enabled;
  }

  public get agoraTrack(): ILocalTrack | IRemoteTrack {
    return this._agoraTrack;
  }

  public get mediaStreamTrack(): MediaStreamTrack {
    return this._agoraTrack.getMediaStreamTrack();
  }

  /**
   * Agora has no dimensions API and no dimension-change event, so these come off the underlying
   * MediaStreamTrack. `useVideoTrackDimensions` re-reads this whenever `started` fires, which is
   * enough for the aspect-ratio handling in `MainParticipantInfo`.
   */
  public get dimensions(): { width: number | null; height: number | null } {
    const settings = this.mediaStreamTrack.getSettings();
    return { width: settings.width ?? null, height: settings.height ?? null };
  }

  public attach(element?: HTMLMediaElement): HTMLMediaElement {
    // `AudioTrack` calls attach() with no element and expects a fresh one back to append itself.
    const target =
      element ?? document.createElement(this.kind === 'audio' ? 'audio' : ('video' as const));
    target.srcObject = new MediaStream([this.mediaStreamTrack]);
    target.autoplay = true;
    if (target instanceof HTMLVideoElement) {
      target.playsInline = true;
    }
    // A play() rejection here is normal (autoplay policy, or the element being torn down mid-play)
    // and the components already render an interaction prompt for it. The optional call matters:
    // play() returns void rather than a promise in older engines and under jsdom.
    target.play()?.catch(() => {});
    this._attached.add(target);
    return target;
  }

  /**
   * Overloaded rather than returning a union, because the callers depend on the distinction:
   * `AudioTrack` calls `detach()` with no element and iterates the result with `forEach`, while
   * `VideoTrack` detaches the one element it owns. A single union-returning signature compiles
   * here and makes every no-argument caller cast.
   */
  public detach(): HTMLMediaElement[];

  public detach(element: HTMLMediaElement): HTMLMediaElement;

  public detach(element?: HTMLMediaElement): HTMLMediaElement | HTMLMediaElement[] {
    const targets = element ? [element] : Array.from(this._attached);
    targets.forEach(target => {
      target.srcObject = null;
      this._attached.delete(target);
    });
    return element ? targets[0] : targets;
  }

  /**
   * Track priority tells an SFU which stream to protect under congestion. Agora handles that with
   * stream fallback configured on the client, so there is nothing to act on per track; the
   * priority is recorded because the components set it freely and reading it back is useful when
   * debugging which track the UI considers primary.
   */
  public priority: string | null = null;

  public setPriority(priority: string | null): this {
    this.priority = priority;
    return this;
  }

  public async enable(): Promise<void> {
    await this._setEnabled(true);
  }

  public async disable(): Promise<void> {
    await this._setEnabled(false);
  }

  /**
   * Ends capture for good, which is what the callers mean by `stop()`. Agora splits that across
   * two calls: its `stop()` only halts playback, and `close()` is what releases the device.
   */
  public stop(): this {
    this.detach();
    const local = this._agoraTrack as ILocalTrack;
    try {
      local.stop();
      local.close();
    } catch {
      // Remote tracks have no close(), and a track already closed throws. Neither matters here.
    }
    return this;
  }

  /**
   * The callers restart a track to switch input device. Agora swaps the device in place, which is
   * better -- the publication survives, so nobody re-negotiates.
   */
  public async restart(constraints?: MediaTrackConstraints): Promise<void> {
    const requested = constraints?.deviceId;
    const deviceId =
      typeof requested === 'string'
        ? requested
        : (requested as ConstrainDOMStringParameters | undefined)?.exact;
    if (typeof deviceId === 'string' && 'setDevice' in this._agoraTrack) {
      await (this._agoraTrack as IMicrophoneAudioTrack).setDevice(deviceId);
    }
    // Re-point every attached element: setDevice replaces the underlying MediaStreamTrack.
    Array.from(this._attached).forEach(element => this.attach(element));
    this.emit('started', this);
  }

  /** Called by the room when Agora reports the remote side stopped sending this track. */
  public markSwitchedOff(switchedOff: boolean): void {
    if (this.isSwitchedOff === switchedOff) {
      return;
    }
    this.isSwitchedOff = switchedOff;
    this.emit(switchedOff ? 'switchedOff' : 'switchedOn', this);
  }

  private async _setEnabled(enabled: boolean): Promise<void> {
    this._enabled = enabled;
    // setMuted, not setEnabled. `disable()` has to keep the track published and send silence, and
    // setMuted is the Agora call with that meaning. setEnabled releases the device, which would
    // make the mute button turn the camera light off and back on.
    if ('setMuted' in this._agoraTrack) {
      await (this._agoraTrack as ILocalTrack).setMuted(!enabled);
    }
    this.emit(enabled ? 'enabled' : 'disabled', this);
  }
}

/**
 * Wraps a MediaStreamTrack that did not come from the factories below -- in practice the output of
 * `getDisplayMedia()`, which `useScreenShareToggle` publishes directly. Agora's createCustom*Track
 * calls are synchronous, unlike its device factories.
 */
function adaptRawMediaStreamTrack(track: MediaStreamTrack, name?: string): AdaptedTrack {
  const kind: TrackKind = track.kind === 'audio' ? 'audio' : 'video';
  const agoraTrack =
    kind === 'audio'
      ? AgoraRTC.createCustomAudioTrack({ mediaStreamTrack: track })
      : AgoraRTC.createCustomVideoTrack({ mediaStreamTrack: track });
  return new AdaptedTrack(agoraTrack, kind, name ?? `${kind}-${Date.now()}`, track);
}

/**
 * A track publication: the handle on "this participant has a track of this kind", which may or
 * may not currently be subscribed.
 */
export class AdaptedPublication
  extends AdaptedEmitter
  implements LocalTrackPublication, RemoteTrackPublication
{
  public readonly kind: TrackKind;

  public readonly trackName: string;

  public readonly trackSid: string;

  public track: AdaptedTrack | null = null;

  constructor(kind: TrackKind, trackName: string, trackSid: string) {
    super();
    this.kind = kind;
    this.trackName = trackName;
    this.trackSid = trackSid;
  }

  public get isTrackEnabled(): boolean {
    return this.track?.isEnabled ?? false;
  }

  public get isSubscribed(): boolean {
    return this.track !== null;
  }

  public priority: string | null = null;

  public setPriority(priority: string | null): this {
    this.priority = priority;
    return this;
  }

  public setTrack(track: AdaptedTrack | null): void {
    this.track = track;
    this.emit(track ? 'subscribed' : 'unsubscribed', track);
  }
}

/** A participant in the channel. `identity` is the Covey.Town playerID. */
export class AdaptedParticipant extends AdaptedEmitter implements RemoteParticipant {
  public readonly identity: string;

  public readonly sid: string;

  public tracks: Map<string, AdaptedPublication> = new Map();

  public networkQualityLevel: number | null = AGORA_QUALITY_UNKNOWN;

  constructor(uid: UID) {
    super();
    this.identity = String(uid);
    this.sid = String(uid);
  }

  public get videoTracks(): Map<string, AdaptedPublication> {
    return this._tracksOfKind('video');
  }

  public get audioTracks(): Map<string, AdaptedPublication> {
    return this._tracksOfKind('audio');
  }

  public addPublication(publication: AdaptedPublication): void {
    this.tracks.set(publication.trackSid, publication);
    this.emit('trackPublished', publication);
  }

  /**
   * Drops the first publication of this kind. Used for remote peers, which have at most one video
   * publication each -- Agora's one-video-track rule binds them too, and a remote publication does
   * not say whether it is a camera or a screen share.
   */
  public removePublication(kind: TrackKind): AdaptedPublication | undefined {
    const publication = Array.from(this.tracks.values()).find(each => each.kind === kind);
    return publication ? this.removePublicationBySid(publication.trackSid) : undefined;
  }

  /**
   * Drops one named publication. The local participant needs this rather than `removePublication`:
   * its camera and its screen share are both video, so dropping "the first video" could drop the
   * wrong one.
   */
  public removePublicationBySid(trackSid: string): AdaptedPublication | undefined {
    const publication = this.tracks.get(trackSid);
    if (publication) {
      this.tracks.delete(trackSid);
      publication.setTrack(null);
      this.emit('trackUnpublished', publication);
    }
    return publication;
  }

  public setNetworkQualityLevel(level: number): void {
    this.networkQualityLevel = level;
    this.emit('networkQualityLevelChanged', level, this);
  }

  private _tracksOfKind(kind: TrackKind): Map<string, AdaptedPublication> {
    return new Map(Array.from(this.tracks.entries()).filter(([, each]) => each.kind === kind));
  }
}

/**
 * The local participant, which can additionally publish and unpublish.
 *
 * The screen-share dance lives here. Agora is explicit that "an `AgoraRTCClient` object can publish
 * **only one video track**. If you want to switch the published video track, for example, from a
 * camera video track to a scree-sharing video track, you must unpublish the published video track"
 * (`rtc-sdk_en.d.ts`), and `client.publish` rejects with `CAN_NOT_PUBLISH_MULTIPLE_VIDEO_TRACKS` if
 * you try. `useScreenShareToggle` was written against an SDK that allowed both at once, so it just
 * publishes the screen on top of the camera and expects it to work.
 *
 * Nothing visible is lost by swapping them, because the UI already renders at most one video
 * per participant: `ParticipantTracks` filters every non-'screen' video out as soon as a 'screen'
 * publication exists, and `MainParticipantInfo` prefers the screen publication the same way. So
 * while a share is running, the camera track was never on screen for anyone anyway.
 */
export class AdaptedLocalParticipant extends AdaptedParticipant implements LocalParticipant {
  /**
   * The camera publication that a screen share displaced, kept so it can be published again when
   * the share stops. `useScreenShareToggle` never re-publishes the camera itself, because against
   * the SDK it was written for it never had to.
   */
  private _displacedByScreenShare: AdaptedTrack | null = null;

  constructor(uid: UID, private _client: IAgoraRTCClient) {
    super(uid);
  }

  /**
   * Accepts either an adapted track or a raw MediaStreamTrack: `useScreenShareToggle` publishes the
   * output of `getDisplayMedia()` directly, without going through the track factories.
   */
  public async publishTrack(
    track: AdaptedTrack | MediaStreamTrack,
    options?: { name?: string },
  ): Promise<AdaptedPublication> {
    const adapted =
      track instanceof AdaptedTrack ? track : adaptRawMediaStreamTrack(track, options?.name);
    // One video track at a time: make room before publishing, or Agora rejects this with
    // CAN_NOT_PUBLISH_MULTIPLE_VIDEO_TRACKS and `useScreenShareToggle` hands that straight to
    // onError, which puts a blocking ErrorDialog over the town.
    if (adapted.kind === 'video') {
      const alreadyPublished = Array.from(this.tracks.values()).find(each => each.kind === 'video');
      const displaced = alreadyPublished?.track ?? null;
      // A camera arriving while a share is running is parked, not published. Taking the share
      // down here would strand `useScreenShareToggle`: its `isSharing` is local React state, not
      // read back from the publications, so MenuBar would go on hiding the stop button while the
      // display capture stayed live with nothing published -- and `track.stop()` does not fire
      // `ended`, so nothing would reset it. Nothing is lost by waiting: `ParticipantTracks` hides
      // a camera whenever a 'screen' publication exists, so it would not have been on screen.
      if (displaced && displaced.name.includes('screen') && !adapted.name.includes('screen')) {
        this._displacedByScreenShare = adapted;
        const parked = new AdaptedPublication(
          adapted.kind,
          adapted.name,
          `${this.identity}-${adapted.name}`,
        );
        parked.setTrack(adapted);
        return parked;
      }
      if (alreadyPublished && displaced) {
        await this._unpublish(displaced);
        this.removePublicationBySid(alreadyPublished.trackSid);
        // Only remember a camera. Going the other way -- a camera published over a share -- means
        // the share is over, and the stale screen track must not be restored on top of it.
        this._displacedByScreenShare = displaced.name.includes('screen') ? null : displaced;
      }
    }
    await this._client.publish(adapted.agoraTrack as ILocalTrack);
    const publication = new AdaptedPublication(
      adapted.kind,
      adapted.name,
      // The name, not the kind. With the kind, a camera and a screen share both key on
      // `${identity}-video` and the second one silently replaces the first in `tracks`, which is
      // what every component reads to decide what to render.
      `${this.identity}-${adapted.name}`,
    );
    publication.setTrack(adapted);
    this.addPublication(publication);
    return publication;
  }

  public unpublishTrack(track: AdaptedTrack | MediaStreamTrack): AdaptedPublication | undefined {
    const kind: TrackKind =
      track instanceof AdaptedTrack ? track.kind : (track.kind as TrackKind) ?? 'video';
    // A raw MediaStreamTrack carries no name, and the only one that reaches here is the output of
    // `getDisplayMedia()`, so treat an unnamed request as a request for the share.
    const wantedName = track instanceof AdaptedTrack ? track.name : undefined;
    const wantsScreen = wantedName === undefined || wantedName.includes('screen');

    // The camera a share displaced is not published, but the UI still offers to turn it off:
    // MenuBar keeps ToggleVideoButton visible while sharing, and useLocalVideoToggle calls this
    // with the camera track. Clearing the slot means it also will not come back when the share
    // stops, which is what turning the camera off should mean.
    if (track instanceof AdaptedTrack && this._displacedByScreenShare === track) {
      this._displacedByScreenShare = null;
      return undefined;
    }

    const published = Array.from(this.tracks.values());
    // Match the exact track before falling back to kind, and never let the fallback pick a screen
    // share for a request that named the camera -- that would stop a share on a camera toggle.
    const publication =
      (track instanceof AdaptedTrack
        ? published.find(each => each.track === track)
        : published.find(each => each.track?.sourceMediaStreamTrack === track)) ??
      published.find(
        each => each.kind === kind && (wantsScreen || !each.trackName.includes('screen')),
      );
    if (!publication) {
      return undefined;
    }
    const unpublished = publication.track;
    if (unpublished) {
      void this._unpublish(unpublished);
    }
    this.removePublicationBySid(publication.trackSid);
    // Put the camera back if this was the screen share that displaced it. Fire-and-forget,
    // because `unpublishTrack` is synchronous to its callers and none of them await it.
    if (unpublished?.name.includes('screen') && this._displacedByScreenShare) {
      const camera = this._displacedByScreenShare;
      this._displacedByScreenShare = null;
      void this.publishTrack(camera).catch(() => {});
    }
    return publication;
  }

  /** Fire-and-forget: `unpublishTrack` is synchronous to its callers and they do not await it. */
  private async _unpublish(track: AdaptedTrack): Promise<void> {
    try {
      await this._client.unpublish(track.agoraTrack as ILocalTrack);
    } catch {
      // Already gone, or the client left. Either way there is nothing to undo.
    }
  }
}

/**
 * The channel, presented as a Room.
 *
 * This is where Agora's events are translated into the ones the components listen for. Remote audio
 * is deliberately *not* played here: `AudioTrack` attaches it to an element it owns so that the
 * output-device picker keeps working. Calling `play()` as well would double every voice.
 */
export class AdaptedRoom extends AdaptedEmitter implements Room {
  public readonly sid: string;

  /**
   * The channel name, which is the townID.
   *
   * Covey.Town reads both `sid` and `name`: `Menu` passes `sid` to the recording API, and
   * `MobileTopMenuBar` renders `name` as the call's title. Only `sid` was adapted at first, so
   * that title rendered empty on narrow viewports -- the wider third-party `Room` interface the
   * components used to import declared `name`, which hid the gap from the typechecker. Both now
   * resolve to the channel.
   */
  public readonly name: string;

  public state: RoomState = 'connected';

  public isRecording = false;

  public dominantSpeaker: AdaptedParticipant | null = null;

  public participants: Map<string, AdaptedParticipant> = new Map();

  public localParticipant: AdaptedLocalParticipant;

  constructor(
    private _client: IAgoraRTCClient,
    channel: string,
    uid: UID,
    private _renewToken?: () => Promise<string>,
  ) {
    super();
    this.sid = channel;
    this.name = channel;
    this.localParticipant = new AdaptedLocalParticipant(uid, _client);
    this._wireClientEvents();
  }

  public disconnect(): this {
    this.state = 'disconnected';
    this._client.removeAllListeners();
    this.localParticipant.tracks.forEach(publication => publication.track?.stop());
    this._client.leave().catch(() => {});
    this.emit('disconnected', this, null);
    return this;
  }

  /**
   * Fetches a new token and hands it to Agora.
   *
   * A failure is swallowed on purpose. There is nothing useful to do with it: reporting it through
   * `onError` would put a blocking ErrorDialog over a town that is still perfectly usable, and the
   * consequence of not renewing is the behaviour that existed before renewal did -- video expires,
   * the town does not.
   */
  private async _renew(): Promise<void> {
    if (!this._renewToken) {
      return;
    }
    try {
      const token = await this._renewToken();
      await this._client.renewToken(token);
    } catch {
      // Video will expire. The player keeps the town.
    }
  }

  private _participantFor(user: IAgoraRTCRemoteUser): AdaptedParticipant {
    const key = String(user.uid);
    const existing = this.participants.get(key);
    if (existing) {
      return existing;
    }
    const participant = new AdaptedParticipant(user.uid);
    this.participants.set(key, participant);
    this.emit('participantConnected', participant);
    return participant;
  }

  /**
   * Agora reports a peer through `user-joined` only when they arrive *after* you, and does not
   * replay it for peers already in the channel. Every component here assumes the opposite -- that
   * `connect()` resolves with `room.participants` already populated -- so the second person to
   * join a town would otherwise never see the first.
   *
   * `client.remoteUsers` is Agora's equivalent snapshot, so seeding from it at join time restores
   * that guarantee. A peer publishing nothing at all is invisible to Agora either way, but
   * that resolves itself the moment they publish, since `user-published` creates the participant.
   */
  public seedExistingParticipants(): Promise<void[]> {
    return Promise.all(
      this._client.remoteUsers.map(async user => {
        this._participantFor(user);
        if (user.hasAudio) {
          await this.subscribeTo(user, 'audio');
        }
        if (user.hasVideo) {
          await this.subscribeTo(user, 'video');
        }
      }),
    );
  }

  /** Subscribes to one kind of a peer's media and exposes it as an `AdaptedPublication`. */
  public async subscribeTo(user: IAgoraRTCRemoteUser, mediaType: 'audio' | 'video'): Promise<void> {
    const participant = this._participantFor(user);
    if (Array.from(participant.tracks.values()).some(each => each.kind === mediaType)) {
      return;
    }
    try {
      const remoteTrack = await this._client.subscribe(user, mediaType);
      // Agora carries no track names, so these are synthesised. Nothing may contain 'screen':
      // the components use that substring to tell a camera apart from a screen share, and a
      // remote Agora publication does not say which it is.
      const name = `${mediaType === 'audio' ? 'microphone' : 'camera'}-${user.uid}`;
      const adapted = new AdaptedTrack(remoteTrack as IRemoteTrack, mediaType, name);
      const publication = new AdaptedPublication(
        mediaType,
        name,
        `${participant.identity}-${mediaType}`,
      );
      participant.addPublication(publication);
      publication.setTrack(adapted);
    } catch (error) {
      this.emit('trackSubscriptionFailed', error, participant);
    }
  }

  private _wireClientEvents(): void {
    this._client.on('user-joined', user => {
      this._participantFor(user);
    });

    this._client.on('user-left', user => {
      const key = String(user.uid);
      const participant = this.participants.get(key);
      if (participant) {
        this.participants.delete(key);
        this.emit('participantDisconnected', participant);
      }
    });

    this._client.on('user-published', async (user, mediaType) => {
      if (mediaType !== 'audio' && mediaType !== 'video') {
        return;
      }
      await this.subscribeTo(user, mediaType);
    });

    this._client.on('user-unpublished', (user, mediaType) => {
      if (mediaType !== 'audio' && mediaType !== 'video') {
        return;
      }
      this.participants.get(String(user.uid))?.removePublication(mediaType);
    });

    /**
     * `disconnected` does not mean "the video stopped" to this app -- it means "leave the town".
     * `useHandleRoomDisconnection` routes it to `onDisconnect`, which is
     * `townController.disconnect()` in App.tsx.
     *
     * For every reason Agora gives except one that is the right thing to do, and it is what the
     * UI already did before this migration. TOKEN_EXPIRE is the exception, and it is new: the
     * previous SDK checked its token only at join, so a session could never be cut off from
     * underneath the player an hour in. Agora enforces the token for the whole session, and the
     * town is a separate socket.io connection that is still perfectly healthy when the video
     * token lapses. Routing that one through would throw the player back to the login screen --
     * the exact outcome `_renew` exists to prevent, arriving by another path whenever renewal
     * fails.
     *
     * So TOKEN_EXPIRE ends the video and nothing else. `state` still becomes 'disconnected',
     * because it truthfully describes the Agora client; it is only the town-leaving event that
     * is withheld, replaced by `videoSessionEnded`. That event carries the half of a disconnect
     * that still applies -- release the camera and microphone, stop any share -- without the
     * half that does not. Withholding both would leave the camera light on and the player's own
     * preview running while nothing was being published, which reads as "you are on camera"
     * when nobody can see them.
     */
    this._client.on('connection-state-change', (agoraState, _previous, reason) => {
      const next = roomStateByAgoraState[agoraState] ?? 'disconnected';
      if (next === this.state) {
        return;
      }
      this.state = next;
      if (next === 'reconnecting') {
        this.emit('reconnecting', this);
      } else if (next === 'connected') {
        this.emit('reconnected', this);
      } else if (reason === 'TOKEN_EXPIRE') {
        this.emit('videoSessionEnded', this);
      } else {
        this.emit('disconnected', this, null);
      }
    });

    // The dominant speaker the UI expects, derived from Agora's volume indicator. The loudest
    // speaker above a floor wins; silence leaves the previous speaker in place.
    this._client.on('volume-indicator', volumes => {
      const loudest = volumes
        .filter(each => each.level > 5)
        .sort((a, b) => b.level - a.level)
        .shift();
      if (!loudest) {
        return;
      }
      const speaker = this.participants.get(String(loudest.uid)) ?? null;
      if (speaker !== this.dominantSpeaker) {
        this.dominantSpeaker = speaker;
        this.emit('dominantSpeakerChanged', speaker);
      }
    });

    // Agora checks the token for the entire session, not just at join. The SDK
    // warns thirty seconds out and then disconnects the client, and because a room disconnect is
    // routed to `townController.disconnect()` in App.tsx, doing nothing here does not merely stop
    // video -- it throws the player back to the login screen an hour into a session.
    this._client.on('token-privilege-will-expire', async () => {
      await this._renew();
    });

    // If the warning was missed, or the renewal above failed, Agora has already revoked the
    // privilege. This is not the documented recovery -- the SDK says to request a new token and
    // call `join` again ("You must request a new token from your server and call join to use the
    // new token to join the channel" -- rtc-sdk_en.d.ts), which would mean rebuilding the
    // publication from scratch. Renewing is a cheap, harmless try that may land if the privilege
    // has not finished lapsing; when it does not, the handler above keeps the player in the town
    // and only the video is lost.
    this._client.on('token-privilege-did-expire', async () => {
      await this._renew();
    });

    this._client.on('network-quality', stats => {
      // Agora scores 1 (best) to 6 (down), 0 unknown; the UI renders 5 (best) to 0 (down).
      const uplink = stats.uplinkNetworkQuality;
      const level = uplink === 0 ? AGORA_QUALITY_UNKNOWN : Math.max(0, 6 - uplink);
      this.localParticipant.setNetworkQualityLevel(level);
    });
  }
}

function deviceIdFrom(options?: CreateLocalTrackOptions): string | undefined {
  const requested = options?.deviceId;
  if (typeof requested === 'string') {
    return requested;
  }
  return (requested as ConstrainDOMStringParameters | undefined)?.exact as string | undefined;
}

async function makeAudioTrack(options?: CreateLocalTrackOptions): Promise<AdaptedTrack> {
  const microphoneId = deviceIdFrom(options);
  const agoraTrack = await AgoraRTC.createMicrophoneAudioTrack(
    microphoneId ? { microphoneId } : {},
  );
  return new AdaptedTrack(agoraTrack, 'audio', options?.name ?? `microphone-${Date.now()}`);
}

async function makeVideoTrack(options?: CreateLocalTrackOptions): Promise<AdaptedTrack> {
  const cameraId = deviceIdFrom(options);
  const agoraTrack: ICameraVideoTrack = await AgoraRTC.createCameraVideoTrack(
    cameraId ? { cameraId } : {},
  );
  return new AdaptedTrack(agoraTrack, 'video', options?.name ?? `camera-${Date.now()}`);
}

/**
 * What `useRoom` passes to `connect`: the three values Agora needs to join a channel, plus the
 * token renewer. The App ID and channel come from the server on `initialize`, so a browser can
 * never be pointed at a different Agora project than the one that signed its token.
 */
export interface AgoraJoinParams {
  appId: string;
  channel: string;
  uid: string;
  /**
   * Fetches a replacement token when Agora says the current one is about to expire. Supplied by
   * `TownSelection` as `townController.renewVideoToken`, which asks the townsService over the
   * socket the player already holds. Optional: without it, video stops after an hour, which is
   * what happens if the server is too old to answer `videoTokenRequested`.
   */
  renewToken?: () => Promise<string>;
}

export interface AgoraConnectOptions extends AgoraJoinParams {
  tracks?: LocalTrack[];
}

async function connect(token: string, options: AgoraConnectOptions): Promise<Room> {
  const client = AgoraRTC.createClient({ mode: 'rtc', codec: 'vp8' });
  // Needed for the volume-indicator event that drives dominantSpeaker.
  client.enableAudioVolumeIndicator();

  const joinedUid = await client.join(options.appId, options.channel, token, options.uid);
  // Everything past `join` runs inside this try. Without it, a failure in seeding or publishing
  // rejects `connect` while leaving the client joined: every other player in the town would see a
  // participant with no tile that never leaves the channel.
  try {
    const room = new AdaptedRoom(client, options.channel, joinedUid, options.renewToken);
    // The components expect a Room whose participants map is already filled in; match that.
    await room.seedExistingParticipants();

    // A type-guard filter rather than a cast: `tracks` is typed as the interface, and only the
    // adapter's own tracks can be published. Anything else came from somewhere this facade does
    // not control and is skipped rather than crashed on.
    await Promise.all(
      (options.tracks ?? [])
        .filter((track): track is AdaptedTrack => track instanceof AdaptedTrack)
        .map(track => room.localParticipant.publishTrack(track)),
    );

    return room;
  } catch (err) {
    // Leave before rethrowing, but never mask the real failure with a leave failure.
    await client.leave().catch(() => {});
    throw err;
  }
}

/**
 * The four functions `useRoom` and `useLocalTracks` call.
 *
 * No casts: the `Adapted*` classes declare `implements` against the `../videoTypes` interfaces, so
 * these return their own objects as themselves and the typechecker holds both sides to it.
 */
const agoraVideo = {
  connect,

  /**
   * `UnsupportedBrowserWarning` gates the whole app on this, so it has to be Agora's own support
   * matrix: any other vendor's would refuse to start in a browser Agora handles perfectly well.
   */
  get isSupported(): boolean {
    return AgoraRTC.checkSystemRequirements();
  },

  /** The SDK version, reported by AboutDialog. */
  get version(): string {
    return AgoraRTC.VERSION;
  },

  createLocalAudioTrack: (options?: CreateLocalTrackOptions): Promise<LocalAudioTrack> =>
    makeAudioTrack(options),

  createLocalVideoTrack: (options?: CreateLocalTrackOptions): Promise<LocalVideoTrack> =>
    makeVideoTrack(options),

  createLocalTracks: async (constraints: {
    audio?: CreateLocalTrackOptions | boolean;
    video?: CreateLocalTrackOptions | boolean;
  }): Promise<LocalTrack[]> => {
    const wanted: Promise<AdaptedTrack>[] = [];
    if (constraints.audio) {
      wanted.push(
        makeAudioTrack(typeof constraints.audio === 'object' ? constraints.audio : undefined),
      );
    }
    if (constraints.video) {
      wanted.push(
        makeVideoTrack(typeof constraints.video === 'object' ? constraints.video : undefined),
      );
    }
    // allSettled, not all: Chrome can deny the camera but allow the microphone. Returning
    // whatever was granted lets the non-blocking MediaErrorSnackbar explain the rest, instead of
    // failing both and putting a blocking modal over the whole town.
    const settled = await Promise.allSettled(wanted);
    const granted = settled
      .filter((each): each is PromiseFulfilledResult<AdaptedTrack> => each.status === 'fulfilled')
      .map(each => each.value);
    if (!granted.length && settled.length) {
      throw (settled[0] as PromiseRejectedResult).reason;
    }
    return granted;
  },
};

export default agoraVideo;
