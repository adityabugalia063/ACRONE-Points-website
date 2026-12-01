import crypto from 'node:crypto';
import { queryOne, queryAll, execute, withTransaction } from '../db/index.js';
import { PlayerService } from './playerService.js';
import { AchievementService } from './achievementService.js';
import { sseService } from './sseService.js';
import { catalogCache, playerCache, profileResponseCache } from './cacheService.js';

export class InventoryService {
  /**
   * Records a found or dropped item idempotently.
   * Duplicate submissions with the same eventId return the cached response.
   */
  static async recordCollectionEvent({
    eventId,
    youtubeChannelId,
    itemId,
    quantity = 1,
    source = 'fishing',
    referenceId = null,
    occurredAt = null
  }) {
    if (!eventId) throw new Error('eventId is required as an idempotency key');
    if (!youtubeChannelId) throw new Error('youtubeChannelId is required');
    if (!itemId) throw new Error('itemId is required');
    const parsedQty = parseInt(quantity, 10);
    if (isNaN(parsedQty) || parsedQty <= 0) throw new Error('quantity must be a positive integer');

    let cleanSource = (source || 'fishing').toLowerCase().trim();
    if (cleanSource === 'fish') cleanSource = 'fishing';
    if (cleanSource === 'mine') cleanSource = 'mining';
    if (!['fishing', 'mining', 'chest', 'admin', 'sale'].includes(cleanSource)) {
      cleanSource = 'fishing';
    }

    const eventTime = occurredAt ? parseInt(occurredAt, 10) : Date.now();
    const now = Date.now();

    // 1. Idempotency Check: Check if eventId was already processed
    const existingEvent = await queryOne('SELECT * FROM collection_events WHERE id = ?', [eventId]);
    if (existingEvent) {
      const player = await queryOne('SELECT public_player_id FROM players WHERE id = ?', [existingEvent.player_id]);
      const item = await queryOne(
        `SELECT ci.id, ci.name, ci.category, r.name as rarity_name, COALESCE(pi.quantity, 0) as quantity
         FROM catalog_items ci
         JOIN rarities r ON ci.rarity_id = r.id
         LEFT JOIN player_inventory pi ON pi.item_id = ci.id AND pi.player_id = ?
         WHERE ci.id = ?`,
        [existingEvent.player_id, itemId]
      );

      const stats = await PlayerService.getPlayerStats(existingEvent.player_id);

      return {
        success: true,
        idempotentReplay: true,
        publicPlayerId: player ? player.public_player_id : null,
        item: {
          id: item?.id || itemId,
          name: item?.name || itemId,
          category: item?.category || 'fish',
          rarity: item?.rarity_name || 'common',
          newQuantity: item?.quantity || 0,
          wasFirstDiscovery: false
        },
        stats
      };
    }

    // 2. Resolve player (or auto-create with minimal placeholder)
    let player = await queryOne('SELECT * FROM players WHERE youtube_channel_id = ?', [youtubeChannelId]);
    if (!player) {
      const created = await PlayerService.upsertPlayer({
        youtubeChannelId,
        displayName: 'Collector_' + youtubeChannelId.slice(-4),
        avatarUrl: ''
      });
      player = await queryOne('SELECT * FROM players WHERE id = ?', [created.id]);
    }

    // 3. Verify item exists in catalogue
    const itemCatalog = await queryOne(
      `SELECT ci.*, r.name as rarity_name, r.display_color as rarity_color
       FROM catalog_items ci
       JOIN rarities r ON ci.rarity_id = r.id
       WHERE ci.id = ?`,
      [itemId]
    );

    if (!itemCatalog) {
      throw new Error(`Catalogue item '${itemId}' does not exist`);
    }

    // 4. Update or Insert Player Inventory
    const existingInv = await queryOne(
      'SELECT quantity FROM player_inventory WHERE player_id = ? AND item_id = ?',
      [player.id, itemId]
    );

    let newQuantity = parsedQty;
    let wasFirstDiscovery = true;

    if (existingInv) {
      wasFirstDiscovery = existingInv.quantity === 0;
      newQuantity = existingInv.quantity + parsedQty;
      await execute(
        `UPDATE player_inventory 
         SET quantity = ?, last_found_at = ?, updated_at = ?
         WHERE player_id = ? AND item_id = ?`,
        [newQuantity, eventTime, now, player.id, itemId]
      );
    } else {
      await execute(
        `INSERT INTO player_inventory (player_id, item_id, quantity, first_found_at, last_found_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [player.id, itemId, newQuantity, eventTime, eventTime, now]
      );
    }

    // 5. Insert Collection Event Ledger Entry
    await execute(
      `INSERT INTO collection_events (id, player_id, item_id, event_type, quantity_delta, source, reference_id, occurred_at, received_at)
       VALUES (?, ?, ?, 'found', ?, ?, ?, ?, ?)`,
      [eventId, player.id, itemId, parsedQty, cleanSource, referenceId || null, eventTime, now]
    );

    // 6. Evaluate Achievements
    const { awarded } = await AchievementService.evaluatePlayerAchievements(player.id);

    // 7. Calculate updated player statistics
    const stats = await PlayerService.getPlayerStats(player.id);
    profileResponseCache.clear();

    // 8. Broadcast Real-time Server-Sent Events to open profiles
    sseService.broadcastToPlayer(player.public_player_id, 'inventory_updated', {
      type: 'inventory_updated',
      itemId,
      itemName: itemCatalog.name,
      category: itemCatalog.category,
      rarity: itemCatalog.rarity_name,
      rarityColor: itemCatalog.rarity_color,
      delta: parsedQty,
      newQuantity,
      isDiscovered: true,
      wasFirstDiscovery,
      timestamp: now
    });

    sseService.broadcastToPlayer(player.public_player_id, 'stats_updated', stats);

    for (const ach of awarded) {
      sseService.broadcastToPlayer(player.public_player_id, 'achievement_unlocked', ach);
    }

    return {
      success: true,
      idempotentReplay: false,
      publicPlayerId: player.public_player_id,
      item: {
        id: itemCatalog.id,
        name: itemCatalog.name,
        category: itemCatalog.category,
        rarity: itemCatalog.rarity_name,
        newQuantity,
        wasFirstDiscovery
      },
      stats
    };
  }

  /**
   * Two-Phase Sale: Phase 1 (Reserve items before bot credits points)
   */
  static async reserveSale({ reservationId, youtubeChannelId, itemId, quantity = 1 }) {
    if (!reservationId) throw new Error('reservationId is required');
    if (!youtubeChannelId) throw new Error('youtubeChannelId is required');
    if (!itemId) throw new Error('itemId is required');
    const parsedQty = parseInt(quantity, 10);
    if (isNaN(parsedQty) || parsedQty <= 0) throw new Error('quantity must be a positive integer');

    const now = Date.now();
    const expiresAt = now + 60000; // 60-second reservation window

    // Check if reservation already exists (idempotent reserve call)
    const existingRes = await queryOne('SELECT * FROM sales_reservations WHERE id = ?', [reservationId]);
    if (existingRes) {
      return {
        success: true,
        reservationId: existingRes.id,
        status: existingRes.status,
        itemId: existingRes.item_id,
        quantityReserved: existingRes.quantity,
        expiresAt: existingRes.expires_at,
        isReplay: true
      };
    }

    // Resolve player
    const player = await queryOne(
      'SELECT id, public_player_id FROM players WHERE youtube_channel_id = ?',
      [youtubeChannelId]
    );
    if (!player) throw new Error('Player not found');

    // Check item & inventory
    const item = await queryOne('SELECT id, name, base_sale_value FROM catalog_items WHERE id = ?', [itemId]);
    if (!item) throw new Error('Catalogue item not found');

    const inv = await queryOne(
      'SELECT quantity FROM player_inventory WHERE player_id = ? AND item_id = ?',
      [player.id, itemId]
    );
    const owned = inv ? inv.quantity : 0;

    // Check active unexpired reservations (sales reservations + active fish fight reservations)
    const resRow = await queryOne(
      `SELECT COALESCE(SUM(quantity), 0) as reserved_total
       FROM sales_reservations
       WHERE player_id = ? AND item_id = ? AND status = 'reserved' AND expires_at > ?`,
      [player.id, itemId, now]
    );

    let ffReserved = 0;
    try {
      const ffResRow = await queryOne(
        `SELECT COALESCE(SUM(r.quantity), 0) as ff_reserved_total
         FROM fish_fight_inventory_reservations r
         JOIN fish_fight_matches m ON r.match_id = m.id
         WHERE r.player_id = ? AND r.item_id = ? AND r.status = 'reserved'
           AND m.status = 'preparing' AND m.prep_expires_at > ? AND m.id NOT LIKE 'ffm_ai_%'`,
        [player.id, itemId, now]
      );
      ffReserved = Number(ffResRow?.ff_reserved_total || 0);
    } catch {
      // Graceful fallback if table not yet initialized
    }

    const currentlyReserved = Number(resRow?.reserved_total || 0) + ffReserved;
    const available = owned - currentlyReserved;

    if (available < parsedQty) {
      const err = new Error(`Player owns ${owned} (${currentlyReserved} reserved), but requested to sell ${parsedQty}`);
      err.code = 'INSUFFICIENT_QUANTITY';
      err.available = available;
      err.owned = owned;
      throw err;
    }

    // Record reservation
    await execute(
      `INSERT INTO sales_reservations (id, player_id, item_id, quantity, status, expires_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'reserved', ?, ?, ?)`,
      [reservationId, player.id, itemId, parsedQty, expiresAt, now, now]
    );

    return {
      success: true,
      reservationId,
      status: 'reserved',
      itemId,
      quantityReserved: parsedQty,
      remainingAvailable: available - parsedQty,
      suggestedSaleValueTotal: (item.base_sale_value || 0) * parsedQty,
      expiresAt
    };
  }

  /**
   * Two-Phase Sale: Phase 2A (Commit sale after bot successfully credits points)
   */
  static async commitSale({ reservationId }) {
    if (!reservationId) throw new Error('reservationId is required');

    const now = Date.now();
    const reservation = await queryOne('SELECT * FROM sales_reservations WHERE id = ?', [reservationId]);
    if (!reservation) throw new Error('Reservation ID not found');

    if (reservation.status === 'committed') {
      return {
        success: true,
        status: 'committed',
        reservationId,
        isReplay: true
      };
    }

    if (reservation.status !== 'reserved') {
      throw new Error(`Cannot commit reservation with status '${reservation.status}'`);
    }

    if (reservation.expires_at < now) {
      await execute("UPDATE sales_reservations SET status = 'expired', updated_at = ? WHERE id = ?", [now, reservationId]);
      const err = new Error('Reservation has expired');
      err.code = 'RESERVATION_EXPIRED';
      throw err;
    }

    // Deduct inventory
    const inv = await queryOne(
      'SELECT quantity FROM player_inventory WHERE player_id = ? AND item_id = ?',
      [reservation.player_id, reservation.item_id]
    );
    const currentQty = inv ? inv.quantity : 0;
    const newQty = Math.max(0, currentQty - reservation.quantity);

    await execute(
      `UPDATE player_inventory 
       SET quantity = ?, updated_at = ?
       WHERE player_id = ? AND item_id = ?`,
      [newQty, now, reservation.player_id, reservation.item_id]
    );

    // Update reservation status
    await execute("UPDATE sales_reservations SET status = 'committed', updated_at = ? WHERE id = ?", [now, reservationId]);

    // Record collection sale event
    const saleEventId = 'sale_' + reservationId;
    await execute(
      `INSERT INTO collection_events (id, player_id, item_id, event_type, quantity_delta, source, reference_id, occurred_at, received_at)
       VALUES (?, ?, ?, 'sold', ?, 'sale', ?, ?, ?)
       ON CONFLICT(id) DO NOTHING`,
      [saleEventId, reservation.player_id, reservation.item_id, -reservation.quantity, reservationId, now, now]
    );

    // Evaluate Achievements and revoke any whose threshold is no longer met
    const { revoked } = await AchievementService.evaluatePlayerAchievements(reservation.player_id);

    const player = await queryOne('SELECT public_player_id FROM players WHERE id = ?', [reservation.player_id]);
    const itemCatalog = await queryOne(
      `SELECT ci.*, r.name as rarity_name, r.display_color as rarity_color
       FROM catalog_items ci
       JOIN rarities r ON ci.rarity_id = r.id
       WHERE ci.id = ?`,
      [reservation.item_id]
    );

    const stats = await PlayerService.getPlayerStats(reservation.player_id);
    const isStillDiscovered = newQty > 0;

    // Broadcast SSE updates
    profileResponseCache.clear();
    if (player) {
      sseService.broadcastToPlayer(player.public_player_id, 'inventory_updated', {
        type: 'inventory_updated',
        itemId: reservation.item_id,
        itemName: itemCatalog?.name || reservation.item_id,
        category: itemCatalog?.category || 'fish',
        rarity: itemCatalog?.rarity_name || 'common',
        rarityColor: itemCatalog?.rarity_color || '#9CA3AF',
        delta: -reservation.quantity,
        newQuantity: newQty,
        isDiscovered: isStillDiscovered,
        timestamp: now
      });

      sseService.broadcastToPlayer(player.public_player_id, 'stats_updated', stats);

      for (const badge of revoked) {
        sseService.broadcastToPlayer(player.public_player_id, 'achievement_revoked', badge);
      }
    }

    return {
      success: true,
      status: 'committed',
      publicPlayerId: player ? player.public_player_id : null,
      itemId: reservation.item_id,
      quantitySold: reservation.quantity,
      newQuantity: newQty,
      isStillDiscovered,
      badgesRevoked: revoked.map((b) => b.name)
    };
  }

  /**
   * Two-Phase Sale: Phase 2B (Cancel reservation if bot points crediting fails)
   */
  static async cancelSale({ reservationId, reason = '' }) {
    if (!reservationId) throw new Error('reservationId is required');

    const now = Date.now();
    const reservation = await queryOne('SELECT * FROM sales_reservations WHERE id = ?', [reservationId]);
    if (!reservation) throw new Error('Reservation ID not found');

    if (reservation.status === 'committed') {
      throw new Error('Cannot cancel an already committed sale');
    }

    await execute("UPDATE sales_reservations SET status = 'cancelled', updated_at = ? WHERE id = ?", [now, reservationId]);

    return {
      success: true,
      status: 'cancelled',
      reservationId,
      message: 'Reserved items returned to player available inventory'
    };
  }

  /**
   * Loads active catalog items with rarity metadata (cached in catalogCache).
   */
  static async getCachedCatalogWithRarities() {
    const cacheKey = 'active_catalog_collection_defs';
    const cached = catalogCache.get(cacheKey);
    if (cached) return cached;

    const rows = await queryAll(
      `SELECT 
         ci.id, ci.category, ci.name, ci.description, ci.image_url, ci.sort_order,
         r.id as rarity_id, r.name as rarity_name, r.display_color as rarity_color, r.sort_order as rarity_sort
       FROM catalog_items ci
       JOIN rarities r ON ci.rarity_id = r.id
       WHERE ci.active = 1`
    );
    catalogCache.set(cacheKey, rows, 300000);
    return rows;
  }

  /**
   * Fetches collection for public display with filtering, discovery state, and sorting.
   */
  static async getCategoryCollection({
    publicPlayerId,
    category = 'all',
    rarityFilter = null,
    statusFilter = null,
    sortBy = 'rarity'
  }) {
    const cleanId = (publicPlayerId || '').trim();
    const player = await PlayerService.getPlayerByPublicId(cleanId);
    if (!player) return null;

    // Fetch cached active catalog definitions and lightweight player inventory in parallel
    const [catalogRows, invRows] = await Promise.all([
      this.getCachedCatalogWithRarities(),
      queryAll(
        'SELECT item_id, quantity, first_found_at, last_found_at FROM player_inventory WHERE player_id = ? AND quantity > 0',
        [player.id]
      )
    ]);

    const invMap = new Map(invRows.map((r) => [r.item_id, r]));

    let discoveredCount = 0;
    let totalCount = 0;
    const mappedItems = [];

    for (const c of catalogRows) {
      if (category && category !== 'all' && c.category !== category) continue;
      if (rarityFilter && c.rarity_id !== rarityFilter) continue;

      const inv = invMap.get(c.id);
      const quantity = inv ? Number(inv.quantity || 0) : 0;
      const isDiscovered = quantity > 0;
      if (isDiscovered) discoveredCount++;
      totalCount++;

      mappedItems.push({
        id: c.id,
        category: c.category,
        name: c.name,
        description: c.description,
        imageUrl: c.image_url,
        rarityId: c.rarity_id,
        rarityName: c.rarity_name,
        rarityColor: c.rarity_color,
        quantity,
        isDiscovered,
        firstFoundAt: inv ? inv.first_found_at : null,
        lastFoundAt: inv ? inv.last_found_at : null,
        _raritySort: Number(c.rarity_sort || 0),
        _sortOrder: Number(c.sort_order || 0)
      });
    }

    let filteredItems = mappedItems;
    if (statusFilter === 'discovered') {
      filteredItems = mappedItems.filter((i) => i.isDiscovered);
    } else if (statusFilter === 'undiscovered') {
      filteredItems = mappedItems.filter((i) => !i.isDiscovered);
    }

    const cmpName = (a, b) => (a.name < b.name ? -1 : (a.name > b.name ? 1 : 0));
    if (sortBy === 'quantity') {
      filteredItems.sort((a, b) => (b.quantity - a.quantity) || (b._raritySort - a._raritySort) || cmpName(a, b));
    } else if (sortBy === 'name') {
      filteredItems.sort(cmpName);
    } else {
      filteredItems.sort((a, b) => (b._raritySort - a._raritySort) || (a._sortOrder - b._sortOrder) || cmpName(a, b));
    }

    const cleanItems = filteredItems.map(({ _raritySort, _sortOrder, ...item }) => item);

    const completionPercentage =
      totalCount > 0 ? Math.round((discoveredCount / totalCount) * 1000) / 10 : 0;

    return {
      category,
      summary: {
        discovered: discoveredCount,
        total: totalCount,
        completionPercentage
      },
      items: cleanItems
    };
  }

  /**
   * Returns active catalogue items with rarity details and base sale values.
   */
  static async getCatalog(category = null) {
    const cacheKey = 'cat_' + (category || 'all');
    const cached = catalogCache.get(cacheKey);
    if (cached) return cached;

    let sql = `
      SELECT ci.id, ci.category, ci.name, ci.rarity_id, ci.description, ci.image_url, ci.base_sale_value, ci.sort_order,
             r.name as rarity_name, r.display_color as rarity_color
      FROM catalog_items ci
      JOIN rarities r ON ci.rarity_id = r.id
      WHERE ci.active = 1
    `;
    const params = [];
    if (category) {
      sql += ' AND ci.category = ?';
      params.push(category);
    }
    sql += ' ORDER BY ci.category ASC, ci.sort_order ASC';

    const items = await queryAll(sql, params);
    catalogCache.set(cacheKey, items);
    return items;
  }

  /**
   * Synchronizes or adds catalogue items safely without touching player inventory.
   */
  static async syncCatalog(items = []) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new Error('items array is required');
    }

    catalogCache.clear();
    profileResponseCache.clear();

    const sqlSync = `
      INSERT INTO catalog_items (id, category, name, rarity_id, description, image_url, active, sort_order, base_sale_value)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        category = excluded.category,
        name = excluded.name,
        rarity_id = excluded.rarity_id,
        description = excluded.description,
        image_url = excluded.image_url,
        active = excluded.active,
        sort_order = excluded.sort_order,
        base_sale_value = excluded.base_sale_value;
    `;

    let updatedCount = 0;
    for (const item of items) {
      if (!item.id || !item.name || !item.category || !item.rarityId) {
        continue;
      }
      await execute(sqlSync, [
        item.id,
        item.category,
        item.name,
        item.rarityId,
        item.description || '',
        item.imageUrl || `/assets/items/${item.id}.svg`,
        item.active !== undefined ? (item.active ? 1 : 0) : 1,
        item.sortOrder || 99,
        item.baseSaleValue || 0
      ]);
      updatedCount++;
    }

    return { success: true, count: updatedCount };
  }
}
