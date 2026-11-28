import crypto from 'node:crypto';
import { queryOne, queryAll, execute } from '../db/index.js';
import { calculateCastleAura, simulateBattle, getFormationLayout } from './fishFightCombatService.js';
import { WaterCastleService } from './waterCastleService.js';

/**
 * Service managing Fish Fight challenges, team assembly, inventory reservations,
 * and authoritative match execution.
 */
export class FishFightService {
  /**
   * Helper to retrieve player Water Castle snapshot.
   */
  static async getPlayerCastleInfo(playerId) {
    const player = await queryOne('SELECT * FROM players WHERE id = ?', [playerId]);
    if (!player) return { castle_level: 0, castle_image: '/assets/castles/level_0.png' };
    const castleState = await WaterCastleService.buildCastleState(player);
    return {
      castle_level: castleState.castleLevel,
      castle_image: castleState.castleImage || `/assets/castles/level_${castleState.castleLevel}.png`
    };
  }

  /**
   * Generates a secure random opaque token
   */
  static generateToken() {
    return crypto.randomBytes(16).toString('hex');
  }

  /**
   * Creates a new friend challenge with a 60-second expiry window.
   */
  static async createChallenge(challengerId, targetPlayerId = null, stakeAmount = 0) {
    const challenger = await queryOne('SELECT * FROM players WHERE id = ?', [challengerId]);
    if (!challenger) {
      throw new Error('Challenger player not found');
    }

    const now = Date.now();
    const expiresAt = now + 60 * 1000; // 60 seconds
    const id = `ffc_${crypto.randomUUID()}`;
    const tokenHash = this.generateToken();

    await execute(
      `INSERT INTO fish_fight_challenges (
        id, token_hash, challenger_id, target_player_id, stake_amount,
        status, created_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [id, tokenHash, challenger.id, targetPlayerId, Math.max(0, stakeAmount), now, expiresAt]
    );

    return {
      challengeId: id,
      token: tokenHash,
      challengeUrl: `/fishfight/c/${tokenHash}`,
      expiresAt,
      expiresInSeconds: 60
    };
  }

  /**
   * Read-only public preview DTO for a challenge.
   * STRICT PRIVACY: Never reveals YouTube channel ID, Google sub, points wallet, or hidden team.
   */
  static async getChallengePreview(tokenHash) {
    const challenge = await queryOne(
      'SELECT * FROM fish_fight_challenges WHERE token_hash = ?',
      [tokenHash]
    );

    if (!challenge) {
      const err = new Error('Challenge not found');
      err.code = 'CHALLENGE_NOT_FOUND';
      throw err;
    }

    const now = Date.now();
    if (challenge.status === 'pending' && now > challenge.expires_at) {
      await execute("UPDATE fish_fight_challenges SET status = 'expired' WHERE id = ?", [challenge.id]);
      challenge.status = 'expired';
    }

    const challenger = await queryOne('SELECT * FROM players WHERE id = ?', [challenge.challenger_id]);
    const castle = await FishFightService.getPlayerCastleInfo(challenge.challenger_id);
    const castleAura = calculateCastleAura(castle.castle_level);

    const stake = challenge.stake_amount || 0;
    const totalPool = stake * 2;
    const winnerShare = Math.floor(totalPool * 0.95);
    const platformFee = totalPool - winnerShare;

    return {
      challengeId: challenge.id,
      status: challenge.status,
      expiresAt: challenge.expires_at,
      remainingSeconds: Math.max(0, Math.floor((challenge.expires_at - now) / 1000)),
      format: '5v5 Automatic 3D Fish Battle',
      stakePerPlayer: stake,
      totalPool,
      proposedWinnerPayout: winnerShare,
      platformFee,
      challenger: {
        publicPlayerId: challenger ? challenger.public_player_id : '',
        displayName: challenger ? challenger.display_name : 'Challenger',
        avatarUrl: challenger ? challenger.avatar_url : null,
        castleLevel: castle.castle_level,
        castleImage: castle.castle_image,
        castleAuraPercent: castleAura,
        castleAuraLabel: `Castle Aura +${castleAura}% ATK / DEF / Healing`
      }
    };
  }

  /**
   * Accepts a pending challenge and creates an active match with 30s preparation deadline.
   */
  static async acceptChallenge(tokenHash, accepterId) {
    const accepter = await queryOne('SELECT * FROM players WHERE id = ?', [accepterId]);
    if (!accepter) {
      throw new Error('Accepter player not found');
    }

    const challenge = await queryOne(
      'SELECT * FROM fish_fight_challenges WHERE token_hash = ?',
      [tokenHash]
    );

    if (!challenge) {
      throw new Error('Challenge not found');
    }

    const now = Date.now();
    if (challenge.status !== 'pending' || now > challenge.expires_at) {
      if (challenge.status === 'pending') {
        await execute("UPDATE fish_fight_challenges SET status = 'expired' WHERE id = ?", [challenge.id]);
      }
      const err = new Error('This challenge is no longer available or has expired');
      err.code = 'CHALLENGE_EXPIRED';
      throw err;
    }

    if (challenge.challenger_id === accepter.id) {
      const err = new Error('You cannot accept your own challenge');
      err.code = 'CANNOT_ACCEPT_OWN_CHALLENGE';
      throw err;
    }

    if (challenge.target_player_id && challenge.target_player_id !== accepter.id) {
      const err = new Error('This challenge was designated for another player');
      err.code = 'NOT_DESIGNATED_PLAYER';
      throw err;
    }

    // Mark challenge as accepted
    await execute(
      "UPDATE fish_fight_challenges SET status = 'accepted', accepted_at = ?, accepted_by_id = ? WHERE id = ?",
      [now, accepter.id, challenge.id]
    );

    // Snapshot both players' Water Castles
    const p1Castle = await FishFightService.getPlayerCastleInfo(challenge.challenger_id);
    const p2Castle = await FishFightService.getPlayerCastleInfo(accepter.id);

    const p1Aura = calculateCastleAura(p1Castle.castle_level);
    const p2Aura = calculateCastleAura(p2Castle.castle_level);

    const matchId = `ffm_${crypto.randomUUID()}`;
    const prepExpiresAt = now + 30 * 1000; // 30-second preparation window
    const seed = Math.floor(Math.random() * 10000000) + 1;

    await execute(
      `INSERT INTO fish_fight_matches (
        id, challenge_id, player1_id, player2_id, status,
        p1_castle_level, p1_castle_image, p1_castle_aura,
        p2_castle_level, p2_castle_image, p2_castle_aura,
        seed, created_at, prep_expires_at
      ) VALUES (?, ?, ?, ?, 'preparing', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        matchId, challenge.id, challenge.challenger_id, accepter.id,
        p1Castle.castle_level, p1Castle.castle_image, p1Aura,
        p2Castle.castle_level, p2Castle.castle_image, p2Aura,
        seed, now, prepExpiresAt
      ]
    );

    return {
      matchId,
      prepExpiresAt,
      prepSeconds: 30,
      player1Id: challenge.challenger_id,
      player2Id: accepter.id,
      p1Castle: { level: p1Castle.castle_level, image: p1Castle.castle_image, aura: p1Aura },
      p2Castle: { level: p2Castle.castle_level, image: p2Castle.castle_image, aura: p2Aura }
    };
  }

