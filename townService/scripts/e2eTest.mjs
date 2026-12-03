/* eslint-disable no-console */
/**
 * Task 4.7: full-system multi-player end-to-end test, run against a live townService.
 *
 * Plays three fake players (alice, bob, carol) over socket.io + REST, with no frontend, and
 * covers the three NPC user stories end to end:
 *
 *   [1] Story 1  the owner's npcConfig reaches every joining player; a town created without one
 *                gets the documented defaults
 *   [2] Patrol   npcUpdated arrives with the guide moving while nobody is chatting
 *   [3] Story 2  the chat lifecycle: start in range -> 'facing-player' turned toward the player;
 *                walk away -> npcChatClosed and the patrol moving again; disconnect mid-chat ->
 *                the same; two chatters, one leaves -> still stopped
 *   [4] Story 2  recommendations: an empty town answers 'town_quiet'; with a live conversation
 *                area, that area is what gets recommended; an interest nothing matches gets a
 *                'follow_up' question; a 9th request in one conversation gets 'turn_limit'
 *   [5] Story 3  area chat reaches only occupants and is server-stamped; the last player leaving
 *                clears it; the active area is listed; a late joiner gets a catch-up, a player
 *                who was there from the start gets 'nothing_missed', and a second request inside
 *                the 30s cooldown is rate limited
 *
 * Every check prints PASS, FAIL or SKIP. The process exits non-zero if anything FAILed, and the
 * towns it created are deleted even when a check throws.
 *
 * Three of the replies are worded by Claude. Whether that works depends on the **server's**
 * ANTHROPIC_API_KEY (townService loads one from townService/.env via dotenv), which this script
 * cannot see from its own process, so it accepts the worded status or 'llm_unavailable' and
 * reports which path the server actually took. The statuses that matter for routing —
 * 'town_quiet', 'no_longer_active', 'turn_limit', 'nothing_missed', 'rate_limited',
 * 'no_active_area' — are all decided before the LLM is called, so they are checked either way.
 *
 * Usage (the server must already be running):
 *   cd townService && npm start          # in another terminal
 *   cd townService && npm run e2e
 *   TOWN_SERVICE_URL=http://localhost:8081 node scripts/e2eTest.mjs
 */
import { io } from 'socket.io-client';

const BASE_URL = process.env.TOWN_SERVICE_URL || 'http://localhost:8081';

/** The guide's id, from TOWN_GUIDE_NPC_ID in townService/src/town/npc/NpcAreaConfig.ts */
const NPC_ID = 'town-guide';
/** Defaults from defaultNpcConfig in townService/src/town/NpcConfig.ts */
const DEFAULT_NPC = {
  name: 'Jane Doe',
  appearance: 'sky-explorer-female',
  personality: 'friendly-helper',
};
/** Centres of two conversation areas in frontend/public/assets/tilemaps/indoors.json */
const TABLE_1 = { id: 'Foyer Table 1', x: 278, y: 1166 };
const TABLE_2 = { id: 'Foyer Table 2', x: 478, y: 1166 };
const OUTSIDE = { x: 50, y: 50 };
/** NPC_CHAT_RADIUS_PX in townService/src/town/Town.ts is 3 tiles; stay well inside it */
const CHAT_RADIUS_PX = 96;
/** MAX_CATCH_UP_BULLETS in townService/src/llm/CatchUpLimits.ts */
const MAX_BULLETS = 5;
/** MAX_NPC_TURNS in townService/src/town/npc/NpcTurnLimiter.ts */
const MAX_NPC_TURNS = 8;

let failures = 0;
let skipped = 0;
const check = (label, condition, detail = '') => {
  if (condition) {
    console.log(`  PASS  ${label}`);
  } else {
    failures += 1;
    console.log(`  FAIL  ${label}${detail ? ` -- ${detail}` : ''}`);
  }
};
const skip = (label, reason) => {
  skipped += 1;
  console.log(`  SKIP  ${label} -- ${reason}`);
};
const note = message => console.log(`        ${message}`);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function rest(method, path, { body, headers = {} } = {}) {
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`${method} ${path} -> ${response.status} ${text}`);
  }
  return text ? JSON.parse(text) : undefined;
}

