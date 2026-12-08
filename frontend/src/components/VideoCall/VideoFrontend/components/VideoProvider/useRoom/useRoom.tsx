import { Callback } from '../../../types';
import { isMobile } from '../../../utils';
import { LocalTrack, Room } from '../../../../videoTypes';
import { useCallback, useState } from 'react';
import Video, { AgoraJoinParams } from '../../../../Agora/agoraAdapter';

/*
 * `connect` comes from `Agora/agoraAdapter`, which returns a `Room` as `../../../../videoTypes`
 * defines it, so everything downstream of this hook -- Room, MenuBar, ParticipantList, VideoTrack,
 * the device dialogs -- consumes it unchanged.
 *
 * Two things that the previous provider supported are deliberately absent: the `connectionOptions`
 * object App.tsx used to pass (bandwidth profiles, dominant-speaker and network-quality config),
 * because Agora configures the equivalents on the client rather than per connect call; and the
 * video-room-monitor debug panel, which only understood the old SDK's own Room object.
 *
 * `connect` takes the App ID, channel and uid alongside the token: Agora needs the App ID to reach
 * the right project and the channel to join. All three come from the server on `initialize`, which
 * means a browser cannot be pointed at a different Agora project than the one that signed its
 * token.
 */
export default function useRoom(localTracks: LocalTrack[], onError: Callback) {
  const [room, setRoom] = useState<Room | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);

  const connect = useCallback(
    (token: string, join: AgoraJoinParams) => {
      setIsConnecting(true);
      return Video.connect(token, {
        // Spread rather than copied field by field: this used to list appId/channel/uid, which
        // meant a new join param typechecked everywhere and then silently never arrived.
        ...join,
        tracks: localTracks,
      }).then(
        newRoom => {
          setRoom(newRoom);
          const disconnect = () => newRoom.disconnect();

          // This app can add up to 13 'participantDisconnected' listeners to the room object, which can trigger
          // a warning from the EventEmitter object. Here we increase the max listeners to suppress the warning.
          newRoom.setMaxListeners(15);

          newRoom.once('disconnected', () => {
            // Reset the room only after all other `disconnected` listeners have been called.
            setTimeout(() => setRoom(null));
            window.removeEventListener('beforeunload', disconnect);

            if (isMobile) {
              window.removeEventListener('pagehide', disconnect);
            }
          });

          newRoom.localParticipant.videoTracks.forEach(publication =>
            // All video tracks are published with 'low' priority because the video track
            // that is displayed in the 'MainParticipant' component will have it's priority
            // set to 'high' via track.setPriority()
            publication.setPriority('low')
          );

          setIsConnecting(false);

          // Add a listener to disconnect from the room when a user closes their browser
          window.addEventListener('beforeunload', disconnect);

          if (isMobile) {
            // Add a listener to disconnect from the room when a mobile user closes their browser
            window.addEventListener('pagehide', disconnect);
          }
        },
        error => {
          onError(error);
          setIsConnecting(false);
        }
      );
    },
    [localTracks, onError]
  );

  return { room, isConnecting, connect };
}
