/* eslint-disable no-console */
/**
 * Manual smoke test for per-conversation-area chat buffers, run against a live townService.
 *
 * It plays two fake players (alice, bob) over socket.io + REST — no frontend needed:
 *   1. creates a private town on the indoors map
 *   2. starts a session in "Foyer Table 1" (alice) and "Foyer Table 2" (bob)
 *   3. sends one message to each area plus one town-wide message
 *   4. checks each area's history only contains its own message, that area messages are only
 *      delivered to occupants, that a non-occupant can't post into or read another area's chat
 *   5. walks alice out, checks conversationAreaChatCleared fires and the buffer is empty
 *   6. starts a new session at Table 1 and checks no old messages leak in
 *   7. deletes the town
 *
 * Usage (server must already be running, ideally with CHAT_DEBUG=true to watch the [chat] logs):
 *   cd townService && npm run smoke:chat
 *   TOWN_SERVICE_URL=http://localhost:8081 node scripts/chatAreaSmokeTest.mjs
 */
import { io } from 'socket.io-client';

const BASE_URL = process.env.TOWN_SERVICE_URL || 'http://localhost:8081';

// Centers of two conversation areas in frontend/public/assets/tilemaps/indoors.json
const TABLE_1 = { id: 'Foyer Table 1', x: 278, y: 1166 };
const TABLE_2 = { id: 'Foyer Table 2', x: 478, y: 1166 };
const OUTSIDE = { x: 50, y: 50 };

let failures = 0;
const check = (label, condition, detail = '') => {
  if (condition) {
    console.log(`  PASS  ${label}`);
  } else {
    failures += 1;
    console.log(`  FAIL  ${label}${detail ? ` -- ${detail}` : ''}`);
  }
};
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function rest(method, path, { body, headers = {} } = {}) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) {
    throw new Error(`${method} ${path} -> ${response.status} ${await response.text()}`);
  }
  const text = await response.text();
  return text ? JSON.parse(text) : undefined;
}

function joinTown(townID, userName) {
  return new Promise((resolve, reject) => {
    const socket = io(BASE_URL, { auth: { townID, userName }, transports: ['websocket'] });
    const timer = setTimeout(() => reject(new Error(`${userName} never received initialize`)), 10000);
    socket.on('connect_error', reject);
    socket.once('initialize', data => {
      clearTimeout(timer);
      resolve({ socket, userName, userID: data.userID, sessionToken: data.sessionToken });
    });
  });
}

const moveTo = (player, { x, y }) =>
  player.socket.emit('playerMovement', { x, y, rotation: 'front', moving: false });

// Deliberately sends a spoofed author and an old timestamp: the server must replace both
const SPOOFED_DATE = '2000-01-01T00:00:00.000Z';
const say = (player, body, interactableID) =>
  player.socket.emit('chatMessage', {
    author: `not-${player.userName}`,
    sid: `${player.userName}-${Date.now()}-${Math.random()}`,
    body,
    dateCreated: SPOOFED_DATE,
    interactableID,
  });

const history = (townID, player, interactableID) =>
  rest(
    'GET',
    `/towns/${townID}/chatMessages${
      interactableID ? `?interactableID=${encodeURIComponent(interactableID)}` : ''
    }`,
    { headers: { 'X-Session-Token': player.sessionToken } },
  );

const startSession = (townID, player, area, topic) =>
  rest('POST', `/towns/${townID}/conversationArea`, {
    headers: { 'X-Session-Token': player.sessionToken },
    body: { id: area.id, topic, occupants: [] },
  });

const bodies = messages => messages.map(m => m.body);

