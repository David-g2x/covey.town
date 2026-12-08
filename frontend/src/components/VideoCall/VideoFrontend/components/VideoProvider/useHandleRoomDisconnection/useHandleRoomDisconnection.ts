import { Room, VideoError } from '../../../../videoTypes';
import { useEffect } from 'react';

import { Callback } from '../../../types';

export default function useHandleRoomDisconnection(
  room: Room | null,
  onError: Callback,
  removeLocalAudioTrack: () => void,
  removeLocalVideoTrack: () => void,
  isSharingScreen: boolean,
  toggleScreenShare: () => void,
  onDisconnect: ( )=> void
) {
  useEffect(() => {
    if (room) {
      // Everything a dead video session requires locally: the camera and microphone are no
      // longer reaching anyone, so holding the devices open only keeps the camera light on.
      const releaseLocalMedia = () => {
        removeLocalAudioTrack();
        removeLocalVideoTrack();
        if (isSharingScreen) {
          toggleScreenShare();
        }
      };

      const onDisconnected = (_: Room, error: VideoError) => {
        if (error) {
          onError(error);
        }

        releaseLocalMedia();
        onDisconnect();
      };

      // Agora enforces the video token for the whole session and drops the client when it
      // lapses, but the town is a separate socket.io connection that is still healthy. The
      // adapter reports that as `videoSessionEnded` rather than `disconnected`, so the media
      // is released and the player stays exactly where they are -- no `onDisconnect`, which
      // is `townController.disconnect()` and would send them back to the login screen.
      const onVideoSessionEnded = () => {
        releaseLocalMedia();
      };

      room.on('disconnected', onDisconnected);
      room.on('videoSessionEnded', onVideoSessionEnded);
      return () => {
        room.off('disconnected', onDisconnected);
        room.off('videoSessionEnded', onVideoSessionEnded);
      };
    }
  }, [room, onError, removeLocalAudioTrack, removeLocalVideoTrack, isSharingScreen, toggleScreenShare, onDisconnect]);
}
