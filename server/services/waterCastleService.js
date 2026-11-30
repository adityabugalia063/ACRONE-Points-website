import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import {
  queryOne,
  queryAll,
  execute,
  withTransaction,
  txnQueryOne,
  txnQueryAll,
  txnExecute
} from '../db/index.js';
import { sseService } from './sseService.js';
import { catalogCache, playerCache, profileResponseCache } from './cacheService.js';

function createError(code, message, status = 400, extra = {}) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  Object.assign(err, extra);
  return err;
}

export function calculateProgressPercentage(contribution, requiredGoti, isMaxLevel = false) {
  if (isMaxLevel) return 100;
  const req = Number(requiredGoti || 0);
  const contrib = Math.max(0, Number(contribution || 0));
  if (req <= 0) return contrib > 0 ? 100 : 0;
  if (contrib >= req) return 100;
  // Truncate to 2 decimal places (e.g. 10000/70000 = 14.28%, 30000/70000 = 42.85%)
  // so 69,999 / 70,000 displays 99.99% instead of prematurely rounding to 100%.
  return Math.min(99.99, Math.floor((contrib * 10000) / req) / 100);
}

export function defaultCastleImagePath(level, fallbackImage = '/assets/castles/fallback_castle.svg') {
  const lvl = Math.max(0, parseInt(level, 10) || 0);
  if (lvl <= 50) {
    return `/assets/castles/water_castle_level_${String(lvl).padStart(2, '0')}.png`;
  }
  return fallbackImage || '/assets/castles/fallback_castle.svg';
}

export function resolveCastleImageUrl(imagePath, fallbackImage = '/assets/castles/fallback_castle.svg') {
  const fallback = fallbackImage || '/assets/castles/fallback_castle.svg';
  if (!imagePath || typeof imagePath !== 'string') return fallback;
  const clean = imagePath.trim();
  if (!clean) return fallback;
  if (clean.startsWith('http://') || clean.startsWith('https://')) {
    return clean;
  }
  const normalized = clean.startsWith('/') ? clean : `/${clean}`;
  if (normalized.startsWith('/assets/')) {
    const diskPath = path.join(config.publicStaticDir, normalized);
    if (!fs.existsSync(diskPath)) {
      return fallback;
    }
  }
  return normalized;
}

export class WaterCastleService {
  static async getEconomyConfigMap(txn = null) {
    if (!txn) {
      const cached = catalogCache.get('wc_economy_map');
      if (cached) return cached;
    }
    const rows = txn
      ? await txnQueryAll(txn, 'SELECT config_key, config_value FROM economy_config;')
      : await queryAll('SELECT config_key, config_value FROM economy_config;');
    const map = {};
    for (const r of rows) {
      map[r.config_key] = r.config_value;
    }
    if (!txn) {
      catalogCache.set('wc_economy_map', map, 60000);
    }
    return map;
  }

  static async getCastleSettings(txn = null) {
    if (!txn) {
      const cached = catalogCache.get('wc_settings');
      if (cached) return cached;
    }
    const cfg = await this.getEconomyConfigMap(txn);
    const enabled = cfg.water_castle_enabled !== 'false';
    const maxLevel = Math.max(1, parseInt(cfg.max_castle_level || '50', 10) || 50);
    const fallbackImage = cfg.fallback_castle_image || '/assets/castles/fallback_castle.svg';
    const settings = { enabled, maxLevel, fallbackImage };
    if (!txn) {
      catalogCache.set('wc_settings', settings, 60000);
    }
    return settings;
  }

  static async getLevelConfigs(txn = null) {
    if (!txn) {
      const cached = catalogCache.get('wc_level_configs');
      if (cached) return cached;
    }
    const rows = txn
      ? await txnQueryAll(txn, 'SELECT * FROM castle_level_configs ORDER BY castle_level ASC;')
      : await queryAll('SELECT * FROM castle_level_configs ORDER BY castle_level ASC;');
    const settings = await this.getCastleSettings(txn);
    const mapped = rows.map((r) => ({
      level: Number(r.castle_level),
      requiredGoti: Number(r.required_goti || 0),
      castleImage: resolveCastleImageUrl(r.castle_image, settings.fallbackImage),
      configuredImage: r.castle_image,
      title: r.title || `Water Castle Level ${r.castle_level}`,
      description: r.description || '',
      updatedAt: r.updated_at
    }));
    if (!txn) {
      catalogCache.set('wc_level_configs', mapped, 60000);
    }
    return mapped;
  }

