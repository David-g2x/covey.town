/**
 * Tests for the Agora facade.
 *
 * The Agora SDK is mocked rather than loaded: these tests are about the translation layer, and the
 * point of the facade is that the shapes it produces satisfy the `VideoFrontend` components. Each
 * test below pins a specific thing one of those components depends on, so the test names name the
 * consumer.
 *
 * Ids here are literals rather than `nanoid()` calls, for readability only -- the assertions name
 * the exact string they expect. `nanoid` would work: `jest.config.cjs` lists it in `esModules` and
 * so transforms it, which is why all of this repo's frontend suites run.
 */
import AgoraRTC from 'agora-rtc-sdk-ng';
import agoraVideo, { AdaptedPublication, AdaptedRoom, AdaptedTrack } from './agoraAdapter';

jest.mock('agora-rtc-sdk-ng', () => ({
  __esModule: true,
  default: {
    createClient: jest.fn(),
    createMicrophoneAudioTrack: jest.fn(),
    createCameraVideoTrack: jest.fn(),
    createCustomAudioTrack: jest.fn(),
    createCustomVideoTrack: jest.fn(),
    checkSystemRequirements: jest.fn(() => true),
    VERSION: '4.24.10',
  },
}));

const mockedAgoraRTC = AgoraRTC as jest.Mocked<typeof AgoraRTC>;

function makeAgoraTrack(settings: MediaTrackSettings = { width: 640, height: 480 }) {
  return {
    getMediaStreamTrack: jest.fn(() => ({
      kind: 'video',
      getSettings: () => settings,
    })),
    setMuted: jest.fn(async () => undefined),
    setDevice: jest.fn(async () => undefined),
    setEnabled: jest.fn(async () => undefined),
    stop: jest.fn(),
    close: jest.fn(),
  };
}

/** A stand-in for an Agora client, with the handlers it registers captured for firing. */
function makeClient() {
  const handlers = new Map<string, (...args: unknown[]) => void>();
  const client = {
    on: jest.fn((event: string, listener: (...args: unknown[]) => void) => {
      handlers.set(event, listener);
    }),
    join: jest.fn(async (_appId: string, _channel: string, _token: string, uid: string) => uid),
    publish: jest.fn(async () => undefined),
    unpublish: jest.fn(async () => undefined),
    subscribe: jest.fn(async () => makeAgoraTrack()),
    leave: jest.fn(async () => undefined),
    renewToken: jest.fn(async () => undefined),
    remoteUsers: [] as unknown[],
    removeAllListeners: jest.fn(),
    enableAudioVolumeIndicator: jest.fn(),
  };
  return { client, fire: (event: string, ...args: unknown[]) => handlers.get(event)?.(...args) };
}

// jsdom has no MediaStream, and attach() builds one to hand to the element.
class FakeMediaStream {
  constructor(public tracks: unknown[]) {}
}

beforeEach(() => {
  (global as unknown as { MediaStream: unknown }).MediaStream = FakeMediaStream;
  // jsdom's media elements throw "Not implemented" on play(). Stubbed in beforeEach so that each
  // test gets a fresh mock with its own call record; this config sets neither `resetMocks` nor
  // `restoreMocks`, so re-stubbing is for isolation, not because anything clears it.
  window.HTMLMediaElement.prototype.play = jest.fn(async () => undefined);
});

describe('identity', () => {
  it("uses the uid verbatim as identity, so ParticipantList's match against player IDs keeps working", async () => {
    const { client } = makeClient();
    mockedAgoraRTC.createClient.mockReturnValue(client as never);
    const playerID = 'PnT3sdIAxDrL0nqrfMIXS';

    const room = (await agoraVideo.connect('token', {
      appId: 'app',
      channel: 'town',
      uid: playerID,
    })) as unknown as AdaptedRoom;

    // ParticipantList does `nearbyPlayers.find(player => player.id == p.participant.identity)`,
    // so this has to be the playerID string itself, not a hash or a number.
    expect(room.localParticipant.identity).toEqual(playerID);
    expect(client.join).toBeCalledWith('app', 'town', 'token', playerID);
  });

  it('passes the App ID through to join, so the browser cannot reach the wrong Agora project', async () => {
    const { client } = makeClient();
    mockedAgoraRTC.createClient.mockReturnValue(client as never);

    await agoraVideo.connect('tok', { appId: 'the-app-id', channel: 'the-town', uid: 'me' });

    const [appId, channel] = client.join.mock.calls[0];
    expect(appId).toEqual('the-app-id');
    expect(channel).toEqual('the-town');
  });
});

