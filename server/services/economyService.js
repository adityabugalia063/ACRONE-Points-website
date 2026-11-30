import crypto from 'node:crypto';
import {
  queryOne,
  queryAll,
  withTransaction,
  txnQueryOne,
  txnQueryAll,
  txnExecute
} from '../db/index.js';
import { WaterCastleService } from './waterCastleService.js';
import { sseService } from './sseService.js';
import { catalogCache, playerCache, profileResponseCache } from './cacheService.js';

function createError(code, message, status = 400) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
}

const ALLOWED_ECONOMY_KEYS = new Set([
  'water_castle_enabled',
  'max_castle_level',
  'fallback_castle_image',
  'min_qualifying_watch_minutes',
  'stream_grace_minutes',
  'min_stream_duration_minutes',
  'watch_interval_minutes',
  'watch_points_per_interval',
  'watch_earning_enabled',
  'daily_enabled',
  'daily_points',
  'streaks_enabled',
  'streak_milestone_days',
  'streak_milestone_bonus',
  'streak_milestone_bonus_increment',
  'attendance_stream_reward_points',
  'attendance_streak_daily_bonus_per_level',
  'daily_earn_cap',
  'daily_wager_limit',
  'first_chat_bonus_points',
  'member_multiplier',
  'bundles_enabled'
]);

export class EconomyService {
  static async getAdminConfig() {
    const cfg = await WaterCastleService.getEconomyConfigMap();
    const castleLevels = await WaterCastleService.getLevelConfigs();
    const bundles = await queryAll(
      'SELECT * FROM goti_bundles ORDER BY sort_order ASC, price_cents ASC;'
    );

    return {
      economy: {
        waterCastleEnabled: cfg.water_castle_enabled !== 'false',
        maxCastleLevel: parseInt(cfg.max_castle_level || '50', 10),
        fallbackCastleImage: cfg.fallback_castle_image || '/assets/castles/fallback_castle.svg',
        minQualifyingWatchMinutes: parseInt(cfg.min_qualifying_watch_minutes || '15', 10),
        streamGraceMinutes: parseInt(cfg.stream_grace_minutes || '10', 10),
        minStreamDurationMinutes: parseInt(cfg.min_stream_duration_minutes || '15', 10),
        watchIntervalMinutes: parseInt(cfg.watch_interval_minutes || '10', 10),
        watchPointsPerInterval: parseInt(cfg.watch_points_per_interval || '3', 10),
        watchEarningEnabled: cfg.watch_earning_enabled !== 'false',
        dailyEnabled: cfg.daily_enabled !== 'false',
        dailyPoints: parseInt(cfg.daily_points || '10', 10),
        streaksEnabled: cfg.streaks_enabled !== 'false',
        streakMilestoneDays: parseInt(cfg.streak_milestone_days || '10', 10),
        streakMilestoneBonus: parseInt(cfg.streak_milestone_bonus || '100', 10),
        streakMilestoneBonusIncrement: parseInt(cfg.streak_milestone_bonus_increment || '50', 10),
        attendanceStreamRewardPoints: parseInt(cfg.attendance_stream_reward_points || '0', 10),
        attendanceStreakDailyBonusPerLevel: parseInt(cfg.attendance_streak_daily_bonus_per_level || '0', 10),
        dailyEarnCap: parseInt(cfg.daily_earn_cap || '0', 10),
        dailyWagerLimit: parseInt(cfg.daily_wager_limit || '0', 10),
        firstChatBonusPoints: parseInt(cfg.first_chat_bonus_points || '21', 10),
        memberMultiplier: parseFloat(cfg.member_multiplier || '1.4'),
        bundlesEnabled: cfg.bundles_enabled !== 'false'
      },
      castleLevels,
      bundles: bundles.map((b) => ({
        id: b.id,
        name: b.name,
        gotiAmount: Number(b.goti_amount),
        priceDisplay: b.price_display,
        priceCents: Number(b.price_cents),
        currency: b.currency,
        description: b.description,
        active: Boolean(b.active),
        sortOrder: Number(b.sort_order)
      }))
    };
  }

