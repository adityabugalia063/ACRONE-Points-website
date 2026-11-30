import crypto from 'node:crypto';
import { FishFightService } from '../services/fishFightService.js';
import { FishFightAuthService } from '../services/fishFightAuthService.js';
import { PlayerService } from '../services/playerService.js';
import { WaterCastleService } from '../services/waterCastleService.js';
import { queryOne, queryAll } from '../db/index.js';
import { publicRateLimiter } from '../middleware/rateLimiter.js';

export function registerFishFightRoutes(router) {
  // 1. Create a challenge
  router.post('/api/v1/fishfight/challenges', publicRateLimiter, async (req, res) => {
    try {
      const { challengerId, challengerPublicId, targetPlayerId, stakeAmount } = req.body || {};

      let player = null;
      if (challengerId) {
        player = await queryOne('SELECT * FROM players WHERE id = ?', [challengerId]);
      } else if (challengerPublicId) {
        player = await PlayerService.getPlayerByPublicId(challengerPublicId);
      }

      if (!player) {
        return res.status(404).json({
          error: 'PLAYER_NOT_FOUND',
          message: 'Challenger player record not found'
        });
      }

      const parsedStake = Math.max(0, parseInt(stakeAmount, 10) || 0);

      // Enforce economic safety gate
      const paidSettlementEnabled = String(process.env.PAID_STAKE_SETTLEMENT_ENABLED || 'false').toLowerCase() === 'true';
      if (parsedStake > 0 && !paidSettlementEnabled) {
        // Run in simulated test credit mode
      }

      const challenge = await FishFightService.createChallenge(player.id, targetPlayerId || null, parsedStake);

      return res.status(201).json({
        success: true,
        ...challenge,
        simulated: !paidSettlementEnabled && parsedStake > 0
      });
    } catch (err) {
      return res.status(400).json({
        error: err.code || 'CHALLENGE_CREATE_ERROR',
        message: err.message
      });
    }
  });

  // 1B. Create an AI Practice Battle (Free, scaled by level)
  router.post('/api/v1/fishfight/ai/challenge', publicRateLimiter, async (req, res) => {
    try {
      const { playerId, playerPublicId, guestName, aiLevel } = req.body || {};

      let player = null;
      const authHeader = req.headers.authorization || req.headers['x-fishfight-session'] || '';
      const sessionToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : authHeader.trim();
      if (sessionToken) {
        const sessionPayload = FishFightAuthService.verifySessionToken(sessionToken);
        if (sessionPayload?.playerId) {
          player = await queryOne('SELECT * FROM players WHERE id = ?', [sessionPayload.playerId]);
        }
      }

      if (!player && playerId) {
        player = await queryOne('SELECT * FROM players WHERE id = ?', [playerId]);
      } else if (!player && playerPublicId) {
        player = await PlayerService.getPlayerByPublicId(playerPublicId);
      }

      // Guest player support: allow anyone to jump in without login
      if (!player) {
        const guestId = `GUEST_${crypto.randomUUID().slice(0, 12)}`;
        player = await PlayerService.upsertPlayer({
          youtubeChannelId: guestId,
          displayName: (guestName || 'Challenger').trim(),
          avatarUrl: '/assets/castles/water_castle_level_00.png'
        });
      }

      const match = await FishFightService.createAiMatch(player.id, aiLevel);

      return res.status(201).json({
        success: true,
        ...match
      });
    } catch (err) {
      return res.status(400).json({
        error: err.code || 'AI_MATCH_ERROR',
        message: err.message
      });
    }
  });

  // 2. Read-only Safe Challenge Preview DTO
  router.get('/api/v1/fishfight/challenges/:token', publicRateLimiter, async (req, res) => {
    try {
      const { token } = req.params;
      const preview = await FishFightService.getChallengePreview(token);
      return res.status(200).json(preview);
    } catch (err) {
      const statusCode = err.code === 'CHALLENGE_NOT_FOUND' ? 404 : 400;
      return res.status(statusCode).json({
        error: err.code || 'PREVIEW_ERROR',
        message: err.message
      });
    }
  });

  // 3. Accept a challenge
  router.post('/api/v1/fishfight/challenges/:token/accept', publicRateLimiter, async (req, res) => {
    try {
      const { token } = req.params;
      const { accepterId, accepterPublicId } = req.body || {};

      let player = null;
      const authHeader = req.headers.authorization || req.headers['x-fishfight-session'] || '';
      let sessionToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : authHeader.trim();
      if (!sessionToken && req.cookies?.goti_session) {
        sessionToken = req.cookies.goti_session;
      }
      if (sessionToken) {
        const sessionPayload = FishFightAuthService.verifySessionToken(sessionToken);
        if (sessionPayload?.playerId) {
          player = await queryOne('SELECT * FROM players WHERE id = ?', [sessionPayload.playerId]);
        }
      }

      if (!player && accepterId) {
        player = await queryOne('SELECT * FROM players WHERE id = ?', [accepterId]);
      } else if (!player && accepterPublicId) {
        player = await PlayerService.getPlayerByPublicId(accepterPublicId);
      }

      if (!player) {
        return res.status(404).json({
          error: 'PLAYER_NOT_FOUND',
          message: 'Accepter player record not found'
        });
      }

      const match = await FishFightService.acceptChallenge(token, player.id);
      return res.status(200).json({
        success: true,
        ...match
      });
    } catch (err) {
      const statusMap = {
        CHALLENGE_EXPIRED: 410,
        CANNOT_ACCEPT_OWN_CHALLENGE: 403,
        NOT_DESIGNATED_PLAYER: 403,
        CHALLENGE_ALREADY_ACCEPTED: 409,
        ACTIVE_MATCH_EXISTS: 409,
        INSUFFICIENT_FISH: 400,
        INSUFFICIENT_BALANCE: 400
      };
      return res.status(statusMap[err.code] || 400).json({
        error: err.code || 'ACCEPT_ERROR',
        message: err.message
      });
    }
  });

  // 4. Get Match Status & Metadata
  router.get('/api/v1/fishfight/matches/:matchId', publicRateLimiter, async (req, res) => {
    try {
      const { matchId } = req.params;
      const match = await queryOne('SELECT * FROM fish_fight_matches WHERE id = ?', [matchId]);
      if (!match) {
        return res.status(404).json({ error: 'MATCH_NOT_FOUND', message: 'Match not found' });
      }

      const now = Date.now();
      if (match.status === 'preparing' && now > match.prep_expires_at) {
        await FishFightService.resolvePreparationTimeout(matchId);
        const updated = await queryOne('SELECT * FROM fish_fight_matches WHERE id = ?', [matchId]);
        return res.status(200).json(updated);
      }

      const p1 = await queryOne('SELECT public_player_id, display_name FROM players WHERE id = ?', [match.player1_id]);
      const p2 = await queryOne('SELECT public_player_id, display_name FROM players WHERE id = ?', [match.player2_id]);

      let stakePerPlayer = 0;
      if (match.challenge_id) {
        const challenge = await queryOne('SELECT stake_amount FROM fish_fight_challenges WHERE id = ?', [match.challenge_id]);
        stakePerPlayer = challenge?.stake_amount || 0;
      }
      const totalPool = stakePerPlayer * 2;
      const platformFee = Math.floor(totalPool * 0.05);
      const winnerPayout = totalPool - platformFee;
      const netProfit = winnerPayout - stakePerPlayer;
      const isAiMatch = Boolean(p2?.public_player_id?.startsWith('AI_') || !match.challenge_id || stakePerPlayer === 0);

      return res.status(200).json({
        matchId: match.id,
        challengeId: match.challenge_id,
        player1Id: match.player1_id,
        player1PublicId: p1?.public_player_id,
        player1DisplayName: p1?.display_name,
        player2Id: match.player2_id,
        player2PublicId: p2?.public_player_id,
        player2DisplayName: p2?.display_name,
        status: match.status,
        result: match.result,
        winnerId: match.winner_id,
        stakePerPlayer,
        totalPool,
        platformFee,
        winnerPayout,
        netProfit,
        isAiMatch,
        p1CastleLevel: match.p1_castle_level,
        p1CastleImage: match.p1_castle_image,
        p1CastleAura: match.p1_castle_aura,
        p2CastleLevel: match.p2_castle_level,
        p2CastleImage: match.p2_castle_image,
        p2CastleAura: match.p2_castle_aura,
        p1Locked: Boolean(match.p1_locked),
        p2Locked: Boolean(match.p2_locked),
        prepRemainingSeconds: Math.max(0, Math.floor((match.prep_expires_at - now) / 1000)),
        totalRounds: match.total_rounds,
        createdAt: match.created_at,
        completedAt: match.completed_at
      });
    } catch (err) {
      return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
    }
  });

  // 5. Lock Team Lineup
  router.post('/api/v1/fishfight/matches/:matchId/lock', publicRateLimiter, async (req, res) => {
    try {
      const { matchId } = req.params;
      const { playerId, playerPublicId, teamSlots, formation, tactic } = req.body || {};

      let player = null;
      const authHeader = req.headers.authorization || req.headers['x-fishfight-session'] || '';
      const sessionToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : authHeader.trim();
      if (sessionToken) {
        const sessionPayload = FishFightAuthService.verifySessionToken(sessionToken);
        if (sessionPayload?.playerId) {
          player = await queryOne('SELECT * FROM players WHERE id = ?', [sessionPayload.playerId]);
        }
      }

      if (!player && playerId) {
        player = await queryOne('SELECT * FROM players WHERE id = ?', [playerId]);
      } else if (!player && playerPublicId) {
        player = await PlayerService.getPlayerByPublicId(playerPublicId);
      }

      if (!player) {
        return res.status(404).json({ error: 'PLAYER_NOT_FOUND', message: 'Player not found' });
      }

      const result = await FishFightService.lockTeam(
        matchId,
        player.id,
        teamSlots,
        formation || 'balanced',
        tactic || 'balanced'
      );

      return res.status(200).json({
        success: true,
        ...result
      });
    } catch (err) {
      const statusMap = {
        MATCH_NOT_PREPARING: 409,
        PREPARATION_EXPIRED: 410,
        INVALID_TEAM_SIZE: 400,
        INSUFFICIENT_FISH_QUANTITY: 400
      };
      return res.status(statusMap[err.code] || 400).json({
        error: err.code || 'LOCK_ERROR',
        message: err.message,
        itemId: err.itemId,
        available: err.available
      });
    }
  });

  // 6. Get Match Replay Event Ledger
  router.get('/api/v1/fishfight/matches/:matchId/replay', publicRateLimiter, async (req, res) => {
    try {
      const { matchId } = req.params;
      const replay = await FishFightService.getMatchReplay(matchId);
      return res.status(200).json(replay);
    } catch (err) {
      return res.status(404).json({ error: 'REPLAY_NOT_FOUND', message: err.message });
    }
  });

  // 7. Get 60-Fish Combat Catalogue
  router.get('/api/v1/fishfight/combat-catalog', publicRateLimiter, async (req, res) => {
    try {
      const rows = await queryAll(
        `SELECT c.*, cat.name, cat.rarity_id as rarity, cat.image_url
         FROM fish_combat_config c
         JOIN catalog_items cat ON c.item_id = cat.id
         WHERE cat.active = 1
         ORDER BY c.base_power ASC`
      );

      const items = rows.map(r => {
        let specialAbility = null;
        try { specialAbility = JSON.parse(r.ability_json); } catch {}
        return {
          itemId: r.item_id,
          name: r.name,
          rarity: r.rarity,
          existingImagePath: `/assets/items/${r.item_id}.svg`,
          modelPath: `/assets/fishfight/models/${r.item_id}.glb`,
          role: r.role,
          baseStats: {
            hp: r.hp,
            attack: r.attack,
            defence: r.defence,
            speed: r.speed
          },
          basePower: r.base_power,
          specialAbility: specialAbility || {
            id: r.ability_id,
            name: r.ability_name,
            effectType: r.ability_effect_type,
            category: r.ability_category,
            proposedEffect: r.ability_description
          },
          visualDesignHint: r.visual_design_hint
        };
      });

      return res.status(200).json({
        count: items.length,
        items
      });
    } catch (err) {
      return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
    }
  });

  // 8. Get 6 Synergy Combos
  router.get('/api/v1/fishfight/combos', publicRateLimiter, async (req, res) => {
    try {
      const rows = await queryAll('SELECT * FROM fish_fight_combos WHERE active = 1 ORDER BY priority ASC');
      const combos = rows.map(c => {
        let reqFish = [];
        let effect = {};
        try { reqFish = JSON.parse(c.required_fish_json); } catch {}
        try { effect = JSON.parse(c.effect_json); } catch {}
        return {
          id: c.id,
          name: c.name,
          requiredFish: reqFish,
          description: c.description,
          effect,
          activation: c.activation_condition,
          priority: c.priority
        };
      });

      return res.status(200).json({
        count: combos.length,
        combos
      });
    } catch (err) {
      return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
    }
  });

  // 9. Get Verified Player Fish Fight Profile & Standings
  router.get('/api/v1/fishfight/players/:publicPlayerId/profile', publicRateLimiter, async (req, res) => {
    try {
      const { publicPlayerId } = req.params;
      const player = await PlayerService.getPlayerByPublicId(publicPlayerId);
      if (!player) {
        return res.status(404).json({ error: 'PLAYER_NOT_FOUND', message: 'Player not found' });
      }

      const profileRow = await queryOne('SELECT * FROM fish_fight_profiles WHERE player_id = ?', [player.id]);
      const castleState = await WaterCastleService.buildCastleState(player);
      const castleAura = (castleState.castleLevel * 0.2).toFixed(1);

      const profile = profileRow || {
        total_matches: 0,
        wins: 0,
        losses: 0,
        draws: 0,
        forfeits: 0,
        current_streak: 0,
        longest_streak: 0
      };

      const winRate = profile.total_matches > 0
        ? Math.round((profile.wins / profile.total_matches) * 1000) / 10
        : 0;

      // Recent 5 matches
      const matchRows = await queryAll(
        `SELECT m.id, m.status, m.result, m.winner_id, m.total_rounds, m.completed_at,
                m.player1_id, m.player2_id,
                p1.display_name as p1_name, p1.public_player_id as p1_public_id,
                p2.display_name as p2_name, p2.public_player_id as p2_public_id
         FROM fish_fight_matches m
         JOIN players p1 ON m.player1_id = p1.id
         JOIN players p2 ON m.player2_id = p2.id
         WHERE (m.player1_id = ? OR m.player2_id = ?) AND m.status IN ('completed', 'forfeit')
         ORDER BY m.completed_at DESC
         LIMIT 5`,
        [player.id, player.id]
      );

      const recentMatches = matchRows.map(m => {
        const isP1 = m.player1_id === player.id;
        const opponentName = isP1 ? m.p2_name : m.p1_name;
        const opponentPublicId = isP1 ? m.p2_public_id : m.p1_public_id;
        const won = m.winner_id === player.id;
        const isDraw = m.result === 'draw';

        return {
          matchId: m.id,
          opponent: { displayName: opponentName, publicPlayerId: opponentPublicId },
          outcome: isDraw ? 'draw' : (won ? 'win' : 'loss'),
          totalRounds: m.total_rounds,
          completedAt: m.completed_at
        };
      });

      return res.status(200).json({
        publicPlayerId: player.publicPlayerId,
        displayName: player.displayName,
        avatarUrl: player.avatarUrl,
        castleLevel: castleState.castleLevel,
        castleImage: castleState.castleImage,
        castleAuraPercent: Number(castleAura),
        stats: {
          totalMatches: profile.total_matches,
          wins: profile.wins,
          losses: profile.losses,
          draws: profile.draws,
          forfeits: profile.forfeits,
          winRatePercent: winRate,
          currentStreak: profile.current_streak,
          longestStreak: profile.longest_streak
        },
        recentMatches
      });
    } catch (err) {
      return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
    }
  });

  // 10. Get Player Available Fish Inventory for Match Selection
  router.get('/api/v1/fishfight/players/:publicPlayerId/inventory', publicRateLimiter, async (req, res) => {
    try {
      const { publicPlayerId } = req.params;
      const player = await PlayerService.getPlayerByPublicId(publicPlayerId);
      if (!player) {
        return res.status(404).json({ error: 'PLAYER_NOT_FOUND', message: 'Player not found' });
      }

      const rows = await queryAll(
        `SELECT inv.item_id, inv.quantity as owned_quantity,
                c.hp, c.attack, c.defence, c.speed, c.role, c.base_power,
                c.ability_id, c.ability_name, c.ability_effect_type, c.ability_category, c.ability_description, c.ability_json,
                cat.name, cat.rarity_id as rarity
         FROM player_inventory inv
         JOIN fish_combat_config c ON inv.item_id = c.item_id
         JOIN catalog_items cat ON inv.item_id = cat.id
         WHERE inv.player_id = ? AND inv.quantity > 0 AND cat.active = 1
         ORDER BY c.base_power DESC`,
        [player.id]
      );

      // Check current active reservations for this player
      const salesResRows = await queryAll(
        `SELECT item_id, COALESCE(SUM(quantity), 0) as total
         FROM sales_reservations
         WHERE player_id = ? AND status = 'reserved' AND expires_at > ?
         GROUP BY item_id`,
        [player.id, Date.now()]
      );
      const ffResRows = await queryAll(
        `SELECT item_id, COALESCE(SUM(quantity), 0) as total
         FROM fish_fight_inventory_reservations
         WHERE player_id = ? AND status = 'reserved'
         GROUP BY item_id`,
        [player.id]
      );

      const salesResMap = new Map(salesResRows.map(r => [r.item_id, Number(r.total)]));
      const ffResMap = new Map(ffResRows.map(r => [r.item_id, Number(r.total)]));

      const inventory = rows.map(r => {
        const salesReserved = salesResMap.get(r.item_id) || 0;
        const ffReserved = ffResMap.get(r.item_id) || 0;
        const totalReserved = salesReserved + ffReserved;
        const available = Math.max(0, r.owned_quantity - totalReserved);

        let specialAbility = null;
        try { specialAbility = JSON.parse(r.ability_json); } catch {}

        return {
          itemId: r.item_id,
          name: r.name,
          rarity: r.rarity,
          existingImagePath: `/assets/items/${r.item_id}.svg`,
          modelPath: `/assets/fishfight/models/${r.item_id}.glb`,
          ownedQuantity: r.owned_quantity,
          reservedQuantity: totalReserved,
          availableQuantity: available,
          role: r.role,
          baseStats: {
            hp: r.hp,
            attack: r.attack,
            defence: r.defence,
            speed: r.speed
          },
          basePower: r.base_power,
          specialAbility: specialAbility || {
            id: r.ability_id,
            name: r.ability_name,
            effectType: r.ability_effect_type,
            category: r.ability_category,
            proposedEffect: r.ability_description
          }
        };
      });

      return res.status(200).json({
        count: inventory.length,
        inventory
      });
    } catch (err) {
      return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
    }
  });
}