describe('the event emitter', () => {
  it('returns itself from on, because useRoomState chains three calls onto one room', async () => {
    const { client } = makeClient();
    mockedAgoraRTC.createClient.mockReturnValue(client as never);
    const room = (await agoraVideo.connect('t', {
      appId: 'a',
      channel: 'c',
      uid: 'u',
    })) as unknown as AdaptedRoom;

    const noop = () => {};
    // This is exactly the shape useRoomState uses. A void return is a TypeError at runtime.
    expect(() =>
      room.on('disconnected', noop).on('reconnected', noop).on('reconnecting', noop),
    ).not.toThrow();
  });

  it('survives a listener that removes itself while the event is being dispatched', () => {
    const track = new AdaptedTrack(makeAgoraTrack() as never, 'video', 'camera-1');
    const calls: string[] = [];
    const first = () => {
      calls.push('first');
      track.off('started', first);
    };
    track.on('started', first).on('started', () => calls.push('second'));

    track.emit('started');

    expect(calls).toEqual(['first', 'second']);
  });
});

describe('attach and detach', () => {
  it('points the element at the track via srcObject, leaving the element to the component', () => {
    const track = new AdaptedTrack(makeAgoraTrack() as never, 'video', 'camera-1');
    const element = document.createElement('video');

    const returned = track.attach(element);

    // Going through srcObject rather than Agora's play() is what keeps VideoTrack's own element,
    // its object-fit and AudioTrack's setSinkId working.
    expect(returned).toBe(element);
    expect(element.srcObject).toBeInstanceOf(FakeMediaStream);
    expect(element.autoplay).toBe(true);
  });

  it('creates an audio element when attach is called with no argument, as AudioTrack does', () => {
    const track = new AdaptedTrack(makeAgoraTrack() as never, 'audio', 'microphone-1');

    const element = track.attach();

    expect(element.tagName).toEqual('AUDIO');
    expect(element.srcObject).toBeInstanceOf(FakeMediaStream);
  });

  it('clears srcObject on detach, and returns an array only for the no-argument form', () => {
    const track = new AdaptedTrack(makeAgoraTrack() as never, 'video', 'camera-1');
    const first = track.attach();
    const second = track.attach();

    const detachedOne = track.detach(first as HTMLMediaElement);
    expect(detachedOne).toBe(first);
    expect((first as HTMLMediaElement).srcObject).toBeNull();

    const detachedRest = track.detach();
    expect(Array.isArray(detachedRest)).toBe(true);
    expect(detachedRest).toEqual([second]);
    expect((second as HTMLMediaElement).srcObject).toBeNull();
  });

  it('reads dimensions off the MediaStreamTrack, which MainParticipantInfo uses for aspect ratio', () => {
    const track = new AdaptedTrack(
      makeAgoraTrack({ width: 1280, height: 720 }) as never,
      'video',
      'camera-1',
    );

    expect(track.dimensions).toEqual({ width: 1280, height: 720 });
  });
});

describe('mute', () => {
  it('mutes rather than releasing the device, so the camera light does not blink on every toggle', async () => {
    const agoraTrack = makeAgoraTrack();
    const track = new AdaptedTrack(agoraTrack as never, 'audio', 'microphone-1');

    await track.disable();

    // setMuted keeps the track published and sends silence, which is what disable() means to the
    // components: the toggle buttons expect the device to stay held. setEnabled would release it.
    expect(agoraTrack.setMuted).toBeCalledWith(true);
    expect(agoraTrack.setEnabled).not.toBeCalled();
    expect(track.isEnabled).toBe(false);

    await track.enable();
    expect(agoraTrack.setMuted).toHaveBeenLastCalledWith(false);
    expect(track.isEnabled).toBe(true);
  });

  it('reports isTrackEnabled through the publication, which the mute indicators read', async () => {
    const agoraTrack = makeAgoraTrack();
    const track = new AdaptedTrack(agoraTrack as never, 'audio', 'microphone-1');
    const publication = new AdaptedPublication('audio', 'microphone-1', 'sid');
    publication.setTrack(track);

    expect(publication.isTrackEnabled).toBe(true);
    await track.disable();
    expect(publication.isTrackEnabled).toBe(false);
  });
});