  static async updateAdminConfig(payload = {}) {
    const now = Date.now();
    const keyMap = {
      waterCastleEnabled: 'water_castle_enabled',
      maxCastleLevel: 'max_castle_level',
      fallbackCastleImage: 'fallback_castle_image',
      minQualifyingWatchMinutes: 'min_qualifying_watch_minutes',
      streamGraceMinutes: 'stream_grace_minutes',
      minStreamDurationMinutes: 'min_stream_duration_minutes',
      watchIntervalMinutes: 'watch_interval_minutes',
      watchPointsPerInterval: 'watch_points_per_interval',
      watchEarningEnabled: 'watch_earning_enabled',
      dailyEnabled: 'daily_enabled',
      dailyPoints: 'daily_points',
      streaksEnabled: 'streaks_enabled',
      streakMilestoneDays: 'streak_milestone_days',
      streakMilestoneBonus: 'streak_milestone_bonus',
      streakMilestoneBonusIncrement: 'streak_milestone_bonus_increment',
      attendanceStreamRewardPoints: 'attendance_stream_reward_points',
      attendanceStreakDailyBonusPerLevel: 'attendance_streak_daily_bonus_per_level',
      dailyEarnCap: 'daily_earn_cap',
      dailyWagerLimit: 'daily_wager_limit',
      firstChatBonusPoints: 'first_chat_bonus_points',
      memberMultiplier: 'member_multiplier',
      bundlesEnabled: 'bundles_enabled'
    };

    const economyInput = payload.economy || payload;
    await withTransaction(async (txn) => {
      for (const [camel, val] of Object.entries(economyInput || {})) {
        const dbKey = keyMap[camel] || (ALLOWED_ECONOMY_KEYS.has(camel) ? camel : null);
        if (!dbKey || val === undefined || val === null) continue;
        if (typeof val === 'number' && (!Number.isFinite(val) || val < 0)) {
          throw createError('INVALID_CONFIG_VALUE', `${dbKey} cannot be negative.`, 400);
        }
        await txnExecute(
          txn,
          `INSERT INTO economy_config (config_key, config_value, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(config_key) DO UPDATE SET config_value = excluded.config_value, updated_at = excluded.updated_at;`,
          [dbKey, String(val), now]
        );
      }
    });

    if (payload.castleLevels || payload.maxCastleLevel !== undefined || payload.waterCastleEnabled !== undefined) {
      await WaterCastleService.updateCastleConfig({
        enabled: economyInput.waterCastleEnabled,
        maxLevel: economyInput.maxCastleLevel,
        fallbackImage: economyInput.fallbackCastleImage,
        levels: payload.castleLevels
      });
    }

    if (Array.isArray(payload.bundles)) {
      await this.updateBundles(payload.bundles);
    }

    catalogCache.clear();
    profileResponseCache.clear();
    return this.getAdminConfig();
  }

  static async updateBundles(bundles = []) {
    const now = Date.now();
    await withTransaction(async (txn) => {
      for (const b of bundles) {
        if (!b || !b.id || !b.name) continue;
        const gotiAmount = parseInt(b.gotiAmount ?? b.goti_amount ?? 0, 10);
        const priceCents = parseInt(b.priceCents ?? b.price_cents ?? 0, 10);
        if (isNaN(gotiAmount) || gotiAmount <= 0) {
          throw createError('INVALID_BUNDLE', `Bundle ${b.id} gotiAmount must be positive.`, 400);
        }
        if (isNaN(priceCents) || priceCents < 0) {
          throw createError('INVALID_BUNDLE', `Bundle ${b.id} priceCents cannot be negative.`, 400);
        }
        await txnExecute(
          txn,
          `INSERT INTO goti_bundles (id, name, goti_amount, price_display, price_cents, currency, description, active, sort_order, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             name = excluded.name,
             goti_amount = excluded.goti_amount,
             price_display = excluded.price_display,
             price_cents = excluded.price_cents,
             currency = excluded.currency,
             description = excluded.description,
             active = excluded.active,
             sort_order = excluded.sort_order,
             updated_at = excluded.updated_at;`,
          [
            String(b.id).trim(),
            String(b.name).trim(),
            gotiAmount,
            String(b.priceDisplay ?? b.price_display ?? `$${(priceCents / 100).toFixed(2)}`),
            priceCents,
            String(b.currency || 'USD').toUpperCase(),
            String(b.description || ''),
            b.active === false || b.active === 0 ? 0 : 1,
            parseInt(b.sortOrder ?? b.sort_order ?? 1, 10) || 1,
            now
          ]
        );
      }
    });
  }