  static async ensurePlayerCastle(playerId, txn = null) {
    if (!txn) {
      const existing = await queryOne('SELECT * FROM water_castles WHERE user_id = ?;', [playerId]);
      if (existing) return existing;
    }
    const now = Date.now();
    const sql = `
      INSERT OR IGNORE INTO water_castles
        (user_id, castle_level, current_upgrade_contribution, total_goti_spent, created_at, updated_at)
      VALUES (?, 0, 0, 0, ?, ?);
    `;
    if (txn) {
      await txnExecute(txn, sql, [playerId, now, now]);
      return txnQueryOne(txn, 'SELECT * FROM water_castles WHERE user_id = ?;', [playerId]);
    }
    await execute(sql, [playerId, now, now]);
    return queryOne('SELECT * FROM water_castles WHERE user_id = ?;', [playerId]);
  }

  static async buildCastleState(player, txn = null, options = {}) {
    const includeLevels = options.includeLevels !== false;
    const [settings, castle, levels] = await Promise.all([
      this.getCastleSettings(txn),
      this.ensurePlayerCastle(player.id, txn),
      this.getLevelConfigs(txn)
    ]);

    const levelMap = new Map(levels.map((l) => [l.level, l]));
    const currentLevel = Number(castle.castle_level || 0);
    const isMaxLevel = currentLevel >= settings.maxLevel;
    const currentCfg = levelMap.get(currentLevel) || {
      level: currentLevel,
      requiredGoti: isMaxLevel ? 0 : 1000 * Math.max(1, currentLevel + 1),
      castleImage: resolveCastleImageUrl(defaultCastleImagePath(currentLevel, settings.fallbackImage), settings.fallbackImage),
      configuredImage: defaultCastleImagePath(currentLevel, settings.fallbackImage),
      title: `Water Castle Level ${currentLevel}`,
      description: ''
    };
    const nextCfg = !isMaxLevel ? (levelMap.get(currentLevel + 1) || null) : null;

    const requiredGoti = isMaxLevel ? 0 : Math.max(0, Number(currentCfg.requiredGoti || 0));
    const currentContrib = Math.max(0, Number(castle.current_upgrade_contribution || 0));
    const clampedContrib = isMaxLevel ? 0 : Math.min(currentContrib, requiredGoti);
    const remainingGoti = isMaxLevel ? 0 : Math.max(0, requiredGoti - currentContrib);
    const progressPercentage = calculateProgressPercentage(currentContrib, requiredGoti, isMaxLevel);

    const contribRows = txn
      ? await txnQueryAll(
          txn,
          `SELECT id, amount, level_before, level_after, contribution_before, contribution_after, required_goti, upgraded, source, created_at
           FROM castle_contributions
           WHERE player_id = ?
           ORDER BY created_at DESC
           LIMIT 20;`,
          [player.id]
        )
      : await queryAll(
          `SELECT id, amount, level_before, level_after, contribution_before, contribution_after, required_goti, upgraded, source, created_at
           FROM castle_contributions
           WHERE player_id = ?
           ORDER BY created_at DESC
           LIMIT 20;`,
          [player.id]
        );

    return {
      enabled: settings.enabled,
      publicPlayerId: player.public_player_id || player.publicPlayerId,
      displayName: player.display_name || player.displayName,
      balance: Number(player.balance || 0),
      castleLevel: currentLevel,
      maxLevel: settings.maxLevel,
      isMaxLevel,
      title: currentCfg.title,
      description: currentCfg.description,
      castleImage: resolveCastleImageUrl(currentCfg.configuredImage, settings.fallbackImage),
      fallbackImage: settings.fallbackImage,
      nextLevel: isMaxLevel ? null : currentLevel + 1,
      nextLevelTitle: nextCfg ? nextCfg.title : null,
      nextLevelImage: nextCfg ? resolveCastleImageUrl(nextCfg.configuredImage, settings.fallbackImage) : null,
      currentUpgradeContribution: isMaxLevel ? 0 : currentContrib,
      clampedContribution: clampedContrib,
      requiredGoti,
      remainingGoti,
      progressPercentage,
      totalGotiSpent: Number(castle.total_goti_spent || 0),
      upgradedAt: castle.upgraded_at || null,
      updatedAt: castle.updated_at || Date.now(),
      levels: includeLevels ? levels.filter((l) => l.level <= settings.maxLevel) : undefined,
      recentContributions: contribRows.map((c) => ({
        id: c.id,
        amount: Number(c.amount),
        levelBefore: Number(c.level_before),
        levelAfter: Number(c.level_after),
        contributionBefore: Number(c.contribution_before),
        contributionAfter: Number(c.contribution_after),
        requiredGoti: Number(c.required_goti),
        upgraded: Boolean(c.upgraded),
        source: c.source,
        createdAt: Number(c.created_at)
      }))
    };
  }