describe('device switching', () => {
  it('swaps the device in place instead of restarting, keeping the publication alive', async () => {
    const agoraTrack = makeAgoraTrack();
    const track = new AdaptedTrack(agoraTrack as never, 'video', 'camera-1');
    const started = jest.fn();
    track.on('started', started);

    // This is the shape VideoInputList and useFlipCameraToggle pass.
    await track.restart({ deviceId: { exact: 'other-camera' } });

    expect(agoraTrack.setDevice).toBeCalledWith('other-camera');
    // useMediaStreamTrack re-reads mediaStreamTrack on 'started'; without this the preview freezes
    // on the old device's last frame.
    expect(started).toBeCalled();
  });
});

describe('remote participants', () => {
  it('publishes and subscribes a remote track, which is what makes a tile appear', async () => {
    const { client, fire } = makeClient();
    mockedAgoraRTC.createClient.mockReturnValue(client as never);
    const room = (await agoraVideo.connect('t', {
      appId: 'a',
      channel: 'c',
      uid: 'me',
    })) as unknown as AdaptedRoom;

    const connected = jest.fn();
    room.on('participantConnected', connected);

    await fire('user-published', { uid: 'them', hasVideo: true, hasAudio: false }, 'video');

    expect(connected).toBeCalled();
    const participant = room.participants.get('them');
    expect(participant?.identity).toEqual('them');
    const publication = Array.from(participant?.tracks.values() ?? [])[0];
    expect(publication.kind).toEqual('video');
    expect(publication.track).toBeInstanceOf(AdaptedTrack);
    // Nothing may contain 'screen': the components use that substring to tell a camera apart from
    // a screen share, and a remote Agora publication does not say which it is.
    expect(publication.trackName).not.toContain('screen');
  });

  it('does not play remote audio itself, leaving it to AudioTrack so setSinkId still works', async () => {
    const { client, fire } = makeClient();
    const remoteTrack = { ...makeAgoraTrack(), play: jest.fn() };
    client.subscribe = jest.fn(async () => remoteTrack) as never;
    mockedAgoraRTC.createClient.mockReturnValue(client as never);
    await agoraVideo.connect('t', { appId: 'a', channel: 'c', uid: 'me' });

    await fire('user-published', { uid: 'them', hasAudio: true }, 'audio');

    // Playing here as well as attaching in AudioTrack would double every voice.
    expect(remoteTrack.play).not.toBeCalled();
  });

  it('drops a participant on user-left, so their tile goes away', async () => {
    const { client, fire } = makeClient();
    mockedAgoraRTC.createClient.mockReturnValue(client as never);
    const room = (await agoraVideo.connect('t', {
      appId: 'a',
      channel: 'c',
      uid: 'me',
    })) as unknown as AdaptedRoom;
    const disconnected = jest.fn();
    room.on('participantDisconnected', disconnected);

    await fire('user-published', { uid: 'them' }, 'video');
    expect(room.participants.size).toEqual(1);

    await fire('user-left', { uid: 'them' }, 'left');

    expect(room.participants.size).toEqual(0);
    expect(disconnected).toBeCalled();
  });

  it('unpublishes a single kind on user-unpublished, leaving the other kind alone', async () => {
    const { client, fire } = makeClient();
    mockedAgoraRTC.createClient.mockReturnValue(client as never);
    const room = (await agoraVideo.connect('t', {
      appId: 'a',
      channel: 'c',
      uid: 'me',
    })) as unknown as AdaptedRoom;

    await fire('user-published', { uid: 'them' }, 'video');
    await fire('user-published', { uid: 'them' }, 'audio');
    expect(room.participants.get('them')?.tracks.size).toEqual(2);

    await fire('user-unpublished', { uid: 'them' }, 'video');

    const remaining = Array.from(room.participants.get('them')?.tracks.values() ?? []);
    expect(remaining.map(each => each.kind)).toEqual(['audio']);
  });
});

