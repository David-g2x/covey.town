import dotenv from 'dotenv';
// A default import, not `import { RtcTokenBuilder } from 'agora-token'`: the package is CommonJS
// and publishes no `exports` map, so under the native ESM the server actually runs ("type":
// "module" plus ts-node/esm) the named form dies at load time with "Named export 'RtcRole' not
// found" and takes the whole server with it. Jest transpiles to CommonJS and accepts the named
// form, so no unit test can catch this; `npm run agora:check` loads this file under ESM and can.
import agoraToken from 'agora-token';
import { logError } from '../Utils';
import IVideoClient from './IVideoClient';

dotenv.config();

/** 1 hour, matching the Twilio client this replaces: clients refresh after an hour of video */
const MAX_ALLOWED_SESSION_DURATION = 3600;

const MISSING_TOKEN_NAME = 'missing';

/**
 * Issues Agora RTC tokens, replacing `TwilioVideo` (Task: Twilio to Agora migration).
 *
 * The channel is the town ID and the token is minted per player, exactly as it was for Twilio,
 * and identity is preserved too. Agora accepts a string user account as well as an integer UID
 * (`UID = number | string` in the web SDK, ASCII, up to 255 characters), so the token is built
 * against the Covey.Town `playerID` itself. The browser joins with that same ID and Agora hands
 * it back unchanged, which means the frontend can keep comparing a participant's identity to a
 * player ID the way it always has.
 */
export default class AgoraVideo implements IVideoClient {
  private static _instance: AgoraVideo;

  private _appID: string;

  private _appCertificate: string;

  private constructor(appID: string, appCertificate: string) {
    this._appID = appID;
    this._appCertificate = appCertificate;
  }

  public static getInstance(): AgoraVideo {
    if (!AgoraVideo._instance) {
      AgoraVideo._instance = new AgoraVideo(
        process.env.AGORA_APP_ID || MISSING_TOKEN_NAME,
        process.env.AGORA_APP_CERTIFICATE || MISSING_TOKEN_NAME,
      );
    }
    return AgoraVideo._instance;
  }

  /**
   * The App ID the browser needs to join a channel, or undefined when none is configured.
   *
   * Public by design: Agora's web SDK takes it in the browser. The App Certificate, which is the
   * secret half, is never exposed.
   */
  public publicAppId(): string | undefined {
    return this._appID === MISSING_TOKEN_NAME ? undefined : this._appID;
  }

  /**
   * Issues a token that lets one player publish and subscribe in their town's channel.
   *
   * @param coveyTownID the town, used as the Agora channel name
   * @param clientIdentity the Covey.Town player ID, used as the Agora user account
   * @returns the RTC token, or 'missing' when the service is not configured
   */
  async getTokenForTown(coveyTownID: string, clientIdentity: string): Promise<string> {
    if (this._appID === MISSING_TOKEN_NAME || this._appCertificate === MISSING_TOKEN_NAME) {
      logError(
        'Agora credentials missing. Video chat will be disabled, and viewing areas will not work. Please set AGORA_APP_ID and AGORA_APP_CERTIFICATE in the townService .env file as described in the README',
      );
      return MISSING_TOKEN_NAME;
    }
    const expiresInSeconds = MAX_ALLOWED_SESSION_DURATION;
    return agoraToken.RtcTokenBuilder.buildTokenWithUserAccount(
      this._appID,
      this._appCertificate,
      coveyTownID,
      clientIdentity,
      agoraToken.RtcRole.PUBLISHER,
      expiresInSeconds,
      expiresInSeconds,
    );
  }
}
