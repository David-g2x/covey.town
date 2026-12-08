/**
 * The video calling component of Covey.Town must implement this server interface,
 * which is used to authorize a client to connect to a video room.
 */
export default interface IVideoClient {
  /**
   * Issue a secret token on behalf of the video service that the client will be able to use
   * to connect to the video room specified.
   *
   * @param coveyTownID The town that the client should be able to connect to
   * @param clientIdentity The identity of the client; the video service will map a client
   *                      that connects with the returned token back to this client identifier
   */
  getTokenForTown(coveyTownID: string, clientIdentity: string): Promise<string>;

  /**
   * The provider's public client identifier, when the browser needs one alongside the token.
   *
   * Agora's web SDK needs the App ID to join a channel. Sending it from here rather than
   * configuring it separately in the frontend keeps one source of truth: a frontend pointed at a
   * different Agora project than the one that signed the token fails in a way that is tedious to
   * diagnose, and this makes that impossible. The App ID is public — it ships to every browser —
   * so this is not a secret; the App Certificate never leaves the server. Optional because a
   * provider that encodes everything in the token needs no such value and leaves it undefined.
   */
  publicAppId?(): string | undefined;
}