  static async getPublicEconomySummary() {
    const full = await this.getAdminConfig();
    const recentStreams = await queryAll(
      `SELECT session_id, status, started_at, ended_at, min_qualifying_watch_minutes, qualifying_viewers_count, reset_viewers_count
       FROM stream_sessions
       ORDER BY started_at DESC
       LIMIT 10;`
    );

    return {
      currencyName: 'GOTI',
      waterCastle: {
        enabled: full.economy.waterCastleEnabled,
        maxLevel: full.economy.maxCastleLevel,
        fallbackImage: full.economy.fallbackCastleImage,
        levels: full.castleLevels.filter((l) => l.level <= full.economy.maxCastleLevel)
      },
      earningAndAttendance: {
        watchEarningEnabled: full.economy.watchEarningEnabled,
        watchIntervalMinutes: full.economy.watchIntervalMinutes,
        watchPointsPerInterval: full.economy.watchPointsPerInterval,
        dailyEnabled: full.economy.dailyEnabled,
        dailyPoints: full.economy.dailyPoints,
        streaksEnabled: full.economy.streaksEnabled,
        minQualifyingWatchMinutes: full.economy.minQualifyingWatchMinutes,
        streakMilestoneDays: full.economy.streakMilestoneDays,
        streakMilestoneBonus: full.economy.streakMilestoneBonus,
        streakMilestoneBonusIncrement: full.economy.streakMilestoneBonusIncrement,
        attendanceStreamRewardPoints: full.economy.attendanceStreamRewardPoints,
        firstChatBonusPoints: full.economy.firstChatBonusPoints,
        memberMultiplier: full.economy.memberMultiplier
      },
      optionalBundles: {
        enabled: full.economy.bundlesEnabled,
        disclaimer:
          'Optional transparent supporter bundles with fixed GOTI quantities. All Water Castle upgrades and collectibles are earnable 100% free through stream watchtime, attendance, and chat games. No randomized paid loot mechanics.',
        items: full.economy.bundlesEnabled ? full.bundles.filter((b) => b.active) : []
      },
      recentStreams: recentStreams.map((s) => ({
        sessionId: s.session_id,
        status: s.status,
        startedAt: Number(s.started_at),
        endedAt: s.ended_at ? Number(s.ended_at) : null,
        minQualifyingWatchMinutes: Number(s.min_qualifying_watch_minutes),
        qualifyingViewersCount: Number(s.qualifying_viewers_count),
        resetViewersCount: Number(s.reset_viewers_count)
      }))
    };
  }