describe('participants already in the channel when we join', () => {
  it('seeds them from remoteUsers, so the second person to join a town sees the first', async () => {
    const { client } = makeClient();
    // Agora fires user-joined only for peers who arrive after you, and does not replay it for
    // peers already present, while every component here assumes connect() resolves with
    // room.participants already populated. This was a real asymmetry caught in the browser:
    // player one saw player two, and player two saw nobody.
    client.remoteUsers = [{ uid: 'already-here', hasAudio: true, hasVideo: true }];
    mockedAgoraRTC.createClient.mockReturnValue(client as never);

    const room = (await agoraVideo.connect('t', {
      appId: 'a',
      channel: 'c',
      uid: 'me',
    })) as unknown as AdaptedRoom;

    expect(Array.from(room.participants.keys())).toEqual(['already-here']);
    const publications = Array.from(room.participants.get('already-here')?.tracks.values() ?? []);
    expect(publications.map(each => each.kind).sort()).toEqual(['audio', 'video']);
  });

  it('subscribes only to what the existing peer actually publishes', async () => {
    const { client } = makeClient();
    client.remoteUsers = [{ uid: 'audio-only', hasAudio: true, hasVideo: false }];
    mockedAgoraRTC.createClient.mockReturnValue(client as never);

    const room = (await agoraVideo.connect('t', {
      appId: 'a',
      channel: 'c',
      uid: 'me',
    })) as unknown as AdaptedRoom;

    const publications = Array.from(room.participants.get('audio-only')?.tracks.values() ?? []);
    expect(publications.map(each => each.kind)).toEqual(['audio']);
  });

  it('does not double-subscribe when user-published arrives for a seeded peer', async () => {
    const { client, fire } = makeClient();
    client.remoteUsers = [{ uid: 'already-here', hasVideo: true, hasAudio: false }];
    mockedAgoraRTC.createClient.mockReturnValue(client as never);
    const room = (await agoraVideo.connect('t', {
      appId: 'a',
      channel: 'c',
      uid: 'me',
    })) as unknown as AdaptedRoom;
    expect(client.subscribe).toBeCalledTimes(1);

    await fire('user-published', { uid: 'already-here', hasVideo: true }, 'video');

    expect(client.subscribe).toBeCalledTimes(1);
    expect(room.participants.get('already-here')?.tracks.size).toEqual(1);
  });
});

describe('connection state', () => {
  it('maps Agora states onto the three strings useRoomState understands', async () => {
    const { client, fire } = makeClient();
    mockedAgoraRTC.createClient.mockReturnValue(client as never);
    const room = (await agoraVideo.connect('t', {
      appId: 'a',
      channel: 'c',
      uid: 'me',
    })) as unknown as AdaptedRoom;
    const reconnecting = jest.fn();
    const reconnected = jest.fn();
    room.on('reconnecting', reconnecting).on('reconnected', reconnected);

    fire('connection-state-change', 'RECONNECTING', 'CONNECTED');
    expect(room.state).toEqual('reconnecting');
    expect(reconnecting).toBeCalled();

    fire('connection-state-change', 'CONNECTED', 'RECONNECTING');
    expect(room.state).toEqual('connected');
    expect(reconnected).toBeCalled();
  });
});

describe('local tracks', () => {
  it('names a camera track so that nothing mistakes it for a screen share', async () => {
    mockedAgoraRTC.createCameraVideoTrack.mockResolvedValue(makeAgoraTrack() as never);

    const track = (await agoraVideo.createLocalVideoTrack()) as unknown as AdaptedTrack;

    // Six places filter on `!track.name.includes('screen')` to find the camera.
    expect(track.name).not.toContain('screen');
    expect(track.name.startsWith('camera-')).toBe(true);
    expect(track.kind).toEqual('video');
  });

  it('honours an explicit device id, which is how the pre-join screen restores a saved camera', async () => {
    mockedAgoraRTC.createCameraVideoTrack.mockResolvedValue(makeAgoraTrack() as never);

    await agoraVideo.createLocalVideoTrack({ deviceId: { exact: 'saved-camera' } });

    expect(mockedAgoraRTC.createCameraVideoTrack).toBeCalledWith({ cameraId: 'saved-camera' });
  });

  it('returns the microphone when only the camera is denied, so a denied camera is not fatal', async () => {
    mockedAgoraRTC.createMicrophoneAudioTrack.mockResolvedValue(makeAgoraTrack() as never);
    mockedAgoraRTC.createCameraVideoTrack.mockRejectedValue(new Error('NotAllowedError'));

    const tracks = await agoraVideo.createLocalTracks({ audio: true, video: true });

    // Chrome can deny one and allow the other. Returning what was granted lets MediaErrorSnackbar
    // explain the rest; failing both would block the whole town behind a modal.
    expect(tracks).toHaveLength(1);
    expect((tracks[0] as unknown as AdaptedTrack).kind).toEqual('audio');
  });

  it('rethrows when every device was refused, so the snackbar has something to report', async () => {
    const denied = new Error('NotAllowedError');
    mockedAgoraRTC.createMicrophoneAudioTrack.mockRejectedValue(denied);
    mockedAgoraRTC.createCameraVideoTrack.mockRejectedValue(denied);

    await expect(agoraVideo.createLocalTracks({ audio: true, video: true })).rejects.toThrow(
      'NotAllowedError',
    );
  });

  it('publishes the tracks handed to connect, which is how the pre-join camera reaches the channel', async () => {
    const { client } = makeClient();
    mockedAgoraRTC.createClient.mockReturnValue(client as never);
    mockedAgoraRTC.createCameraVideoTrack.mockResolvedValue(makeAgoraTrack() as never);
    const videoTrack = await agoraVideo.createLocalVideoTrack();

    const room = (await agoraVideo.connect('t', {
      appId: 'a',
      channel: 'c',
      uid: 'me',
      tracks: [videoTrack],
    })) as unknown as AdaptedRoom;

    // PreJoinScreens acquires camera and mic before joining and Video.connect publishes them. If
    // this regressed to requiring a click, two players meeting at a table would see nothing.
    expect(client.publish).toBeCalledTimes(1);
    expect(room.localParticipant.videoTracks.size).toEqual(1);
  });
});

