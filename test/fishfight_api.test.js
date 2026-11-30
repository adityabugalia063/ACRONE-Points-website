import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createTestRouter, dispatch, generateHmacHeaders } from './testHelper.js';
import { ensureDbReady, execute, queryOne } from '../server/db/index.js';
import { config } from '../server/config.js';
import { PlayerService } from '../server/services/playerService.js';
import { FishFightAuthService } from '../server/services/fishFightAuthService.js';
import { InventoryService } from '../server/services/inventoryService.js';
import { WaterCastleService } from '../server/services/waterCastleService.js';

async function authenticateTestPlayer(player, googleSub) {
  await FishFightAuthService.linkAndVerifyAccount({
    googleSub,
    channelId: player.youtubeChannelId || player.youtube_channel_id,
    email: `${googleSub}@example.com`
  });
  const token = FishFightAuthService.createSessionToken(player, googleSub);
  return { cookie: `goti_session=${encodeURIComponent(token)}` };
}

test.before(async () => {
  await ensureDbReady();
});

test('Fish Fight API - Combat Catalog and Combos Endpoints', async () => {
  const router = createTestRouter();

  // 1. GET /api/v1/fishfight/combat-catalog
  const catRes = await dispatch(router, {
    method: 'GET',
    url: '/api/v1/fishfight/combat-catalog'
  });
  assert.equal(catRes.status, 200);
  assert.equal(catRes.json.count, 60, 'Catalog should contain 60 fish combat configs');
  assert.ok(catRes.json.items.length >= 60);

  const sampleFish = catRes.json.items.find(f => f.itemId === 'fish_abyssal_angler');
  assert.ok(sampleFish, 'fish_abyssal_angler must be present');
  assert.ok(sampleFish.baseStats.hp > 0);
  assert.ok(sampleFish.baseStats.attack > 0);
  assert.ok(sampleFish.specialAbility);
  assert.ok(sampleFish.existingImagePath.includes('fish_abyssal_angler.svg'));
  assert.ok(sampleFish.modelPath.includes('fish_abyssal_angler.glb'));

  // 2. GET /api/v1/fishfight/combos
  const comboRes = await dispatch(router, {
    method: 'GET',
    url: '/api/v1/fishfight/combos'
  });
  assert.equal(comboRes.status, 200);
  assert.equal(comboRes.json.count, 6, 'Combos should contain 6 synergy combos');
  assert.ok(comboRes.json.combos.length === 6);
  assert.ok(comboRes.json.combos[0].requiredFish.length >= 2);
});

test('Fish Fight API - Bot Command Gateway (!fishfight) and Safe Challenge DTO', async () => {
  const router = createTestRouter();
  const p1Channel = 'UC_BOT_P1_' + Date.now();
  const p2Channel = 'UC_BOT_P2_' + Date.now();

  // Create challenger and opponent in DB
  const p1 = await PlayerService.upsertPlayer({
    youtubeChannelId: p1Channel,
    displayName: 'BotChallenger',
    avatarUrl: 'https://example.com/p1.png'
  });
  const p2 = await PlayerService.upsertPlayer({
    youtubeChannelId: p2Channel,
    displayName: 'BotOpponent',
    avatarUrl: 'https://example.com/p2.png'
  });

  // Call bot challenge endpoint with HMAC signature
  const botBody = {
    youtubeChannelId: p1Channel,
    displayName: 'BotChallenger',
    targetYoutubeChannelId: p2Channel,
    stakeAmount: 500
  };
  const headers = generateHmacHeaders(botBody);

  const botRes = await dispatch(router, {
    method: 'POST',
    url: '/api/v1/bot/fishfight/challenge',
    headers: {
      ...headers,
      'content-type': 'application/json'
    },
    body: botBody
  });

  assert.equal(botRes.status, 200);
  assert.equal(botRes.json.success, true);
  assert.ok(botRes.json.token);
  assert.ok(botRes.json.challengeUrl.includes(botRes.json.token));
  assert.equal(botRes.json.stakeAmount, 500);

  const token = botRes.json.token;

  // Safe Challenge Preview DTO
  const prevRes = await dispatch(router, {
    method: 'GET',
    url: `/api/v1/fishfight/challenges/${token}`
  });
  assert.equal(prevRes.status, 200);
  assert.equal(prevRes.json.token, token);
  assert.equal(prevRes.json.challenger.displayName, 'BotChallenger');
  assert.equal(prevRes.json.challenger.publicPlayerId, p1.publicPlayerId);
  // Verify strict privacy guarantees: YouTube Channel ID, Google Sub, and wallet must never leak
  assert.equal(prevRes.json.challenger.youtubeChannelId, undefined);
  assert.equal(prevRes.json.challenger.youtube_channel_id, undefined);
  assert.equal(prevRes.json.challenger.googleSub, undefined);
  assert.equal(prevRes.json.targetPlayer.publicPlayerId, p2.publicPlayerId);
  assert.equal(prevRes.json.targetPlayer.youtubeChannelId, undefined);
});

