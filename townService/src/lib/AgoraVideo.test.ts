import agoraToken from 'agora-token';
import { nanoid } from 'nanoid';
import AgoraVideo from './AgoraVideo';

/**
 * Tests for the Agora video client that replaces Twilio.
 *
 * These assert what the server controls: that a token is minted at all, that it is the shape
 * Agora's SDK emits, and above all that it is bound to the right channel and the right user
 * account. Whether Agora accepts the token is checked against the live service by
 * `scripts/agoraTokenCheck.mjs`, since a unit test cannot verify a signature it would have to
 * compute the same way.
 *
 * Nothing here compares two tokens for inequality. AccessToken2 salts every token it builds, so
 * such a comparison passes no matter how wrong the inputs are.
 */
describe('AgoraVideo', () => {
  const appID = '0123456789abcdef0123456789abcdef';
  const appCertificate = 'fedcba9876543210fedcba9876543210';
  const oldEnv = process.env;

  /** A fresh client each time: getInstance caches, and these tests vary the environment */
  function clientWith(env: Record<string, string | undefined>): AgoraVideo {
    process.env = { ...oldEnv, ...env };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, no-underscore-dangle
    (AgoraVideo as any)._instance = undefined;
    return AgoraVideo.getInstance();
  }

  afterEach(() => {
    process.env = oldEnv;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any, no-underscore-dangle
    (AgoraVideo as any)._instance = undefined;
  });

  describe('getTokenForTown', () => {
    it('Mints a token that carries the Agora version prefix', async () => {
      const agora = clientWith({ AGORA_APP_ID: appID, AGORA_APP_CERTIFICATE: appCertificate });
      const token = await agora.getTokenForTown(nanoid(), nanoid());
      expect(token.startsWith('007')).toBe(true);
      expect(token.length).toBeGreaterThan(32);
    });
    // Both of the tests below assert on the arguments the builder received, never on whether two
    // tokens differ. AccessToken2 mixes a random salt into every token it builds
    // (`this.salt = Math.floor(Math.random() * 99999999) + 1`), so two tokens differ even when
    // they were built from byte-identical inputs. A `first !== second` assertion therefore proves
    // nothing at all: hard-wiring the channel and the account to constants still passes it.
    it('Binds each token to the town it was minted for', async () => {
      const builder = jest.spyOn(agoraToken.RtcTokenBuilder, 'buildTokenWithUserAccount');
      try {
        const agora = clientWith({ AGORA_APP_ID: appID, AGORA_APP_CERTIFICATE: appCertificate });
        const player = nanoid();
        const firstTown = nanoid();
        const secondTown = nanoid();
        await agora.getTokenForTown(firstTown, player);
        await agora.getTokenForTown(secondTown, player);

        expect(builder).toBeCalledTimes(2);
        // the channel argument tracks the town it was asked for, call by call
        expect(builder.mock.calls[0][2]).toEqual(firstTown);
        expect(builder.mock.calls[1][2]).toEqual(secondTown);
        // and the player is the only thing held constant across the two
        expect(builder.mock.calls[0][3]).toEqual(player);
        expect(builder.mock.calls[1][3]).toEqual(player);
      } finally {
        builder.mockRestore();
      }
    });
    it('Binds each token to the player it was minted for', async () => {
      const builder = jest.spyOn(agoraToken.RtcTokenBuilder, 'buildTokenWithUserAccount');
      try {
        const agora = clientWith({ AGORA_APP_ID: appID, AGORA_APP_CERTIFICATE: appCertificate });
        const town = nanoid();
        const firstPlayer = nanoid();
        const secondPlayer = nanoid();
        await agora.getTokenForTown(town, firstPlayer);
        await agora.getTokenForTown(town, secondPlayer);

        expect(builder).toBeCalledTimes(2);
        expect(builder.mock.calls[0][3]).toEqual(firstPlayer);
        expect(builder.mock.calls[1][3]).toEqual(secondPlayer);
        expect(builder.mock.calls[0][2]).toEqual(town);
        expect(builder.mock.calls[1][2]).toEqual(town);
      } finally {
        builder.mockRestore();
      }
    });
    it('Reports "missing" rather than throwing when the app ID is unset', async () => {
      const agora = clientWith({
        AGORA_APP_ID: undefined,
        AGORA_APP_CERTIFICATE: appCertificate,
      });
      expect(await agora.getTokenForTown(nanoid(), nanoid())).toEqual('missing');
    });
    it('Reports "missing" rather than throwing when the certificate is unset', async () => {
      const agora = clientWith({ AGORA_APP_ID: appID, AGORA_APP_CERTIFICATE: undefined });
      expect(await agora.getTokenForTown(nanoid(), nanoid())).toEqual('missing');
    });
  });

  describe('identity', () => {
    it('Builds the token against the player ID itself, so the browser keeps its own identity', async () => {
      // Agora accepts a string user account as well as an integer UID, so the Covey.Town player
      // ID is used as-is and Agora hands it back to every other client unchanged. That is what
      // lets the frontend go on comparing a participant's identity to a player ID, exactly as it
      // did under Twilio, with no mapping table on either side. Minting with buildTokenWithUid
      // instead would compile, issue a perfectly valid token, and silently break that match.
      const byAccount = jest.spyOn(agoraToken.RtcTokenBuilder, 'buildTokenWithUserAccount');
      const byUid = jest.spyOn(agoraToken.RtcTokenBuilder, 'buildTokenWithUid');
      try {
        const agora = clientWith({ AGORA_APP_ID: appID, AGORA_APP_CERTIFICATE: appCertificate });
        const town = nanoid();
        const playerID = nanoid();
        await agora.getTokenForTown(town, playerID);

        expect(byUid).not.toBeCalled();
        expect(byAccount).toBeCalledTimes(1);
        const [usedAppID, usedCert, usedChannel, usedAccount] = byAccount.mock.calls[0];
        expect(usedAppID).toEqual(appID);
        expect(usedCert).toEqual(appCertificate);
        expect(usedChannel).toEqual(town);
        expect(usedAccount).toEqual(playerID);
      } finally {
        byAccount.mockRestore();
        byUid.mockRestore();
      }
    });
  });

  describe('publicAppId', () => {
    it('Reports the App ID the browser needs to join', () => {
      const agora = clientWith({ AGORA_APP_ID: appID, AGORA_APP_CERTIFICATE: appCertificate });
      expect(agora.publicAppId()).toEqual(appID);
    });
    it('Reports nothing when the service is not configured, rather than the placeholder', () => {
      const agora = clientWith({ AGORA_APP_ID: undefined, AGORA_APP_CERTIFICATE: appCertificate });
      expect(agora.publicAppId()).toBeUndefined();
    });
  });
});