/** Towns this run created, deleted in the finally block whatever happens */
const createdTowns = [];
async function createTown(friendlyName, npcConfig) {
  const body = { friendlyName, isPubliclyListed: false };
  if (npcConfig) {
    body.npcConfig = npcConfig;
  }
  const created = await rest('POST', '/towns', { body });
  createdTowns.push(created);
  return created;
}

/**
 * Connects a fake player and resolves once the server has sent `initialize`, recording every
 * event the player then receives so checks can assert on them.
 */
function joinTown(townID, userName) {
  return new Promise((resolve, reject) => {
    const socket = io(BASE_URL, { auth: { townID, userName }, transports: ['websocket'] });
    const timer = setTimeout(
      () => reject(new Error(`${userName} never received initialize`)),
      10000,
    );
    socket.on('connect_error', reject);
    socket.once('initialize', data => {
      clearTimeout(timer);
      const player = {
        socket,
        userName,
        userID: data.userID,
        sessionToken: data.sessionToken,
        joinPayload: data,
        npcUpdates: [],
        chatMessages: [],
        chatClosed: [],
        areaChatCleared: [],
      };
      socket.on('npcUpdated', npc => player.npcUpdates.push(npc));
      socket.on('chatMessage', message => player.chatMessages.push(message));
      socket.on('npcChatClosed', npcID => player.chatClosed.push(npcID));
      socket.on('conversationAreaChatCleared', id => player.areaChatCleared.push(id));
      resolve(player);
    });
  });
}

const moveTo = (player, { x, y }) =>
  player.socket.emit('playerMovement', { x, y, rotation: 'front', moving: false });

/** Deliberately spoofs the author and the date: the server must replace both */
const SPOOFED_DATE = '2000-01-01T00:00:00.000Z';
const say = (player, body, interactableID) =>
  player.socket.emit('chatMessage', {
    author: `not-${player.userName}`,
    sid: `${player.userName}-${Date.now()}-${Math.random()}`,
    body,
    dateCreated: SPOOFED_DATE,
    interactableID,
  });

const startConversation = (townID, player, area, topic) =>
  rest('POST', `/towns/${townID}/conversationArea`, {
    headers: { 'X-Session-Token': player.sessionToken },
    body: { id: area.id, topic, occupants: [] },
  });

const recommend = (townID, player, body = {}) =>
  rest('POST', `/towns/${townID}/npcs/${NPC_ID}/recommendation`, {
    headers: { 'X-Session-Token': player.sessionToken },
    body,
  });

const listConversationAreas = (townID, player) =>
  rest('GET', `/towns/${townID}/npcs/${NPC_ID}/conversationAreas`, {
    headers: { 'X-Session-Token': player.sessionToken },
  });

const catchUp = (townID, player, interactableID) =>
  rest('POST', `/towns/${townID}/npcs/${NPC_ID}/catchUp`, {
    headers: { 'X-Session-Token': player.sessionToken },
    body: { interactableID },
  });

/** The most recent NPC snapshot this player saw, or the one from its join payload */
const latestNpc = player =>
  player.npcUpdates.length > 0
    ? player.npcUpdates[player.npcUpdates.length - 1]
    : player.joinPayload.npc;

/** Polls until `predicate` holds or the timeout runs out; returns whether it held */
async function waitUntil(predicate, timeoutMs = 4000, stepMs = 50) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return true;
    }
    // eslint-disable-next-line no-await-in-loop
    await sleep(stepMs);
  }
  return predicate();
}

const waitForNpcState = (player, state, timeoutMs = 4000) =>
  waitUntil(() => latestNpc(player)?.state === state, timeoutMs);

/**
 * Walks a player to a point near the guide and opens the chat.
 *
 * The guide is patrolling, so its position is only known from the last npcUpdated. The player
 * is placed `offsetPx` to the east of it: far enough that "facing the player" has one clear
 * answer, and well inside the radius (96px plus the server's half-tile tolerance) even though
 * the guide keeps moving for the few milliseconds until the patrol stops.
 *
 * @returns the point the player was moved to, for the facing check
 */
async function openNpcChat(player, offsetPx = 60) {
  const npc = latestNpc(player);
  const spot = { x: npc.location.x + offsetPx, y: npc.location.y };
  moveTo(player, spot);
  await sleep(120);
  player.socket.emit('npcChatStarted', NPC_ID);
  await sleep(200);
  return spot;
}