  static async getPlayerCastleByPublicId(publicPlayerId) {
    if (!publicPlayerId || typeof publicPlayerId !== 'string') return null;
    const clean = publicPlayerId.trim();
    const isPublicId = clean.toLowerCase().startsWith('usr_');
    const player = await queryOne(
      isPublicId
        ? 'SELECT * FROM players WHERE public_player_id = ?'
        : 'SELECT * FROM players WHERE display_name = ? COLLATE NOCASE OR public_player_id = ?',
      isPublicId ? [clean] : [clean, clean]
    );
    if (!player) return null;
    return this.buildCastleState(player);
  }

  /**
   * Atomically deducts GOTI from player's balance and applies it to their Water Castle.
   * Uses serialized write transactions, balance >= amount SQL guards, and idempotency keys.
   */
  static async contributeGoti({
    playerId = null,
    publicPlayerId = null,
    youtubeChannelId = null,
    amount,
    idempotencyKey = null,
    source = 'website',
    botAlreadyDeducted = false,
    botBalance = null,
    botRevision = null
  }) {
    const parsedAmount = Number(amount);
    if (!Number.isFinite(parsedAmount) || !Number.isInteger(parsedAmount) || parsedAmount <= 0) {
      throw createError('INVALID_CONTRIBUTION_AMOUNT', 'Contribution amount must be a positive whole number of GOTI.', 400);
    }

    const cleanSource = ['website', 'bot', 'admin'].includes(String(source || '').toLowerCase())
      ? String(source).toLowerCase()
      : 'website';
    const idemKey = (idempotencyKey && String(idempotencyKey).trim()) || `wc_${crypto.randomUUID()}`;

    const outcome = await withTransaction(async (txn) => {
      // 1. Resolve player inside the transaction
      let player = null;
      if (playerId) {
        player = await txnQueryOne(txn, 'SELECT * FROM players WHERE id = ?;', [playerId]);
      } else if (youtubeChannelId) {
        player = await txnQueryOne(txn, 'SELECT * FROM players WHERE youtube_channel_id = ?;', [youtubeChannelId]);
      } else if (publicPlayerId) {
        const clean = publicPlayerId.trim();
        const isPublicId = clean.toLowerCase().startsWith('usr_');
        player = await txnQueryOne(
          txn,
          isPublicId
            ? 'SELECT * FROM players WHERE public_player_id = ?;'
            : 'SELECT * FROM players WHERE display_name = ? COLLATE NOCASE OR public_player_id = ?;',
          isPublicId ? [clean] : [clean, clean]
        );
      }

      if (!player) {
        throw createError('PLAYER_NOT_FOUND', 'Player account not found.', 404);
      }

      const requestHash = crypto
        .createHash('sha256')
        .update(`${player.id}:${parsedAmount}:${cleanSource}`)
        .digest('hex');

      // 2. Idempotency check
      const existingContrib = await txnQueryOne(
        txn,
        'SELECT * FROM castle_contributions WHERE idempotency_key = ?;',
        [idemKey]
      );

      if (existingContrib) {
        if (existingContrib.request_hash !== requestHash) {
          throw createError(
            'IDEMPOTENCY_CONFLICT',
            'This contribution key was already used with different parameters.',
            409
          );
        }
        const currentState = await this.buildCastleState(player, txn);
        return {
          replay: true,
          player,
          contribution: existingContrib,
          upgraded: Boolean(existingContrib.upgraded),
          levelBefore: Number(existingContrib.level_before),
          levelAfter: Number(existingContrib.level_after),
          amountContributed: Number(existingContrib.amount),
          state: currentState
        };
      }

      // 3. Validate Water Castle configuration & player level
      const settings = await this.getCastleSettings(txn);
      if (!settings.enabled) {
        throw createError('WATER_CASTLE_DISABLED', 'Water Castle upgrades are currently disabled by the administrator.', 403);
      }

      const castle = await this.ensurePlayerCastle(player.id, txn);
      let currentLevel = Number(castle.castle_level || 0);
      let currentContrib = Number(castle.current_upgrade_contribution || 0);

      if (currentLevel >= settings.maxLevel) {
        throw createError('MAX_LEVEL_REACHED', `Your Water Castle is already at the maximum level (Level ${settings.maxLevel}).`, 400);
      }

      const levelRow = await txnQueryOne(
        txn,
        'SELECT * FROM castle_level_configs WHERE castle_level = ?;',
        [currentLevel]
      );
      if (!levelRow) {
        throw createError('CASTLE_CONFIG_MISSING', `Upgrade configuration for Level ${currentLevel} is missing.`, 500);
      }

      const requiredGoti = Math.max(0, Number(levelRow.required_goti || 0));
      if (requiredGoti <= 0) {
        throw createError('CASTLE_CONFIG_INVALID', `Level ${currentLevel} does not have a valid GOTI upgrade cost configured.`, 400);
      }

      const remainingRequired = Math.max(0, requiredGoti - currentContrib);
      if (remainingRequired === 0) {
        throw createError('UPGRADE_ALREADY_FUNDED', 'This level requirement is already satisfied and awaiting reconciliation.', 400);
      }

      if (parsedAmount > remainingRequired) {
        throw createError(
          'EXCEEDS_REMAINING_REQUIREMENT',
          `Contribution of ${parsedAmount.toLocaleString()} GOTI exceeds the remaining ${remainingRequired.toLocaleString()} GOTI required for Level ${currentLevel + 1}.`,
          400,
          { remainingRequired, requiredGoti, currentContribution: currentContrib }
        );
      }

      // 4. Server-authoritative balance check & atomic deduction
      const now = Date.now();
      let balanceBefore = Number(player.balance || 0);
      let balanceAfter = balanceBefore;

      if (!botAlreadyDeducted) {
        if (balanceBefore < parsedAmount) {
          throw createError(
            'INSUFFICIENT_BALANCE',
            `Insufficient GOTI balance. Current balance: ${balanceBefore.toLocaleString()} GOTI; attempted contribution: ${parsedAmount.toLocaleString()} GOTI.`,
            400,
            { balance: balanceBefore, required: parsedAmount }
          );
        }

        const balRes = await txnExecute(
          txn,
          `UPDATE players
           SET balance = balance - ?,
               balance_revision = balance_revision + 1,
               balance_updated_at = ?,
               updated_at = ?
           WHERE id = ? AND balance >= ?;`,
          [parsedAmount, now, now, player.id, parsedAmount]
        );

        if (!balRes || balRes.rowsAffected !== 1) {
          throw createError(
            'INSUFFICIENT_BALANCE',
            'Insufficient GOTI balance for this contribution.',
            400
          );
        }
        balanceAfter = balanceBefore - parsedAmount;
      } else {
        // Bot chat contribution already deducted locally; sync bot balance safely without losing unacked website spends
        const rawBotBal = Math.max(0, Number(botBalance ?? balanceBefore));
        const rawBotRev = Math.max(0, Number(botRevision ?? player.bot_balance_revision ?? 0));
        const unackedRow = await txnQueryOne(
          txn,
          `SELECT COALESCE(SUM(ABS(amount_delta)), 0) as unacked
           FROM goti_transactions
           WHERE player_id = ? AND source = 'website' AND bot_acked = 0 AND amount_delta < 0;`,
          [player.id]
        );
        const unackedWebsiteSpent = Number(unackedRow?.unacked || 0);
        const effectiveBalance = Math.max(0, rawBotBal - unackedWebsiteSpent);
        balanceAfter = effectiveBalance;
        balanceBefore = balanceAfter + parsedAmount;
        if (rawBotRev >= Number(player.bot_balance_revision || 0)) {
          await txnExecute(
            txn,
            `UPDATE players
             SET balance = ?,
                 balance_revision = balance_revision + 1,
                 bot_reported_balance = ?,
                 bot_balance_revision = ?,
                 balance_updated_at = ?,
                 updated_at = ?
             WHERE id = ?;`,
            [effectiveBalance, rawBotBal, rawBotRev, now, now, player.id]
          );
        }
      }

      // 5. Apply contribution & auto-upgrade if requirement reached
      const newContribTotal = currentContrib + parsedAmount;
      const upgraded = newContribTotal >= requiredGoti;
      const levelAfter = upgraded ? currentLevel + 1 : currentLevel;
      const contribAfter = upgraded ? 0 : newContribTotal;
      const newTotalSpent = Number(castle.total_goti_spent || 0) + parsedAmount;

      await txnExecute(
        txn,
        `UPDATE water_castles
         SET castle_level = ?,
             current_upgrade_contribution = ?,
             total_goti_spent = ?,
             upgraded_at = CASE WHEN ? = 1 THEN ? ELSE upgraded_at END,
             updated_at = ?
         WHERE user_id = ?;`,
        [levelAfter, contribAfter, newTotalSpent, upgraded ? 1 : 0, now, now, player.id]
      );

      // 6. Record immutable castle contribution & GOTI ledger entries
      const contribId = `wc_${crypto.randomUUID()}`;
      await txnExecute(
        txn,
        `INSERT INTO castle_contributions
          (id, idempotency_key, request_hash, player_id, amount, level_before, level_after, contribution_before, contribution_after, required_goti, upgraded, source, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          contribId,
          idemKey,
          requestHash,
          player.id,
          parsedAmount,
          currentLevel,
          levelAfter,
          currentContrib,
          contribAfter,
          requiredGoti,
          upgraded ? 1 : 0,
          cleanSource,
          now
        ]
      );

      const txId = `tx_${crypto.randomUUID()}`;
      const needsBotAck = cleanSource === 'website' && !botAlreadyDeducted;
      await txnExecute(
        txn,
        `INSERT INTO goti_transactions
          (id, idempotency_key, player_id, tx_type, amount_delta, balance_before, balance_after, source, reference_id, detail, bot_acked, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
        [
          txId,
          `castle:${idemKey}`,
          player.id,
          upgraded ? 'castle_upgrade' : 'castle_contribution',
          -parsedAmount,
          balanceBefore,
          balanceAfter,
          cleanSource,
          contribId,
          upgraded
            ? `Water Castle upgraded from Level ${currentLevel} to Level ${levelAfter} (+${parsedAmount} GOTI)`
            : `Contributed ${parsedAmount} GOTI toward Water Castle Level ${currentLevel + 1}`,
          needsBotAck ? 0 : 1,
          now
        ]
      );

      // Re-read updated player inside txn for authoritative response
      const updatedPlayer = await txnQueryOne(txn, 'SELECT * FROM players WHERE id = ?;', [player.id]);
      const state = await this.buildCastleState(updatedPlayer, txn);

      return {
        replay: false,
        player: updatedPlayer,
        contributionId: contribId,
        transactionId: txId,
        upgraded,
        levelBefore: currentLevel,
        levelAfter,
        amountContributed: parsedAmount,
        state
      };
    });

    // Clear caches and emit real-time SSE notifications only after transaction commit
    if (!outcome.replay) {
      playerCache.clear();
      profileResponseCache.clear();

      const pubId = outcome.player.public_player_id;
      try {
        sseService.broadcastToPlayer(pubId, 'balance_updated', {
          balance: Number(outcome.player.balance || 0),
          revision: Number(outcome.player.balance_revision || 0),
          updatedAt: Date.now()
        });
        sseService.broadcastToPlayer(pubId, 'castle_updated', {
          ...outcome.state,
          upgraded: outcome.upgraded,
          levelBefore: outcome.levelBefore,
          levelAfter: outcome.levelAfter,
          amountContributed: outcome.amountContributed
        });
      } catch (_) {}
    }

    return {
      success: true,
      idempotentReplay: outcome.replay,
      upgraded: outcome.upgraded,
      levelBefore: outcome.levelBefore,
      levelAfter: outcome.levelAfter,
      amountContributed: outcome.amountContributed,
      waterCastle: outcome.state
    };
  }

  /**
   * Updates Water Castle configuration safely without corrupting existing player progress.
   * If a level's required_goti is lowered to or below a player's current contribution,
   * automatically reconciles that level transition safely without losing total_goti_spent.
   */
  static async updateCastleConfig({ enabled, maxLevel, fallbackImage, levels }) {
    const now = Date.now();
    const result = await withTransaction(async (txn) => {
      if (enabled !== undefined) {
        await txnExecute(
          txn,
          `INSERT INTO economy_config (config_key, config_value, updated_at) VALUES ('water_castle_enabled', ?, ?)
           ON CONFLICT(config_key) DO UPDATE SET config_value = excluded.config_value, updated_at = excluded.updated_at;`,
          [enabled ? 'true' : 'false', now]
        );
      }

      let cleanMax = null;
      if (maxLevel !== undefined) {
        cleanMax = parseInt(maxLevel, 10);
        if (isNaN(cleanMax) || cleanMax < 1 || cleanMax > 200) {
          throw createError('INVALID_MAX_LEVEL', 'maxLevel must be between 1 and 200.', 400);
        }
        await txnExecute(
          txn,
          `INSERT INTO economy_config (config_key, config_value, updated_at) VALUES ('max_castle_level', ?, ?)
           ON CONFLICT(config_key) DO UPDATE SET config_value = excluded.config_value, updated_at = excluded.updated_at;`,
          [String(cleanMax), now]
        );
      }

      if (fallbackImage && typeof fallbackImage === 'string') {
        await txnExecute(
          txn,
          `INSERT INTO economy_config (config_key, config_value, updated_at) VALUES ('fallback_castle_image', ?, ?)
           ON CONFLICT(config_key) DO UPDATE SET config_value = excluded.config_value, updated_at = excluded.updated_at;`,
          [fallbackImage.trim(), now]
        );
      }

      if (Array.isArray(levels)) {
        for (const item of levels) {
          if (!item) continue;
          const lvl = parseInt(item.level ?? item.castleLevel ?? item.castle_level, 10);
          const req = parseInt(item.requiredGoti ?? item.required_goti ?? 0, 10);
          if (isNaN(lvl) || lvl < 0) throw createError('INVALID_CASTLE_LEVEL', 'Castle level must be a non-negative integer.', 400);
          if (isNaN(req) || req < 0) throw createError('INVALID_REQUIRED_GOTI', `Required GOTI for level ${lvl} cannot be negative.`, 400);

          const img = String(item.castleImage ?? item.castle_image ?? item.imagePath ?? defaultCastleImagePath(lvl)).trim();
          const title = String(item.title ?? `Water Castle Level ${lvl}`).trim();
          const desc = String(item.description ?? '').trim();

          await txnExecute(
            txn,
            `INSERT INTO castle_level_configs (castle_level, required_goti, castle_image, title, description, updated_at)
             VALUES (?, ?, ?, ?, ?, ?)
             ON CONFLICT(castle_level) DO UPDATE SET
               required_goti = excluded.required_goti,
               castle_image = excluded.castle_image,
               title = excluded.title,
               description = excluded.description,
               updated_at = excluded.updated_at;`,
            [lvl, req, img, title, desc, now]
          );
        }
      }

      // Safely reconcile any players whose current contribution now meets or exceeds a newly lowered cost
      const settings = await this.getCastleSettings(txn);
      const levelRows = await txnQueryAll(txn, 'SELECT castle_level, required_goti FROM castle_level_configs;');
      const costMap = new Map(levelRows.map((r) => [Number(r.castle_level), Number(r.required_goti)]));

      const castles = await txnQueryAll(
        txn,
        'SELECT user_id, castle_level, current_upgrade_contribution FROM water_castles WHERE current_upgrade_contribution > 0;'
      );
      for (const c of castles) {
        let lvl = Number(c.castle_level);
        let contrib = Number(c.current_upgrade_contribution);
        let changed = false;
        while (lvl < settings.maxLevel) {
          const req = costMap.get(lvl);
          if (req === undefined || req <= 0 || contrib < req) break;
          contrib -= req;
          lvl += 1;
          changed = true;
        }
        if (lvl >= settings.maxLevel && contrib > 0) {
          // Keep excess untouched or cap cleanly if max level reached
          contrib = 0;
          changed = true;
        }
        if (changed) {
          await txnExecute(
            txn,
            `UPDATE water_castles
             SET castle_level = ?, current_upgrade_contribution = ?, upgraded_at = ?, updated_at = ?
             WHERE user_id = ?;`,
            [lvl, contrib, now, now, c.user_id]
          );
        }
      }

      return {
        settings: await this.getCastleSettings(txn),
        levels: await this.getLevelConfigs(txn)
      };
    });

    catalogCache.clear();
    playerCache.clear();
    profileResponseCache.clear();
    return result;
  }

  /**
   * Synchronizes Water Castle state pushed from the desktop bot (when bot processed chat !castle upgrades offline).
   * Merges monotonically so higher progress/spend is never lost.
   */
  static async syncPlayerCastleFromBot({ youtubeChannelId, castleLevel, currentContribution, totalGotiSpent }) {
    const now = Date.now();
    const res = await withTransaction(async (txn) => {
      const player = await txnQueryOne(txn, 'SELECT * FROM players WHERE youtube_channel_id = ?;', [youtubeChannelId]);
      if (!player) throw createError('PLAYER_NOT_FOUND', 'Player not found.', 404);
      const existing = await this.ensurePlayerCastle(player.id, txn);
      const nextSpent = Math.max(Number(existing.total_goti_spent || 0), Math.max(0, Number(totalGotiSpent || 0)));
      const existingLvl = Number(existing.castle_level || 0);
      const incomingLvl = Math.max(0, Number(castleLevel || 0));
      let finalLvl = existingLvl;
      let finalContrib = Number(existing.current_upgrade_contribution || 0);
      if (incomingLvl > existingLvl) {
        finalLvl = incomingLvl;
        finalContrib = Math.max(0, Number(currentContribution || 0));
      } else if (incomingLvl === existingLvl) {
        finalContrib = Math.max(finalContrib, Math.max(0, Number(currentContribution || 0)));
      }
      await txnExecute(
        txn,
        `UPDATE water_castles
         SET castle_level = ?, current_upgrade_contribution = ?, total_goti_spent = ?, updated_at = ?
         WHERE user_id = ?;`,
        [finalLvl, finalContrib, nextSpent, now, player.id]
      );
      const updatedPlayer = await txnQueryOne(txn, 'SELECT * FROM players WHERE id = ?;', [player.id]);
      return this.buildCastleState(updatedPlayer, txn);
    });

    catalogCache.clear();
    playerCache.clear();
    profileResponseCache.clear();
    return res;
  }
}
