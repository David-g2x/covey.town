/* eslint-disable no-console */
/**
 * Manual smoke test for conversation-area chat routing, run against a live townService.
 *
 * It plays two fake players (alice, bob) over socket.io + REST — no frontend needed:
 *   1. creates a private town on the indoors map
 *   2. starts a session in "Foyer Table 1" (alice) and "Foyer Table 2" (bob)
 *   3. sends one message to each area plus one town-wide message, and checks area messages
 *      are only delivered to that area's occupants
 *   4. checks area messages are never kept in (or served from) the town-wide log
 *   5. checks a non-occupant cannot post into another area
 *   6. walks alice out and checks she stops receiving area chat
 *   7. deletes the town
 *
 * Per-area history and session cleanup belong to the conversation chat buffer (Task 2.8) and are
 * not covered here.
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
  const received = { alice: [], bob: [] };
  const receivedMessages = { alice: [], bob: [] };
  alice.socket.on('chatMessage', m => {
    received.alice.push(m.body);
    receivedMessages.alice.push(m);
  });
  bob.socket.on('chatMessage', m => {
    received.bob.push(m.body);
    receivedMessages.bob.push(m);
  });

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

    console.log('\n[3] Delivery is private to each area');
    check('Alice received her Table 1 message', received.alice.includes('hello from table 1'));
    check('Bob received his Table 2 message', received.bob.includes('hello from table 2'));
    check('Bob did NOT receive the Table 1 message', !received.bob.includes('hello from table 1'), JSON.stringify(received.bob));
    check('Alice did NOT receive the Table 2 message', !received.alice.includes('hello from table 2'), JSON.stringify(received.alice));
    check('Both received the town-wide message', received.alice.includes('hello whole town') && received.bob.includes('hello whole town'));

    console.log('\n[3a] Server-side sender stamping');
    const t1Delivered = receivedMessages.alice.find(m => m.body === 'hello from table 1');
    const t2Delivered = receivedMessages.bob.find(m => m.body === 'hello from table 2');
    check('Delivered author is the real sender, not the spoofed one', t1Delivered?.author === 'alice' && t2Delivered?.author === 'bob', JSON.stringify([t1Delivered?.author, t2Delivered?.author]));
    check('Delivered time is the server receipt time, not the spoofed one', t1Delivered && t1Delivered.dateCreated !== SPOOFED_DATE && Date.now() - Date.parse(t1Delivered.dateCreated) < 60000, t1Delivered?.dateCreated);

    console.log('\n[4] Area messages stay out of the town-wide log');
    const town = await history(townID, alice, undefined);
    check('Town-wide history has only the town message', JSON.stringify(bodies(town)) === '["hello whole town"]', JSON.stringify(bodies(town)));
    check('Town-wide message is stamped too', town[0]?.author === 'alice' && town[0]?.dateCreated !== SPOOFED_DATE, JSON.stringify(town[0]));
    const t1 = await history(townID, alice, TABLE_1.id);
    check('No Table 1 history is served from the town-wide log', t1.length === 0, JSON.stringify(bodies(t1)));

    console.log('\n[5] Posting into an area you are not in is rejected');
    say(bob, 'spoofed into table 1', TABLE_1.id); // bob is at Table 2
    await sleep(200);
    check('Alice did NOT receive the spoofed message', !received.alice.includes('spoofed into table 1'), JSON.stringify(received.alice));
    const townAfterSpoof = await history(townID, alice, undefined);
    check('Spoofed message was not logged town-wide either', !bodies(townAfterSpoof).includes('spoofed into table 1'));

    console.log('\n[6] Joining and leaving an area starts and stops delivery');
    moveTo(alice, OUTSIDE); // leave Table 1
    await sleep(200);
    moveTo(alice, { x: TABLE_2.x + 10, y: TABLE_2.y }); // join bob at Table 2
    await sleep(200);
    say(bob, 'welcome alice', TABLE_2.id);
    await sleep(200);
    check('Alice receives Table 2 chat after joining', received.alice.includes('welcome alice'), JSON.stringify(received.alice));
    moveTo(alice, OUTSIDE);
    await sleep(200);
    say(bob, 'after alice left', TABLE_2.id);
    await sleep(200);
    check('Alice stops receiving Table 2 chat after leaving', !received.alice.includes('after alice left'), JSON.stringify(received.alice));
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
