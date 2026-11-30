import { PlayerService } from '../services/playerService.js';
import { InventoryService } from '../services/inventoryService.js';
import { AchievementService } from '../services/achievementService.js';
import { WaterCastleService } from '../services/waterCastleService.js';
import { EconomyService } from '../services/economyService.js';
import { sseService } from '../services/sseService.js';
import { publicRateLimiter, botRateLimiter } from '../middleware/rateLimiter.js';
import { verifyAdminAuth } from '../middleware/auth.js';
import { queryAll } from '../db/index.js';
import { catalogCache, profileResponseCache } from '../services/cacheService.js';

export function registerPublicRoutes(router) {
  // 1. Public Player Profile & Overview Stats
  router.get('/api/public/players/:publicPlayerId', publicRateLimiter, async (req, res) => {
    try {
      const { publicPlayerId } = req.params;
      const cleanKey = (publicPlayerId || '').toLowerCase().trim();

      const cachedPayload = profileResponseCache.get(cleanKey);
      if (cachedPayload) {
        res.setHeader('Cache-Control', 'public, max-age=5, stale-while-revalidate=30');
        res.setHeader('X-Cache', 'HIT');
        return res.status(200).json(cachedPayload);
      }

      const player = await PlayerService.getPlayerByPublicId(publicPlayerId);

      if (!player) {
        return res.status(404).json({
          error: 'PLAYER_NOT_FOUND',
          message: `No collection found for ID: ${publicPlayerId}`
        });
      }

      // Parallelize stats, recent activity, and Water Castle summary (levels loaded on Water Castle tab)
      const [stats, recentActivity, waterCastle] = await Promise.all([
        PlayerService.getPlayerStats(player.id),
        PlayerService.getPlayerRecentActivity(player.id, 8),
        WaterCastleService.buildCastleState(player, null, { includeLevels: false })
      ]);

      const responsePayload = {
        player: {
          publicPlayerId: player.publicPlayerId,
          displayName: player.displayName,
          avatarUrl: player.avatarUrl,
          titleBadge: waterCastle.castleLevel >= 10 ? `Abyssal Sovereign (Lv.${waterCastle.castleLevel})` : 'Collector',
          balance: Number(player.balance || 0),
          attendanceStreak: Number(player.attendanceStreak || 0),
          longestAttendanceStreak: Number(player.longestAttendanceStreak || 0),
          lastAttendedAt: player.lastAttendedAt || null,
          createdAt: player.createdAt,
          lastSeenAt: player.lastSeenAt
        },
        stats,
        waterCastle,
        recentActivity
      };

      profileResponseCache.set(cleanKey, responsePayload);
      if (player.displayName) {
        profileResponseCache.set(player.displayName.toLowerCase().trim(), responsePayload);
      }
      if (player.publicPlayerId) {
        profileResponseCache.set(player.publicPlayerId.toLowerCase().trim(), responsePayload);
      }

      res.setHeader('Cache-Control', 'public, max-age=5, stale-while-revalidate=30');
      res.setHeader('X-Cache', 'MISS');
      return res.status(200).json(responsePayload);
    } catch (err) {
      return res.status(500).json({
        error: 'FETCH_PLAYER_FAILED',
        message: err.message
      });
    }
  });

  // 2. Category Collection
  router.get('/api/public/players/:publicPlayerId/collection', publicRateLimiter, async (req, res) => {
    try {
      const { publicPlayerId } = req.params;
      const { category, rarity, status, sort } = req.query || {};
      const cleanId = (publicPlayerId || '').toLowerCase().trim();
      const cacheKey = `col:${cleanId}:${category || 'all'}:${rarity || 'all'}:${status || 'all'}:${sort || 'rarity'}`;

      const cached = profileResponseCache.get(cacheKey);
      if (cached) {
        res.setHeader('Cache-Control', 'public, max-age=10, stale-while-revalidate=60');
        res.setHeader('X-Cache', 'HIT');
        return res.status(200).json(cached);
      }

      const collection = await InventoryService.getCategoryCollection({
        publicPlayerId,
        category: category || 'all',
        rarityFilter: rarity || null,
        statusFilter: status || null,
        sortBy: sort || 'rarity'
      });

      if (!collection) {
        return res.status(404).json({
          error: 'PLAYER_NOT_FOUND',
          message: `No collection found for ID: ${publicPlayerId}`
        });
      }

      profileResponseCache.set(cacheKey, collection);
      res.setHeader('Cache-Control', 'public, max-age=10, stale-while-revalidate=60');
      res.setHeader('X-Cache', 'MISS');
      return res.status(200).json(collection);
    } catch (err) {
      return res.status(500).json({
        error: 'FETCH_COLLECTION_FAILED',
        message: err.message
      });
    }
  });

  // 3. Public Player Achievements
  router.get('/api/public/players/:publicPlayerId/achievements', publicRateLimiter, async (req, res) => {
    try {
      const { publicPlayerId } = req.params;
      const cleanId = (publicPlayerId || '').toLowerCase().trim();
      const cacheKey = `ach:${cleanId}`;

      const cached = profileResponseCache.get(cacheKey);
      if (cached) {
        res.setHeader('Cache-Control', 'public, max-age=10, stale-while-revalidate=60');
        res.setHeader('X-Cache', 'HIT');
        return res.status(200).json(cached);
      }

      const player = await PlayerService.getPlayerByPublicId(publicPlayerId);

      if (!player) {
        return res.status(404).json({
          error: 'PLAYER_NOT_FOUND',
          message: `No collection found for ID: ${publicPlayerId}`
        });
      }

      const achievementsData = await AchievementService.getPlayerAchievements(player.id);
      profileResponseCache.set(cacheKey, achievementsData);
      res.setHeader('Cache-Control', 'public, max-age=10, stale-while-revalidate=60');
      res.setHeader('X-Cache', 'MISS');
      return res.status(200).json(achievementsData);
    } catch (err) {
      return res.status(500).json({
        error: 'FETCH_ACHIEVEMENTS_FAILED',
        message: err.message
      });
    }
  });

  // 4. Recent Collection Events for Reconnection / Serverless Sync
  router.get('/api/public/players/:publicPlayerId/events', publicRateLimiter, async (req, res) => {
    try {
      const { publicPlayerId } = req.params;
      const since = parseInt(req.query?.since || '0', 10);
      const player = await PlayerService.getPlayerByPublicId(publicPlayerId);

      if (!player) {
        return res.status(404).json({
          error: 'PLAYER_NOT_FOUND',
          message: `Player ${publicPlayerId} not found`
        });
      }

      const rows = await queryAll(
        `SELECT 
           ce.id, ce.event_type, ce.quantity_delta, ce.source, ce.occurred_at,
           ci.id as item_id, ci.name as item_name, ci.category,
           r.name as rarity_name, r.display_color as rarity_color
         FROM collection_events ce
         JOIN catalog_items ci ON ce.item_id = ci.id
         JOIN rarities r ON ci.rarity_id = r.id
         WHERE ce.player_id = ? AND ce.received_at > ?
         ORDER BY ce.received_at ASC
         LIMIT 50`,
        [player.id, since]
      );

      return res.status(200).json({
        publicPlayerId,
        events: rows.map((r) => ({
          id: r.id,
          eventType: r.event_type,
          delta: r.quantity_delta,
          itemId: r.item_id,
          itemName: r.item_name,
          category: r.category,
          rarity: r.rarity_name,
          rarityColor: r.rarity_color,
          occurredAt: r.occurred_at
        }))
      });
    } catch (err) {
      return res.status(500).json({
        error: 'FETCH_EVENTS_FAILED',
        message: err.message
      });
    }
  });

  // 5. Real-time Server-Sent Events (SSE)
  router.get('/api/public/players/:publicPlayerId/stream', async (req, res) => {
    const { publicPlayerId } = req.params;
    const player = await PlayerService.getPlayerByPublicId(publicPlayerId);

    if (!player) {
      return res.status(404).json({
        error: 'PLAYER_NOT_FOUND',
        message: `Player ${publicPlayerId} not found`
      });
    }

    // In serverless environments (e.g. Vercel), persistent SSE streams exceed the execution timeout
    // and cause function timeouts. Signal the client immediately to use light polling instead.
    if (process.env.VERCEL) {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'close',
        'Access-Control-Allow-Origin': '*'
      });
      res.write(`event: sse_unavailable\ndata: ${JSON.stringify({ mode: 'polling', reason: 'serverless' })}\n\n`);
      res.end();
      return;
    }

    // Set SSE HTTP response headers
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': '*'
    });

    sseService.addClient(publicPlayerId, res);
  });

  // 6. Active Catalog & Rarities Metadata
  router.get('/api/public/catalog', publicRateLimiter, async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=3600');
      const cached = catalogCache.get('public_catalog_payload');
      if (cached) {
        return res.status(200).json(cached);
      }

      const [rarities, items] = await Promise.all([
        queryAll('SELECT id, name, display_color, sort_order FROM rarities WHERE active = 1 ORDER BY sort_order ASC'),
        queryAll(
          `SELECT ci.id, ci.category, ci.name, ci.rarity_id, ci.description, ci.image_url, ci.sort_order, ci.base_sale_value
           FROM catalog_items ci
           WHERE ci.active = 1
           ORDER BY ci.sort_order ASC`
        )
      ]);

      const payload = { rarities, itemsCount: items.length, items };
      catalogCache.set('public_catalog_payload', payload, 300000);
      return res.status(200).json(payload);
    } catch (err) {
      return res.status(500).json({
        error: 'FETCH_CATALOG_FAILED',
        message: err.message
      });
    }
  });

  // 7. Player Search (for Homepage lookup)
  router.get('/api/public/search', publicRateLimiter, async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
      const query = req.query?.query || req.query?.q || '';
      const results = await PlayerService.searchPlayers(query, 10);
      return res.status(200).json({
        query,
        count: results.length,
        results
      });
    } catch (err) {
      return res.status(500).json({
        error: 'SEARCH_FAILED',
        message: err.message
      });
    }
  });

  // 8. Water Castle State for a Player
  router.get('/api/public/players/:publicPlayerId/water-castle', publicRateLimiter, async (req, res) => {
    try {
      const { publicPlayerId } = req.params;
      const player = await PlayerService.getPlayerByPublicId(publicPlayerId);
      if (!player) {
        return res.status(404).json({
          error: 'PLAYER_NOT_FOUND',
          message: `No player found for ID: ${publicPlayerId}`
        });
      }

      const waterCastle = await WaterCastleService.buildCastleState(player);
      res.setHeader('Cache-Control', 'no-cache');
      return res.status(200).json({
        player: {
          publicPlayerId: player.publicPlayerId,
          displayName: player.displayName,
          avatarUrl: player.avatarUrl,
          balance: Number(player.balance || 0),
          attendanceStreak: Number(player.attendanceStreak || 0),
          longestAttendanceStreak: Number(player.longestAttendanceStreak || 0),
          lastAttendedAt: player.lastAttendedAt || null
        },
        waterCastle
      });
    } catch (err) {
      return res.status(500).json({
        error: 'WATER_CASTLE_FETCH_FAILED',
        message: err.message
      });
    }
  });

  // 9. Contribute GOTI Toward Player's Water Castle (Server-Validated & Atomic)
  router.post('/api/public/players/:publicPlayerId/water-castle/contribute', publicRateLimiter, async (req, res) => {
    try {
      const { publicPlayerId } = req.params;
      const { amount, idempotencyKey } = req.body || {};
      const headerKey = req.headers['idempotency-key'];

      const result = await WaterCastleService.contributeGoti({
        publicPlayerId,
        amount,
        idempotencyKey: idempotencyKey || headerKey || null,
        source: 'website'
      });

      return res.status(200).json(result);
    } catch (err) {
      const status = err.status || 400;
      return res.status(status).json({
        ok: false,
        error: err.code || 'CONTRIBUTION_FAILED',
        message: err.message,
        ...(err.remainingRequired !== undefined ? { remainingRequired: err.remainingRequired } : {}),
        ...(err.balance !== undefined ? { balance: err.balance } : {})
      });
    }
  });

  // 10. Player GOTI Transaction History (Public-safe ledger summary)
  router.get('/api/public/players/:publicPlayerId/transactions', publicRateLimiter, async (req, res) => {
    try {
      const { publicPlayerId } = req.params;
      const player = await PlayerService.getPlayerByPublicId(publicPlayerId);
      if (!player) {
        return res.status(404).json({
          error: 'PLAYER_NOT_FOUND',
          message: `No player found for ID: ${publicPlayerId}`
        });
      }
      const limit = parseInt(req.query?.limit || '30', 10);
      const transactions = await EconomyService.getPlayerTransactions(player.id, limit);
      return res.status(200).json({
        publicPlayerId: player.publicPlayerId,
        transactions
      });
    } catch (err) {
      return res.status(500).json({ error: 'TRANSACTIONS_FETCH_FAILED', message: err.message });
    }
  });

  // 11. Water Castle Configured Level Tiers
  router.get('/api/public/water-castle/levels', publicRateLimiter, async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
      const [settings, levels] = await Promise.all([
        WaterCastleService.getCastleSettings(),
        WaterCastleService.getLevelConfigs()
      ]);
      return res.status(200).json({
        enabled: settings.enabled,
        maxLevel: settings.maxLevel,
        fallbackImage: settings.fallbackImage,
        levels: levels.filter((l) => l.level <= settings.maxLevel)
      });
    } catch (err) {
      return res.status(500).json({ error: 'FETCH_CASTLE_LEVELS_FAILED', message: err.message });
    }
  });

  // 12. Public Economy Overview & Transparent Optional Bundles
  router.get('/api/public/economy', publicRateLimiter, async (req, res) => {
    try {
      res.setHeader('Cache-Control', 'public, max-age=15, stale-while-revalidate=60');
      const cached = catalogCache.get('public_economy_payload');
      if (cached) {
        return res.status(200).json(cached);
      }
      const info = await EconomyService.getPublicEconomySummary();
      catalogCache.set('public_economy_payload', info, 30000);
      return res.status(200).json(info);
    } catch (err) {
      return res.status(500).json({ error: 'FETCH_ECONOMY_FAILED', message: err.message });
    }
  });

  // 13. Protected Website Admin Endpoints (Authorized Admin Only)
  router.get('/api/v1/admin/config', botRateLimiter, verifyAdminAuth, async (req, res) => {
    try {
      const data = await EconomyService.getAdminConfig();
      return res.status(200).json({ success: true, ...data });
    } catch (err) {
      return res.status(500).json({ error: 'ADMIN_CONFIG_FETCH_FAILED', message: err.message });
    }
  });

  router.post('/api/v1/admin/config', botRateLimiter, verifyAdminAuth, async (req, res) => {
    try {
      const updated = await EconomyService.updateAdminConfig(req.body || {});
      return res.status(200).json({ success: true, ...updated });
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.code || 'ADMIN_CONFIG_UPDATE_FAILED', message: err.message });
    }
  });

  router.post('/api/v1/admin/water-castle/config', botRateLimiter, verifyAdminAuth, async (req, res) => {
    try {
      const updated = await WaterCastleService.updateCastleConfig(req.body || {});
      return res.status(200).json({ success: true, ...updated });
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.code || 'ADMIN_CASTLE_UPDATE_FAILED', message: err.message });
    }
  });

  router.post('/api/v1/admin/bundles', botRateLimiter, verifyAdminAuth, async (req, res) => {
    try {
      await EconomyService.updateBundles(req.body?.bundles || []);
      const data = await EconomyService.getAdminConfig();
      return res.status(200).json({ success: true, bundles: data.bundles });
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.code || 'ADMIN_BUNDLES_UPDATE_FAILED', message: err.message });
    }
  });

  router.post('/api/v1/admin/players/adjust-goti', botRateLimiter, verifyAdminAuth, async (req, res) => {
    try {
      const { youtubeChannelId, publicPlayerId, amountDelta, txType, detail, referenceId, idempotencyKey } = req.body || {};
      const result = await EconomyService.grantOrAdjustGoti({
        youtubeChannelId,
        publicPlayerId,
        amountDelta,
        txType: txType || 'admin_adjustment',
        source: 'admin',
        detail,
        referenceId,
        idempotencyKey: idempotencyKey || req.headers['idempotency-key']
      });
      return res.status(200).json(result);
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.code || 'ADMIN_ADJUST_FAILED', message: err.message });
    }
  });
}
