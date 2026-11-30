import crypto from 'node:crypto';
import { queryOne, queryAll, execute } from '../server/db/index.js';
import { FishFightAuthService } from '../server/services/fishFightAuthService.js';
import { WaterCastleService } from '../server/services/waterCastleService.js';

export async function createFakeProfileLala() {
  console.log('🐟 Creating/Updating Fake Profile: "lala"...');

  const now = Date.now();
  const thirtyDaysAgo = now - 30 * 24 * 3600 * 1000;
  const youtubeChannelId = 'UC_lala_official_gotifight';
  const displayName = 'lala';
  const publicPlayerId = 'usr_lala';
  const castleLevel = 25;
  const castleImage = `/assets/castles/water_castle_level_${String(castleLevel).padStart(2, '0')}.png`;
  const pointsBalance = 250000;

  // 1. Upsert into players table
  let player = await queryOne('SELECT * FROM players WHERE youtube_channel_id = ? OR public_player_id = ?', [youtubeChannelId, publicPlayerId]);
  let playerId = player ? player.id : `usr_lala_${crypto.randomUUID().slice(0, 8)}`;

  if (!player) {
    await execute(
      `INSERT INTO players (
        id, youtube_channel_id, public_player_id, display_name, avatar_url,
        balance, created_at, updated_at, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        playerId, youtubeChannelId, publicPlayerId, displayName, castleImage,
        pointsBalance, thirtyDaysAgo, now, now
      ]
    );
    console.log(`✓ Created new player record: id=${playerId}, publicPlayerId=${publicPlayerId}`);
  } else {
    playerId = player.id;
    await execute(
      `UPDATE players SET
        display_name = ?,
        public_player_id = ?,
        avatar_url = ?,
        balance = ?,
        updated_at = ?,
        last_seen_at = ?
       WHERE id = ?`,
      [displayName, publicPlayerId, castleImage, pointsBalance, now, now, playerId]
    );
    console.log(`✓ Updated existing player record: id=${playerId}, publicPlayerId=${publicPlayerId}`);
  }

  // 2. Set Water Castle to Level 25
  const existingCastle = await queryOne('SELECT * FROM water_castles WHERE user_id = ?', [playerId]);
  if (!existingCastle) {
    await execute(
      `INSERT INTO water_castles (
        user_id, castle_level, current_upgrade_contribution, total_goti_spent, upgraded_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [playerId, castleLevel, 15000, 175000, now, thirtyDaysAgo, now]
    );
  } else {
    await execute(
      `UPDATE water_castles SET
        castle_level = ?,
        current_upgrade_contribution = ?,
        total_goti_spent = ?,
        upgraded_at = ?,
        updated_at = ?
       WHERE user_id = ?`,
      [castleLevel, 15000, 175000, now, now, playerId]
    );
  }
  console.log(`✓ Configured Water Castle at Level ${castleLevel} (+5.0% Aura)`);

  // 3. Populate rich inventory (fish, mining, chests)
  const inventoryItems = [
    // Dual Synergy Pairs
    { id: 'fish_acrone_crimson_kraken', qty: 2 }, // Mythic
    { id: 'fish_arowana', qty: 3 },              // Legendary (Combines with Kraken -> Dragon Fury)
    { id: 'fish_electric_eel', qty: 3 },         // Rare
    { id: 'fish_ghost_carp', qty: 2 },           // Epic (Combines with Electric Eel -> Electric Ambush)
    { id: 'fish_phoenix_koi', qty: 2 },          // Legendary
    { id: 'fish_golden_koi', qty: 4 },           // Rare (Combines with Phoenix Koi -> Phoenix Recovery)

    // Tanks & Leviathans
    { id: 'fish_abyssal_angler', qty: 4 },       // Epic
    { id: 'fish_lake_sturgeon', qty: 4 },        // Uncommon
    { id: 'fish_cosmic_hyperion', qty: 1 },      // Mythic
    { id: 'fish_elder_world_whale', qty: 1 },    // Mythic

    // Speed / Offensive DPS
    { id: 'fish_storm_barracuda', qty: 3 },      // Rare
    { id: 'fish_crystal_tetra', qty: 6 },        // Rare
    { id: 'fish_red_snapper', qty: 5 },          // Uncommon
    { id: 'fish_barramundi', qty: 4 },           // Uncommon
    { id: 'fish_arctic_char', qty: 3 },          // Uncommon
    { id: 'fish_atlantic_cod', qty: 5 },         // Uncommon
    { id: 'fish_rainbow_trout', qty: 5 },        // Uncommon

    // Common Starters
    { id: 'fish_common_sardine', qty: 12 },
    { id: 'fish_pond_perch', qty: 10 },
    { id: 'fish_stream_minnow', qty: 8 },
    { id: 'fish_sand_goby', qty: 6 },
    { id: 'fish_bluegill', qty: 6 },
    { id: 'fish_mud_carp', qty: 8 },

    // Mining items for collection tabs
    { id: 'ore_rough_coal', qty: 15 },
    { id: 'ore_native_copper', qty: 8 },
    { id: 'ore_tin_cassiterite', qty: 5 },
    { id: 'ore_granite_quartz', qty: 4 },
    { id: 'ore_halite_rock_salt', qty: 6 },

    // Chest items
    { id: 'chest_rusted_compass', qty: 2 },
    { id: 'chest_tarnished_doubloon', qty: 7 },
    { id: 'chest_brass_spyglass', qty: 3 },
    { id: 'chest_ancient_astrolabe', qty: 1 }
  ];

  for (const item of inventoryItems) {
    const existing = await queryOne(
      'SELECT quantity FROM player_inventory WHERE player_id = ? AND item_id = ?',
      [playerId, item.id]
    );
    if (!existing) {
      await execute(
        `INSERT INTO player_inventory (
          player_id, item_id, quantity, first_found_at, last_found_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?)`,
        [playerId, item.id, item.qty, thirtyDaysAgo, now, now]
      );
    } else {
      await execute(
        `UPDATE player_inventory SET quantity = ?, updated_at = ? WHERE player_id = ? AND item_id = ?`,
        [Math.max(existing.quantity, item.qty), now, playerId, item.id]
      );
    }
  }
  console.log(`✓ Seeded ${inventoryItems.length} inventory items across fish, mining, and chests`);

  // 4. Fish Fight Profile
  const existingFfProfile = await queryOne('SELECT * FROM fish_fight_profiles WHERE player_id = ?', [playerId]);
  if (!existingFfProfile) {
    await execute(
      `INSERT INTO fish_fight_profiles (
        player_id, total_matches, wins, losses, draws, forfeits, current_streak, longest_streak, updated_at
      ) VALUES (?, 18, 14, 3, 1, 0, 5, 7, ?)`,
      [playerId, now]
    );
  } else {
    await execute(
      `UPDATE fish_fight_profiles SET
        total_matches = 18,
        wins = 14,
        losses = 3,
        draws = 1,
        forfeits = 0,
        current_streak = 5,
        longest_streak = 7,
        updated_at = ?
       WHERE player_id = ?`,
      [now, playerId]
    );
  }
  console.log('✓ Seeded Fish Fight stats (14 Wins, 3 Losses, 1 Draw, 5 Win Streak)');

  // 5. Active Google / YouTube link for Fish Fight authentication
  const googleSub = 'google_sub_lala_test_gotifight';
  const existingLink = await queryOne('SELECT * FROM fish_fight_google_links WHERE player_id = ?', [playerId]);
  if (!existingLink) {
    await execute(
      `INSERT INTO fish_fight_google_links (
        id, player_id, google_sub, channel_id, email, encrypted_tokens, verified_at, status, updated_at
      ) VALUES (?, ?, ?, ?, 'lala@gotifight.test', 'simulated_test_tokens', ?, 'active', ?)`,
      [`link_lala_${crypto.randomUUID().slice(0, 6)}`, playerId, googleSub, youtubeChannelId, now, now]
    );
  } else {
    await execute(
      `UPDATE fish_fight_google_links SET status = 'active', updated_at = ? WHERE player_id = ?`,
      [now, playerId]
    );
  }

  // 6. Generate authenticated HMAC session token
  const updatedPlayer = await queryOne('SELECT * FROM players WHERE id = ?', [playerId]);
  const sessionToken = FishFightAuthService.createSessionToken(updatedPlayer, googleSub);

  console.log('\n======================================================');
  console.log('🎉 FAKE PROFILE "lala" CREATED & READY FOR TESTING!');
  console.log('======================================================');
  console.log(`• Display Name:    ${updatedPlayer.display_name}`);
  console.log(`• Public Player ID: ${updatedPlayer.public_player_id}`);
  console.log(`• YouTube Channel: ${updatedPlayer.youtube_channel_id}`);
  console.log(`• Points Balance:  ${updatedPlayer.balance} GOTI`);
  console.log(`• Water Castle:    Level ${castleLevel} (+5.0% Aura)`);
  console.log(`• Collection Link: http://localhost:3000/u/${updatedPlayer.public_player_id}`);
  console.log(`• Fish Fight Link: http://localhost:3000/fishfight?session=${sessionToken}`);
  console.log(`• Dev Login Link:  http://localhost:3000/api/v1/fishfight/auth/dev-login/lala?redirect=true`);
  console.log(`• Session Token:   ${sessionToken}`);
  console.log('======================================================\n');

  return {
    player: updatedPlayer,
    sessionToken,
    collectionUrl: `http://localhost:3000/u/${updatedPlayer.public_player_id}`,
    fishFightUrl: `http://localhost:3000/fishfight?session=${sessionToken}`
  };
}

// Auto-run if executed directly
if (process.argv[1]?.endsWith('createFakeProfileLala.js')) {
  createFakeProfileLala()
    .then(() => process.exit(0))
    .catch(err => {
      console.error('Error creating fake profile:', err);
      process.exit(1);
    });
}