  /**
   * Returns unacknowledged website GOTI deductions and current castle states so the
   * desktop bot can subtract website spends locally and stay 100% synchronized.
   */
  static async getPendingBotSync(youtubeChannelId = null) {
    let sql = `
      SELECT gt.id, gt.player_id, gt.tx_type, gt.amount_delta, gt.reference_id, gt.detail, gt.created_at,
             p.youtube_channel_id, p.public_player_id, p.balance, p.balance_revision,
             wc.castle_level, wc.current_upgrade_contribution, wc.total_goti_spent
      FROM goti_transactions gt
      JOIN players p ON gt.player_id = p.id
      LEFT JOIN water_castles wc ON wc.user_id = p.id
      WHERE gt.source = 'website' AND gt.bot_acked = 0
    `;
    const args = [];
    if (youtubeChannelId) {
      sql += ' AND p.youtube_channel_id = ?';
      args.push(youtubeChannelId);
    }
    sql += ' ORDER BY gt.created_at ASC LIMIT 250;';
    const pendingRows = await queryAll(sql, args);

    let castleSql = `
      SELECT p.youtube_channel_id, p.public_player_id, p.balance, p.balance_revision,
             wc.castle_level, wc.current_upgrade_contribution, wc.total_goti_spent, wc.updated_at
      FROM water_castles wc
      JOIN players p ON wc.user_id = p.id
    `;
    const castleArgs = [];
    if (youtubeChannelId) {
      castleSql += ' WHERE p.youtube_channel_id = ?';
      castleArgs.push(youtubeChannelId);
    }
    const castles = await queryAll(castleSql, castleArgs);

    return {
      success: true,
      pendingTransactions: pendingRows.map((r) => ({
        id: r.id,
        youtubeChannelId: r.youtube_channel_id,
        publicPlayerId: r.public_player_id,
        txType: r.tx_type,
        amountDelta: Number(r.amount_delta),
        amountSpent: Math.abs(Number(r.amount_delta)),
        referenceId: r.reference_id,
        detail: r.detail,
        createdAt: Number(r.created_at)
      })),
      castles: castles.map((c) => ({
        youtubeChannelId: c.youtube_channel_id,
        publicPlayerId: c.public_player_id,
        balance: Number(c.balance || 0),
        balanceRevision: Number(c.balance_revision || 0),
        castleLevel: Number(c.castle_level || 0),
        currentContribution: Number(c.current_upgrade_contribution || 0),
        totalGotiSpent: Number(c.total_goti_spent || 0),
        updatedAt: Number(c.updated_at || 0)
      }))
    };
  }

  static async ackBotDeductions(transactionIds = []) {
    if (!Array.isArray(transactionIds) || transactionIds.length === 0) {
      return { success: true, acknowledgedCount: 0 };
    }
    const cleanIds = transactionIds.map((id) => String(id || '').trim()).filter(Boolean);
    if (cleanIds.length === 0) return { success: true, acknowledgedCount: 0 };

    let acked = 0;
    await withTransaction(async (txn) => {
      for (const id of cleanIds) {
        const res = await txnExecute(
          txn,
          "UPDATE goti_transactions SET bot_acked = 1 WHERE id = ? AND bot_acked = 0;",
          [id]
        );
        acked += Number(res?.rowsAffected || 0);
      }
    });

    return { success: true, acknowledgedCount: acked };
  }

