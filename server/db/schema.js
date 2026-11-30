/**
 * Database Schema and Safe Migrations for Acrone Collection.
 * Compatible with both SQLite and Turso Cloud (libSQL).
 */

export const SCHEMA_STATEMENTS = [
  // 1. Players Table
  `CREATE TABLE IF NOT EXISTS players (
    id TEXT PRIMARY KEY,
    youtube_channel_id TEXT NOT NULL UNIQUE,
    public_player_id TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    avatar_url TEXT,
    balance INTEGER NOT NULL DEFAULT 0,
    balance_revision INTEGER NOT NULL DEFAULT 0,
    balance_updated_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    last_seen_at INTEGER NOT NULL
  );`,

  `CREATE INDEX IF NOT EXISTS idx_players_public_id ON players(public_player_id);`,
  `CREATE INDEX IF NOT EXISTS idx_players_youtube_id ON players(youtube_channel_id);`,
  `CREATE INDEX IF NOT EXISTS idx_players_display_name ON players(display_name COLLATE NOCASE);`,

  // 2. Rarities Table
  `CREATE TABLE IF NOT EXISTS rarities (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    display_color TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    active INTEGER NOT NULL DEFAULT 1
  );`,

  // 3. Catalog Items Table
  `CREATE TABLE IF NOT EXISTS catalog_items (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL CHECK(category IN ('fish', 'mining', 'chest')),
    name TEXT NOT NULL,
    rarity_id TEXT NOT NULL REFERENCES rarities(id),
    description TEXT NOT NULL DEFAULT '',
    image_url TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    metadata_json TEXT DEFAULT '{}',
    base_sale_value INTEGER DEFAULT 0
  );`,

  `CREATE INDEX IF NOT EXISTS idx_catalog_category ON catalog_items(category, active);`,
  `CREATE INDEX IF NOT EXISTS idx_catalog_active_category ON catalog_items(active, category, sort_order);`,

  // 4. Player Inventory Table
  `CREATE TABLE IF NOT EXISTS player_inventory (
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL REFERENCES catalog_items(id) ON DELETE CASCADE,
    quantity INTEGER NOT NULL CHECK(quantity >= 0),
    first_found_at INTEGER NOT NULL,
    last_found_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (player_id, item_id)
  );`,

  `CREATE INDEX IF NOT EXISTS idx_inventory_player ON player_inventory(player_id);`,
  `CREATE INDEX IF NOT EXISTS idx_inventory_player_qty ON player_inventory(player_id, quantity);`,

  // 5. Collection Events Ledger (Idempotent event store)
  `CREATE TABLE IF NOT EXISTS collection_events (
    id TEXT PRIMARY KEY,
    player_id TEXT NOT NULL REFERENCES players(id),
    item_id TEXT NOT NULL REFERENCES catalog_items(id),
    event_type TEXT NOT NULL CHECK(event_type IN ('found', 'sold', 'adjusted', 'chest_drop')),
    quantity_delta INTEGER NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('fishing', 'mining', 'chest', 'admin', 'sale')),
    reference_id TEXT,
    occurred_at INTEGER NOT NULL,
    received_at INTEGER NOT NULL
  );`,

  `CREATE INDEX IF NOT EXISTS idx_events_player ON collection_events(player_id, occurred_at DESC);`,

  // 6. Sales Reservations Table (Two-Phase Commit Safety)
  `CREATE TABLE IF NOT EXISTS sales_reservations (
    id TEXT PRIMARY KEY,
    player_id TEXT NOT NULL REFERENCES players(id),
    item_id TEXT NOT NULL REFERENCES catalog_items(id),
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    status TEXT NOT NULL CHECK(status IN ('reserved', 'committed', 'cancelled', 'expired')),
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );`,

  `CREATE INDEX IF NOT EXISTS idx_reservations_player_item ON sales_reservations(player_id, item_id, status);`,

  // 7. Achievements Definitions
  `CREATE TABLE IF NOT EXISTS achievements (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    category TEXT NOT NULL CHECK(category IN ('all', 'fish', 'mining', 'chest', 'special')),
    badge_icon TEXT NOT NULL DEFAULT '',
    requirement_type TEXT NOT NULL,
    requirement_value INTEGER NOT NULL DEFAULT 1,
    active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0
  );`,

  // 8. Player Achievements State (Authoritative Backend State)
  `CREATE TABLE IF NOT EXISTS player_achievements (
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    achievement_id TEXT NOT NULL REFERENCES achievements(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK(status IN ('unlocked', 'revoked')),
    unlocked_at INTEGER NOT NULL,
    revoked_at INTEGER,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (player_id, achievement_id)
  );`,

  // 9. Water Castle Progression (Personal Player Castles)
  `CREATE TABLE IF NOT EXISTS water_castles (
    user_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    castle_level INTEGER NOT NULL DEFAULT 0 CHECK(castle_level >= 0),
    current_upgrade_contribution INTEGER NOT NULL DEFAULT 0 CHECK(current_upgrade_contribution >= 0),
    total_goti_spent INTEGER NOT NULL DEFAULT 0 CHECK(total_goti_spent >= 0),
    upgraded_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );`,

  // 10. Water Castle Level Pricing & Visual Mapping (Admin Configurable)
  `CREATE TABLE IF NOT EXISTS castle_level_configs (
    castle_level INTEGER PRIMARY KEY CHECK(castle_level >= 0),
    required_goti INTEGER NOT NULL CHECK(required_goti >= 0),
    castle_image TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  );`,

  // 11. Economy & Attendance Configuration (Key-Value Settings)
  `CREATE TABLE IF NOT EXISTS economy_config (
    config_key TEXT PRIMARY KEY,
    config_value TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );`,

  // 12. Water Castle Contributions Ledger (Idempotent History)
  `CREATE TABLE IF NOT EXISTS castle_contributions (
    id TEXT PRIMARY KEY,
    idempotency_key TEXT NOT NULL UNIQUE,
    request_hash TEXT NOT NULL,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    amount INTEGER NOT NULL CHECK(amount > 0),
    level_before INTEGER NOT NULL,
    level_after INTEGER NOT NULL,
    contribution_before INTEGER NOT NULL,
    contribution_after INTEGER NOT NULL,
    required_goti INTEGER NOT NULL,
    upgraded INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'website',
    created_at INTEGER NOT NULL
  );`,

  `CREATE INDEX IF NOT EXISTS idx_castle_contrib_player ON castle_contributions(player_id, created_at DESC);`,

  // 13. Auditable GOTI Economy Transaction Ledger
  `CREATE TABLE IF NOT EXISTS goti_transactions (
    id TEXT PRIMARY KEY,
    idempotency_key TEXT UNIQUE,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    tx_type TEXT NOT NULL,
    amount_delta INTEGER NOT NULL,
    balance_before INTEGER,
    balance_after INTEGER,
    source TEXT NOT NULL,
    reference_id TEXT DEFAULT '',
    detail TEXT DEFAULT '',
    bot_acked INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL
  );`,

  `CREATE INDEX IF NOT EXISTS idx_goti_tx_player ON goti_transactions(player_id, created_at DESC);`,
  `CREATE INDEX IF NOT EXISTS idx_goti_tx_unacked ON goti_transactions(bot_acked, source, player_id);`,

  // 14. Stream Sessions & Attendance Streak Ledger
  `CREATE TABLE IF NOT EXISTS stream_sessions (
    session_id TEXT PRIMARY KEY,
    status TEXT NOT NULL CHECK(status IN ('live', 'pending_end', 'completed', 'tracking_failed', 'cancelled')),
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    min_qualifying_watch_minutes INTEGER NOT NULL,
    total_polls INTEGER NOT NULL DEFAULT 0,
    qualifying_viewers_count INTEGER NOT NULL DEFAULT 0,
    reset_viewers_count INTEGER NOT NULL DEFAULT 0,
    note TEXT DEFAULT '',
    updated_at INTEGER NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS stream_attendance (
    session_id TEXT NOT NULL REFERENCES stream_sessions(session_id) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    watch_seconds INTEGER NOT NULL DEFAULT 0,
    qualified INTEGER NOT NULL DEFAULT 0,
    streak_before INTEGER NOT NULL DEFAULT 0,
    streak_after INTEGER NOT NULL DEFAULT 0,
    reward_awarded INTEGER NOT NULL DEFAULT 0,
    processed_at INTEGER NOT NULL,
    PRIMARY KEY (session_id, player_id)
  );`,

  // 15. Optional Transparent GOTI Purchase Bundles
  `CREATE TABLE IF NOT EXISTS goti_bundles (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    goti_amount INTEGER NOT NULL CHECK(goti_amount > 0),
    price_display TEXT NOT NULL,
    price_cents INTEGER NOT NULL CHECK(price_cents >= 0),
    currency TEXT NOT NULL DEFAULT 'USD',
    description TEXT NOT NULL DEFAULT '',
    active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  );`,

  // 16. Fish Fight Combat Catalog Configuration (Authoritative Combat Stats & Abilities)
  `CREATE TABLE IF NOT EXISTS fish_combat_config (
    item_id TEXT PRIMARY KEY REFERENCES catalog_items(id) ON DELETE CASCADE,
    hp INTEGER NOT NULL CHECK(hp > 0),
    attack INTEGER NOT NULL CHECK(attack > 0),
    defence INTEGER NOT NULL CHECK(defence >= 0),
    speed INTEGER NOT NULL CHECK(speed > 0),
    role TEXT NOT NULL DEFAULT 'balanced',
    base_power INTEGER NOT NULL CHECK(base_power > 0),
    ability_id TEXT NOT NULL,
    ability_name TEXT NOT NULL,
    ability_effect_type TEXT NOT NULL,
    ability_category TEXT NOT NULL,
    ability_description TEXT NOT NULL DEFAULT '',
    ability_json TEXT NOT NULL DEFAULT '{}',
    visual_design_hint TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL
  );`,

  // 17. Fish Fight Combo Definitions (2-Fish Dual Synergies)
  `CREATE TABLE IF NOT EXISTS fish_fight_combos (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    required_fish_json TEXT NOT NULL,
    description TEXT NOT NULL,
    effect_json TEXT NOT NULL,
    activation_condition TEXT NOT NULL,
    priority INTEGER NOT NULL DEFAULT 10,
    active INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL
  );`,

  // 18. Fish Fight Challenges (P2P Friend Challenges)
  `CREATE TABLE IF NOT EXISTS fish_fight_challenges (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    challenger_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    target_player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
    stake_amount INTEGER NOT NULL DEFAULT 0 CHECK(stake_amount >= 0),
    status TEXT NOT NULL CHECK(status IN ('pending', 'accepted', 'expired', 'cancelled', 'completed')),
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    accepted_at INTEGER,
    accepted_by_id TEXT REFERENCES players(id)
  );`,

  `CREATE INDEX IF NOT EXISTS idx_ff_challenges_token ON fish_fight_challenges(token_hash);`,
  `CREATE INDEX IF NOT EXISTS idx_ff_challenges_status ON fish_fight_challenges(status, expires_at);`,

  // 19. Fish Fight Matches (Authoritative Match State Machine)
  `CREATE TABLE IF NOT EXISTS fish_fight_matches (
    id TEXT PRIMARY KEY,
    challenge_id TEXT REFERENCES fish_fight_challenges(id),
    player1_id TEXT NOT NULL REFERENCES players(id),
    player2_id TEXT NOT NULL REFERENCES players(id),
    status TEXT NOT NULL CHECK(status IN ('preparing', 'locked', 'simulating', 'completed', 'forfeit', 'aborted')),
    result TEXT CHECK(result IN ('p1_win', 'p2_win', 'draw', 'p1_forfeit', 'p2_forfeit', 'aborted')),
    winner_id TEXT REFERENCES players(id),
    p1_castle_level INTEGER NOT NULL DEFAULT 0,
    p1_castle_image TEXT NOT NULL DEFAULT '',
    p1_castle_aura REAL NOT NULL DEFAULT 0.0,
    p2_castle_level INTEGER NOT NULL DEFAULT 0,
    p2_castle_image TEXT NOT NULL DEFAULT '',
    p2_castle_aura REAL NOT NULL DEFAULT 0.0,
    p1_formation TEXT NOT NULL DEFAULT 'balanced',
    p1_tactic TEXT NOT NULL DEFAULT 'balanced',
    p2_formation TEXT NOT NULL DEFAULT 'balanced',
    p2_tactic TEXT NOT NULL DEFAULT 'balanced',
    p1_locked INTEGER NOT NULL DEFAULT 0,
    p2_locked INTEGER NOT NULL DEFAULT 0,
    seed INTEGER NOT NULL,
    total_rounds INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    prep_expires_at INTEGER NOT NULL,
    started_at INTEGER,
    completed_at INTEGER
  );`,

  `CREATE INDEX IF NOT EXISTS idx_ff_matches_status ON fish_fight_matches(status);`,
  `CREATE INDEX IF NOT EXISTS idx_ff_matches_players ON fish_fight_matches(player1_id, player2_id);`,

  // 20. Fish Fight Team Slots (Per-match 5v5 Fish Lineup Snapshots)
  `CREATE TABLE IF NOT EXISTS fish_fight_team_slots (
    match_id TEXT NOT NULL REFERENCES fish_fight_matches(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES players(id),
    slot_number INTEGER NOT NULL CHECK(slot_number BETWEEN 1 AND 5),
    item_id TEXT NOT NULL REFERENCES catalog_items(id),
    row TEXT NOT NULL CHECK(row IN ('front', 'back')),
    position_index INTEGER NOT NULL,
    current_hp INTEGER NOT NULL,
    max_hp INTEGER NOT NULL,
    attack INTEGER NOT NULL,
    defence INTEGER NOT NULL,
    speed INTEGER NOT NULL,
    ability_id TEXT NOT NULL,
    PRIMARY KEY (match_id, player_id, slot_number)
  );`,

  `CREATE INDEX IF NOT EXISTS idx_ff_team_slots ON fish_fight_team_slots(match_id, player_id);`,

  // 21. Fish Fight Inventory Reservations (Locking Selected Fish Quantities)
  `CREATE TABLE IF NOT EXISTS fish_fight_inventory_reservations (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL REFERENCES fish_fight_matches(id) ON DELETE CASCADE,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    item_id TEXT NOT NULL REFERENCES catalog_items(id),
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    status TEXT NOT NULL CHECK(status IN ('reserved', 'released')),
    created_at INTEGER NOT NULL,
    released_at INTEGER
  );`,

  `CREATE INDEX IF NOT EXISTS idx_ff_inv_res_player ON fish_fight_inventory_reservations(player_id, item_id, status);`,

  // 22. Fish Fight Battle Events (Round-by-Round Playback Ledger)
  `CREATE TABLE IF NOT EXISTS fish_fight_battle_events (
    match_id TEXT NOT NULL REFERENCES fish_fight_matches(id) ON DELETE CASCADE,
    round_number INTEGER NOT NULL,
    sequence_order INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (match_id, round_number, sequence_order)
  );`,

  `CREATE INDEX IF NOT EXISTS idx_ff_events_match ON fish_fight_battle_events(match_id, round_number, sequence_order);`,

  // 23. Fish Fight Materialized Player Profiles & Standings
  `CREATE TABLE IF NOT EXISTS fish_fight_profiles (
    player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    total_matches INTEGER NOT NULL DEFAULT 0,
    wins INTEGER NOT NULL DEFAULT 0,
    losses INTEGER NOT NULL DEFAULT 0,
    draws INTEGER NOT NULL DEFAULT 0,
    forfeits INTEGER NOT NULL DEFAULT 0,
    current_streak INTEGER NOT NULL DEFAULT 0,
    longest_streak INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL
  );`,

  // 24. Fish Fight Verified Google & YouTube Account Links
  `CREATE TABLE IF NOT EXISTS fish_fight_google_links (
    id TEXT PRIMARY KEY,
    player_id TEXT NOT NULL UNIQUE REFERENCES players(id) ON DELETE CASCADE,
    google_sub TEXT NOT NULL UNIQUE,
    channel_id TEXT NOT NULL,
    email TEXT,
    encrypted_tokens TEXT,
    verified_at INTEGER NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('active', 'revoked', 'disconnected')),
    updated_at INTEGER NOT NULL
  );`,

  `CREATE INDEX IF NOT EXISTS idx_ff_google_links_sub ON fish_fight_google_links(google_sub);`,
  `CREATE INDEX IF NOT EXISTS idx_ff_google_links_player ON fish_fight_google_links(player_id);`,
  `CREATE INDEX IF NOT EXISTS idx_ff_google_links_channel ON fish_fight_google_links(channel_id);`,

  // 25. Persistent Server-Side GOTI Login Sessions (Turso/SQLite backed; survives restarts & deployments)
  `CREATE TABLE IF NOT EXISTS goti_sessions (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    google_sub TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_activity_at INTEGER NOT NULL,
    revoked_at INTEGER,
    user_agent_hash TEXT DEFAULT '',
    metadata_json TEXT DEFAULT '{}'
  );`,

  `CREATE INDEX IF NOT EXISTS idx_goti_sessions_hash ON goti_sessions(token_hash);`,
  `CREATE INDEX IF NOT EXISTS idx_goti_sessions_player ON goti_sessions(player_id, revoked_at);`
];

