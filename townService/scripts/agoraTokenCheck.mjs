/* eslint-disable no-console */
/**
 * Live credential check for the Agora video migration.
 *
 * `AgoraVideo.test.ts` can prove the shape of a token but not that Agora accepts it: a unit test
 * would have to compute the signature the same way the code under test does, so it would agree
 * with a wrong implementation. This script closes that gap in two ways.
 *
 *   [1] It imports `src/lib/AgoraVideo.ts` under NATIVE ESM, which is how the server runs
 *       ("type": "module" plus ts-node/esm). Jest transpiles to CommonJS, so no unit test can
 *       catch a bad import of the CommonJS `agora-token` package - and a bad import crashes the
 *       server at startup, not at the first join. Reaching step [2] at all proves the import.
 *   [2] It mints a real token from the real credentials and prints the four values Agora's own
 *       web demo asks for, so the token can be handed to Agora and either accepted or rejected.
 *
 * Usage, from townService, on Node 18.12.0:
 *   node --loader ts-node/esm scripts/agoraTokenCheck.mjs [channelName]
 *
 * Reads AGORA_APP_ID and AGORA_APP_CERTIFICATE from townService/.env. The App Certificate is a
 * secret and is never printed: only whether it is set and well formed.
 */

const SAMPLE_PLAYER_ID = 'agoraTokenCheck-player-1';
const HEX_32 = /^[0-9a-f]{32}$/i;
const WEB_DEMO_URL = 'https://webdemo.agora.io/basicVideoCall/index.html';

let failures = 0;

/** Reports one check, in the pass/fail shape e2eTest.mjs uses, and remembers any failure */
function check(ok, label, detail = '') {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? ` - ${detail}` : ''}`);
  if (!ok) {
    failures += 1;
  }
}

const channel = process.argv[2] || 'agoraTokenCheck-town';

console.log('\n[1] Loading the real AgoraVideo under native ESM (the way the server loads it)');
let AgoraVideo;
try {
  AgoraVideo = (await import('../src/lib/AgoraVideo.ts')).default;
  check(true, 'src/lib/AgoraVideo.ts imports cleanly under ESM');
} catch (err) {
  check(false, 'src/lib/AgoraVideo.ts failed to load under ESM', err.message);
  console.error(
    '\nThe server would not start with this. A named import of a CommonJS package is the\n' +
      'usual cause; jest would still pass, because jest transpiles to CommonJS.\n',
  );
  process.exit(1);
}

console.log('\n[2] Credentials in townService/.env');
const appID = process.env.AGORA_APP_ID;
const appCertificate = process.env.AGORA_APP_CERTIFICATE;
check(Boolean(appID), 'AGORA_APP_ID is set');
check(Boolean(appCertificate), 'AGORA_APP_CERTIFICATE is set');
if (!appID || !appCertificate) {
  console.error(
    '\nAdd both to townService/.env (which is gitignored), from the Agora console:\n' +
      '  AGORA_APP_ID=...\n  AGORA_APP_CERTIFICATE=...\n' +
      'then run this again. Without them the server returns the token "missing" and video is off.\n',
  );
  process.exit(1);
}
// Agora issues both as 32 hex characters. A pasted-in quote or stray space shows up here rather
// than as an opaque rejection when a player tries to join.
check(HEX_32.test(appID), 'AGORA_APP_ID is 32 hex characters', `got ${appID.length} chars`);
check(
  HEX_32.test(appCertificate),
  'AGORA_APP_CERTIFICATE is 32 hex characters',
  `got ${appCertificate.length} chars`,
);

console.log('\n[3] Minting a token with the real credentials');
const agora = AgoraVideo.getInstance();
const token = await agora.getTokenForTown(channel, SAMPLE_PLAYER_ID);
check(token !== 'missing', 'a token was issued rather than the "missing" placeholder');
check(token.startsWith('007'), 'the token carries the AccessToken2 version prefix 007');
check(token.length > 32, 'the token is not a stub', `${token.length} chars`);
// There used to be two `token !== otherToken` checks here, for a different player and a
// different town. They were worthless: AccessToken2 mixes a random salt into every token, so two
// tokens differ even when built from identical inputs, and the checks passed however wrong the
// binding was. What the channel and account binding is actually worth proving against is the
// live service, which step [4] does - Agora rejects a token whose channel or user account does
// not match what the client joins with. The unit tests assert the builder arguments directly.

console.log('\n[4] Hand these to Agora to confirm it accepts the token');
console.log(`      App ID:   ${appID}`);
console.log(`      Channel:  ${channel}`);
console.log(`      User ID:  ${SAMPLE_PLAYER_ID}   (a string user account, not a numeric UID)`);
console.log(`      Token:    ${token}`);
console.log(`\n    Paste them into ${WEB_DEMO_URL}`);
console.log('    The User ID field must be the string above, exactly: the token is minted against');
console.log('    the Covey.Town playerID so that a video participant\'s identity is the player.');
console.log('    Joining means Agora accepted a token this server minted, which is the only');
console.log('    proof that matters. "invalid token" or "dynamic use static key" means it did');
console.log('    not: check that the App Certificate belongs to this same App ID, and that the');
console.log('    project has App Certificate enabled in the Agora console.');
console.log('    The token expires 1 hour after it was minted, so do this now, not tomorrow.');

console.log(
  `\n${failures === 0 ? 'PASS' : `FAIL (${failures})`}: ${failures === 0 ? 'all local checks passed' : 'see the FAIL lines above'}\n`,
);
process.exit(failures === 0 ? 0 : 1);