/** Straight-line distance between two locations */
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Waits for the patrol to really start again, not just for the state to say that it has.
 *
 * `Town._endNpcChat` broadcasts 'patrolling' with `moving: false` from wherever the guide
 * stopped, and only then calls `startNpcPatrol`. So `waitForNpcState(player, 'patrolling')` on
 * its own passes even if the patrol never restarts — the state is already correct in that
 * first broadcast. A patrol that really resumed produces a *later* update that is patrolling,
 * moving, and somewhere other than where the guide stopped.
 *
 * @param player whose npcUpdated stream to read
 * @param stoppedAt where the guide was while the chat was open
 * @param since how many updates that player had already received when the chat ended, so the
 *              guide's movement from before the chat cannot satisfy the check
 * @returns whether the patrol resumed within the timeout
 */
async function waitForPatrolResumed(player, stoppedAt, since, timeoutMs = 6000) {
  const resumed = () =>
    player.npcUpdates
      .slice(since)
      .some(
        npc =>
          npc.state === 'patrolling' &&
          npc.location.moving === true &&
          distance(npc.location, stoppedAt) > 0,
      );
  await waitUntil(resumed, timeoutMs);
  return resumed();
}

/** The rotation the guide should use to look from `from` towards `to` */
function expectedFacing(from, to) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (Math.abs(dx) > Math.abs(dy)) {
    return dx > 0 ? 'right' : 'left';
  }
  return dy > 0 ? 'front' : 'back';
}

