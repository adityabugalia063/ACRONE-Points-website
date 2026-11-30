import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureDbReady, queryOne, queryAll, execute } from '../server/db/index.js';
import {
  calculateCastleAura,
  calculateDamage,
  getFormationLayout,
  simulateBattle
} from '../server/services/fishFightCombatService.js';
import { FishFightService } from '../server/services/fishFightService.js';
import { InventoryService } from '../server/services/inventoryService.js';

test('Fish Fight Authoritative Combat & Match Suite', async (t) => {
  await ensureDbReady();

  await t.test('1. All 60 catalogue fish have valid combat configurations and map to catalogue items', async () => {
    const combatRows = await queryAll('SELECT * FROM fish_combat_config');
    assert.equal(combatRows.length, 60, 'Should have exactly 60 combat configs');

    const catalogItems = await queryAll("SELECT * FROM catalog_items WHERE category = 'fish'");
    assert.equal(catalogItems.length, 60, 'Should have exactly 60 fish items in catalogue');

    for (const row of combatRows) {
      assert.ok(row.hp > 0, `${row.item_id} must have HP > 0`);
      assert.ok(row.attack > 0, `${row.item_id} must have ATK > 0`);
      assert.ok(row.defence >= 0, `${row.item_id} must have DEF >= 0`);
      assert.ok(row.speed > 0, `${row.item_id} must have SPD > 0`);
      assert.ok(row.base_power > 0, `${row.item_id} must have base_power > 0`);
      assert.ok(row.ability_id, `${row.item_id} must have ability_id`);
      assert.ok(row.ability_name, `${row.item_id} must have ability_name`);
    }

    const combos = await queryAll('SELECT * FROM fish_fight_combos WHERE active = 1');
    assert.equal(combos.length, 6, 'Should have 6 active synergy combos');
  });

  await t.test('2. Castle aura follows locked formula: min(20, level * 0.2)', () => {
    assert.equal(calculateCastleAura(0), 0);
    assert.equal(calculateCastleAura(5), 1.0);
    assert.equal(calculateCastleAura(10), 2.0);
    assert.equal(calculateCastleAura(25), 5.0);
    assert.equal(calculateCastleAura(50), 10.0);
    assert.equal(calculateCastleAura(100), 20.0);
    assert.equal(calculateCastleAura(150), 20.0, 'Cap at 20% even if level > 100');
  });

  await t.test('3. Base damage formula respects ATK, DEF, and Castle Auras', () => {
    // ATK 50, DEF 0 -> 50 * 100 / 100 = 50
    const dmg1 = calculateDamage(50, 1.0, 0, 0, 0);
    assert.equal(dmg1, 50);

    // ATK 50, DEF 100 -> 50 * 100 / (100 + 100) = 25
    const dmg2 = calculateDamage(50, 1.0, 100, 0, 0);
    assert.equal(dmg2, 25);

    // Attacker +10% Castle Aura -> ATK 55, DEF 0 -> 55
    const dmg3 = calculateDamage(50, 1.0, 0, 10, 0);
    assert.equal(dmg3, 55);

    // Defender +20% Castle Aura -> DEF 100 * 1.2 = 120 -> 50 * 100 / 220 = 22
    const dmg4 = calculateDamage(50, 1.0, 100, 0, 20);
    assert.equal(dmg4, 22);
  });

  await t.test('4. Formations generate correct front and back row slot layouts', () => {
    const balanced = getFormationLayout('balanced');
    assert.deepEqual(balanced.frontSlots, [1, 2]);
    assert.deepEqual(balanced.backSlots, [3, 4, 5]);

    const offensive = getFormationLayout('offensive');
    assert.deepEqual(offensive.frontSlots, [1, 2, 3]);
    assert.deepEqual(offensive.backSlots, [4, 5]);

    const defensive = getFormationLayout('defensive');
    assert.deepEqual(defensive.frontSlots, [1]);
    assert.deepEqual(defensive.backSlots, [2, 3, 4, 5]);
  });

  await t.test('5. Battle simulation is 100% deterministic given the same seed', () => {
    const sampleTeam1 = [
      { itemId: 'fish_common_sardine', hp: 110, attack: 31, defence: 18, speed: 34 },
      { itemId: 'fish_pond_perch', hp: 120, attack: 30, defence: 20, speed: 30 },
      { itemId: 'fish_stream_minnow', hp: 105, attack: 33, defence: 15, speed: 36 },
      { itemId: 'fish_mud_carp', hp: 130, attack: 28, defence: 22, speed: 28 },
      { itemId: 'fish_bluegill', hp: 115, attack: 32, defence: 17, speed: 32 }
    ];

    const sampleTeam2 = [
      { itemId: 'fish_channel_catfish', hp: 135, attack: 29, defence: 23, speed: 27 },
      { itemId: 'fish_brook_trout', hp: 115, attack: 34, defence: 16, speed: 35 },
      { itemId: 'fish_spotted_crappie', hp: 120, attack: 31, defence: 19, speed: 31 },
      { itemId: 'fish_river_chub', hp: 125, attack: 30, defence: 21, speed: 29 },
      { itemId: 'fish_sand_goby', hp: 110, attack: 33, defence: 18, speed: 33 }
    ];

    const matchPayload = {
      player1: { id: 'p1_test', name: 'Alice', castleLevel: 25, formation: 'balanced', tactic: 'balanced', team: sampleTeam1 },
      player2: { id: 'p2_test', name: 'Bob', castleLevel: 10, formation: 'offensive', tactic: 'aggressive', team: sampleTeam2 }
    };

    const simA = simulateBattle(matchPayload, [], 99999);
    const simB = simulateBattle(matchPayload, [], 99999);

    assert.equal(simA.result, simB.result);
    assert.equal(simA.winnerId, simB.winnerId);
    assert.equal(simA.totalRounds, simB.totalRounds);
    assert.equal(simA.events.length, simB.events.length);
    assert.deepEqual(simA.events[0], simB.events[0]);
    assert.deepEqual(simA.events[simA.events.length - 1], simB.events[simB.events.length - 1]);
  });

  await t.test('6. Action order is sorted by SPD descending and living fish act at most once per round', () => {
    const fastFish = { itemId: 'fast', hp: 100, attack: 20, defence: 10, speed: 50 };
    const slowFish = { itemId: 'slow', hp: 100, attack: 20, defence: 10, speed: 10 };

    const matchPayload = {
      player1: {
        id: 'p1', name: 'FastTeam', castleLevel: 0, formation: 'balanced', tactic: 'balanced',
        team: [fastFish, fastFish, fastFish, fastFish, fastFish]
      },
      player2: {
        id: 'p2', name: 'SlowTeam', castleLevel: 0, formation: 'balanced', tactic: 'balanced',
        team: [slowFish, slowFish, slowFish, slowFish, slowFish]
      }
    };

    const sim = simulateBattle(matchPayload, [], 4242);
    // In round 1, all fast fish (SPD 50) should attack before slow fish (SPD 10)
    const round1Attacks = sim.events.filter(e => e.roundNumber === 1 && (e.eventType === 'normal_attack' || e.eventType === 'special_ability'));

    assert.ok(round1Attacks.length > 0);
    // Check that first attack comes from team1
    assert.ok(round1Attacks[0].payload.actorBattleId.startsWith('team1_'));

    // Verify no fish acts twice in round 1
    const actorsInRound1 = new Set();
    for (const atk of round1Attacks) {
      const actorId = atk.payload.actorBattleId;
      assert.ok(!actorsInRound1.has(actorId), `Actor ${actorId} should act at most once per round`);
      actorsInRound1.add(actorId);
    }
  });

  await t.test('7. End of round 5 resolves tie by remaining HP percentage', () => {
    // Both teams with ultra high HP and low attack to guarantee reaching Round 5
    const tank1 = { itemId: 'tank1', hp: 10000, attack: 1, defence: 100, speed: 20 };
    const tank2 = { itemId: 'tank2', hp: 8000, attack: 1, defence: 100, speed: 20 };

    const matchPayload = {
      player1: {
        id: 'p1_winner', name: 'MoreHp', castleLevel: 0, formation: 'balanced', tactic: 'balanced',
        team: [tank1, tank1, tank1, tank1, tank1]
      },
      player2: {
        id: 'p2_loser', name: 'LessHp', castleLevel: 0, formation: 'balanced', tactic: 'balanced',
        team: [tank2, tank2, tank2, tank2, tank2]
      }
    };

    const sim = simulateBattle(matchPayload, [], 1111);
    assert.equal(sim.totalRounds, 5, 'Should last all 5 rounds');
    assert.equal(sim.result, 'p1_win', 'Team with higher HP percentage should win');
    assert.equal(sim.winnerId, 'p1_winner');
  });

  await t.test('8. Challenge preview is safe DTO and expires in 60s', async () => {
    const challenger = await queryOne('SELECT * FROM players LIMIT 1');
    const challenge = await FishFightService.createChallenge(challenger.id, null, 1000);

    assert.ok(challenge.token);
    assert.ok(challenge.challengeUrl);
    assert.equal(challenge.expiresInSeconds, 60);

    const preview = await FishFightService.getChallengePreview(challenge.token);
    assert.equal(preview.status, 'pending');
    assert.equal(preview.stakePerPlayer, 1000);
    assert.equal(preview.totalPool, 2000);
    assert.equal(preview.proposedWinnerPayout, 1900); // 95%
    assert.equal(preview.platformFee, 100); // 5%
    assert.ok(preview.challenger.displayName);
    assert.ok(preview.challenger.castleAuraLabel.includes('Castle Aura'));

    // PRIVACY AUDIT: DTO must never contain YouTube channel ID, Google sub, or private secrets
    assert.equal(preview.challenger.youtube_channel_id, undefined);
    assert.equal(preview.challenger.google_sub, undefined);
    assert.equal(preview.challenger.balance, undefined);
  });

  await t.test('9. Inventory locking prevents selling fish copies reserved by active Fish Fight matches', async () => {
    const player = await queryOne('SELECT * FROM players LIMIT 1');
    const testItemId = 'fish_common_sardine';

    // Clear prior test reservations
    await execute("UPDATE sales_reservations SET status = 'cancelled' WHERE player_id = ?", [player.id]);
    await execute("DELETE FROM fish_fight_inventory_reservations WHERE player_id = ?", [player.id]);

    // Ensure player owns 2 copies of sardine
    await execute(
      `INSERT OR REPLACE INTO player_inventory (player_id, item_id, quantity, first_found_at, last_found_at, updated_at)
       VALUES (?, ?, 2, ?, ?, ?)`,
      [player.id, testItemId, Date.now(), Date.now(), Date.now()]
    );

    // Create and accept challenge to create a match
    const p2 = await queryOne('SELECT * FROM players WHERE id != ? LIMIT 1', [player.id]);
    const challenge = await FishFightService.createChallenge(player.id, null, 0);
    const match = await FishFightService.acceptChallenge(challenge.token, p2.id);

    // Player locks team using 2 copies of sardine
    const teamFish = [
      testItemId,
      testItemId,
      'fish_pond_perch',
      'fish_stream_minnow',
      'fish_mud_carp'
    ];

    // Give player the other 3 fish as well
    for (const fid of ['fish_pond_perch', 'fish_stream_minnow', 'fish_mud_carp']) {
      await execute(
        `INSERT OR REPLACE INTO player_inventory (player_id, item_id, quantity, first_found_at, last_found_at, updated_at)
         VALUES (?, ?, 1, ?, ?, ?)`,
        [player.id, fid, Date.now(), Date.now(), Date.now()]
      );
    }

    await FishFightService.lockTeam(match.matchId, player.id, teamFish);

    // Verify inventory reservation exists
    const res = await queryOne(
      'SELECT * FROM fish_fight_inventory_reservations WHERE match_id = ? AND player_id = ? AND item_id = ?',
      [match.matchId, player.id, testItemId]
    );
    assert.ok(res);
    assert.equal(res.quantity, 2);
    assert.equal(res.status, 'reserved');

    // Attempting to sell even 1 copy of sardine must be rejected because 2 are reserved!
    await assert.rejects(
      async () => {
        await InventoryService.reserveSale({
          reservationId: 'test_sale_res_' + Date.now(),
          youtubeChannelId: player.youtube_channel_id,
          itemId: testItemId,
          quantity: 1,
          pointsAward: 10
        });
      },
      (err) => {
        assert.equal(err.code, 'INSUFFICIENT_QUANTITY');
        return true;
      }
    );

    // Cleanup: cancel match reservations & finalize match
    await execute(
      "UPDATE fish_fight_inventory_reservations SET status = 'released' WHERE match_id = ?",
      [match.matchId]
    );
    await execute(
      "UPDATE fish_fight_matches SET status = 'completed' WHERE id = ?",
      [match.matchId]
    );
  });

  await t.test('10. Dual-fish combos activate automatically and consume action of both participants', () => {
    // Electric Ambush combo: fish_electric_eel + fish_ghost_carp
    const eel = { itemId: 'fish_electric_eel', hp: 120, attack: 40, defence: 20, speed: 40 };
    const carp = { itemId: 'fish_ghost_carp', hp: 110, attack: 35, defence: 15, speed: 38 };
    const dummy = { itemId: 'fish_common_sardine', hp: 100, attack: 20, defence: 10, speed: 20 };

    const enemy = { itemId: 'fish_channel_catfish', hp: 500, attack: 10, defence: 10, speed: 10 };

    const comboCatalog = [
      {
        id: 'electric_ambush',
        name: 'Electric Ambush',
        requiredFish: ['fish_electric_eel', 'fish_ghost_carp'],
        priority: 10
      }
    ];

    const matchPayload = {
      player1: {
        id: 'p1_combo', name: 'ComboTeam', castleLevel: 0, formation: 'balanced', tactic: 'balanced',
        team: [eel, carp, dummy, dummy, dummy]
      },
      player2: {
        id: 'p2_enemy', name: 'EnemyTeam', castleLevel: 0, formation: 'balanced', tactic: 'balanced',
        team: [enemy, enemy, enemy, enemy, enemy]
      }
    };

    const sim = simulateBattle(matchPayload, comboCatalog, 7777);

    // Verify combo was activated in Round 1
    const comboEvents = sim.events.filter(e => e.eventType === 'combo_activation');
    assert.equal(comboEvents.length, 1, 'Combo should trigger once per match');
    assert.equal(comboEvents[0].payload.comboId, 'electric_ambush');

    // Both eel and carp should not perform individual normal attacks in the round where combo activated
    const round1ActorAttacks = sim.events.filter(
      e => e.roundNumber === comboEvents[0].roundNumber &&
           e.eventType === 'normal_attack' &&
           (e.payload.actorBattleId === 'team1_slot_1' || e.payload.actorBattleId === 'team1_slot_2')
    );
    assert.equal(round1ActorAttacks.length, 0, 'Combo participants must consume their action and not attack separately');
  });

  await t.test('11. Preparation timeout forfeits unready player if one is ready, or aborts if neither ready', async () => {
    const p1 = await queryOne('SELECT * FROM players LIMIT 1');
    const p2 = await queryOne('SELECT * FROM players WHERE id != ? LIMIT 1', [p1.id]);

    const challenge = await FishFightService.createChallenge(p1.id, null, 0);
    const match = await FishFightService.acceptChallenge(challenge.token, p2.id);

    // Only P1 locks team
    const teamFish = [
      'fish_common_sardine', 'fish_pond_perch', 'fish_stream_minnow', 'fish_mud_carp', 'fish_bluegill'
    ];
    for (const fid of teamFish) {
      await execute(
        `INSERT OR REPLACE INTO player_inventory (player_id, item_id, quantity, first_found_at, last_found_at, updated_at)
         VALUES (?, ?, 1, ?, ?, ?)`,
        [p1.id, fid, Date.now(), Date.now(), Date.now()]
      );
    }
    await FishFightService.lockTeam(match.matchId, p1.id, teamFish);

    // Simulate timeout resolution
    await FishFightService.resolvePreparationTimeout(match.matchId);

    const finalizedMatch = await queryOne('SELECT * FROM fish_fight_matches WHERE id = ?', [match.matchId]);
    assert.equal(finalizedMatch.status, 'forfeit');
    assert.equal(finalizedMatch.result, 'p2_forfeit');
    assert.equal(finalizedMatch.winner_id, p1.id, 'P1 should be declared winner by P2 forfeit');
  });

  await t.test('12. Match replay delivers structured event sequence for visual playback', async () => {
    const p1 = await queryOne('SELECT * FROM players LIMIT 1');
    const p2 = await queryOne('SELECT * FROM players WHERE id != ? LIMIT 1', [p1.id]);

    const challenge = await FishFightService.createChallenge(p1.id, null, 0);
    const match = await FishFightService.acceptChallenge(challenge.token, p2.id);

    const teamFish = [
      'fish_common_sardine', 'fish_pond_perch', 'fish_stream_minnow', 'fish_mud_carp', 'fish_bluegill'
    ];
    for (const fid of teamFish) {
      await execute(
        `INSERT OR REPLACE INTO player_inventory (player_id, item_id, quantity, first_found_at, last_found_at, updated_at)
         VALUES (?, ?, 2, ?, ?, ?)`,
        [p1.id, fid, Date.now(), Date.now(), Date.now()]
      );
      await execute(
        `INSERT OR REPLACE INTO player_inventory (player_id, item_id, quantity, first_found_at, last_found_at, updated_at)
         VALUES (?, ?, 2, ?, ?, ?)`,
        [p2.id, fid, Date.now(), Date.now(), Date.now()]
      );
    }

    await FishFightService.lockTeam(match.matchId, p1.id, teamFish);
    const completion = await FishFightService.lockTeam(match.matchId, p2.id, teamFish);

    assert.equal(completion.status, 'completed');

    const replay = await FishFightService.getMatchReplay(match.matchId);
    assert.ok(replay.events.length > 0, 'Replay should contain events');
    assert.equal(replay.events[0].eventType, 'battle_start');
    assert.equal(replay.events[replay.events.length - 1].eventType, 'battle_end');
  });
});