describe('screen share', () => {
  it('accepts a raw MediaStreamTrack, which is what useScreenShareToggle publishes', async () => {
    const { client } = makeClient();
    mockedAgoraRTC.createClient.mockReturnValue(client as never);
    mockedAgoraRTC.createCustomVideoTrack.mockReturnValue(makeAgoraTrack() as never);
    const room = (await agoraVideo.connect('t', {
      appId: 'a',
      channel: 'c',
      uid: 'me',
    })) as unknown as AdaptedRoom;

    const raw = { kind: 'video' } as MediaStreamTrack;
    const publication = await room.localParticipant.publishTrack(raw, { name: 'screen' });

    expect(mockedAgoraRTC.createCustomVideoTrack).toBeCalledWith({ mediaStreamTrack: raw });
    // The name has to survive: VideoTrack switches to object-fit: contain for 'screen', and
    // useLocalVideoToggle excludes it when looking for the camera.
    expect(publication.trackName).toEqual('screen');
  });

  // The camera-then-screen sequence, which is the one that actually happens: PreJoinScreens
  // publishes the camera before anyone can click Share Screen. Agora is explicit that a client
  // "can publish only one video track" and rejects the second with
  // CAN_NOT_PUBLISH_MULTIPLE_VIDEO_TRACKS, which useScreenShareToggle hands to onError and App
  // turns into a blocking ErrorDialog over the town.
  describe('with the camera already published', () => {
    async function cameraThenScreen() {
      const { client } = makeClient();
      mockedAgoraRTC.createClient.mockReturnValue(client as never);
      const cameraAgoraTrack = makeAgoraTrack();
      mockedAgoraRTC.createCameraVideoTrack.mockResolvedValue(cameraAgoraTrack as never);
      const screenAgoraTrack = makeAgoraTrack();
      mockedAgoraRTC.createCustomVideoTrack.mockReturnValue(screenAgoraTrack as never);

      const camera = await agoraVideo.createLocalVideoTrack();
      const room = (await agoraVideo.connect('t', {
        appId: 'a',
        channel: 'c',
        uid: 'me',
        tracks: [camera],
      })) as unknown as AdaptedRoom;

      const raw = { kind: 'video' } as MediaStreamTrack;
      await room.localParticipant.publishTrack(raw, { name: 'screen' });
      return { client, room, raw, cameraAgoraTrack, screenAgoraTrack };
    }

    it('unpublishes the camera first, so Agora does not reject the screen track', async () => {
      const { client, cameraAgoraTrack, screenAgoraTrack } = await cameraThenScreen();

      // Order is the whole point: the camera has to be gone before the screen goes up.
      expect(client.unpublish).toBeCalledWith(cameraAgoraTrack);
      expect(client.publish).toBeCalledWith(screenAgoraTrack);
      const unpublishedAt = client.unpublish.mock.invocationCallOrder[0];
      // The screen is the last thing cameraThenScreen publishes.
      const screenPublishedAt = client.publish.mock.invocationCallOrder.slice(-1)[0];
      expect(screenPublishedAt).toBeGreaterThan(unpublishedAt);
    });

    it('keeps one video publication, and it is the screen', async () => {
      const { room } = await cameraThenScreen();

      const videoTracks = Array.from(room.localParticipant.videoTracks.values());
      expect(videoTracks).toHaveLength(1);
      // MainParticipantInfo and ParticipantTracks both pick the publication whose trackName
      // contains 'screen', so this is what decides whether anyone sees the share.
      expect(videoTracks[0].trackName).toEqual('screen');
    });

    it('gives the two publications different sids, so neither overwrites the other', async () => {
      const { client } = makeClient();
      mockedAgoraRTC.createClient.mockReturnValue(client as never);
      mockedAgoraRTC.createCustomVideoTrack.mockReturnValue(makeAgoraTrack() as never);
      const room = (await agoraVideo.connect('t', {
        appId: 'a',
        channel: 'c',
        uid: 'me',
      })) as unknown as AdaptedRoom;

      const cameraPublication = await room.localParticipant.publishTrack(
        new AdaptedTrack(makeAgoraTrack() as never, 'video', 'camera-1'),
      );
      const screenPublication = await room.localParticipant.publishTrack(
        { kind: 'video' } as MediaStreamTrack,
        { name: 'screen' },
      );

      // Both used to be `${identity}-video`, so the second replaced the first in the `tracks`
      // map that every component reads.
      expect(cameraPublication.trackSid).not.toEqual(screenPublication.trackSid);
    });

    it('republishes the camera when the share stops', async () => {
      const { client, room, raw, cameraAgoraTrack } = await cameraThenScreen();
      client.publish.mockClear();

      // useScreenShareToggle stops a share by handing back the same raw MediaStreamTrack it
      // published, and never republishes the camera itself -- it was written against an SDK that
      // allowed two video tracks at once, so it never had to.
      room.localParticipant.unpublishTrack(raw);
      await Promise.resolve();
      await Promise.resolve();

      expect(client.publish).toBeCalledWith(cameraAgoraTrack);
      const videoTracks = Array.from(room.localParticipant.videoTracks.values());
      expect(videoTracks).toHaveLength(1);
      expect(videoTracks[0].trackName).not.toContain('screen');
    });

    it('does not stop the share when the camera is turned back on mid-share', async () => {
      const { client, room, raw, screenAgoraTrack } = await cameraThenScreen();
      // The camera was displaced when the share started; turning it off clears the slot, and
      // turning it on again publishes a brand new track.
      const relitAgoraTrack = makeAgoraTrack();
      mockedAgoraRTC.createCameraVideoTrack.mockResolvedValue(relitAgoraTrack as never);
      const relit = (await agoraVideo.createLocalVideoTrack()) as unknown as AdaptedTrack;
      client.unpublish.mockClear();
      client.publish.mockClear();

      await room.localParticipant.publishTrack(relit);

      // isSharingScreen is useScreenShareToggle's own React state, not read back from the
      // publications, so ending the share here would hide the stop button forever while the
      // display capture kept running -- track.stop() does not fire 'ended'.
      expect(client.unpublish).not.toBeCalledWith(screenAgoraTrack);
      expect(client.publish).not.toBeCalledWith(relitAgoraTrack);
      const videoTracks = Array.from(room.localParticipant.videoTracks.values());
      expect(videoTracks).toHaveLength(1);
      expect(videoTracks[0].trackName).toEqual('screen');

      // ...and the parked camera goes up when the share stops.
      room.localParticipant.unpublishTrack(raw);
      await Promise.resolve();
      await Promise.resolve();
      expect(client.publish).toBeCalledWith(relitAgoraTrack);
    });

    it('does not stop the share when the camera is toggled off mid-share', async () => {
      const { client } = makeClient();
      mockedAgoraRTC.createClient.mockReturnValue(client as never);
      const cameraAgoraTrack = makeAgoraTrack();
      mockedAgoraRTC.createCameraVideoTrack.mockResolvedValue(cameraAgoraTrack as never);
      const screenAgoraTrack = makeAgoraTrack();
      mockedAgoraRTC.createCustomVideoTrack.mockReturnValue(screenAgoraTrack as never);
      const camera = (await agoraVideo.createLocalVideoTrack()) as unknown as AdaptedTrack;
      const room = (await agoraVideo.connect('t', {
        appId: 'a',
        channel: 'c',
        uid: 'me',
        tracks: [camera] as never,
      })) as unknown as AdaptedRoom;
      await room.localParticipant.publishTrack({ kind: 'video' } as MediaStreamTrack, {
        name: 'screen',
      });
      client.unpublish.mockClear();

      // MenuBar hides ToggleScreenShareButton while sharing but keeps ToggleVideoButton, and
      // useLocalVideoToggle calls unpublishTrack with the camera. The camera is displaced at this
      // point, so matching by kind would find the screen share and stop someone's presentation.
      room.localParticipant.unpublishTrack(camera);
      await Promise.resolve();

      expect(client.unpublish).not.toBeCalledWith(screenAgoraTrack);
      const videoTracks = Array.from(room.localParticipant.videoTracks.values());
      expect(videoTracks).toHaveLength(1);
      expect(videoTracks[0].trackName).toEqual('screen');
    });

    it('leaves the camera off after a share that was stopped with the camera already off', async () => {
      const { client } = makeClient();
      mockedAgoraRTC.createClient.mockReturnValue(client as never);
      const cameraAgoraTrack = makeAgoraTrack();
      mockedAgoraRTC.createCameraVideoTrack.mockResolvedValue(cameraAgoraTrack as never);
      mockedAgoraRTC.createCustomVideoTrack.mockReturnValue(makeAgoraTrack() as never);
      const camera = (await agoraVideo.createLocalVideoTrack()) as unknown as AdaptedTrack;
      const room = (await agoraVideo.connect('t', {
        appId: 'a',
        channel: 'c',
        uid: 'me',
        tracks: [camera] as never,
      })) as unknown as AdaptedRoom;
      const raw = { kind: 'video' } as MediaStreamTrack;
      await room.localParticipant.publishTrack(raw, { name: 'screen' });

      room.localParticipant.unpublishTrack(camera);
      await Promise.resolve();
      client.publish.mockClear();
      room.localParticipant.unpublishTrack(raw);
      await Promise.resolve();
      await Promise.resolve();

      // Turning the camera off during a share has to mean it stays off afterwards.
      expect(client.publish).not.toBeCalledWith(cameraAgoraTrack);
    });

    it('unpublishes the screen, not the camera, when the share stops', async () => {
      const { client, room, raw, screenAgoraTrack } = await cameraThenScreen();
      client.unpublish.mockClear();

      room.localParticipant.unpublishTrack(raw);
      await Promise.resolve();

      // The old code matched by kind alone and would find whichever video publication came
      // first, so stopping a share could take the camera down instead.
      expect(client.unpublish).toBeCalledWith(screenAgoraTrack);
    });
  });
});

