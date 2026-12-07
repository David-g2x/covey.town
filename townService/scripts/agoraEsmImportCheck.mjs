/* eslint-disable no-console */
/**
 * Credential-free ESM import check for the Agora video client. Safe to run in CI.
 *
 * The problem this exists for: `agora-token` is CommonJS and publishes no `exports` map, so
 * under the native ESM the server actually runs ("type": "module" plus ts-node/esm) only the
 * default import works.
 *
 *   import { RtcRole, RtcTokenBuilder } from 'agora-token';  // SyntaxError at startup
 *   import agoraToken from 'agora-token';                    // correct
 *
 * Jest transpiles to CommonJS and happily accepts the named form, so **no unit test can catch
 * this**. The whole suite passes while the server cannot boot. That is not hypothetical: it is
 * how the bug was originally found, by starting the server, not by running tests.
 *
 * `agora:check` also covers the import, but it mints a real token and calls `process.exit(1)`
 * when AGORA_APP_ID / AGORA_APP_CERTIFICATE are absent, so it cannot run on a pull request. This
 * check deliberately touches no credentials and asserts nothing that depends on them, so it runs
 * on every PR, including forks.
 *
 * Usage, from townService:
 *   npm run agora:esm-check
 *
 * Needs no .env, no network, and no `prestart` - AgoraVideo.ts imports only dotenv, agora-token
 * and two local modules. Note it does depend on `node --loader ts-node/esm`, which breaks on
 * Node >= 18.20.8 (ESM loader hooks moved off-thread); CI pins Node 16.
 */

let failures = 0;

/** Reports one check, in the pass/fail shape the other scripts use, and remembers any failure */
function check(ok, label, detail = '') {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'}  ${label}${detail ? ` - ${detail}` : ''}`);
  if (!ok) {
    failures += 1;
  }
}

console.log('\n[1] Importing agora-token the way AgoraVideo.ts does');
let agoraToken;
try {
  agoraToken = (await import('agora-token')).default;
  check(Boolean(agoraToken), 'the default import resolves to the module');
} catch (err) {
  check(false, 'agora-token could not be imported under native ESM', err.message);
}

if (agoraToken) {
  // These two are exactly what a named import would have destructured. Reaching them off the
  // default export is the thing that has to keep working.
  check(
    typeof agoraToken.RtcTokenBuilder?.buildTokenWithUserAccount === 'function',
    'RtcTokenBuilder.buildTokenWithUserAccount is reachable',
  );
  check(agoraToken.RtcRole?.PUBLISHER !== undefined, 'RtcRole.PUBLISHER is reachable');
}

console.log('\n[2] Loading src/lib/AgoraVideo.ts under native ESM, as the server does');
let AgoraVideo;
try {
  AgoraVideo = (await import('../src/lib/AgoraVideo.ts')).default;
  check(true, 'src/lib/AgoraVideo.ts imports cleanly');
} catch (err) {
  check(false, 'src/lib/AgoraVideo.ts failed to load', err.message);
  console.error(
    '\nThe server would not start with this. A named import of a CommonJS package is the\n' +
      'usual cause; jest would still pass, because jest transpiles to CommonJS.\n',
  );
}

console.log('\n[3] Checking the surface Town.ts calls, without minting anything');
if (AgoraVideo) {
  check(typeof AgoraVideo.getInstance === 'function', 'AgoraVideo.getInstance is a function');
  let instance;
  try {
    // Constructing is credential-free by design: missing credentials log and fall back to the
    // "missing" placeholder rather than throwing, which is what lets CI run without secrets.
    instance = AgoraVideo.getInstance();
    check(Boolean(instance), 'getInstance() returns a client without credentials present');
  } catch (err) {
    check(false, 'getInstance() threw without credentials', err.message);
  }
  if (instance) {
    check(typeof instance.getTokenForTown === 'function', 'getTokenForTown is a function');
    check(typeof instance.publicAppId === 'function', 'publicAppId is a function');
  }
}

console.log(
  `\n${failures === 0 ? 'PASS' : `FAIL (${failures})`}: ${
    failures === 0
      ? 'the Agora client loads under the ESM the server runs'
      : 'see the FAIL lines above'
  }\n`,
);
process.exit(failures === 0 ? 0 : 1);
