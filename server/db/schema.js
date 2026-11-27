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
  );`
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
