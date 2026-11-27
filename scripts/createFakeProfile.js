import crypto from 'node:crypto';
import { getDbClient, queryOne, queryAll, execute, ensureDbReady } from '../server/db/index.js';
import { playerCache, searchCache, profileResponseCache } from '../server/services/cacheService.js';
import { PlayerService } from '../server/services/playerService.js';
import { WaterCastleService } from '../server/services/waterCastleService.js';

async function createFakeProfileLala() {
  await ensureDbReady();
  const db = getDbClient();
  const now = Date.now();
  const oneDay = 86400 * 1000;

  const displayName = 'lala';
  const publicPlayerId = 'usr_lala';
  const youtubeChannelId = 'UC_fake_test_lala_777';
  const avatarUrl = 'https://api.dicebear.com/7.x/bottts/svg?seed=lala';

  console.log(`\n🧙 Creating realistic test profile for: ${displayName} (${publicPlayerId})...`);

  // 1. Clean up any existing record for 'lala' or 'usr_lala'
  const existing = await queryOne(
    'SELECT id FROM players WHERE public_player_id = ? OR display_name = ? COLLATE NOCASE OR youtube_channel_id = ?',
    [publicPlayerId, displayName, youtubeChannelId]
  );

  let playerId = existing?.id;

  if (playerId) {
    console.log(`ℹ Found existing player ID: ${playerId}. Refreshing test data...`);
    await execute('DELETE FROM player_inventory WHERE player_id = ?', [playerId]);
    await execute('DELETE FROM collection_events WHERE player_id = ?', [playerId]);
    await execute('DELETE FROM player_achievements WHERE player_id = ?', [playerId]);
    await execute('DELETE FROM castle_contributions WHERE player_id = ?', [playerId]);
    await execute('DELETE FROM goti_transactions WHERE player_id = ?', [playerId]);
    await execute('DELETE FROM water_castles WHERE user_id = ?', [playerId]);
    await execute('DELETE FROM players WHERE id = ?', [playerId]);
  }

  playerId = 'usr_lala_' + crypto.randomBytes(4).toString('hex');

  // 2. Insert Player Record
  // Starting balance: 75,000 GOTI, 5-stream attendance streak, Level 3 Water Castle
  await execute(
    `INSERT INTO players (
      id, youtube_channel_id, public_player_id, display_name, avatar_url,
      balance, balance_revision, balance_updated_at,
      attendance_streak, longest_attendance_streak, last_qualified_stream_id, last_attended_at,
      created_at, updated_at, last_seen_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      playerId,
      youtubeChannelId,
      publicPlayerId,
      displayName,
      avatarUrl,
      75000, // 75,000 GOTI
      15,    // revision
      now,
      5,     // 5 stream streak
      14,    // longest streak
      'stream_qual_session_005',
      new Date(now - 3600000 * 3).toISOString(),
      now - 21 * oneDay,
      now,
      now
    ]
  );
  console.log(`✓ Inserted player ${displayName} (Balance: 75,000 GOTI, Streak: 5 streams)`);

  // 3. Insert Water Castle (Level 10, 30,000 contributed toward Level 11 [70,000 required])
  await execute(
    `INSERT INTO water_castles (
      user_id, castle_level, current_upgrade_contribution, total_goti_spent,
      upgraded_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      playerId,
      10,     // Level 10
      30000,  // 30,000 GOTI toward Level 11 (requires 70,000 GOTI)
      110000, // Total GOTI spent previously
      now - 2 * oneDay,
      now - 21 * oneDay,
      now
    ]
  );
  console.log(`✓ Inserted Water Castle (Level 10, 30,000 / 70,000 GOTI progress = 42.86%)`);

  // 4. Populate Inventory with Fish, Mining, and Mystery Chest Collectibles
  const sampleItems = [
    // Fish
    { id: 'fish_common_sardine', qty: 24, source: 'fishing', timeOffset: 18 * oneDay },
    { id: 'fish_brook_trout', qty: 8, source: 'fishing', timeOffset: 14 * oneDay },
    { id: 'fish_rainbow_trout', qty: 5, source: 'fishing', timeOffset: 10 * oneDay },
    { id: 'fish_golden_koi', qty: 3, source: 'fishing', timeOffset: 7 * oneDay },
    { id: 'fish_abyssal_angler', qty: 2, source: 'fishing', timeOffset: 4 * oneDay },
    { id: 'fish_void_angler', qty: 1, source: 'fishing', timeOffset: 2 * oneDay },
    { id: 'fish_acrone_crimson_kraken', qty: 1, source: 'fishing', timeOffset: 1 * oneDay },
    // Mining
    { id: 'ore_rough_coal', qty: 45, source: 'mining', timeOffset: 16 * oneDay },
    { id: 'ore_native_copper', qty: 18, source: 'mining', timeOffset: 12 * oneDay },
    { id: 'ore_pyrite_fools_gold', qty: 6, source: 'mining', timeOffset: 8 * oneDay },
    { id: 'ore_granite_quartz', qty: 12, source: 'mining', timeOffset: 6 * oneDay },
    // Chests
    { id: 'chest_ancient_amphora', qty: 3, source: 'chest', timeOffset: 5 * oneDay },
    { id: 'chest_sunken_compass', qty: 1, source: 'chest', timeOffset: 2 * oneDay }
  ];

  // Verify which items exist in catalog_items before inserting
  const catalogRows = await queryAll('SELECT id FROM catalog_items');
  const catalogSet = new Set(catalogRows.map(r => r.id));

  for (const item of sampleItems) {
    if (!catalogSet.has(item.id)) continue;
    const firstFound = now - item.timeOffset;
    const lastFound = now - Math.floor(item.timeOffset / 2);

    await execute(
      `INSERT INTO player_inventory (player_id, item_id, quantity, first_found_at, last_found_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [playerId, item.id, item.qty, firstFound, lastFound, lastFound]
    );

    // Also record a collection event for recent activity feed
    await execute(
      `INSERT INTO collection_events (id, player_id, item_id, event_type, quantity_delta, source, reference_id, occurred_at, received_at)
       VALUES (?, ?, ?, 'found', ?, ?, ?, ?, ?)`,
      [
        'evt_' + crypto.randomUUID(),
        playerId,
        item.id,
        item.qty,
        item.source,
        'sim_initial',
        lastFound,
        lastFound
      ]
    );
  }
  console.log(`✓ Populated inventory with curated Fish, Mining, and Mystery Chest finds`);

  // 5. Unlock Badges & Achievements
  const achievementsToUnlock = [
    'ach_first_catch',
    'ach_angler_10',
    'ach_first_strike',
    'ach_miner_10',
    'ach_chest_seeker',
    'ach_mythic_owner'
  ];

  const dbAchs = await queryAll('SELECT id FROM achievements WHERE id IN (' + achievementsToUnlock.map(() => '?').join(',') + ')', achievementsToUnlock);
  for (const ach of dbAchs) {
    await execute(
      `INSERT OR REPLACE INTO player_achievements (player_id, achievement_id, status, unlocked_at, updated_at)
       VALUES (?, ?, 'unlocked', ?, ?)`,
      [playerId, ach.id, now - 7 * oneDay, now]
    );
  }
  console.log(`✓ Unlocked ${dbAchs.length} achievements/badges`);

  // 6. Insert Auditable Transaction History & Castle Contributions
  await execute(
    `INSERT INTO castle_contributions (
      id, idempotency_key, request_hash, player_id, amount,
      level_before, level_after, contribution_before, contribution_after,
      required_goti, upgraded, source, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      'contrib_lala_001',
      'idemp_lala_contrib_001',
      'hash_001',
      playerId,
      30000,
      10, 10,
      0, 30000,
      70000,
      0,
      'website',
      now - 6 * 3600 * 1000
    ]
  );

  const sampleTxs = [
    { type: 'daily_reward', delta: 10, before: 60000, after: 60010, detail: 'Daily login reward claimed (!daily)' },
    { type: 'stream_attendance', delta: 100, before: 60010, after: 60110, detail: '5-Stream Attendance Streak milestone bonus' },
    { type: 'item_sale', delta: 240, before: 60110, after: 60350, detail: 'Sold ×2 Dorado Mahi via chat command' },
    { type: 'stream_watchtime', delta: 15, before: 60350, after: 60365, detail: 'Watchtime reward (30 mins watched)' },
    { type: 'water_castle_upgrade', delta: -15000, before: 90000, after: 75000, detail: 'Contributed 15,000 GOTI toward Water Castle Level 4' }
  ];

  for (let i = 0; i < sampleTxs.length; i++) {
    const tx = sampleTxs[i];
    await execute(
      `INSERT INTO goti_transactions (
        id, idempotency_key, player_id, tx_type, amount_delta, balance_before, balance_after,
        source, detail, bot_acked, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
      [
        'tx_lala_' + i,
        'idemp_lala_tx_' + i,
        playerId,
        tx.type,
        tx.delta,
        tx.before,
        tx.after,
        tx.type.includes('castle') ? 'website' : 'bot',
        tx.detail,
        now - (i + 1) * 3600 * 1000
      ]
    );
  }
  console.log(`✓ Inserted realistic GOTI transaction ledger & castle contributions`);

  // 7. Invalidate in-memory caches
  playerCache.clear();
  searchCache.clear();
  profileResponseCache.clear();

  // 8. Verify the complete player profile
  const player = await PlayerService.getPlayerByPublicId('lala');
  const stats = await PlayerService.getPlayerStats(player.id);
  const castleState = await WaterCastleService.buildCastleState(player);

  console.log('\n🎉 Fake profile created successfully!');
  console.log('--------------------------------------------------');
  console.log(`👤 Name:               ${player.displayName}`);
  console.log(`🔑 Public Player ID:   ${player.publicPlayerId}`);
  console.log(`💰 GOTI Balance:       ${player.balance.toLocaleString()} GOTI`);
  console.log(`🔥 Attendance Streak:  ${player.attendanceStreak} consecutive streams`);
  console.log(`🏰 Castle Level:       Level ${castleState.castleLevel} (${castleState.title})`);
  console.log(`📈 Castle Progress:    ${castleState.progressPercentage}% (${castleState.currentUpgradeContribution.toLocaleString()} / ${castleState.requiredGoti.toLocaleString()} GOTI)`);
  console.log(`📦 Discovered Items:   ${stats.uniqueItemTypes} unique items (${stats.totalQuantity} total)`);
  console.log(`🌐 Profile URL:        http://localhost:3000/u/lala`);
  console.log(`🌐 Water Castle URL:   http://localhost:3000/u/lala/water-castle`);
  console.log('--------------------------------------------------\n');
}

createFakeProfileLala().catch((err) => {
  console.error('❌ Failed to create fake profile:', err);
  process.exit(1);
});
