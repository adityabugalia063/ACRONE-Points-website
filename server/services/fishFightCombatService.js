/**
 * GOTI Fish Fight Authoritative Combat Simulation Service
 * 
 * Implements deterministic 5v5 round-based auto-battler logic per locked product specifications:
 * - Deterministic PRNG based on match seed
 * - Max 5 rounds
 * - Formations (Balanced 2/3, Offensive 3/2, Defensive 1/4)
 * - Castle Aura (min(20, castleLevel * 0.2)%) applied to damage, defense & healing
 * - Action order sorted by SPD descending (deterministic tie-break)
 * - Max 1 proactive action per living fish per round
 * - Normal attack targeting front row first
 * - Special abilities automatic starting round 2 (max 1 per fish per match)
 * - 6 Dual-fish synergy combos (max 1 per team per round, consumes actions of both participants)
 * - End of Round 5 HP percentage tie-breaker
 * - Full structured battle event ledger for 3D/2.5D visualizer playback
 */

/**
 * Deterministic 32-bit PRNG (Mulberry32)
 */
export function createRng(seed) {
  let s = (seed >>> 0) || 1337;
  return function next() {
    s |= 0;
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Calculates Castle Aura percentage: min(20, castleLevel * 0.2)
 */
export function calculateCastleAura(castleLevel) {
  const lvl = Math.max(0, Number(castleLevel) || 0);
  return Math.min(20.0, Math.round(lvl * 0.2 * 10) / 10);
}

/**
 * Base damage formula: max(1, floor((ATK * abilityMultiplier) * 100 / (100 + effectiveDEF)))
 */
export function calculateDamage(attackerAtk, abilityMultiplier, defenderDef, attackerAura = 0, defenderAura = 0) {
  const effectiveAtk = attackerAtk * (1 + attackerAura / 100);
  const effectiveDef = Math.max(0, defenderDef * (1 + defenderAura / 100));
  const raw = Math.floor((effectiveAtk * abilityMultiplier * 100) / (100 + effectiveDef));
  return Math.max(1, raw);
}

/**
 * Resolves formation row layout for 5 slots
 */
export function getFormationLayout(formationId) {
  switch ((formationId || '').toLowerCase()) {
    case 'offensive':
    case 'vanguard_offensive':
      // 3 Front, 2 Back
      return {
        frontSlots: [1, 2, 3],
        backSlots: [4, 5]
      };
    case 'defensive':
    case 'bulwark_defensive':
      // 1 Front, 4 Back
      return {
        frontSlots: [1],
        backSlots: [2, 3, 4, 5]
      };
    case 'balanced':
    default:
      // 2 Front, 3 Back
      return {
        frontSlots: [1, 2],
        backSlots: [3, 4, 5]
      };
  }
}

/**
 * Simulates an entire 5v5 battle deterministically.
 * 
 * @param {Object} matchData
 * @param {Object} matchData.player1 - { id, name, castleLevel, formation, tactic, team: Array<FishSlot> }
 * @param {Object} matchData.player2 - { id, name, castleLevel, formation, tactic, team: Array<FishSlot> }
 * @param {Array<Object>} combosCatalog - Available combo definitions
 * @param {number} seed - Deterministic match seed
 * @returns {Object} { winnerId, result, totalRounds, events, finalState }
 */
export function simulateBattle(matchData, combosCatalog = [], seed = 12345678) {
  const rng = createRng(seed);
  const events = [];
  let eventSeq = 0;

  function emitEvent(roundNum, eventType, payload) {
    events.push({
      roundNumber: roundNum,
      sequenceOrder: ++eventSeq,
      eventType,
      payload
    });
  }

  // 1. Calculate and snapshot Castle Auras
  const p1Aura = calculateCastleAura(matchData.player1.castleLevel);
  const p2Aura = calculateCastleAura(matchData.player2.castleLevel);

  // 2. Initialize combatants
  function initCombatTeam(player, teamId, aura) {
    const layout = getFormationLayout(player.formation);
    return player.team.map((slot, idx) => {
      const slotNum = idx + 1;
      const row = layout.frontSlots.includes(slotNum) ? 'front' : 'back';
      return {
        battleId: `${teamId}_slot_${slotNum}`,
        teamId,
        playerId: player.id,
        slotNumber: slotNum,
        itemId: slot.itemId,
        name: slot.name || slot.itemId,
        rarity: slot.rarity || 'common',
        row,
        maxHp: slot.hp,
        currentHp: slot.hp,
        shield: 0,
        baseAtk: slot.attack,
        baseDef: slot.defence,
        baseSpd: slot.speed,
        currentSpd: slot.speed,
        role: slot.role || 'balanced',
        specialAbility: slot.specialAbility || null,
        specialUsed: false,
        alive: true,
        castleAura: aura
      };
    });
  }

  const team1 = initCombatTeam(matchData.player1, 'team1', p1Aura);
  const team2 = initCombatTeam(matchData.player2, 'team2', p2Aura);

  const team1InitialTotalHp = team1.reduce((sum, f) => sum + f.maxHp, 0);
  const team2InitialTotalHp = team2.reduce((sum, f) => sum + f.maxHp, 0);

  const usedCombos = new Set();

  emitEvent(0, 'battle_start', {
    seed,
    player1: {
      id: matchData.player1.id,
      name: matchData.player1.name,
      castleLevel: matchData.player1.castleLevel,
      castleAura: p1Aura,
      formation: matchData.player1.formation,
      tactic: matchData.player1.tactic,
      initialTotalHp: team1InitialTotalHp,
      team: team1.map(f => ({ ...f }))
    },
    player2: {
      id: matchData.player2.id,
      name: matchData.player2.name,
      castleLevel: matchData.player2.castleLevel,
      castleAura: p2Aura,
      formation: matchData.player2.formation,
      tactic: matchData.player2.tactic,
      initialTotalHp: team2InitialTotalHp,
      team: team2.map(f => ({ ...f }))
    }
  });

  let winnerId = null;
  let matchResult = null;
  let roundNum = 0;

  function getLiving(team) {
    return team.filter(f => f.alive && f.currentHp > 0);
  }

  function getEnemyTeam(fish) {
    return fish.teamId === 'team1' ? team2 : team1;
  }

  function getAllyTeam(fish) {
    return fish.teamId === 'team1' ? team1 : team2;
  }

  function checkTarget(attacker, tactic, allowBackline = false) {
    const enemies = getLiving(getEnemyTeam(attacker));
    if (enemies.length === 0) return null;

    if (!allowBackline) {
      const frontEnemies = enemies.filter(e => e.row === 'front');
      if (frontEnemies.length > 0) {
        return selectByTactic(frontEnemies, tactic);
      }
    }
    return selectByTactic(enemies, tactic);
  }

  function selectByTactic(candidates, tactic) {
    if (candidates.length === 1) return candidates[0];

    if (tactic === 'aggressive') {
      // Prefer lowest remaining HP percentage, then lowest slot
      return candidates.slice().sort((a, b) => {
        const hpRatioA = a.currentHp / a.maxHp;
        const hpRatioB = b.currentHp / b.maxHp;
        if (Math.abs(hpRatioA - hpRatioB) > 0.01) return hpRatioA - hpRatioB;
        return a.slotNumber - b.slotNumber;
      })[0];
    }

    // Default / Balanced: lowest slot index (standard front-line read)
    return candidates.slice().sort((a, b) => a.slotNumber - b.slotNumber)[0];
  }

  function applyDamageToTarget(target, damage, sourceName = 'attack') {
    let absorbed = 0;
    let actualDamage = damage;

    if (target.shield > 0) {
      if (target.shield >= damage) {
        absorbed = damage;
        target.shield -= damage;
        actualDamage = 0;
      } else {
        absorbed = target.shield;
        actualDamage = damage - target.shield;
        target.shield = 0;
      }
    }

    target.currentHp = Math.max(0, target.currentHp - actualDamage);
    const knockout = target.currentHp <= 0;
    if (knockout) {
      target.alive = false;
    }

    return {
      damageDealt: damage,
      absorbedByShield: absorbed,
      hpLost: actualDamage,
      targetRemainingHp: target.currentHp,
      targetShieldRemaining: target.shield,
      knockout
    };
  }

  function applyHealing(target, amount, aura = 0) {
    const effectiveHeal = Math.floor(amount * (1 + aura / 100));
    const previousHp = target.currentHp;
    target.currentHp = Math.min(target.maxHp, target.currentHp + effectiveHeal);
    return target.currentHp - previousHp;
  }

  function applyShield(target, amount, aura = 0) {
    const effectiveShield = Math.floor(amount * (1 + aura / 100));
    const maxShieldAllowed = Math.floor(target.maxHp * 0.20); // 20% max HP shield cap
    const prevShield = target.shield;
    target.shield = Math.min(maxShieldAllowed, target.shield + effectiveShield);
    return target.shield - prevShield;
  }

  // --- Battle Loop: Max 5 Rounds ---
  while (roundNum < 5) {
    roundNum++;

    const team1Living = getLiving(team1);
    const team2Living = getLiving(team2);

    if (team1Living.length === 0 || team2Living.length === 0) {
      break;
    }

    emitEvent(roundNum, 'round_start', {
      roundNumber: roundNum,
      team1LivingCount: team1Living.length,
      team2LivingCount: team2Living.length
    });

    // 1. Determine action order by SPD descending
    const allLiving = [...team1Living, ...team2Living].sort((a, b) => {
      if (b.currentSpd !== a.currentSpd) {
        return b.currentSpd - a.currentSpd;
      }
      // Deterministic tie-breaker
      const tieValA = (rng() * 1000) + a.slotNumber;
      const tieValB = (rng() * 1000) + b.slotNumber;
      return tieValB - tieValA;
    });

    const actedThisRound = new Set();
    const teamCombosUsedThisRound = { team1: false, team2: false };

    // 2. Iterate each fish in turn order
    for (const actor of allLiving) {
      if (!actor.alive || actor.currentHp <= 0 || actedThisRound.has(actor.battleId)) {
        continue;
      }

      // Check if enemy team is already completely wiped out
      const enemiesRemaining = getLiving(getEnemyTeam(actor));
      if (enemiesRemaining.length === 0) {
        break;
      }

      const teamKey = actor.teamId;
      const allyTeam = getAllyTeam(actor);
      const enemyTeam = getEnemyTeam(actor);
      const actorTactic = actor.teamId === 'team1' ? matchData.player1.tactic : matchData.player2.tactic;

      // --- A. Combo Check ---
      let comboTriggered = false;
      if (!teamCombosUsedThisRound[teamKey] && combosCatalog && combosCatalog.length > 0) {
        // Sort eligible combos by priority (lowest numeric first)
        const sortedCombos = combosCatalog.slice().sort((a, b) => (a.priority || 10) - (b.priority || 10));

        for (const combo of sortedCombos) {
          if (usedCombos.has(combo.id)) continue;

          const req = combo.requiredFish || [];
          if (req.length !== 2) continue;

          // Check if actor is one of the required fish
          if (actor.itemId !== req[0] && actor.itemId !== req[1]) continue;

          const partnerId = actor.itemId === req[0] ? req[1] : req[0];
          const partner = allyTeam.find(f => f.alive && f.itemId === partnerId && !actedThisRound.has(f.battleId) && f.battleId !== actor.battleId);

          if (!partner) continue;

          // Check combo-specific trigger condition
          let conditionMet = false;
          if (combo.id === 'electric_ambush' || combo.id === 'dragon_fury') {
            conditionMet = true;
          } else if (combo.id === 'phoenix_recovery') {
            conditionMet = allyTeam.some(f => f.alive && (f.currentHp / f.maxHp) < 0.70);
          } else if (combo.id === 'ancient_fortress') {
            conditionMet = allyTeam.some(f => f.alive && (f.currentHp / f.maxHp) < 0.75);
          } else if (combo.id === 'crimson_storm' || combo.id === 'frozen_abyss') {
            conditionMet = enemiesRemaining.length >= 2;
          }

          if (conditionMet) {
            // Activate Combo! Consumes action of both fish
            actedThisRound.add(actor.battleId);
            actedThisRound.add(partner.battleId);
            teamCombosUsedThisRound[teamKey] = true;
            usedCombos.add(combo.id);
            comboTriggered = true;

            const comboDetails = {
              comboId: combo.id,
              name: combo.name,
              actorBattleId: actor.battleId,
              partnerBattleId: partner.battleId,
              effects: []
            };

            // Execute combo mechanics
            if (combo.id === 'electric_ambush') {
              const primaryTarget = checkTarget(actor, actorTactic);
              if (primaryTarget) {
                const dmg1 = calculateDamage(actor.baseAtk, 1.05, primaryTarget.baseDef, actor.castleAura, primaryTarget.castleAura);
                const res1 = applyDamageToTarget(primaryTarget, dmg1, combo.name);
                comboDetails.effects.push({ target: primaryTarget.battleId, type: 'damage', ...res1 });

                // Secondary chain target
                const otherEnemies = getLiving(enemyTeam).filter(e => e.battleId !== primaryTarget.battleId);
                if (otherEnemies.length > 0) {
                  const secTarget = otherEnemies[0];
                  const dmg2 = calculateDamage(partner.baseAtk, 0.30, secTarget.baseDef, partner.castleAura, secTarget.castleAura);
                  const res2 = applyDamageToTarget(secTarget, dmg2, combo.name);
                  comboDetails.effects.push({ target: secTarget.battleId, type: 'chain_damage', ...res2 });
                }
              }
            } else if (combo.id === 'phoenix_recovery') {
              for (const ally of getLiving(allyTeam)) {
                const healAmt = Math.floor(ally.maxHp * 0.05);
                const healed = applyHealing(ally, healAmt, actor.castleAura);
                comboDetails.effects.push({ target: ally.battleId, type: 'heal', amount: healed, remainingHp: ally.currentHp });
              }
            } else if (combo.id === 'crimson_storm') {
              for (const enemy of getLiving(enemyTeam)) {
                const dmg = calculateDamage(actor.baseAtk, 0.62, enemy.baseDef, actor.castleAura, enemy.castleAura);
                const res = applyDamageToTarget(enemy, dmg, combo.name);
                comboDetails.effects.push({ target: enemy.battleId, type: 'aoe_damage', ...res });
              }
            } else if (combo.id === 'ancient_fortress') {
              for (const ally of getLiving(allyTeam)) {
                const shieldAmt = Math.floor(ally.maxHp * 0.07);
                const shielded = applyShield(ally, shieldAmt, actor.castleAura);
                comboDetails.effects.push({ target: ally.battleId, type: 'shield', amount: shielded, shieldRemaining: ally.shield });
              }
            } else if (combo.id === 'dragon_fury') {
              const target = checkTarget(actor, actorTactic);
              if (target) {
                const dmg = calculateDamage(actor.baseAtk, 1.18, target.baseDef, actor.castleAura, target.castleAura);
                const res = applyDamageToTarget(target, dmg, combo.name);
                comboDetails.effects.push({ target: target.battleId, type: 'damage', ...res });
              }
            } else if (combo.id === 'frozen_abyss') {
              const sortedEnemies = getLiving(enemyTeam).sort((a, b) => b.currentSpd - a.currentSpd).slice(0, 2);
              for (const enemy of sortedEnemies) {
                const dmg = calculateDamage(actor.baseAtk, 0.45, enemy.baseDef, actor.castleAura, enemy.castleAura);
                const res = applyDamageToTarget(enemy, dmg, combo.name);
                enemy.currentSpd = Math.max(1, Math.floor(enemy.currentSpd * 0.90)); // 10% speed reduction
                comboDetails.effects.push({ target: enemy.battleId, type: 'damage_slow', newSpeed: enemy.currentSpd, ...res });
              }
            }

            emitEvent(roundNum, 'combo_activation', comboDetails);
            break;
          }
        }
      }

      if (comboTriggered) continue;

      // --- B. Special Ability Check (Round >= 2, Max 1 per fish per match) ---
      let abilityTriggered = false;
      if (roundNum >= 2 && !actor.specialUsed && actor.specialAbility) {
        const ability = actor.specialAbility;
        const effectType = ability.effectType || '';

        // Check trigger condition
        let canActivate = false;
        if (effectType === 'single_strike' || effectType === 'heavy_strike' || effectType === 'speed_burst' || effectType === 'piercing_strike' || effectType === 'critical_strike') {
          canActivate = true;
        } else if (effectType === 'execute') {
          // Trigger when any front enemy below 50% HP
          const legalEnemies = getLiving(enemyTeam);
          canActivate = legalEnemies.some(e => (e.currentHp / e.maxHp) <= 0.50);
        } else if (effectType === 'heal' || effectType === 'shield') {
          canActivate = allyTeam.some(f => f.alive && (f.currentHp / f.maxHp) <= 0.65);
        } else {
          canActivate = true;
        }

        if (canActivate) {
          actor.specialUsed = true;
          actedThisRound.add(actor.battleId);
          abilityTriggered = true;

          const abilityEvent = {
            actorBattleId: actor.battleId,
            abilityId: ability.id,
            name: ability.name,
            effectType,
            effects: []
          };

          if (effectType === 'single_strike') {
            const target = checkTarget(actor, actorTactic);
            if (target) {
              const dmg = calculateDamage(actor.baseAtk, 1.25, target.baseDef, actor.castleAura, target.castleAura);
              const res = applyDamageToTarget(target, dmg, ability.name);
              abilityEvent.effects.push({ target: target.battleId, type: 'damage', ...res });
            }
          } else if (effectType === 'heavy_strike') {
            const target = checkTarget(actor, actorTactic);
            if (target) {
              const dmg = calculateDamage(actor.baseAtk, 1.45, target.baseDef, actor.castleAura, target.castleAura);
              const res = applyDamageToTarget(target, dmg, ability.name);
              abilityEvent.effects.push({ target: target.battleId, type: 'heavy_damage', ...res });
            }
          } else if (effectType === 'piercing_strike') {
            // Allows backline targeting
            const target = checkTarget(actor, actorTactic, true);
            if (target) {
              const dmg = calculateDamage(actor.baseAtk, 1.20, target.baseDef, actor.castleAura, target.castleAura);
              const res = applyDamageToTarget(target, dmg, ability.name);
              abilityEvent.effects.push({ target: target.battleId, type: 'piercing_damage', ...res });
            }
          } else if (effectType === 'speed_burst') {
            const target = checkTarget(actor, actorTactic);
            if (target) {
              const dmg = calculateDamage(actor.baseAtk, 1.10, target.baseDef, actor.castleAura, target.castleAura);
              const res = applyDamageToTarget(target, dmg, ability.name);
              actor.currentSpd = Math.floor(actor.currentSpd * 1.15); // +15% SPD
              abilityEvent.effects.push({ target: target.battleId, type: 'damage_and_self_buff', newSpeed: actor.currentSpd, ...res });
            }
          } else if (effectType === 'heal') {
            // Heal lowest HP ally
            const woundedAllies = getLiving(allyTeam).sort((a, b) => (a.currentHp / a.maxHp) - (b.currentHp / b.maxHp));
            const healTarget = woundedAllies[0];
            if (healTarget) {
              const healAmt = Math.floor(healTarget.maxHp * 0.15);
              const healed = applyHealing(healTarget, healAmt, actor.castleAura);
              abilityEvent.effects.push({ target: healTarget.battleId, type: 'heal', amount: healed, remainingHp: healTarget.currentHp });
            }
          } else if (effectType === 'shield') {
            const shieldAmt = Math.floor(actor.maxHp * 0.15);
            const shielded = applyShield(actor, shieldAmt, actor.castleAura);
            abilityEvent.effects.push({ target: actor.battleId, type: 'shield', amount: shielded, shieldRemaining: actor.shield });
          } else {
            // Generic strike fallback
            const target = checkTarget(actor, actorTactic);
            if (target) {
              const dmg = calculateDamage(actor.baseAtk, 1.20, target.baseDef, actor.castleAura, target.castleAura);
              const res = applyDamageToTarget(target, dmg, ability.name);
              abilityEvent.effects.push({ target: target.battleId, type: 'damage', ...res });
            }
          }

          emitEvent(roundNum, 'special_ability', abilityEvent);
        }
      }

      if (abilityTriggered) continue;

      // --- C. Normal Attack ---
      const target = checkTarget(actor, actorTactic);
      if (target) {
        actedThisRound.add(actor.battleId);
        const dmg = calculateDamage(actor.baseAtk, 1.0, target.baseDef, actor.castleAura, target.castleAura);
        const res = applyDamageToTarget(target, dmg, 'normal_attack');

        emitEvent(roundNum, 'normal_attack', {
          actorBattleId: actor.battleId,
          targetBattleId: target.battleId,
          ...res
        });
      }
    }

    emitEvent(roundNum, 'round_end', {
      roundNumber: roundNum,
      team1LivingCount: getLiving(team1).length,
      team2LivingCount: getLiving(team2).length
    });
  }

  // --- 3. Evaluate Battle Result ---
  const team1FinalLiving = getLiving(team1);
  const team2FinalLiving = getLiving(team2);

  if (team1FinalLiving.length > 0 && team2FinalLiving.length === 0) {
    winnerId = matchData.player1.id;
    matchResult = 'p1_win';
  } else if (team2FinalLiving.length > 0 && team1FinalLiving.length === 0) {
    winnerId = matchData.player2.id;
    matchResult = 'p2_win';
  } else if (team1FinalLiving.length === 0 && team2FinalLiving.length === 0) {
    winnerId = null;
    matchResult = 'draw';
  } else {
    // Both teams still have survivors at Round 5: Compare total HP percentage
    const team1FinalHp = team1.reduce((sum, f) => sum + f.currentHp, 0);
    const team2FinalHp = team2.reduce((sum, f) => sum + f.currentHp, 0);

    const team1HpPercent = (team1FinalHp / team1InitialTotalHp) * 100;
    const team2HpPercent = (team2FinalHp / team2InitialTotalHp) * 100;

    if (Math.abs(team1HpPercent - team2HpPercent) < 0.001) {
      winnerId = null;
      matchResult = 'draw';
    } else if (team1HpPercent > team2HpPercent) {
      winnerId = matchData.player1.id;
      matchResult = 'p1_win';
    } else {
      winnerId = matchData.player2.id;
      matchResult = 'p2_win';
    }
  }

  emitEvent(roundNum, 'battle_end', {
    winnerId,
    result: matchResult,
    totalRounds: roundNum,
    team1FinalHp: team1.reduce((sum, f) => sum + f.currentHp, 0),
    team2FinalHp: team2.reduce((sum, f) => sum + f.currentHp, 0)
  });

  return {
    winnerId,
    result: matchResult,
    totalRounds: roundNum,
    events,
    team1FinalState: team1,
    team2FinalState: team2
  };
}