test('Fish Fight API - Full Match Flow (Create, Accept, Inventory, Lock, Battle Simulation, Replay & Profile)', async () => {
  const router = createTestRouter();
  const ts = Date.now();
  const p1Channel = `UC_FLOW_P1_${ts}`;
  const p2Channel = `UC_FLOW_P2_${ts}`;

  const p1 = await PlayerService.upsertPlayer({
    youtubeChannelId: p1Channel,
    displayName: 'AliceFishMaster',
    avatarUrl: 'https://example.com/alice.png'
  });
  const p2 = await PlayerService.upsertPlayer({
    youtubeChannelId: p2Channel,
    displayName: 'BobSharkKing',
    avatarUrl: 'https://example.com/bob.png'
  });

  const p1Auth = await authenticateTestPlayer({ ...p1, youtubeChannelId: p1Channel }, `sub_flow_p1_${ts}`);
  const p2Auth = await authenticateTestPlayer({ ...p2, youtubeChannelId: p2Channel }, `sub_flow_p2_${ts}`);

  // Give both players fish items in inventory (total 5 fish each)
  await execute(
    'INSERT OR REPLACE INTO player_inventory (player_id, item_id, quantity, first_found_at, last_found_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [p1.id, 'fish_abyssal_angler', 3, ts, ts, ts]
  );
  await execute(
    'INSERT OR REPLACE INTO player_inventory (player_id, item_id, quantity, first_found_at, last_found_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [p1.id, 'fish_anchovy', 2, ts, ts, ts]
  );

  await execute(
    'INSERT OR REPLACE INTO player_inventory (player_id, item_id, quantity, first_found_at, last_found_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [p2.id, 'fish_arowana', 3, ts, ts, ts]
  );
  await execute(
    'INSERT OR REPLACE INTO player_inventory (player_id, item_id, quantity, first_found_at, last_found_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [p2.id, 'fish_atlantic_cod', 2, ts, ts, ts]
  );

  // Set Castle level for p1 to 50 (10% aura)
  await execute(
    'INSERT OR REPLACE INTO water_castles (user_id, castle_level, current_upgrade_contribution, total_goti_spent, created_at, updated_at) VALUES (?, 50, 0, 50000, ?, ?)',
    [p1.id, ts, ts]
  );

  // 0. Unauthenticated challenge creation must fail
  const unauthCreate = await dispatch(router, {
    method: 'POST',
    url: '/api/v1/fishfight/challenges',
    body: { challengerPublicId: p1.publicPlayerId, stakeAmount: 0 }
  });
  assert.equal(unauthCreate.status, 401);

  // 1. Create Challenge via API (session cookie identifies challenger)
  const createRes = await dispatch(router, {
    method: 'POST',
    url: '/api/v1/fishfight/challenges',
    headers: p1Auth,
    body: {
      challengerPublicId: p2.publicPlayerId, // spoofed body must be ignored; session p1 owns it
      targetPlayerId: p2.id,
      stakeAmount: 0
    }
  });
  assert.equal(createRes.status, 201);
  const token = createRes.json.token;
  assert.ok(token);

  // Unauthenticated accept must fail (while public preview succeeds)
  const previewOk = await dispatch(router, {
    method: 'GET',
    url: `/api/v1/fishfight/challenges/${token}`
  });
  assert.equal(previewOk.status, 200);
  const unauthAccept = await dispatch(router, {
    method: 'POST',
    url: `/api/v1/fishfight/challenges/${token}/accept`,
    body: { accepterPublicId: p2.publicPlayerId }
  });
  assert.equal(unauthAccept.status, 401);

  // Challenger cannot accept own challenge (even if spoofing p2 in body)
  const ownAcceptRes = await dispatch(router, {
    method: 'POST',
    url: `/api/v1/fishfight/challenges/${token}/accept`,
    headers: p1Auth,
    body: {
      accepterPublicId: p2.publicPlayerId
    }
  });
  assert.equal(ownAcceptRes.status, 403);

  // 2. Accept Challenge by P2
  const acceptRes = await dispatch(router, {
    method: 'POST',
    url: `/api/v1/fishfight/challenges/${token}/accept`,
    headers: p2Auth,
    body: {}
  });
  assert.equal(acceptRes.status, 200);
  assert.equal(acceptRes.json.success, true);
  const matchId = acceptRes.json.matchId;
  assert.ok(matchId);

  // 3. Inspect Match Status
  const matchRes = await dispatch(router, {
    method: 'GET',
    url: `/api/v1/fishfight/matches/${matchId}`
  });
  assert.equal(matchRes.status, 200);
  assert.equal(matchRes.json.status, 'preparing');
  assert.equal(matchRes.json.p1CastleAura, 10.0);
  assert.equal(matchRes.json.p1Locked, false);
  assert.equal(matchRes.json.p2Locked, false);

  // 4. Query Available Inventory for P1
  const invRes = await dispatch(router, {
    method: 'GET',
    url: `/api/v1/fishfight/players/${p1.publicPlayerId}/inventory`
  });
  assert.equal(invRes.status, 200);
  assert.ok(invRes.json.count >= 2);
  const angler = invRes.json.inventory.find(i => i.itemId === 'fish_abyssal_angler');
  assert.ok(angler);
  assert.equal(angler.availableQuantity, 3);

  // Unauthenticated lock must fail
  const unauthLock = await dispatch(router, {
    method: 'POST',
    url: `/api/v1/fishfight/matches/${matchId}/lock`,
    body: { playerPublicId: p1.publicPlayerId, teamSlots: [] }
  });
  assert.equal(unauthLock.status, 401);

  // 5. Lock Team for P1 (5 fish across 5 slots)
  const p1LockRes = await dispatch(router, {
    method: 'POST',
    url: `/api/v1/fishfight/matches/${matchId}/lock`,
    headers: p1Auth,
    body: {
      formation: 'vanguard_offensive',
      tactic: 'burst',
      teamSlots: [
        { slotNumber: 1, itemId: 'fish_abyssal_angler' },
        { slotNumber: 2, itemId: 'fish_abyssal_angler' },
        { slotNumber: 3, itemId: 'fish_abyssal_angler' },
        { slotNumber: 4, itemId: 'fish_anchovy' },
        { slotNumber: 5, itemId: 'fish_anchovy' }
      ]
    }
  });
  assert.equal(p1LockRes.status, 200);
  assert.equal(p1LockRes.json.locked, true);
  assert.equal(p1LockRes.json.matchStatus, 'preparing'); // P2 has not locked yet

  // Verify reservations were created for P1's fish
  const p1InvAfterRes = await dispatch(router, {
    method: 'GET',
    url: `/api/v1/fishfight/players/${p1.publicPlayerId}/inventory`
  });
  const anglerAfter = p1InvAfterRes.json.inventory.find(i => i.itemId === 'fish_abyssal_angler');
  assert.equal(anglerAfter.reservedQuantity, 3);
  assert.equal(anglerAfter.availableQuantity, 0);

  // 6. Lock Team for P2 (Triggers immediate combat simulation)
  const p2LockRes = await dispatch(router, {
    method: 'POST',
    url: `/api/v1/fishfight/matches/${matchId}/lock`,
    headers: p2Auth,
    body: {
      formation: 'balanced',
      tactic: 'balanced',
      teamSlots: [
        { slotNumber: 1, itemId: 'fish_arowana' },
        { slotNumber: 2, itemId: 'fish_arowana' },
        { slotNumber: 3, itemId: 'fish_arowana' },
        { slotNumber: 4, itemId: 'fish_atlantic_cod' },
        { slotNumber: 5, itemId: 'fish_atlantic_cod' }
      ]
    }
  });
  assert.equal(p2LockRes.status, 200);
  assert.equal(p2LockRes.json.locked, true);
  assert.equal(p2LockRes.json.matchStatus, 'completed');
  assert.ok(p2LockRes.json.result);

  // 7. Verify Completed Match
  const matchAfterRes = await dispatch(router, {
    method: 'GET',
    url: `/api/v1/fishfight/matches/${matchId}`
  });
  assert.equal(matchAfterRes.status, 200);
  assert.equal(matchAfterRes.json.status, 'completed');
  assert.ok(matchAfterRes.json.totalRounds >= 1);
  assert.ok(matchAfterRes.json.completedAt > 0);

  // 8. Get Match Replay Event Ledger
  const replayRes = await dispatch(router, {
    method: 'GET',
    url: `/api/v1/fishfight/matches/${matchId}/replay`
  });
  assert.equal(replayRes.status, 200);
  assert.equal(replayRes.json.matchId, matchId);
  assert.ok(replayRes.json.totalRounds >= 1);
  assert.ok(replayRes.json.rounds.length >= 1);
  assert.ok(replayRes.json.rounds[0].events.length > 0);

  // Verify first combat round events include actions with damage or abilities
  const round1 = replayRes.json.rounds.find(r => r.roundNumber === 1);
  assert.ok(round1, 'Round 1 should be present in replay');
  const hasCombatAction = round1.events.some(e => ['normal_attack', 'special_ability', 'combo_ability'].includes(e.eventType));
  assert.ok(hasCombatAction, 'Replay should contain combat actions');

  // Verify reservations were released upon match completion
  const p1InvFinished = await dispatch(router, {
    method: 'GET',
    url: `/api/v1/fishfight/players/${p1.publicPlayerId}/inventory`
  });
  const anglerFinished = p1InvFinished.json.inventory.find(i => i.itemId === 'fish_abyssal_angler');
  assert.equal(anglerFinished.reservedQuantity, 0, 'Reservations must be released when match completes');
  assert.equal(anglerFinished.availableQuantity, 3);

  // 9. Inspect Player Standings & Profile
  const profileRes = await dispatch(router, {
    method: 'GET',
    url: `/api/v1/fishfight/players/${p1.publicPlayerId}/profile`
  });
  assert.equal(profileRes.status, 200);
  assert.equal(profileRes.json.publicPlayerId, p1.publicPlayerId);
  assert.equal(profileRes.json.displayName, 'AliceFishMaster');
  assert.equal(profileRes.json.castleLevel, 50);
  assert.equal(profileRes.json.castleAuraPercent, 10.0);
  assert.equal(profileRes.json.stats.totalMatches, 1);
  assert.ok(profileRes.json.recentMatches.length === 1);
  assert.equal(profileRes.json.recentMatches[0].matchId, matchId);
  assert.equal(profileRes.json.recentMatches[0].opponent.displayName, 'BobSharkKing');
});