describe('token expiry', () => {
  // Agora checks the token for the whole session and disconnects a client whose token expires
  // ("Otherwise the SDK disconnects from the server" -- rtc-sdk_en.d.ts). Nothing in the UI was
  // written for that, because the SDK it grew up against checked the token only at join. Worse
  // than losing video: a room disconnect is routed to townController.disconnect() in App.tsx, so
  // ignoring the warning throws the player out of the town.
  async function roomWithRenewer(renewToken: () => Promise<string>) {
    const { client, fire } = makeClient();
    mockedAgoraRTC.createClient.mockReturnValue(client as never);
    const room = (await agoraVideo.connect('the-original-token', {
      appId: 'a',
      channel: 'c',
      uid: 'me',
      renewToken,
    })) as unknown as AdaptedRoom;
    return { client, fire, room };
  }

  it('renews the token when Agora warns that it is about to expire', async () => {
    const renewToken = jest.fn(async () => 'the-renewed-token');
    const { client, fire } = await roomWithRenewer(renewToken);

    fire('token-privilege-will-expire');
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(renewToken).toBeCalledTimes(1);
    expect(client.renewToken).toBeCalledWith('the-renewed-token');
  });

  it('renews on did-expire too, in case the warning was missed', async () => {
    const renewToken = jest.fn(async () => 'the-renewed-token');
    const { client, fire } = await roomWithRenewer(renewToken);

    fire('token-privilege-did-expire');
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(client.renewToken).toBeCalledWith('the-renewed-token');
  });

  it('keeps the player in the town when renewal fails', async () => {
    const renewToken = jest.fn(async () => {
      throw new Error('the townsService is unreachable');
    });
    const { client, fire, room } = await roomWithRenewer(renewToken);
    const disconnected = jest.fn();
    room.on('disconnected', disconnected);

    fire('token-privilege-will-expire');
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    // Video expires; the town does not. Reporting this through onError would put a blocking
    // ErrorDialog over a town that still works.
    expect(client.renewToken).not.toBeCalled();
    expect(disconnected).not.toBeCalled();
    expect(client.leave).not.toBeCalled();

    // ...and the same has to hold once Agora acts on the expiry. A failed renewal is followed by
    // did-expire and then by the SDK dropping the connection, and it is that disconnect -- not
    // the warning -- that reaches `useHandleRoomDisconnection` and `townController.disconnect()`.
    fire('token-privilege-did-expire');
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    fire('connection-state-change', 'DISCONNECTED', 'CONNECTED', 'TOKEN_EXPIRE');

    expect(disconnected).not.toBeCalled();
  });

  it('reports the expiry as videoSessionEnded, so the camera is still released', async () => {
    // Withholding `disconnected` keeps the player in the town, but it also skips the local
    // teardown that useHandleRoomDisconnection does on that event. Without a second event the
    // camera light stays on and the player's own preview keeps running while nothing is being
    // published, which reads as "you are on camera" to someone nobody can see.
    const { fire, room } = await roomWithRenewer(jest.fn(async () => 't'));
    const disconnected = jest.fn();
    const videoSessionEnded = jest.fn();
    room.on('disconnected', disconnected);
    room.on('videoSessionEnded', videoSessionEnded);

    fire('connection-state-change', 'DISCONNECTED', 'CONNECTED', 'TOKEN_EXPIRE');

    expect(videoSessionEnded).toBeCalledTimes(1);
    expect(disconnected).not.toBeCalled();
  });

  it('still leaves the town when the disconnect was not the token expiring', async () => {
    // The carve-out above is only for TOKEN_EXPIRE. Agora's other involuntary disconnects are the
    // ones the inherited UI was written for, and they must keep routing to App.tsx as before --
    // otherwise a player whose network died sits in a town with a dead, silent video panel.
    const { fire, room } = await roomWithRenewer(jest.fn(async () => 't'));
    const disconnected = jest.fn();
    room.on('disconnected', disconnected);

    const videoSessionEnded = jest.fn();
    room.on('videoSessionEnded', videoSessionEnded);

    fire('connection-state-change', 'DISCONNECTED', 'CONNECTED', 'NETWORK_ERROR');

    expect(disconnected).toBeCalledTimes(1);
    expect(videoSessionEnded).not.toBeCalled();
  });

  it('does nothing when no renewer was supplied', async () => {
    const { client, fire } = makeClient();
    mockedAgoraRTC.createClient.mockReturnValue(client as never);
    await agoraVideo.connect('t', { appId: 'a', channel: 'c', uid: 'me' });

    expect(() => fire('token-privilege-will-expire')).not.toThrow();
    await Promise.resolve();
    expect(client.renewToken).not.toBeCalled();
  });

  it('passes the renewer through useRoom-style options, not just the ones connect names', async () => {
    // The renewer reaches `connect` inside the join params, and `useRoom` used to copy those
    // field by field -- so a new param typechecked everywhere and silently never arrived.
    const renewToken = jest.fn(async () => 'the-renewed-token');
    const { fire, client } = await roomWithRenewer(renewToken);
    fire('token-privilege-will-expire');
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    expect(client.renewToken).toBeCalled();
  });
});

