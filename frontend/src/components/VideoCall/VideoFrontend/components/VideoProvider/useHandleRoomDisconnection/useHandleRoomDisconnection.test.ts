import { EventEmitter } from 'events';
import { renderHook } from '@testing-library/react-hooks';
import { Room } from '../../../../videoTypes';
import useHandleRoomDisconnection from './useHandleRoomDisconnection';

/**
 * These tests pin the difference between the two ways a video session can end.
 *
 * `disconnected` means "leave the town": App.tsx routes it to `townController.disconnect()`.
 * `videoSessionEnded` means only that the media is over, which is what Agora's session-long token
 * check causes an hour in. Both release the camera and microphone; only one of them may take the
 * player out of the town.
 */
function makeRoom() {
  return new EventEmitter() as unknown as Room;
}

function renderWith(room: Room, isSharingScreen = false) {
  const onError = jest.fn();
  const removeLocalAudioTrack = jest.fn();
  const removeLocalVideoTrack = jest.fn();
  const toggleScreenShare = jest.fn();
  const onDisconnect = jest.fn();

  const view = renderHook(() =>
    useHandleRoomDisconnection(
      room,
      onError,
      removeLocalAudioTrack,
      removeLocalVideoTrack,
      isSharingScreen,
      toggleScreenShare,
      onDisconnect,
    ),
  );

  return {
    view,
    onError,
    removeLocalAudioTrack,
    removeLocalVideoTrack,
    toggleScreenShare,
    onDisconnect,
  };
}

describe('useHandleRoomDisconnection', () => {
  describe('disconnected', () => {
    it('releases the local media and leaves the town', () => {
      const room = makeRoom();
      const { removeLocalAudioTrack, removeLocalVideoTrack, onDisconnect } = renderWith(room);

      room.emit('disconnected', room, null);

      expect(removeLocalAudioTrack).toBeCalledTimes(1);
      expect(removeLocalVideoTrack).toBeCalledTimes(1);
      expect(onDisconnect).toBeCalledTimes(1);
    });

    it('reports an error when the disconnect carried one', () => {
      const room = makeRoom();
      const { onError } = renderWith(room);
      const error = { name: 'VideoError', message: 'dropped', code: 53000 };

      room.emit('disconnected', room, error);

      expect(onError).toBeCalledWith(error);
    });

    it('stops a share that was running', () => {
      const room = makeRoom();
      const { toggleScreenShare } = renderWith(room, true);

      room.emit('disconnected', room, null);

      expect(toggleScreenShare).toBeCalledTimes(1);
    });
  });

  describe('videoSessionEnded', () => {
    it('releases the local media but keeps the player in the town', () => {
      // The whole point of the separate event. onDisconnect is townController.disconnect(), and
      // an expired video token must not send the player back to the login screen.
      const room = makeRoom();
      const { removeLocalAudioTrack, removeLocalVideoTrack, onDisconnect, onError } =
        renderWith(room);

      room.emit('videoSessionEnded', room);

      expect(removeLocalAudioTrack).toBeCalledTimes(1);
      expect(removeLocalVideoTrack).toBeCalledTimes(1);
      expect(onDisconnect).not.toBeCalled();
      // No blocking ErrorDialog over a town that still works.
      expect(onError).not.toBeCalled();
    });

    it('stops a share that was running', () => {
      const room = makeRoom();
      const { toggleScreenShare } = renderWith(room, true);

      room.emit('videoSessionEnded', room);

      expect(toggleScreenShare).toBeCalledTimes(1);
    });
  });

  it('unsubscribes from both events on unmount', () => {
    const room = makeRoom();
    const { view, removeLocalVideoTrack, onDisconnect } = renderWith(room);

    view.unmount();
    room.emit('disconnected', room, null);
    room.emit('videoSessionEnded', room);

    expect(removeLocalVideoTrack).not.toBeCalled();
    expect(onDisconnect).not.toBeCalled();
  });
});