test('Fish Fight API - AI Practice Battle (Auth Required, Real Inventory Enforced, Difficulty Scaled, Instant Lock & Replay)', async () => {
  const router = createTestRouter();
  const ts = Date.now();
  const aiPlayerChannel = `UC_AI_TESTER_${ts}`;

  const player = await PlayerService.upsertPlayer({
    youtubeChannelId: aiPlayerChannel,
    displayName: 'SoloTrainer',
    avatarUrl: ''
  });
  await execute('UPDATE players SET balance = 5000 WHERE id = ?', [player.id]);
  const playerAuth = await authenticateTestPlayer({ ...player, youtubeChannelId: aiPlayerChannel }, `sub_ai_${ts}`);

  // 0A. Unauthenticated user cannot create an AI battle
  const unauthAi = await dispatch(router, {
    method: 'POST',
    url: '/api/v1/fishfight/ai/challenge',
    body: { playerPublicId: player.publicPlayerId, aiLevel: 5 }
  });
  assert.equal(unauthAi.status, 401);

  // 0B. Authenticated player with < 5 usable fish receives INSUFFICIENT_FISH and NO fake inventory is created
  const noFishAi = await dispatch(router, {
    method: 'POST',
    url: '/api/v1/fishfight/ai/challenge',
    headers: playerAuth,
    body: { aiLevel: 5 }
  });
  assert.equal(noFishAi.status, 400);
  assert.equal(noFishAi.json.error, 'INSUFFICIENT_FISH');

  const invCheckEmpty = await dispatch(router, {
    method: 'GET',
    url: `/api/v1/fishfight/players/${player.publicPlayerId}/inventory`
  });
  assert.equal(invCheckEmpty.json.count, 0, 'Must never create fake starter fish inventory');

  // Give player real fish inventory (2x sardine, 1x perch, 1x minnow, 1x mud_carp, 1x bluegill = 6 fish)
  const ownedFish = [
    ['fish_common_sardine', 2],
    ['fish_pond_perch', 1],
    ['fish_stream_minnow', 1],
    ['fish_mud_carp', 1],
    ['fish_bluegill', 1]
  ];
  for (const [fid, qty] of ownedFish) {
    await execute(
      'INSERT OR REPLACE INTO player_inventory (player_id, item_id, quantity, first_found_at, last_found_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      [player.id, fid, qty, ts, ts, ts]
    );
  }

  // 1. Level 5 AI Battle (Tier 1: Novice Coastal Guardian)
  const lv5Res = await dispatch(router, {
    method: 'POST',
    url: '/api/v1/fishfight/ai/challenge',
    headers: playerAuth,
    body: { aiLevel: 5 }
  });

  assert.equal(lv5Res.status, 201);
  assert.equal(lv5Res.json.success, true);
  assert.equal(lv5Res.json.mode, 'ai_practice');
  assert.equal(lv5Res.json.aiOpponent.level, 5);
  assert.equal(lv5Res.json.aiOpponent.castleAura, 1.0);
  assert.ok(lv5Res.json.aiOpponent.name.includes('Coastal Guardian'));

  // 2. Level 45 AI Battle (Tier 4: Mythic Leviathan with Crimson Kraken)
  const lv45Res = await dispatch(router, {
    method: 'POST',
    url: '/api/v1/fishfight/ai/challenge',
    headers: playerAuth,
    body: { aiLevel: 45 }
  });

  assert.equal(lv45Res.status, 201);
  assert.equal(lv45Res.json.aiOpponent.level, 45);
  assert.equal(lv45Res.json.aiOpponent.castleAura, 9.0);
  assert.ok(lv45Res.json.aiOpponent.name.includes('Ocean Sovereign Leviathan'));
  const matchId = lv45Res.json.matchId;

  // 3. Inspect AI match status in DB: AI is ALREADY locked!
  const matchStatus = await dispatch(router, {
    method: 'GET',
    url: `/api/v1/fishfight/matches/${matchId}`
  });
  assert.equal(matchStatus.status, 200);
  assert.equal(matchStatus.json.p2Locked, true, 'AI must be pre-locked for instant battle');
  assert.equal(matchStatus.json.isAiMatch, true);
  assert.equal(matchStatus.json.stakePerPlayer, 0);

  // Verify another player cannot lock or tamper with this match (even if spoofing playerPublicId)
  const attacker = await PlayerService.upsertPlayer({
    youtubeChannelId: `UC_ATTACKER_${ts}`,
    displayName: 'Impersonator',
    avatarUrl: ''
  });
  const attackerAuth = await authenticateTestPlayer({ ...attacker, youtubeChannelId: `UC_ATTACKER_${ts}` }, `sub_atk_${ts}`);
  const hijackRes = await dispatch(router, {
    method: 'POST',
    url: `/api/v1/fishfight/matches/${matchId}/lock`,
    headers: attackerAuth,
    body: {
      playerPublicId: player.publicPlayerId,
      formation: 'balanced',
      tactic: 'balanced',
      teamSlots: [
        { slotNumber: 1, itemId: 'fish_common_sardine' },
        { slotNumber: 2, itemId: 'fish_pond_perch' },
        { slotNumber: 3, itemId: 'fish_stream_minnow' },
        { slotNumber: 4, itemId: 'fish_mud_carp' },
        { slotNumber: 5, itemId: 'fish_bluegill' }
      ]
    }
  });
  assert.equal(hijackRes.status, 403);
  assert.equal(hijackRes.json.error, 'NOT_MATCH_PARTICIPANT');

  // Verify duplicate quantity exceeding owned count is rejected
  const dupExceedRes = await dispatch(router, {
    method: 'POST',
    url: `/api/v1/fishfight/matches/${matchId}/lock`,
    headers: playerAuth,
    body: {
      formation: 'balanced',
      tactic: 'balanced',
      teamSlots: [
        { slotNumber: 1, itemId: 'fish_common_sardine' },
        { slotNumber: 2, itemId: 'fish_common_sardine' },
        { slotNumber: 3, itemId: 'fish_common_sardine' }, // only own 2!
        { slotNumber: 4, itemId: 'fish_mud_carp' },
        { slotNumber: 5, itemId: 'fish_bluegill' }
      ]
    }
  });
  assert.equal(dupExceedRes.status, 400);
  assert.equal(dupExceedRes.json.error, 'INSUFFICIENT_FISH_QUANTITY');

  // 4. Human player locks valid 5-fish team (including 2 owned sardines) -> Battle simulates IMMEDIATELY
  const lockRes = await dispatch(router, {
    method: 'POST',
    url: `/api/v1/fishfight/matches/${matchId}/lock`,
    headers: playerAuth,
    body: {
      formation: 'vanguard_offensive',
      tactic: 'balanced',
      teamSlots: [
        { slotNumber: 1, itemId: 'fish_common_sardine' },
        { slotNumber: 2, itemId: 'fish_common_sardine' },
        { slotNumber: 3, itemId: 'fish_stream_minnow' },
        { slotNumber: 4, itemId: 'fish_mud_carp' },
        { slotNumber: 5, itemId: 'fish_bluegill' }
      ]
    }
  });

  assert.equal(lockRes.status, 200);
  assert.equal(lockRes.json.status, 'completed');
  assert.equal(lockRes.json.matchStatus, 'completed');
  assert.ok(lockRes.json.totalRounds >= 1);
  assert.ok(lockRes.json.result);

  // 5. Replay contains full battle events & 5 AI fish slots
  const replayRes = await dispatch(router, {
    method: 'GET',
    url: `/api/v1/fishfight/matches/${matchId}/replay`
  });
  assert.equal(replayRes.status, 200);
  assert.ok(replayRes.json.events.length > 5);
  assert.equal(replayRes.json.p1TeamSlots.length, 5);
  assert.equal(replayRes.json.p2TeamSlots.length, 5);

  // 6. AI battle does not change GOTI balance
  const postPlayer = await queryOne('SELECT balance FROM players WHERE id = ?', [player.id]);
  assert.equal(Number(postPlayer.balance), 5000);
});

