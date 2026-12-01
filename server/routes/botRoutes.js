import { PlayerService } from '../services/playerService.js';
import { InventoryService } from '../services/inventoryService.js';
import { AchievementService } from '../services/achievementService.js';
import { WaterCastleService } from '../services/waterCastleService.js';
import { EconomyService } from '../services/economyService.js';
import { FishFightService } from '../services/fishFightService.js';
import { verifyBotAuth } from '../middleware/auth.js';
import { botRateLimiter } from '../middleware/rateLimiter.js';
import { queryOne, queryAll } from '../db/index.js';
import { config } from '../config.js';
import { profileResponseCache, playerCache, searchCache } from '../services/cacheService.js';

function resolveRequestBaseUrl(req) {
  const configured = (config.siteBaseUrl || '').replace(/\/+$/, '');
  const host = req.headers?.['x-forwarded-host'] || req.headers?.host;
  if (configured && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(configured)) {
    return configured;
  }
  if (host) {
    const rawProto = req.headers?.['x-forwarded-proto'] || (config.isProduction || config.isVercel ? 'https' : 'http');
    const proto = String(rawProto).split(',')[0].trim() || 'https';
    return `${proto}://${host}`;
  }
  return configured || 'http://localhost:3000';
}

export function registerBotRoutes(router) {
  // 1. Health Check (Open to hosting probes & authenticated bot checks)
  router.get('/api/v1/bot/health', botRateLimiter, async (req, res) => {
    try {
      // Test database connectivity
      const dbCheck = await queryOne('SELECT 1 as alive;');
      const isDbAlive = Boolean(dbCheck?.alive);

      // Fetch active catalogue counts
      const counts = await queryAll(
        `SELECT category, COUNT(*) as count 
         FROM catalog_items 
         WHERE active = 1 
         GROUP BY category;`
      );

      const catalogue = { fish: 0, mining: 0, chest: 0, total: 0 };
      for (const row of counts) {
        if (catalogue[row.category] !== undefined) {
          catalogue[row.category] = Number(row.count);
        }
        catalogue.total += Number(row.count);
      }

      return res.status(200).json({
        status: isDbAlive ? 'healthy' : 'degraded',
        database: isDbAlive ? 'connected' : 'disconnected',
        apiVersion: '2.0.0',
        timestamp: Date.now(),
        catalogue
      });
    } catch (err) {
      return res.status(500).json({
        status: 'unhealthy',
        database: 'error',
        message: err.message,
        timestamp: Date.now()
      });
    }
  });

  // 2. Player Upsert (Stable YouTube Channel ID mapping)
  router.post('/api/v1/bot/players/upsert', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const { youtubeChannelId, displayName, avatarUrl } = req.body || {};
      if (!youtubeChannelId || typeof youtubeChannelId !== 'string') {
        return res.status(400).json({
          error: 'BAD_REQUEST',
          message: 'youtubeChannelId is required'
        });
      }

      const result = await PlayerService.upsertPlayer({
        youtubeChannelId,
        displayName,
        avatarUrl,
        siteBaseUrl: resolveRequestBaseUrl(req)
      });

      profileResponseCache.clear();
      searchCache.clear();

      return res.status(200).json({
        success: true,
        player: result
      });
    } catch (err) {
      return res.status(500).json({
        error: 'PLAYER_UPSERT_FAILED',
        message: err.message
      });
    }
  });

  // 2b. Player Balance Synchronization (Authoritative Desktop Bot Ledger -> Website Public Mirror)
  router.post('/api/v1/bot/players/balance/sync', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const { youtubeChannelId, balance, revision, eventId } = req.body || {};

      if (!youtubeChannelId || typeof youtubeChannelId !== 'string') {
        return res.status(400).json({
          error: 'BAD_REQUEST',
          message: 'youtubeChannelId is required'
        });
      }

      if (balance === undefined || balance === null) {
        return res.status(400).json({
          error: 'BAD_REQUEST',
          message: 'balance is required'
        });
      }

      const result = await PlayerService.syncPlayerBalance({
        youtubeChannelId,
        balance,
        revision: revision || 0,
        eventId
      });

      profileResponseCache.clear();

      return res.status(200).json(result);
    } catch (err) {
      const status = (err.code === 'BAD_REQUEST' || err.code === 'INVALID_BALANCE' || err.code === 'INVALID_REVISION') ? 400 : 500;
      return res.status(status).json({
        error: err.code || 'BALANCE_SYNC_FAILED',
        message: err.message
      });
    }
  });

  // 3. Catalogue Ingestion / Read
  router.get('/api/v1/bot/catalog', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const category = req.query?.category || null;
      const items = await InventoryService.getCatalog(category);
      return res.status(200).json({
        success: true,
        count: items.length,
        items
      });
    } catch (err) {
      return res.status(500).json({
        error: 'FETCH_CATALOG_FAILED',
        message: err.message
      });
    }
  });

  // 4. Catalogue Synchronization (Non-destructive)
  router.post('/api/v1/bot/catalog/sync', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const { items } = req.body || {};
      if (!items || !Array.isArray(items)) {
        return res.status(400).json({
          error: 'BAD_REQUEST',
          message: 'items array is required'
        });
      }

      const result = await InventoryService.syncCatalog(items);
      return res.status(200).json(result);
    } catch (err) {
      return res.status(500).json({
        error: 'CATALOG_SYNC_FAILED',
        message: err.message
      });
    }
  });

  // 5. Player Inventory Snapshot (Bot recovery and initial sync)
  router.get('/api/v1/bot/players/snapshot', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const { youtubeChannelId, publicPlayerId } = req.query || {};
      if (!youtubeChannelId && !publicPlayerId) {
        return res.status(400).json({
          error: 'BAD_REQUEST',
          message: 'Either youtubeChannelId or publicPlayerId query parameter is required'
        });
      }

      const snapshot = await PlayerService.getPlayerSnapshot({
        youtubeChannelId,
        publicPlayerId
      });

      if (!snapshot) {
        return res.status(404).json({
          error: 'PLAYER_NOT_FOUND',
          message: 'Player could not be found'
        });
      }

      return res.status(200).json({
        success: true,
        ...snapshot
      });
    } catch (err) {
      return res.status(500).json({
        error: 'SNAPSHOT_FAILED',
        message: err.message
      });
    }
  });

  // 6. Collection Events (Find / Drop) - Idempotent
  router.post('/api/v1/bot/collection-events', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const { eventId, youtubeChannelId, itemId, quantity, source, referenceId, occurredAt } = req.body || {};

      if (!eventId || !youtubeChannelId || !itemId) {
        return res.status(400).json({
          error: 'BAD_REQUEST',
          message: 'eventId, youtubeChannelId, and itemId are required'
        });
      }

      let cleanSource = (source || 'fishing').toLowerCase().trim();
      if (cleanSource === 'fish') cleanSource = 'fishing';
      if (cleanSource === 'mine') cleanSource = 'mining';
      if (!['fishing', 'mining', 'chest', 'admin', 'sale'].includes(cleanSource)) {
        cleanSource = 'fishing';
      }

      const result = await InventoryService.recordCollectionEvent({
        eventId,
        youtubeChannelId,
        itemId,
        quantity: parseInt(quantity || 1, 10),
        source: cleanSource,
        referenceId,
        occurredAt
      });

      profileResponseCache.clear();

      return res.status(200).json(result);
    } catch (err) {
      const status = err.message.includes('does not exist') ? 404 : 500;
      return res.status(status).json({
        error: 'COLLECTION_EVENT_FAILED',
        message: err.message
      });
    }
  });

  // 7. Two-Phase Sale: Phase 1 (Reserve)
  router.post('/api/v1/bot/sales/reserve', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const { reservationId, youtubeChannelId, itemId, quantity } = req.body || {};

      if (!reservationId || !youtubeChannelId || !itemId) {
        return res.status(400).json({
          error: 'BAD_REQUEST',
          message: 'reservationId, youtubeChannelId, and itemId are required'
        });
      }

      const result = await InventoryService.reserveSale({
        reservationId,
        youtubeChannelId,
        itemId,
        quantity: parseInt(quantity || 1, 10)
      });

      return res.status(200).json(result);
    } catch (err) {
      const status = err.code === 'INSUFFICIENT_QUANTITY' ? 400 : 500;
      return res.status(status).json({
        error: err.code || 'SALE_RESERVE_FAILED',
        message: err.message,
        available: err.available,
        owned: err.owned
      });
    }
  });

  // 8. Two-Phase Sale: Phase 2A (Commit)
  router.post('/api/v1/bot/sales/commit', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const { reservationId } = req.body || {};

      if (!reservationId) {
        return res.status(400).json({
          error: 'BAD_REQUEST',
          message: 'reservationId is required'
        });
      }

      const result = await InventoryService.commitSale({ reservationId });
      profileResponseCache.clear();
      return res.status(200).json(result);
    } catch (err) {
      const status = err.code === 'RESERVATION_EXPIRED' ? 410 : 500;
      return res.status(status).json({
        error: err.code || 'SALE_COMMIT_FAILED',
        message: err.message
      });
    }
  });

  // 9. Two-Phase Sale: Phase 2B (Cancel)
  router.post('/api/v1/bot/sales/cancel', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const { reservationId, reason } = req.body || {};

      if (!reservationId) {
        return res.status(400).json({
          error: 'BAD_REQUEST',
          message: 'reservationId is required'
        });
      }

      const result = await InventoryService.cancelSale({ reservationId, reason });
      return res.status(200).json(result);
    } catch (err) {
      return res.status(500).json({
        error: 'SALE_CANCEL_FAILED',
        message: err.message
      });
    }
  });

  // 10. Direct Achievement Sync
  router.post('/api/v1/bot/achievements/sync', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const { youtubeChannelId, achievementId, action } = req.body || {};

      if (!youtubeChannelId || !achievementId) {
        return res.status(400).json({
          error: 'BAD_REQUEST',
          message: 'youtubeChannelId and achievementId are required'
        });
      }

      const result = await AchievementService.syncDirect(youtubeChannelId, achievementId, action || 'unlock');
      profileResponseCache.clear();
      return res.status(200).json({
        success: true,
        ...result
      });
    } catch (err) {
      return res.status(500).json({
        error: 'ACHIEVEMENT_SYNC_FAILED',
        message: err.message
      });
    }
  });

  // 11. Water Castle Config Read & Sync
  router.get('/api/v1/bot/water-castle/config', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const settings = await WaterCastleService.getCastleSettings();
      const levels = await WaterCastleService.getLevelConfigs();
      return res.status(200).json({ success: true, settings, levels });
    } catch (err) {
      return res.status(500).json({ error: 'CASTLE_CONFIG_FETCH_FAILED', message: err.message });
    }
  });

  router.post('/api/v1/bot/water-castle/config', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const result = await WaterCastleService.updateCastleConfig(req.body || {});
      return res.status(200).json({ success: true, ...result });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.code || 'CASTLE_CONFIG_UPDATE_FAILED', message: err.message });
    }
  });

  // 12. Water Castle Bot Contribution & State Sync
  router.post('/api/v1/bot/water-castle/contribute', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const { youtubeChannelId, publicPlayerId, amount, idempotencyKey, eventId, botAlreadyDeducted, botBalance, botRevision } = req.body || {};
      const idem = idempotencyKey || eventId || req.headers['idempotency-key'] || null;
      const result = await WaterCastleService.contributeGoti({
        youtubeChannelId,
        publicPlayerId,
        amount,
        idempotencyKey: idem,
        source: 'bot',
        botAlreadyDeducted: Boolean(botAlreadyDeducted),
        botBalance,
        botRevision
      });
      return res.status(200).json(result);
    } catch (err) {
      return res.status(err.status || 400).json({
        error: err.code || 'CASTLE_CONTRIBUTION_FAILED',
        message: err.message
      });
    }
  });

  router.post('/api/v1/bot/water-castle/sync', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const { youtubeChannelId, castleLevel, currentContribution, totalGotiSpent } = req.body || {};
      if (!youtubeChannelId) {
        return res.status(400).json({ error: 'BAD_REQUEST', message: 'youtubeChannelId is required' });
      }
      const state = await WaterCastleService.syncPlayerCastleFromBot({
        youtubeChannelId,
        castleLevel,
        currentContribution,
        totalGotiSpent
      });
      return res.status(200).json({ success: true, waterCastle: state });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.code || 'CASTLE_SYNC_FAILED', message: err.message });
    }
  });

  // 13. Economy Pending Website Spends Pull & Acknowledge (prevents bot overwrites)
  router.get('/api/v1/bot/economy/pending', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const youtubeChannelId = req.query?.youtubeChannelId || null;
      const data = await EconomyService.getPendingBotSync(youtubeChannelId);
      return res.status(200).json(data);
    } catch (err) {
      return res.status(500).json({ error: 'ECONOMY_PENDING_FAILED', message: err.message });
    }
  });

  router.post('/api/v1/bot/economy/ack', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const { transactionIds } = req.body || {};
      const result = await EconomyService.ackBotDeductions(transactionIds);
      return res.status(200).json(result);
    } catch (err) {
      return res.status(500).json({ error: 'ECONOMY_ACK_FAILED', message: err.message });
    }
  });

  // 14. Economy & Attendance Configuration Sync
  router.post('/api/v1/bot/economy/config', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const updated = await EconomyService.updateAdminConfig(req.body || {});
      return res.status(200).json({ success: true, ...updated });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.code || 'ECONOMY_CONFIG_FAILED', message: err.message });
    }
  });

  // 15. Bot Transaction Ledger Sync & Authorized GOTI Grant
  router.post('/api/v1/bot/economy/transactions', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const { transactions } = req.body || {};
      const result = await EconomyService.syncBotTransactions(transactions);
      return res.status(200).json(result);
    } catch (err) {
      return res.status(500).json({ error: 'TRANSACTIONS_SYNC_FAILED', message: err.message });
    }
  });

  router.post('/api/v1/bot/economy/grant', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const { youtubeChannelId, publicPlayerId, amountDelta, txType, detail, referenceId, idempotencyKey } = req.body || {};
      const result = await EconomyService.grantOrAdjustGoti({
        youtubeChannelId,
        publicPlayerId,
        amountDelta,
        txType: txType || 'bot_grant',
        source: 'bot',
        detail,
        referenceId,
        idempotencyKey: idempotencyKey || req.headers['idempotency-key']
      });
      return res.status(200).json(result);
    } catch (err) {
      return res.status(err.status || 400).json({ error: err.code || 'GOTI_GRANT_FAILED', message: err.message });
    }
  });

  // 16. Stream Attendance Streak Sync
  router.post('/api/v1/bot/attendance/sync', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const { session, attendanceRecords } = req.body || {};
      const result = await EconomyService.syncStreamAttendance({ session, attendanceRecords });
      return res.status(200).json(result);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.code || 'ATTENDANCE_SYNC_FAILED', message: err.message });
    }
  });

  // 17. Streamer.bot Fish Fight Chat Challenge Command (!fishfight [amount])
  router.post('/api/v1/bot/fishfight/challenge', botRateLimiter, verifyBotAuth, async (req, res) => {
    try {
      const { youtubeChannelId, displayName, avatarUrl, stakeAmount, targetYoutubeChannelId } = req.body || {};
      if (!youtubeChannelId) {
        return res.status(400).json({ error: 'INVALID_REQUEST', message: 'youtubeChannelId is required' });
      }

      const [player, target] = await Promise.all([
        PlayerService.upsertPlayer({
          youtubeChannelId,
          displayName: displayName || 'Challenger',
          avatarUrl: avatarUrl || ''
        }),
        targetYoutubeChannelId
          ? queryOne('SELECT id FROM players WHERE youtube_channel_id = ?', [targetYoutubeChannelId])
          : Promise.resolve(null)
      ]);

      const targetPlayerId = target ? target.id : null;
      const parsedStake = Math.max(0, parseInt(stakeAmount, 10) || 0);
      const challenge = await FishFightService.createChallenge(player.id, targetPlayerId, parsedStake, player);

      const fullUrl = `${resolveRequestBaseUrl(req)}/fishfight/c/${challenge.token}`;

      return res.status(200).json({
        success: true,
        challengeId: challenge.challengeId,
        token: challenge.token,
        challengeUrl: fullUrl,
        expiresInSeconds: challenge.expiresInSeconds,
        stakeAmount: parsedStake
      });
    } catch (err) {
      return res.status(500).json({ error: 'CHALLENGE_CREATE_FAILED', message: err.message });
    }
  });
}