async function main() {
  console.log(`Using townService at ${BASE_URL}`);
  console.log(
    'LLM-backed replies depend on the server\'s ANTHROPIC_API_KEY, which this script cannot see.',
  );
  console.log('Either "ok" or "llm_unavailable" is accepted; the path taken is printed below.');

  const configured = {
    name: 'Guide Gwen',
    appearance: 'tech-friend-male',
    personality: 'witty-sidekick',
  };

  let alice;
  let bob;
  let carol;
  let erin;
  let townID;
  try {
    // ---------------------------------------------------------------- [1] Story 1
    console.log('\n[1] Story 1: the owner configures the guide');
    const town = await createTown(`e2e-configured-${Date.now()}`, configured);
    townID = town.townID;
    const plainTown = await createTown(`e2e-default-${Date.now()}`);

    alice = await joinTown(townID, 'alice');
    bob = await joinTown(townID, 'bob');
    carol = await joinTown(townID, 'carol');

    const joinedNpcs = [alice, bob, carol].map(player => player.joinPayload.npc);
    check(
      'Every joining player receives an NPC in the join payload',
      joinedNpcs.every(npc => npc && npc.id === NPC_ID),
      JSON.stringify(joinedNpcs.map(npc => npc?.id)),
    );
    check(
      'All three players see the same guide name, model and personality',
      new Set(
        joinedNpcs.map(npc => `${npc?.name}|${npc?.appearance}|${npc?.personality}`),
      ).size === 1,
      JSON.stringify(joinedNpcs.map(npc => npc?.name)),
    );
    check(
      "The guide spawns with the owner's name, model and personality",
      joinedNpcs[0]?.name === configured.name &&
        joinedNpcs[0]?.appearance === configured.appearance &&
        joinedNpcs[0]?.personality === configured.personality,
      JSON.stringify(joinedNpcs[0]),
    );

    const dave = await joinTown(plainTown.townID, 'dave');
    const defaultNpc = dave.joinPayload.npc;
    check(
      'A town created without an npcConfig gets the documented defaults',
      defaultNpc?.name === DEFAULT_NPC.name &&
        defaultNpc?.appearance === DEFAULT_NPC.appearance &&
        defaultNpc?.personality === DEFAULT_NPC.personality,
      JSON.stringify(defaultNpc),
    );
    dave.socket.disconnect();

    // ---------------------------------------------------------------- [2] Patrol
    console.log('\n[2] The guide patrols while nobody is chatting');
    const sawMoving = await waitUntil(() =>
      alice.npcUpdates.some(npc => npc.state === 'patrolling' && npc.location.moving === true),
    );
    check('npcUpdated arrives with the guide moving and state "patrolling"', sawMoving);
    const npcPositions = () =>
      new Set(alice.npcUpdates.map(npc => `${npc.location.x},${npc.location.y}`));
    const moved = await waitUntil(() => npcPositions().size > 1);
    check('The guide actually changes position', moved, `${npcPositions().size} distinct positions`);

    // ---------------------------------------------------------------- [3] Story 2 lifecycle
    console.log('\n[3] Story 2: the chat lifecycle stops and releases the guide');
    const npcBeforeChat = latestNpc(alice);
    const aliceSpot = await openNpcChat(alice);
    const faced = await waitForNpcState(alice, 'facing-player');
    check('Starting a chat in range switches the guide to "facing-player"', faced, latestNpc(alice)?.state);
    const facing = latestNpc(alice);
    check(
      'The guide stops moving while it is being talked to',
      facing?.location.moving === false,
      JSON.stringify(facing?.location),
    );
    check(
      'Every player in the town sees the guide stop, not just the chatter',
      await waitForNpcState(bob, 'facing-player'),
      latestNpc(bob)?.state,
    );
    check(
      'The guide barely moved before it stopped',
      distance(npcBeforeChat.location, facing.location) < CHAT_RADIUS_PX * 3,
      `moved ${Math.round(distance(npcBeforeChat.location, facing.location))}px since the last update`,
    );
    // The guide turns toward whoever it is talking to (Task 3.4). Alice stood a clear 60px
    // east of it, so there is exactly one correct rotation. Both positions here are the
    // server's own: the guide's from npcUpdated, alice's from the move that was sent.
    check(
      'The guide is turned toward the player it is talking to',
      facing.location.rotation === expectedFacing(facing.location, aliceSpot),
      `rotation=${facing.location.rotation}, expected=${expectedFacing(facing.location, aliceSpot)}, ` +
        `npc=(${Math.round(facing.location.x)},${Math.round(facing.location.y)}) ` +
        `player=(${Math.round(aliceSpot.x)},${Math.round(aliceSpot.y)})`,
    );
    check(
      'The player really was inside the chat radius',
      distance(facing.location, aliceSpot) <= CHAT_RADIUS_PX,
      `${Math.round(distance(facing.location, aliceSpot))}px apart`,
    );

    console.log('\n[3a] Walking away closes the chat and resumes the patrol');
    const stoppedAt = { ...latestNpc(alice).location };
    const updatesBeforeWalkAway = alice.npcUpdates.length;
    moveTo(alice, OUTSIDE);
    const closed = await waitUntil(() => alice.chatClosed.includes(NPC_ID));
    check('The player who walked away receives npcChatClosed', closed, JSON.stringify(alice.chatClosed));
    check(
      'The guide goes back to "patrolling"',
      await waitForNpcState(alice, 'patrolling'),
      latestNpc(alice)?.state,
    );
    check(
      'The patrol really restarts: a later update is moving, away from where it stopped',
      await waitForPatrolResumed(alice, stoppedAt, updatesBeforeWalkAway),
      `stopped at (${Math.round(stoppedAt.x)},${Math.round(stoppedAt.y)}), last update ` +
        JSON.stringify(latestNpc(alice)?.location),
    );
    check(
      'Nobody else is told their chat closed',
      bob.chatClosed.length === 0 && carol.chatClosed.length === 0,
      JSON.stringify([bob.chatClosed, carol.chatClosed]),
    );

    console.log('\n[3b] Two chatters: the guide stays stopped until the last one leaves');
    await openNpcChat(bob);
    check('The guide stops for the first chatter', await waitForNpcState(bob, 'facing-player'));
    await openNpcChat(carol, -60);
    await sleep(100);
    check(
      'A second chatter does not change the guide state',
      latestNpc(carol)?.state === 'facing-player',
      latestNpc(carol)?.state,
    );
    moveTo(bob, OUTSIDE);
    await sleep(400);
    check(
      'With one chatter left, the guide is still stopped',
      latestNpc(carol)?.state === 'facing-player',
      latestNpc(carol)?.state,
    );
    check('The chatter who left was told to close', bob.chatClosed.includes(NPC_ID));

    console.log('\n[3c] Disconnecting mid-chat releases the guide');
    const stoppedAtDisconnect = { ...latestNpc(alice).location };
    const updatesBeforeDisconnect = alice.npcUpdates.length;
    carol.socket.disconnect();
    check(
      'The guide resumes patrolling after the last chatter disconnects',
      await waitForNpcState(alice, 'patrolling'),
      latestNpc(alice)?.state,
    );
    check(
      'That patrol really restarts too, after a disconnect rather than a walk away',
      await waitForPatrolResumed(alice, stoppedAtDisconnect, updatesBeforeDisconnect),
      `stopped at (${Math.round(stoppedAtDisconnect.x)},${Math.round(stoppedAtDisconnect.y)}), ` +
        `last update ${JSON.stringify(latestNpc(alice)?.location)}`,
    );
    carol = await joinTown(townID, 'carol');

    // ---------------------------------------------------------------- [4] Story 2 recommendation
    console.log('\n[4] Story 2: recommendations');
    moveTo(alice, OUTSIDE);
    moveTo(bob, OUTSIDE);
    await sleep(200);
    const quiet = await recommend(townID, alice, { interests: 'anything fun' });
    check(
      'An empty town answers "town_quiet"',
      quiet.status === 'town_quiet',
      `status=${quiet.status} text=${JSON.stringify(quiet.text)}`,
    );
    check('The quiet reply still carries chat text', typeof quiet.text === 'string' && quiet.text.length > 0);

    moveTo(bob, TABLE_1);
    await sleep(200);
    await startConversation(townID, bob, TABLE_1, 'board games and snacks');
    await sleep(200);
    const recommended = await recommend(townID, alice, { interests: 'board games' });
    note(
      `recommendation by interest: ${recommended.status}` +
        `${recommended.status === 'ok' ? ' (the server reached the LLM)' : ' (no LLM reply)'}`,
    );
    // "board games" matches the topic "board games and snacks", so the engine recommends that
    // area outright ('ok'/'matched'). A follow-up would mean the interest matched nothing, which
    // would be a different bug, so it is not accepted here.
    check(
      'With a live conversation, the recommendation is accepted or falls back cleanly',
      ['ok', 'llm_unavailable'].includes(recommended.status),
      `status=${recommended.status}`,
    );
    if (recommended.status === 'ok') {
      check(
        'The recommended activity is the live conversation area',
        recommended.activity?.interactableID === TABLE_1.id,
        JSON.stringify(recommended.activity),
      );
    } else {
      note('The server produced no LLM reply, so the wording came from the fallback and no');
      note('activity is returned; the choice itself is covered by RecommendationEngine tests.');
      check(
        'The fallback reply still carries chat text',
        typeof recommended.text === 'string' && recommended.text.length > 0,
      );
    }
    // Naming an area that is not a live activity is decided before the LLM is called, so this
    // asserts the server really consults the town's current activities even without an API key.
    const stale = await recommend(townID, alice, { interactableID: TABLE_2.id });
    check(
      'Asking for an activity that is not live answers "no_longer_active"',
      stale.status === 'no_longer_active',
      `status=${stale.status}`,
    );
    const picked = await recommend(townID, alice, { interactableID: TABLE_1.id });
    note(`picking the live area gave: ${picked.status}`);
    check(
      'Picking the live area is accepted, or falls back cleanly',
      ['ok', 'llm_unavailable'].includes(picked.status),
      `status=${picked.status}`,
    );
    if (picked.status === 'ok') {
      check(
        'The reply names the area that was picked',
        picked.activity?.interactableID === TABLE_1.id,
        JSON.stringify(picked.activity),
      );
    } else {
      skip(
        'The reply names the area that was picked',
        'the server produced no LLM reply: the activity is only returned on the "ok" path',
      );
    }
    // Nothing live matches this, so decideRecommendation parses keywords, matches none of them,
    // and offers the most popular activity instead as a question ('follow_up'). The wording is
    // the LLM's, so a server without a key falls back the same way it does above.
    const unmatched = await recommend(townID, alice, { interests: 'underwater basket weaving' });
    note(`an interest that matches nothing gave: ${unmatched.status}`);
    check(
      'An interest that matches nothing live asks a follow-up question instead',
      ['follow_up', 'llm_unavailable'].includes(unmatched.status),
      `status=${unmatched.status} text=${JSON.stringify(unmatched.text)}`,
    );
    if (unmatched.status === 'follow_up') {
      // checkedReply falls back to followUpText unless the LLM's reply contains a question
      // mark, so a follow-up always ends up being a question whatever the model wrote.
      check(
        'The follow-up offers the live area, as a question',
        unmatched.activity?.interactableID === TABLE_1.id && unmatched.text.includes('?'),
        `activity=${JSON.stringify(unmatched.activity)} text=${JSON.stringify(unmatched.text)}`,
      );
    } else {
      skip(
        'The follow-up offers the live area, as a question',
        'the server produced no LLM reply: "follow_up" is only reached on the worded path',
      );
    }

    // ---- The turn cap (#72). A turn is taken in NpcController before the LLM is called and is
    // only refunded when the reply is 'llm_unavailable'; Town._endNpcChat resets the count
    // whenever a chat with the guide starts or ends. So a player who has never opened a guide
    // chat starts at zero, and 'no_longer_active' — decided before the LLM, so never refunded —
    // spends exactly one turn per request whether or not the server has an API key. alice has
    // already spent turns above, hence a fresh player.
    erin = await joinTown(townID, 'erin');
    const spentTurns = [];
    for (let turn = 0; turn < MAX_NPC_TURNS; turn += 1) {
      // eslint-disable-next-line no-await-in-loop
      const answered = await recommend(townID, erin, { interactableID: TABLE_2.id });
      spentTurns.push(answered.status);
    }
    check(
      `The first ${MAX_NPC_TURNS} turns are all answered`,
      spentTurns.every(status => status === 'no_longer_active'),
      `statuses=${JSON.stringify(spentTurns)}`,
    );
    const capped = await recommend(townID, erin, { interactableID: TABLE_2.id });
    check(
      `The guide stops recommending after ${MAX_NPC_TURNS} turns ("turn_limit")`,
      capped.status === 'turn_limit',
      `status=${capped.status}`,
    );
    check(
      'The turn-limit reply still carries chat text',
      typeof capped.text === 'string' && capped.text.length > 0,
      JSON.stringify(capped.text),
    );
    // Out of the way before [5], which counts area occupants
    erin.socket.disconnect();
    erin = undefined;

    // ---------------------------------------------------------------- [5] Story 3
    console.log('\n[5] Story 3: area chat, listing and catch-up');
    // bob is already at Table 1 with a topic set. alice joins to receive, carol joins later.
    moveTo(alice, TABLE_1);
    await sleep(250);
    say(bob, 'first thing bob said', TABLE_1.id);
    say(alice, 'alice replies', TABLE_1.id);
    await sleep(300);

    const bodiesOf = player => player.chatMessages.map(message => message.body);
    check(
      'Both occupants receive the area messages',
      bodiesOf(alice).includes('first thing bob said') && bodiesOf(bob).includes('alice replies'),
      JSON.stringify([bodiesOf(alice), bodiesOf(bob)]),
    );
    check(
      'A player outside the area receives none of them',
      !bodiesOf(carol).includes('first thing bob said') && !bodiesOf(carol).includes('alice replies'),
      JSON.stringify(bodiesOf(carol)),
    );
    const delivered = alice.chatMessages.find(message => message.body === 'first thing bob said');
    check(
      'The author is stamped by the server, not taken from the client',
      delivered?.author === 'bob',
      `author=${delivered?.author}`,
    );
    check(
      'The timestamp is stamped by the server too',
      delivered && delivered.dateCreated !== SPOOFED_DATE,
      `dateCreated=${delivered?.dateCreated}`,
    );

    console.log('\n[5a] The active conversation is listed for the guide');
    const areas = await listConversationAreas(townID, alice);
    const listed = areas.find(area => area.interactableID === TABLE_1.id);
    check('The active area appears in the listing', Boolean(listed), JSON.stringify(areas));
    check('It carries the topic that was set', listed?.topic === 'board games and snacks', listed?.topic);
    check(
      'It reports its occupants by userName',
      listed?.playerNames?.includes('alice') && listed?.playerNames?.includes('bob'),
      JSON.stringify(listed?.playerNames),
    );
    check('It counts the retained messages', listed?.messageCount >= 2, `messageCount=${listed?.messageCount}`);

    console.log('\n[5b] Catch-up for a player who arrived late');
    moveTo(carol, TABLE_1);
    await sleep(300);
    const lateCatchUp = await catchUp(townID, carol, TABLE_1.id);
    note(`catch-up status for the late joiner: ${lateCatchUp.status}`);
    check(
      'A late joiner gets a summary, or falls back cleanly',
      ['ok', 'llm_unavailable'].includes(lateCatchUp.status),
      `status=${lateCatchUp.status}`,
    );
    check(
      'The reply names the area it summarised',
      lateCatchUp.interactableID === TABLE_1.id,
      lateCatchUp.interactableID,
    );
    if (lateCatchUp.status === 'ok') {
      check('It covers a window that starts when the topic was set', typeof lateCatchUp.windowStart === 'number');
      const bullets = lateCatchUp.bullets ?? [];
      note(`bullets returned: ${bullets.length}`);
      // The service caps bullets at MAX_CATCH_UP_BULLETS and sets no minimum, so a short
      // transcript may legitimately produce none. Asserting a count here would make this check
      // depend on what the model decided to write.
      check(
        'It returns a bullets array within the documented cap',
        Array.isArray(lateCatchUp.bullets) && bullets.length <= MAX_BULLETS,
        `bullets=${JSON.stringify(lateCatchUp.bullets)}`,
      );
      // The attribution rule is the part worth pinning: raisedBy may only contain userNames the
      // server stamped, never a name the model invented or lifted from message text.
      const everyone = ['alice', 'bob', 'carol'];
      check(
        'Every bullet is attributed only to real players',
        bullets.every(
          bullet =>
            Array.isArray(bullet.raisedBy) &&
            bullet.raisedBy.every(name => everyone.includes(name)),
        ),
        JSON.stringify(bullets.map(bullet => bullet.raisedBy)),
      );
    } else {
      note('The server produced no LLM reply, so there is no summary text; the window and');
      note('bullet shaping are covered by CatchUpService unit tests.');
    }

    console.log('\n[5c] A second request inside the cooldown is rate limited');
    const second = await catchUp(townID, carol, TABLE_1.id);
    check(
      'The second catch-up within 30s is rate limited',
      second.status === 'rate_limited',
      `status=${second.status}`,
    );
    check(
      'It says how long to wait',
      typeof second.retryAfterSec === 'number' && second.retryAfterSec > 0 && second.retryAfterSec <= 30,
      `retryAfterSec=${second.retryAfterSec}`,
    );

    console.log('\n[5d] A player who was there from the start missed nothing');
    const nothing = await catchUp(townID, bob, TABLE_1.id);
    check(
      'A player present since the topic was set gets "nothing_missed"',
      nothing.status === 'nothing_missed',
      `status=${nothing.status}`,
    );
    skip(
      'A long transcript is trimmed before it reaches the LLM',
      'the trimming #73 added only shortens the prompt; CatchUpResponse has no field that reports it',
    );

    console.log('\n[5e] The last player leaving clears the area chat');
    moveTo(alice, OUTSIDE);
    moveTo(bob, OUTSIDE);
    moveTo(carol, OUTSIDE);
    const cleared = await waitUntil(() => carol.areaChatCleared.includes(TABLE_1.id));
    check(
      'conversationAreaChatCleared is broadcast for the emptied area',
      cleared,
      JSON.stringify(carol.areaChatCleared),
    );
    const areasAfter = await listConversationAreas(townID, carol);
    check(
      'The emptied area is no longer listed as active',
      !areasAfter.some(area => area.interactableID === TABLE_1.id),
      JSON.stringify(areasAfter.map(area => area.interactableID)),
    );
    // alice deliberately: carol and bob have each spent their 30s cooldown above, and the
    // limiter is checked before the no-active-area case
    const afterClear = await catchUp(townID, alice, TABLE_2.id);
    check(
      'Catching up on an area with no conversation answers "no_active_area"',
      afterClear.status === 'no_active_area',
      `status=${afterClear.status}`,
    );
  } finally {
    [alice, bob, carol, erin].forEach(player => player?.socket.disconnect());
    // eslint-disable-next-line no-restricted-syntax
    for (const created of createdTowns) {
      // eslint-disable-next-line no-await-in-loop
      await rest('DELETE', `/towns/${created.townID}`, {
        headers: { 'X-CoveyTown-Password': created.townUpdatePassword },
      }).catch(err => console.log(`(cleanup) could not delete ${created.townID}: ${err.message}`));
    }
    console.log(`\n(cleanup) deleted ${createdTowns.length} town(s)`);
  }

  console.log(
    `\n${failures === 0 ? 'All checks passed' : `${failures} check(s) FAILED`}` +
      `${skipped > 0 ? `, ${skipped} skipped` : ''}.`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
