import { queryOne, queryAll, execute } from '../db/index.js';
import { sseService } from './sseService.js';
import { catalogCache } from './cacheService.js';

export class AchievementService {
  static async getActiveAchievements() {
    const cached = catalogCache.get('active_achievements_defs');
    if (cached) return cached;
    const rows = await queryAll('SELECT * FROM achievements WHERE active = 1 ORDER BY sort_order ASC');
    catalogCache.set('active_achievements_defs', rows, 300000);
    return rows;
  }

  /**
   * Evaluates all data-driven achievement criteria against current owned inventory.
   * Awards newly qualified badges and automatically revokes badges if an item sale
   * drops the player below the requirement threshold.
   */
  static async evaluatePlayerAchievements(playerId) {
    const now = Date.now();

    // 1. Fetch cached achievement defs and all player state in parallel (eliminates N+1 queries)
    const [achievements, currentRows, invRows, pRow, castleRow] = await Promise.all([
      this.getActiveAchievements(),
      queryAll('SELECT * FROM player_achievements WHERE player_id = ?', [playerId]),
      queryAll(
        `SELECT pi.item_id, pi.quantity, ci.category 
         FROM player_inventory pi
         JOIN catalog_items ci ON pi.item_id = ci.id
         WHERE pi.player_id = ? AND pi.quantity > 0 AND ci.active = 1`,
        [playerId]
      ),
      queryOne('SELECT balance, attendance_streak, longest_attendance_streak FROM players WHERE id = ?', [playerId]),
      queryOne('SELECT castle_level, total_goti_spent FROM water_castles WHERE user_id = ?', [playerId])
    ]);

    const existingStates = new Map();
    for (const row of currentRows) {
      existingStates.set(row.achievement_id, row);
    }

    const uniqueByCat = { all: 0, fish: 0, mining: 0, chest: 0 };
    const totalByCat = { all: 0, fish: 0, mining: 0, chest: 0 };
    const ownedItemSet = new Set();

    for (const inv of invRows) {
      ownedItemSet.add(inv.item_id);
      uniqueByCat.all += 1;
      totalByCat.all += inv.quantity;
      if (uniqueByCat[inv.category] !== undefined) {
        uniqueByCat[inv.category] += 1;
        totalByCat[inv.category] += inv.quantity;
      }
    }

    const awarded = [];
    const revoked = [];

    const sqlUnlock = `
      INSERT INTO player_achievements (player_id, achievement_id, status, unlocked_at, revoked_at, updated_at)
      VALUES (?, ?, 'unlocked', ?, NULL, ?)
      ON CONFLICT(player_id, achievement_id) DO UPDATE SET
        status = 'unlocked',
        revoked_at = NULL,
        updated_at = excluded.updated_at;
    `;

    const sqlRevoke = `
      UPDATE player_achievements
      SET status = 'revoked', revoked_at = ?, updated_at = ?
      WHERE player_id = ? AND achievement_id = ? AND status = 'unlocked';
    `;

    const writeOps = [];

    for (const ach of achievements) {
      let meetsRequirement = false;

      if (ach.requirement_type === 'unique_count') {
        const count = uniqueByCat[ach.category] || 0;
        meetsRequirement = count >= ach.requirement_value;
      } else if (ach.requirement_type === 'total_count') {
        const count = totalByCat[ach.category] || 0;
        meetsRequirement = count >= ach.requirement_value;
      } else if (ach.requirement_type === 'specific_item') {
        meetsRequirement = ownedItemSet.has(ach.code);
      } else if (ach.requirement_type === 'castle_level') {
        meetsRequirement = Number(castleRow?.castle_level || 0) >= ach.requirement_value;
      } else if (ach.requirement_type === 'attendance_streak') {
        meetsRequirement = Math.max(Number(pRow?.attendance_streak || 0), Number(pRow?.longest_attendance_streak || 0)) >= ach.requirement_value;
      } else if (ach.requirement_type === 'balance') {
        meetsRequirement = Number(pRow?.balance || 0) >= ach.requirement_value;
      } else if (ach.requirement_type === 'castle_spent') {
        meetsRequirement = Number(castleRow?.total_goti_spent || 0) >= ach.requirement_value;
      }

      const currentState = existingStates.get(ach.id);

      if (meetsRequirement) {
        if (!currentState || currentState.status !== 'unlocked') {
          writeOps.push(execute(sqlUnlock, [playerId, ach.id, now, now]));
          existingStates.set(ach.id, {
            achievement_id: ach.id,
            status: 'unlocked',
            unlocked_at: currentState?.unlocked_at || now,
            revoked_at: null
          });
          awarded.push({
            id: ach.id,
            name: ach.name,
            description: ach.description,
            badgeIcon: ach.badge_icon
          });
        }
      } else {
        // Requirement is lost (e.g. final copy of item was sold)
        if (currentState && currentState.status === 'unlocked') {
          writeOps.push(execute(sqlRevoke, [now, now, playerId, ach.id]));
          existingStates.set(ach.id, {
            ...currentState,
            status: 'revoked',
            revoked_at: now
          });
          revoked.push({
            id: ach.id,
            name: ach.name,
            description: ach.description,
            badgeIcon: ach.badge_icon
          });
        }
      }
    }

    if (writeOps.length > 0) {
      await Promise.all(writeOps);
    }

    return { awarded, revoked, achievements, existingStates };
  }

