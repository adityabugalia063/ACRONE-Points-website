import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestRouter, dispatch, generateHmacHeaders } from './testHelper.js';
import { ensureDbReady, execute, queryOne } from '../server/db/index.js';
import { PlayerService } from '../server/services/playerService.js';
import { InventoryService } from '../server/services/inventoryService.js';
import { WaterCastleService } from '../server/services/waterCastleService.js';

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

  // 1. Create Challenge via API
  const createRes = await dispatch(router, {
    method: 'POST',
    url: '/api/v1/fishfight/challenges',
    body: {
      challengerPublicId: p1.publicPlayerId,
      targetPlayerId: p2.id,
      stakeAmount: 0
    }
  });
  assert.equal(createRes.status, 201);
  const token = createRes.json.token;
  assert.ok(token);

  // Challenger cannot accept own challenge
  const ownAcceptRes = await dispatch(router, {
    method: 'POST',
    url: `/api/v1/fishfight/challenges/${token}/accept`,
    body: {
      accepterPublicId: p1.publicPlayerId
    }
  });
  assert.equal(ownAcceptRes.status, 403);

  // 2. Accept Challenge by P2
  const acceptRes = await dispatch(router, {
    method: 'POST',
    url: `/api/v1/fishfight/challenges/${token}/accept`,
    body: {
      accepterPublicId: p2.publicPlayerId
    }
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

  // 5. Lock Team for P1 (5 fish across 5 slots)
  const p1LockRes = await dispatch(router, {
    method: 'POST',
    url: `/api/v1/fishfight/matches/${matchId}/lock`,
    body: {
      playerPublicId: p1.publicPlayerId,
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
    body: {
      playerPublicId: p2.publicPlayerId,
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

test('Fish Fight API - AI Practice Battle (Free, Difficulty Scaled by Level, Instant Lock & Simulation)', async () => {
  const router = createTestRouter();
  const ts = Date.now();

  const player = await PlayerService.upsertPlayer({
    youtubeChannelId: `UC_AI_TESTER_${ts}`,
    displayName: 'SoloTrainer',
    avatarUrl: ''
  });

  // 1. Level 5 AI Battle (Tier 1: Novice Coastal Guardian)
  const lv5Res = await dispatch(router, {
    method: 'POST',
    url: '/api/v1/fishfight/ai/challenge',
    body: {
      playerPublicId: player.publicPlayerId,
      aiLevel: 5
    }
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
    body: {
      playerPublicId: player.publicPlayerId,
      aiLevel: 45
    }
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

  // Verify player received starter squad loan for battle
  const invRes = await dispatch(router, {
    method: 'GET',
    url: `/api/v1/fishfight/players/${player.publicPlayerId}/inventory`
  });
  assert.ok(invRes.json.count >= 5, 'Player should have at least 5 fish available for team');

  // 4. Human player locks team -> Battle simulates IMMEDIATELY
  const lockRes = await dispatch(router, {
    method: 'POST',
    url: `/api/v1/fishfight/matches/${matchId}/lock`,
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

  assert.equal(lockRes.status, 200);
  assert.equal(lockRes.json.status, 'completed');
  assert.equal(lockRes.json.matchStatus, 'completed');
  assert.ok(lockRes.json.totalRounds >= 1);
  assert.ok(lockRes.json.result);

  // 5. Replay contains full battle events
  const replayRes = await dispatch(router, {
    method: 'GET',
    url: `/api/v1/fishfight/matches/${matchId}/replay`
  });
  assert.equal(replayRes.status, 200);
  assert.ok(replayRes.json.events.length > 5);
});