async function main() {
  console.log(`Using townService at ${BASE_URL}`);
  const { townID, townUpdatePassword } = await rest('POST', '/towns', {
    body: { friendlyName: 'chat-smoke-test', isPubliclyListed: false },
  });
  console.log(`Created town ${townID}`);

  const alice = await joinTown(townID, 'alice');
  const bob = await joinTown(townID, 'bob');
  const clearedEvents = [];
  bob.socket.on('conversationAreaChatCleared', id => clearedEvents.push(id));
  const received = { alice: [], bob: [] };
  alice.socket.on('chatMessage', m => received.alice.push(m.body));
  bob.socket.on('chatMessage', m => received.bob.push(m.body));

  try {
    console.log('\n[1] Start sessions at both tables');
    moveTo(alice, TABLE_1);
    moveTo(bob, TABLE_2);
    await sleep(200);
    await startSession(townID, alice, TABLE_1, 'table one talk');
    await startSession(townID, bob, TABLE_2, 'table two talk');

    console.log('\n[2] Send one message per area plus one town-wide');
    say(alice, 'hello from table 1', TABLE_1.id);
    say(bob, 'hello from table 2', TABLE_2.id);
    say(alice, 'hello whole town', undefined);
    await sleep(200);

    const t1 = await history(townID, alice, TABLE_1.id);
    const t2 = await history(townID, bob, TABLE_2.id);
    const town = await history(townID, alice, undefined);
    check('Table 1 history has only its message', JSON.stringify(bodies(t1)) === '["hello from table 1"]', JSON.stringify(bodies(t1)));
    check('Table 2 history has only its message', JSON.stringify(bodies(t2)) === '["hello from table 2"]', JSON.stringify(bodies(t2)));
    check('Town-wide history has only the town message', JSON.stringify(bodies(town)) === '["hello whole town"]', JSON.stringify(bodies(town)));

    console.log('\n[2a] Server-side sender stamping');
    const [t1Stored] = t1;
    const [t2Stored] = t2;
    check('Stored author is the real sender, not the spoofed one', t1Stored?.author === 'alice' && t2Stored?.author === 'bob', JSON.stringify([t1Stored?.author, t2Stored?.author]));
    check('Stored timestamp is the server receipt time, not the spoofed one', t1Stored && t1Stored.dateCreated !== SPOOFED_DATE && Date.now() - Date.parse(t1Stored.dateCreated) < 60000, t1Stored?.dateCreated);
    check('Town-wide message is stamped too', town[0]?.author === 'alice' && town[0]?.dateCreated !== SPOOFED_DATE, JSON.stringify(town[0]));

    console.log('\n[2b] Privacy: delivery, spoofing, and history access');
    check('Alice received her Table 1 message', received.alice.includes('hello from table 1'));
    check('Bob did NOT receive the Table 1 message', !received.bob.includes('hello from table 1'), JSON.stringify(received.bob));
    check('Alice did NOT receive the Table 2 message', !received.alice.includes('hello from table 2'), JSON.stringify(received.alice));
    check('Both received the town-wide message', received.alice.includes('hello whole town') && received.bob.includes('hello whole town'));
    say(bob, 'spoofed into table 1', TABLE_1.id); // bob is at Table 2
    await sleep(200);
    const t1AfterSpoof = await history(townID, alice, TABLE_1.id);
    check('Spoofed message from a non-occupant is rejected', !bodies(t1AfterSpoof).includes('spoofed into table 1') && !received.alice.includes('spoofed into table 1'), JSON.stringify(bodies(t1AfterSpoof)));
    const t1AsBob = await history(townID, bob, TABLE_1.id);
    check('Non-occupant cannot fetch Table 1 history', t1AsBob.length === 0, JSON.stringify(bodies(t1AsBob)));

    console.log('\n[3] Alice (last occupant) leaves Table 1');
    moveTo(alice, OUTSIDE);
    await sleep(300);
    check('conversationAreaChatCleared received for Table 1', clearedEvents.includes(TABLE_1.id), JSON.stringify(clearedEvents));
    check('No clear event for Table 2 (bob still there)', !clearedEvents.includes(TABLE_2.id));
    const t1AfterLeave = await history(townID, alice, TABLE_1.id);
    check('Table 1 buffer is empty after teardown', t1AfterLeave.length === 0, JSON.stringify(bodies(t1AfterLeave)));
    const t2AfterLeave = await history(townID, bob, TABLE_2.id);
    check('Table 2 buffer is untouched', t2AfterLeave.length === 1, JSON.stringify(bodies(t2AfterLeave)));

    console.log('\n[4] New session at Table 1');
    moveTo(alice, TABLE_1);
    await sleep(200);
    await startSession(townID, alice, TABLE_1, 'second session');
    say(alice, 'fresh start', TABLE_1.id);
    await sleep(200);
    const t1New = await history(townID, alice, TABLE_1.id);
    check('New session only sees new messages', JSON.stringify(bodies(t1New)) === '["fresh start"]', JSON.stringify(bodies(t1New)));
  } finally {
    alice.socket.disconnect();
    bob.socket.disconnect();
    await rest('DELETE', `/towns/${townID}`, {
      headers: { 'X-CoveyTown-Password': townUpdatePassword },
    }).catch(err => console.log(`(cleanup) could not delete town: ${err.message}`));
  }

  console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) failed.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