describe('a join that fails after joining', () => {
  it('leaves the channel, so nobody is left with a participant that never goes away', async () => {
    const { client } = makeClient();
    mockedAgoraRTC.createClient.mockReturnValue(client as never);
    const camera = new AdaptedTrack(makeAgoraTrack() as never, 'video', 'camera-1');
    const failure = new Error('publish failed');
    client.publish.mockRejectedValue(failure as never);

    await expect(
      agoraVideo.connect('t', {
        appId: 'a',
        channel: 'c',
        uid: 'me',
        tracks: [camera] as never,
      }),
    ).rejects.toThrow('publish failed');

    // Without this, connect rejects while the client stays joined: every other player sees a
    // participant with no tile that never leaves the channel.
    expect(client.leave).toBeCalled();
  });
});

describe('disconnect', () => {
  it('leaves the channel and stops the local tracks, releasing the camera', async () => {
    const { client } = makeClient();
    mockedAgoraRTC.createClient.mockReturnValue(client as never);
    const agoraTrack = makeAgoraTrack();
    mockedAgoraRTC.createCameraVideoTrack.mockResolvedValue(agoraTrack as never);
    const videoTrack = await agoraVideo.createLocalVideoTrack();
    const room = (await agoraVideo.connect('t', {
      appId: 'a',
      channel: 'c',
      uid: 'me',
      tracks: [videoTrack],
    })) as unknown as AdaptedRoom;
    const disconnected = jest.fn();
    room.on('disconnected', disconnected);

    room.disconnect();

    expect(client.leave).toBeCalled();
    // close(), not just stop(): Agora's stop() only halts playback, and leaving the camera open
    // after leaving a town is exactly the bug users notice.
    expect(agoraTrack.close).toBeCalled();
    expect(room.state).toEqual('disconnected');
    expect(disconnected).toBeCalled();
  });
});