  static async getPlayerAchievements(playerId) {
    let evalResult = null;
    try {
      evalResult = await this.evaluatePlayerAchievements(playerId);
    } catch (_) {}

    const achievements = evalResult?.achievements || await this.getActiveAchievements();
    let statesMap = evalResult?.existingStates;
    if (!statesMap) {
      const currentRows = await queryAll('SELECT * FROM player_achievements WHERE player_id = ?', [playerId]);
      statesMap = new Map(currentRows.map((r) => [r.achievement_id, r]));
    }

    let unlockedCount = 0;
    const list = achievements.map((a) => {
      const pa = statesMap.get(a.id);
      const isUnlocked = pa?.status === 'unlocked';
      if (isUnlocked) unlockedCount++;
      return {
        id: a.id,
        code: a.code,
        name: a.name,
        description: a.description,
        category: a.category,
        badgeIcon: a.badge_icon,
        requirementType: a.requirement_type,
        requirementValue: a.requirement_value,
        isUnlocked,
        unlockedAt: pa ? pa.unlocked_at : null,
        revokedAt: pa ? pa.revoked_at : null
      };
    });

    return {
      unlockedCount,
      totalCount: achievements.length,
      achievements: list
    };
  }

  static async syncDirect(youtubeChannelId, achievementId, action = 'unlock') {
    const player = await queryOne(
      'SELECT id, public_player_id FROM players WHERE youtube_channel_id = ?',
      [youtubeChannelId]
    );
    if (!player) throw new Error('Player not found for YouTube ID');

    const ach = await queryOne('SELECT id, name, description, badge_icon FROM achievements WHERE id = ?', [achievementId]);
    if (!ach) throw new Error('Achievement ID not found');

    const now = Date.now();
    if (action === 'unlock') {
      await execute(
        `INSERT INTO player_achievements (player_id, achievement_id, status, unlocked_at, revoked_at, updated_at)
         VALUES (?, ?, 'unlocked', ?, NULL, ?)
         ON CONFLICT(player_id, achievement_id) DO UPDATE SET
           status = 'unlocked', revoked_at = NULL, updated_at = excluded.updated_at;`,
        [player.id, ach.id, now, now]
      );

      sseService.broadcastToPlayer(player.public_player_id, 'achievement_unlocked', {
        id: ach.id,
        name: ach.name,
        description: ach.description,
        badgeIcon: ach.badge_icon
      });

      return { publicPlayerId: player.public_player_id, achievementId: ach.id, status: 'unlocked' };
    } else {
      await execute(
        `UPDATE player_achievements
         SET status = 'revoked', revoked_at = ?, updated_at = ?
         WHERE player_id = ? AND achievement_id = ? AND status = 'unlocked';`,
        [now, now, player.id, ach.id]
      );

      sseService.broadcastToPlayer(player.public_player_id, 'achievement_revoked', {
        id: ach.id,
        name: ach.name,
        description: ach.description,
        badgeIcon: ach.badge_icon
      });

      return { publicPlayerId: player.public_player_id, achievementId: ach.id, status: 'revoked' };
    }
  }
}