  /**
   * Locks a 5-fish team lineup and reserves owned inventory counts atomically.
   */
  static async lockTeam(matchId, playerId, teamFishItemIds, formation = 'balanced', tactic = 'balanced') {
    if (!Array.isArray(teamFishItemIds) || teamFishItemIds.length !== 5) {
      const err = new Error('You must select exactly five fish for your battle team');
      err.code = 'INVALID_TEAM_SIZE';
      throw err;
    }

    const now = Date.now();

    const match = await queryOne('SELECT * FROM fish_fight_matches WHERE id = ?', [matchId]);
    if (!match) throw new Error('Match not found');

      if (match.status !== 'preparing') {
        const err = new Error(`Match is in status '${match.status}' and cannot accept team locks`);
        err.code = 'MATCH_NOT_PREPARING';
        throw err;
      }

      const isP1 = match.player1_id === playerId;
      const isP2 = match.player2_id === playerId;
      if (!isP1 && !isP2) {
        throw new Error('Player is not a participant in this match');
      }

      // Check preparation timeout
      if (now > match.prep_expires_at) {
        await FishFightService.resolvePreparationTimeout(matchId);
        const err = new Error('Team preparation deadline has expired');
        err.code = 'PREPARATION_EXPIRED';
        throw err;
      }

      // 1. Verify all selected fish exist in combat config
      const requestedCounts = {};
      for (const id of teamFishItemIds) {
        requestedCounts[id] = (requestedCounts[id] || 0) + 1;
      }

      const uniqueIds = Object.keys(requestedCounts);
      const combatRows = await queryAll(
        `SELECT * FROM fish_combat_config WHERE item_id IN (${uniqueIds.map(() => '?').join(',')})`,
        uniqueIds
      );

      if (combatRows.length !== uniqueIds.length) {
        const foundSet = new Set(combatRows.map(r => r.item_id));
        const missing = uniqueIds.filter(id => !foundSet.has(id));
        const err = new Error(`One or more selected fish do not have combat configurations: ${missing.join(', ')}`);
        err.code = 'INVALID_COMBAT_FISH';
        throw err;
      }

      const combatMap = new Map(combatRows.map(r => [r.item_id, r]));

      // 2. Validate inventory quantity ownership minus active reservations
      for (const itemId of uniqueIds) {
        const needed = requestedCounts[itemId];

        const invRow = await queryOne(
          'SELECT quantity FROM player_inventory WHERE player_id = ? AND item_id = ?',
          [playerId, itemId]
        );
        const owned = invRow ? invRow.quantity : 0;

        // Sales reservations
        const salesRes = await queryOne(
          `SELECT COALESCE(SUM(quantity), 0) as total FROM sales_reservations
           WHERE player_id = ? AND item_id = ? AND status = 'reserved' AND expires_at > ?`,
          [playerId, itemId, now]
        );

        // Other matches active reservations
        const otherFfRes = await queryOne(
          `SELECT COALESCE(SUM(quantity), 0) as total FROM fish_fight_inventory_reservations
           WHERE player_id = ? AND item_id = ? AND status = 'reserved' AND match_id != ?`,
          [playerId, itemId, matchId]
        );

        const reservedCount = Number(salesRes?.total || 0) + Number(otherFfRes?.total || 0);
        const available = owned - reservedCount;

        if (available < needed) {
          const err = new Error(`Insufficient quantity for ${itemId}: own ${owned} (${reservedCount} reserved elsewhere), needed ${needed}`);
          err.code = 'INSUFFICIENT_FISH_QUANTITY';
          err.itemId = itemId;
          err.available = available;
          throw err;
        }
      }

      // 3. Clear any prior reservations for this player in this match and insert new ones
      await execute(
        'DELETE FROM fish_fight_inventory_reservations WHERE match_id = ? AND player_id = ?',
        [matchId, playerId]
      );

      for (const itemId of uniqueIds) {
        const resId = `ffres_${crypto.randomUUID()}`;
        await execute(
          `INSERT INTO fish_fight_inventory_reservations (
            id, match_id, player_id, item_id, quantity, status, created_at
          ) VALUES (?, ?, ?, ?, ?, 'reserved', ?)`,
          [resId, matchId, playerId, itemId, requestedCounts[itemId], now]
        );
      }

      // 4. Save team slots snapshot
      await execute(
        'DELETE FROM fish_fight_team_slots WHERE match_id = ? AND player_id = ?',
        [matchId, playerId]
      );

      const layout = getFormationLayout(formation);

      for (let i = 0; i < teamFishItemIds.length; i++) {
        const slotNum = i + 1;
        const itemId = teamFishItemIds[i];
        const combat = combatMap.get(itemId);
        const row = layout.frontSlots.includes(slotNum) ? 'front' : 'back';

        await execute(
          `INSERT INTO fish_fight_team_slots (
            match_id, player_id, slot_number, item_id, row, position_index,
            current_hp, max_hp, attack, defence, speed, ability_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            matchId, playerId, slotNum, itemId, row, slotNum,
            combat.hp, combat.hp, combat.attack, combat.defence, combat.speed, combat.ability_id
          ]
        );
      }

      // 5. Update match lock state
      if (isP1) {
        await execute(
          'UPDATE fish_fight_matches SET p1_locked = 1, p1_formation = ?, p1_tactic = ? WHERE id = ?',
          [formation, tactic, matchId]
        );
      } else {
        await execute(
          'UPDATE fish_fight_matches SET p2_locked = 1, p2_formation = ?, p2_tactic = ? WHERE id = ?',
          [formation, tactic, matchId]
        );
      }

      const updatedMatch = await queryOne('SELECT * FROM fish_fight_matches WHERE id = ?', [matchId]);

      // 6. If both players locked, run deterministic simulation!
      if (updatedMatch.p1_locked === 1 && updatedMatch.p2_locked === 1) {
        return await FishFightService.executeMatchSimulation(updatedMatch);
      }

    return {
      matchId,
      locked: true,
      waitingForOpponent: true
    };
  }

  /**
   * Executes the battle simulation when both teams have locked.
   */
  static async executeMatchSimulation(match) {
    const matchId = match.id;
    const now = Date.now();

    await execute(
      "UPDATE fish_fight_matches SET status = 'simulating', started_at = ? WHERE id = ?",
      [now, matchId]
    );

    // Fetch team slots for both players
    const p1Slots = await queryAll(
      `SELECT s.*, c.role, c.ability_name, c.ability_effect_type, c.ability_category, c.ability_json
       FROM fish_fight_team_slots s
       JOIN fish_combat_config c ON s.item_id = c.item_id
       WHERE s.match_id = ? AND s.player_id = ?
       ORDER BY s.slot_number ASC`,
      [matchId, match.player1_id]
    );

    const p2Slots = await queryAll(
      `SELECT s.*, c.role, c.ability_name, c.ability_effect_type, c.ability_category, c.ability_json
       FROM fish_fight_team_slots s
       JOIN fish_combat_config c ON s.item_id = c.item_id
       WHERE s.match_id = ? AND s.player_id = ?
       ORDER BY s.slot_number ASC`,
      [matchId, match.player2_id]
    );

    const p1 = await queryOne('SELECT * FROM players WHERE id = ?', [match.player1_id]);
    const p2 = await queryOne('SELECT * FROM players WHERE id = ?', [match.player2_id]);

    function formatCombatSlots(slots) {
      return slots.map(s => {
        let specialAbility = null;
        try {
          specialAbility = JSON.parse(s.ability_json);
        } catch {
          specialAbility = { id: s.ability_id, name: s.ability_name, effectType: s.ability_effect_type };
        }
        return {
          slotNumber: s.slot_number,
          itemId: s.item_id,
          name: s.ability_name ? s.item_id.replace(/^fish_/, '').replace(/_/g, ' ') : s.item_id,
          hp: s.max_hp,
          attack: s.attack,
          defence: s.defence,
          speed: s.speed,
          role: s.role,
          specialAbility
        };
      });
    }

    // Load available active combos
    const comboRows = await queryAll('SELECT * FROM fish_fight_combos WHERE active = 1 ORDER BY priority ASC');
    const combos = comboRows.map(c => {
      let req = [];
      let eff = {};
      try { req = JSON.parse(c.required_fish_json); } catch {}
      try { eff = JSON.parse(c.effect_json); } catch {}
      return {
        id: c.id,
        name: c.name,
        requiredFish: req,
        effect: eff,
        activation: c.activation_condition,
        priority: c.priority
      };
    });

    const simulationPayload = {
      player1: {
        id: match.player1_id,
        name: p1 ? p1.display_name : 'Player 1',
        castleLevel: match.p1_castle_level,
        formation: match.p1_formation,
        tactic: match.p1_tactic,
        team: formatCombatSlots(p1Slots)
      },
      player2: {
        id: match.player2_id,
        name: p2 ? p2.display_name : 'Player 2',
        castleLevel: match.p2_castle_level,
        formation: match.p2_formation,
        tactic: match.p2_tactic,
        team: formatCombatSlots(p2Slots)
      }
    };

    const simResult = simulateBattle(simulationPayload, combos, match.seed);

    // Save all battle events
    for (const evt of simResult.events) {
      await execute(
        `INSERT INTO fish_fight_battle_events (
          match_id, round_number, sequence_order, event_type, payload_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?)`,
        [matchId, evt.roundNumber, evt.sequenceOrder, evt.eventType, JSON.stringify(evt.payload), now]
      );
    }

    // Finalize match status and winner
    await execute(
      `UPDATE fish_fight_matches SET
        status = 'completed',
        result = ?,
        winner_id = ?,
        total_rounds = ?,
        completed_at = ?
       WHERE id = ?`,
      [simResult.result, simResult.winnerId, simResult.totalRounds, now, matchId]
    );

    // Release inventory reservations
    await execute(
      "UPDATE fish_fight_inventory_reservations SET status = 'released', released_at = ? WHERE match_id = ?",
      [now, matchId]
    );

    // Update player profile statistics
    await FishFightService.updatePlayerStats(match.player1_id, simResult.result === 'p1_win' ? 'win' : (simResult.result === 'p2_win' ? 'loss' : 'draw'));
    await FishFightService.updatePlayerStats(match.player2_id, simResult.result === 'p2_win' ? 'win' : (simResult.result === 'p1_win' ? 'loss' : 'draw'));

    return {
      matchId,
      status: 'completed',
      result: simResult.result,
      winnerId: simResult.winnerId,
      totalRounds: simResult.totalRounds,
      eventsCount: simResult.events.length
    };
  }

  /**
   * Resolves timeout during preparation:
   * - If exactly one player locked, unready player forfeits.
   * - If neither player locked, match is aborted.
   */
  static async resolvePreparationTimeout(matchId) {
    const match = await queryOne('SELECT * FROM fish_fight_matches WHERE id = ?', [matchId]);
    if (!match || match.status !== 'preparing') return;

    const now = Date.now();

    if (match.p1_locked === 1 && match.p2_locked === 0) {
      // P2 forfeits
      await execute(
        `UPDATE fish_fight_matches SET status = 'forfeit', result = 'p2_forfeit', winner_id = ?, completed_at = ? WHERE id = ?`,
        [match.player1_id, now, matchId]
      );
      await FishFightService.updatePlayerStats(match.player1_id, 'win');
      await FishFightService.updatePlayerStats(match.player2_id, 'forfeit');
    } else if (match.p2_locked === 1 && match.p1_locked === 0) {
      // P1 forfeits
      await execute(
        `UPDATE fish_fight_matches SET status = 'forfeit', result = 'p1_forfeit', winner_id = ?, completed_at = ? WHERE id = ?`,
        [match.player2_id, now, matchId]
      );
      await FishFightService.updatePlayerStats(match.player2_id, 'win');
      await FishFightService.updatePlayerStats(match.player1_id, 'forfeit');
    } else {
      // Neither locked -> Technical abort
      await execute(
        `UPDATE fish_fight_matches SET status = 'aborted', result = 'aborted', completed_at = ? WHERE id = ?`,
        [now, matchId]
      );
    }

    // Release all reservations
    await execute(
      "UPDATE fish_fight_inventory_reservations SET status = 'released', released_at = ? WHERE match_id = ?",
      [now, matchId]
    );
  }

  /**
   * Updates player win/loss/draw/streak standing atomically.
   */
  static async updatePlayerStats(playerId, outcome) {
    const now = Date.now();
    await execute(
      `INSERT OR IGNORE INTO fish_fight_profiles (
        player_id, total_matches, wins, losses, draws, forfeits, current_streak, longest_streak, updated_at
      ) VALUES (?, 0, 0, 0, 0, 0, 0, 0, ?)`,
      [playerId, now]
    );

    const profile = await queryOne('SELECT * FROM fish_fight_profiles WHERE player_id = ?', [playerId]);
    let wins = profile.wins;
    let losses = profile.losses;
    let draws = profile.draws;
    let forfeits = profile.forfeits;
    let currentStreak = profile.current_streak;
    let longestStreak = profile.longest_streak;

    if (outcome === 'win') {
      wins++;
      currentStreak++;
      if (currentStreak > longestStreak) longestStreak = currentStreak;
    } else if (outcome === 'loss') {
      losses++;
      currentStreak = 0;
    } else if (outcome === 'forfeit') {
      forfeits++;
      currentStreak = 0;
    } else if (outcome === 'draw') {
      draws++;
      // Streak unaffected by draws
    }

    const totalMatches = wins + losses + draws + forfeits;

    await execute(
      `UPDATE fish_fight_profiles SET
        total_matches = ?, wins = ?, losses = ?, draws = ?, forfeits = ?,
        current_streak = ?, longest_streak = ?, updated_at = ?
       WHERE player_id = ?`,
      [totalMatches, wins, losses, draws, forfeits, currentStreak, longestStreak, now, playerId]
    );
  }

  /**
   * Fetches the full replay event sequence for a match.
   */
  static async getMatchReplay(matchId) {
    const match = await queryOne('SELECT * FROM fish_fight_matches WHERE id = ?', [matchId]);
    if (!match) throw new Error('Match not found');

    const eventRows = await queryAll(
      'SELECT * FROM fish_fight_battle_events WHERE match_id = ? ORDER BY round_number ASC, sequence_order ASC',
      [matchId]
    );

    const events = eventRows.map(r => ({
      roundNumber: r.round_number,
      sequenceOrder: r.sequence_order,
      eventType: r.event_type,
      payload: JSON.parse(r.payload_json)
    }));

    return {
      matchId: match.id,
      status: match.status,
      result: match.result,
      winnerId: match.winner_id,
      totalRounds: match.total_rounds,
      events
    };
  }
}