test('Fish Fight Access Protection, 2D-Only Gameplay Path & Loading Optimizations', () => {
  const html = fs.readFileSync(path.join(config.publicStaticDir, 'fishfight.html'), 'utf8');
  assert.ok(html.includes('id="view-auth-required"'), 'fishfight.html must contain auth-required screen');
  assert.ok(!html.includes('<section id="view-home" class="ff-view active"'), 'view-home must NOT be active by default');
  assert.ok(html.includes('id="btn-ff-login-required"'));
  assert.ok(html.includes('id="ff2d-arena-loader"'), 'fishfight.html must include 2D arena initialization loader');
  assert.ok(!html.includes('three.min.js'), 'fishfight.html must NOT load Three.js');
  assert.ok(!html.includes('3D'), 'fishfight.html must present Fish Fight as 2D only');

  const appJs = fs.readFileSync(path.join(config.publicStaticDir, 'js/fishfight-app.js'), 'utf8');
  assert.ok(!appJs.includes('ff_session_token'), 'Must not store session token in localStorage');
  assert.ok(appJs.includes("credentials: 'same-origin'"));
  assert.ok(appJs.includes('FishFightArena2D'), 'Must use 2D battle arena renderer');
  assert.ok(!appJs.includes('FishFightArena3D'), 'Must NOT reference 3D battle arena');
  assert.ok(!appJs.includes('fishfight-arena3d'), 'Must NOT import 3D battle arena');
  assert.ok(!fs.existsSync(path.join(config.publicStaticDir, 'js/fishfight-arena3d.js')), '3D arena script must be removed');

  const arena2dJs = fs.readFileSync(path.join(config.publicStaticDir, 'js/fishfight-arena2d.js'), 'utf8');
  assert.ok(!/THREE|WebGLRenderer|\.glb|GLTFLoader/i.test(arena2dJs), '2D arena must have zero 3D/GLB/WebGL references');
  assert.ok(arena2dJs.includes('preloadTeamArt'), '2D arena must preload only active team SVG artwork');

  const mainCss = fs.readFileSync(path.join(config.publicStaticDir, 'css/app.css'), 'utf8');
  const ffCss = fs.readFileSync(path.join(config.publicStaticDir, 'css/fishfight.css'), 'utf8');
  assert.ok(mainCss.includes('prefers-reduced-motion'));
  assert.ok(ffCss.includes('prefers-reduced-motion'));

  const svgFiles = fs.readdirSync(path.join(config.publicStaticDir, 'assets/items')).filter(f => f.startsWith('fish_') && f.endsWith('.svg'));
  const glbFiles = fs.readdirSync(path.join(config.publicStaticDir, 'assets/fishfight/models')).filter(f => f.startsWith('fish_') && f.endsWith('.glb'));
  assert.equal(svgFiles.length, 60, 'All 60 fish SVG assets must exist');
  assert.equal(glbFiles.length, 60, 'All 60 fish GLB model assets must exist');
});