/**
 * Initializes database schema idempotently.
 * Safe to run against any database without resetting or altering existing data.
 */
export async function initSchema(client) {
  for (const statement of SCHEMA_STATEMENTS) {
    await client.execute(statement);
  }

  // Idempotent additive column migrations for players (balances, sync & stream attendance)
  const playerMigrations = [
    'ALTER TABLE players ADD COLUMN balance INTEGER NOT NULL DEFAULT 0;',
    'ALTER TABLE players ADD COLUMN balance_revision INTEGER NOT NULL DEFAULT 0;',
    'ALTER TABLE players ADD COLUMN balance_updated_at INTEGER;',
    'ALTER TABLE players ADD COLUMN bot_reported_balance INTEGER NOT NULL DEFAULT 0;',
    'ALTER TABLE players ADD COLUMN bot_balance_revision INTEGER NOT NULL DEFAULT 0;',
    'ALTER TABLE players ADD COLUMN attendance_streak INTEGER NOT NULL DEFAULT 0;',
    'ALTER TABLE players ADD COLUMN longest_attendance_streak INTEGER NOT NULL DEFAULT 0;',
    "ALTER TABLE players ADD COLUMN last_qualified_stream_id TEXT DEFAULT '';",
    'ALTER TABLE players ADD COLUMN last_attended_at INTEGER;'
  ];

  for (const migration of playerMigrations) {
    try {
      await client.execute(migration);
    } catch (err) {
      const msg = err?.message || '';
      if (!/duplicate column|already exists/i.test(msg)) {
        // Keep moving safely for idempotency
      }
    }
  }

  // Ensure every existing player automatically has a Level 0 Water Castle row without touching existing data
  await client.execute(`
    INSERT OR IGNORE INTO water_castles (user_id, castle_level, current_upgrade_contribution, total_goti_spent, created_at, updated_at)
    SELECT id, 0, 0, 0, created_at, updated_at FROM players;
  `);
}