  /**
   * Authorized server-side GOTI balance adjustment (Bot / Admin only).
   * Public endpoints can never call this method.
   */
  static async grantOrAdjustGoti({
    youtubeChannelId = null,
    publicPlayerId = null,
    amountDelta,
    txType = 'admin_adjustment',
    source = 'admin',
    detail = '',
    referenceId = '',
    idempotencyKey = null
  }) {
    const delta = Number(amountDelta);
    if (!Number.isFinite(delta) || !Number.isInteger(delta) || delta === 0) {
      throw createError('INVALID_AMOUNT', 'amountDelta must be a non-zero whole number.', 400);
    }

    const idemKey = (idempotencyKey && String(idempotencyKey).trim()) || `adj_${crypto.randomUUID()}`;
    const now = Date.now();

    const result = await withTransaction(async (txn) => {
      const existing = await txnQueryOne(
        txn,
        'SELECT * FROM goti_transactions WHERE idempotency_key = ?;',
        [idemKey]
      );
      if (existing) {
        const p = await txnQueryOne(txn, 'SELECT * FROM players WHERE id = ?;', [existing.player_id]);
        return {
          replay: true,
          player: p,
          transactionId: existing.id,
          balance: Number(p?.balance || 0)
        };
      }

      let player = null;
      if (youtubeChannelId) {
        player = await txnQueryOne(txn, 'SELECT * FROM players WHERE youtube_channel_id = ?;', [youtubeChannelId]);
      } else if (publicPlayerId) {
        player = await txnQueryOne(txn, 'SELECT * FROM players WHERE public_player_id = ?;', [publicPlayerId]);
      }
      if (!player) throw createError('PLAYER_NOT_FOUND', 'Player not found.', 404);

      const balBefore = Number(player.balance || 0);
      const balAfter = balBefore + delta;
      if (balAfter < 0) {
        throw createError('INSUFFICIENT_BALANCE', 'Balance adjustment would produce a negative balance.', 400);
      }

      await txnExecute(
        txn,
        `UPDATE players
         SET balance = ?,
             balance_revision = balance_revision + 1,
             balance_updated_at = ?,
             updated_at = ?
         WHERE id = ?;`,
        [balAfter, now, now, player.id]
      );

      const txId = `tx_${crypto.randomUUID()}`;
      await txnExecute(
        txn,
        `INSERT INTO goti_transactions
          (id, idempotency_key, player_id, tx_type, amount_delta, balance_before, balance_after, source, reference_id, detail, bot_acked, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [txId, idemKey, player.id, txType, delta, balBefore, balAfter, source, referenceId || '', detail || '', 1, now]
      );

      const updated = await txnQueryOne(txn, 'SELECT * FROM players WHERE id = ?;', [player.id]);
      return { replay: false, player: updated, transactionId: txId, balance: balAfter };
    });

    if (!result.replay && result.player) {
      playerCache.clear();
      profileResponseCache.clear();
      try {
        sseService.broadcastToPlayer(result.player.public_player_id, 'balance_updated', {
          balance: result.balance,
          revision: Number(result.player.balance_revision || 0),
          updatedAt: now
        });
      } catch (_) {}
    }

    return {
      success: true,
      idempotentReplay: result.replay,
      transactionId: result.transactionId,
      publicPlayerId: result.player?.public_player_id,
      balance: result.balance
    };
  }

  /**
   * Idempotently records a stream session & viewer attendance streaks from the bot.
   * Prevents duplicate session increments and preserves streaks on tracking failures.
   */
  static async syncStreamAttendance({ session, attendanceRecords = [] }) {
    if (!session || !session.sessionId) {
      throw createError('BAD_REQUEST', 'session.sessionId is required.', 400);
    }

    const now = Date.now();
    const validStatuses = new Set(['live', 'pending_end', 'completed', 'tracking_failed', 'cancelled']);
    const status = validStatuses.has(session.status) ? session.status : 'completed';

    const updatedPlayers = [];
    await withTransaction(async (txn) => {
      await txnExecute(
        txn,
        `INSERT INTO stream_sessions
          (session_id, status, started_at, ended_at, min_qualifying_watch_minutes, total_polls, qualifying_viewers_count, reset_viewers_count, note, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id) DO UPDATE SET
           status = excluded.status,
           ended_at = excluded.ended_at,
           min_qualifying_watch_minutes = excluded.min_qualifying_watch_minutes,
           total_polls = excluded.total_polls,
           qualifying_viewers_count = excluded.qualifying_viewers_count,
           reset_viewers_count = excluded.reset_viewers_count,
           note = excluded.note,
           updated_at = excluded.updated_at;`,
        [
          String(session.sessionId),
          status,
          Number(session.startedAt || now),
          session.endedAt ? Number(session.endedAt) : null,
          Math.max(1, Number(session.minQualifyingWatchMinutes || 15)),
          Math.max(0, Number(session.totalPolls || 0)),
          Math.max(0, Number(session.qualifyingViewersCount || 0)),
          Math.max(0, Number(session.resetViewersCount || 0)),
          String(session.note || ''),
          now
        ]
      );

      for (const rec of attendanceRecords) {
        if (!rec || !rec.youtubeChannelId) continue;
        const player = await txnQueryOne(
          txn,
          'SELECT id, public_player_id, attendance_streak, longest_attendance_streak, last_qualified_stream_id FROM players WHERE youtube_channel_id = ?;',
          [rec.youtubeChannelId]
        );
        if (!player) continue;

        const streakAfter = Math.max(0, Number(rec.streakAfter ?? 0));
        const longest = Math.max(Number(player.longest_attendance_streak || 0), Number(rec.longestStreak ?? streakAfter));
        const qualified = rec.qualified ? 1 : 0;

        await txnExecute(
          txn,
          `INSERT INTO stream_attendance
            (session_id, player_id, watch_seconds, qualified, streak_before, streak_after, reward_awarded, processed_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(session_id, player_id) DO NOTHING;`,
          [
            String(session.sessionId),
            player.id,
            Math.max(0, Number(rec.watchSeconds || 0)),
            qualified,
            Math.max(0, Number(rec.streakBefore ?? player.attendance_streak ?? 0)),
            streakAfter,
            Math.max(0, Number(rec.rewardAwarded || 0)),
            now
          ]
        );

        // Update player attendance fields if session is completed (never reset on tracking_failed)
        if (status === 'completed') {
          const lastQualifiedId = qualified
            ? String(session.sessionId)
            : (player.last_qualified_stream_id || '');
          const lastAttendedAt = qualified
            ? Number(rec.attendedAt || now)
            : null;

          await txnExecute(
            txn,
            `UPDATE players
             SET attendance_streak = ?,
                 longest_attendance_streak = ?,
                 last_qualified_stream_id = CASE WHEN ? = 1 THEN ? ELSE last_qualified_stream_id END,
                 last_attended_at = COALESCE(?, last_attended_at),
                 updated_at = ?
             WHERE id = ?;`,
            [
              streakAfter,
              longest,
              qualified,
              lastQualifiedId,
              lastAttendedAt,
              now,
              player.id
            ]
          );

          updatedPlayers.push({
            publicPlayerId: player.public_player_id,
            attendanceStreak: streakAfter,
            longestAttendanceStreak: longest,
            qualified: Boolean(qualified)
          });
        }
      }
    });

    playerCache.clear();
    profileResponseCache.clear();

    for (const p of updatedPlayers) {
      try {
        sseService.broadcastToPlayer(p.publicPlayerId, 'attendance_updated', {
          attendanceStreak: p.attendanceStreak,
          longestAttendanceStreak: p.longestAttendanceStreak,
          qualified: p.qualified,
          sessionId: session.sessionId,
          updatedAt: now
        });
      } catch (_) {}
    }

    return {
      success: true,
      sessionId: session.sessionId,
      status,
      updatedPlayersCount: updatedPlayers.length
    };
  }

  static async syncBotTransactions(transactions = []) {
    if (!Array.isArray(transactions) || transactions.length === 0) {
      return { success: true, inserted: 0 };
    }
    const now = Date.now();
    let inserted = 0;

    await withTransaction(async (txn) => {
      for (const t of transactions) {
        if (!t || !t.idempotencyKey || !t.youtubeChannelId) continue;
        const player = await txnQueryOne(
          txn,
          'SELECT id FROM players WHERE youtube_channel_id = ?;',
          [t.youtubeChannelId]
        );
        if (!player) continue;

        const res = await txnExecute(
          txn,
          `INSERT INTO goti_transactions
            (id, idempotency_key, player_id, tx_type, amount_delta, balance_before, balance_after, source, reference_id, detail, bot_acked, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
           ON CONFLICT(idempotency_key) DO NOTHING;`,
          [
            t.id || `tx_${crypto.randomUUID()}`,
            String(t.idempotencyKey),
            player.id,
            String(t.txType || 'bot_event'),
            Number(t.amountDelta || 0),
            t.balanceBefore !== undefined ? Number(t.balanceBefore) : null,
            t.balanceAfter !== undefined ? Number(t.balanceAfter) : null,
            String(t.source || 'bot'),
            String(t.referenceId || ''),
            String(t.detail || ''),
            Number(t.createdAt || now)
          ]
        );
        inserted += Number(res?.rowsAffected || 0);
      }
    });

    return { success: true, inserted };
  }

  static async getPlayerTransactions(playerId, limit = 30) {
    const cleanLimit = Math.max(1, Math.min(100, parseInt(limit, 10) || 30));
    const rows = await queryAll(
      `SELECT id, tx_type, amount_delta, balance_before, balance_after, source, reference_id, detail, created_at
       FROM goti_transactions
       WHERE player_id = ?
       ORDER BY created_at DESC
       LIMIT ?;`,
      [playerId, cleanLimit]
    );
    return rows.map((r) => ({
      id: r.id,
      txType: r.tx_type,
      amountDelta: Number(r.amount_delta),
      balanceBefore: r.balance_before !== null ? Number(r.balance_before) : null,
      balanceAfter: r.balance_after !== null ? Number(r.balance_after) : null,
      source: r.source,
      referenceId: r.reference_id,
      detail: r.detail,
      createdAt: Number(r.created_at)
    }));
  }
}
