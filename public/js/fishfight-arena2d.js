/**
 * FishFightArena2D — Lightweight 2D Aquatic Tactical Battle Visualizer
 * Pure 2D DOM/CSS + SVG artwork renderer.
 * Visualizes authoritative server-generated combat events and replay data.
 */

class AquaticSoundFX {
  constructor() {
    this.ctx = null;
    this.muted = false;
  }

  ensureInit() {
    if (this.muted) return;
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) this.ctx = new AudioCtx();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  playTone(freqStart, freqEnd, duration = 0.14, gainVal = 0.15, type = 'sine', delay = 0) {
    this.ensureInit();
    if (!this.ctx || this.muted) return;
    try {
      const t0 = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, t0);
      if (freqEnd !== freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t0 + duration);
      }
      gain.gain.setValueAtTime(gainVal, t0);
      gain.gain.exponentialRampToValueAtTime(0.001, t0 + duration);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(t0);
      osc.stop(t0 + duration + 0.01);
    } catch {}
  }

  playDash() {
    this.playTone(130, 380, 0.12, 0.12, 'sine');
  }

  playHit(isCrit = false) {
    this.playTone(isCrit ? 150 : 95, 28, isCrit ? 0.22 : 0.14, isCrit ? 0.25 : 0.16, 'sine');
    this.playTone(isCrit ? 480 : 300, 65, 0.1, isCrit ? 0.18 : 0.1, isCrit ? 'sawtooth' : 'triangle');
  }

  playKnockout() {
    this.playTone(170, 34, 0.32, 0.18, 'sine');
  }

  playSpecial() {
    [280, 420, 640].forEach((f, idx) => this.playTone(f, f * 1.15, 0.16, 0.12, 'sine', idx * 0.045));
  }

  playCombo() {
    [240, 360, 540, 810].forEach((f, idx) => this.playTone(f, f * 1.1, 0.2, 0.15, 'triangle', idx * 0.045));
  }

  playVictory() {
    [440, 554, 659, 880].forEach((f, idx) => this.playTone(f, f, 0.28, 0.14, 'triangle', idx * 0.08));
  }
}

export class FishFightArena2D {
  constructor(canvasContainerId, onEventCallback, onMatchCompleteCallback) {
    this.container = document.getElementById(canvasContainerId);
    this.onEvent = onEventCallback || (() => {});
    this.onComplete = onMatchCompleteCallback || (() => {});

    this.entities = new Map();
    this.eventQueue = [];
    this.isPlaying = false;
    this.playbackToken = 0;
    this.speedMultiplier = 1.0;
    this.sound = new AquaticSoundFX();
    this.prefersReducedMotion = typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  /**
   * Preloads only the unique fish SVG images used by the two active teams.
   */
  async preloadTeamArt(team1Slots = [], team2Slots = []) {
    const ids = new Set();
    for (const s of [...team1Slots, ...team2Slots]) {
      if (s?.itemId) ids.add(s.itemId);
    }
    const loads = Array.from(ids).map((itemId) => new Promise((resolve) => {
      const img = new Image();
      const timer = setTimeout(resolve, 1200);
      img.onload = () => { clearTimeout(timer); resolve(); };
      img.onerror = () => { clearTimeout(timer); resolve(); };
      img.src = `/assets/items/${itemId}.svg`;
    }));
    await Promise.all(loads);
  }

  escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  formatFishName(slot) {
    if (slot?.name) return slot.name;
    return String(slot?.itemId || 'Fish')
      .replace(/^fish_/, '')
      .replace(/_/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  spawnTeams(team1Slots, team2Slots) {
    this.clearEntities();
    if (!this.container) return;

    let stage = this.container.querySelector('.ff-arena2d-stage');
    if (!stage) {
      stage = document.createElement('div');
      stage.className = 'ff-arena2d-stage';
      this.container.prepend(stage);
    }

    const renderUnit = (slot, teamNum) => {
      const battleId = `team${teamNum}_slot_${slot.slotNumber}`;
      const displayName = this.formatFishName(slot);
      const maxHp = Number(slot.maxHp || 120);
      const imgPath = `/assets/items/${slot.itemId}.svg`;

      return `
        <div class="ff2d-unit team-${teamNum} row-${slot.row}" id="ff2d-${battleId}" data-battle-id="${battleId}">
          <div class="ff2d-unit-meta">
            <span class="ff2d-slot-tag">#${slot.slotNumber}</span>
            <span class="ff2d-row-tag">${slot.row === 'front' ? 'FRONT' : 'BACK'}</span>
            <span class="ff2d-shield-badge" id="ff2d-shield-${battleId}" style="display:none;">🛡️ 0</span>
          </div>
          <div class="ff2d-art-box">
            <img
              src="${imgPath}"
              alt="${this.escapeHtml(displayName)}"
              width="68"
              height="68"
              decoding="async"
              class="ff2d-fish-img"
              onerror="this.onerror=null;this.src='/assets/items/fallback_item.svg';"
            />
            <div class="ff2d-fx-layer" id="ff2d-fx-${battleId}"></div>
          </div>
          <div class="ff2d-unit-name" title="${this.escapeHtml(displayName)}">${this.escapeHtml(displayName)}</div>
          <div class="ff2d-hp-wrap">
            <div class="ff2d-hp-track">
              <div class="ff2d-hp-fill" id="ff2d-hpbar-${battleId}" style="width:100%;"></div>
            </div>
            <div class="ff2d-hp-text" id="ff2d-hptext-${battleId}">${maxHp} / ${maxHp}</div>
          </div>
        </div>
      `;
    };

    const t1Back = team1Slots.filter((s) => s.row !== 'front');
    const t1Front = team1Slots.filter((s) => s.row === 'front');
    const t2Front = team2Slots.filter((s) => s.row === 'front');
    const t2Back = team2Slots.filter((s) => s.row !== 'front');

    stage.innerHTML = `
      <div class="ff2d-battlefield">
        <div class="ff2d-team-side team-1">
          <div class="ff2d-col ff2d-col-back">${t1Back.map((s) => renderUnit(s, 1)).join('')}</div>
          <div class="ff2d-col ff2d-col-front">${t1Front.map((s) => renderUnit(s, 1)).join('')}</div>
        </div>

        <div class="ff2d-center-lane">
          <div class="ff2d-vs-badge">VS</div>
          <div class="ff2d-callout" id="ff2d-center-callout" style="display:none;"></div>
        </div>

        <div class="ff2d-team-side team-2">
          <div class="ff2d-col ff2d-col-front">${t2Front.map((s) => renderUnit(s, 2)).join('')}</div>
          <div class="ff2d-col ff2d-col-back">${t2Back.map((s) => renderUnit(s, 2)).join('')}</div>
        </div>
      </div>
    `;

    for (const slot of team1Slots) {
      const battleId = `team1_slot_${slot.slotNumber}`;
      this.entities.set(battleId, {
        battleId,
        team: 1,
        itemId: slot.itemId,
        name: this.formatFishName(slot),
        currentHp: Number(slot.maxHp || 120),
        maxHp: Number(slot.maxHp || 120),
        shield: 0,
        isAlive: true
      });
    }
    for (const slot of team2Slots) {
      const battleId = `team2_slot_${slot.slotNumber}`;
      this.entities.set(battleId, {
        battleId,
        team: 2,
        itemId: slot.itemId,
        name: this.formatFishName(slot),
        currentHp: Number(slot.maxHp || 120),
        maxHp: Number(slot.maxHp || 120),
        shield: 0,
        isAlive: true
      });
    }

    const logEl = document.getElementById('ff2d-battle-log');
    if (logEl) logEl.innerHTML = '';
  }

  clearEntities() {
    this.stop();
    this.entities.clear();
  }

  stop() {
    this.isPlaying = false;
    this.playbackToken++;
    this.eventQueue = [];
  }

  onWindowResize() {
    // 2D arena uses responsive CSS grid/flex; no WebGL resize required.
  }

  loadBattleReplay(events) {
    this.playbackToken++;
    this.eventQueue = Array.isArray(events) ? [...events] : [];
    this.isPlaying = true;
    this.processNextEvent(this.playbackToken);
  }

  setSpeed(multiplier) {
    this.speedMultiplier = Math.max(0.5, Math.min(100, multiplier));
  }

  skipToFinish() {
    this.speedMultiplier = 100;
  }

  waitMs(ms) {
    const scaled = this.prefersReducedMotion ? Math.min(60, ms) : ms;
    return new Promise((resolve) => setTimeout(resolve, Math.max(12, scaled)));
  }

  appendBattleLog(text, kind = 'normal') {
    const logEl = document.getElementById('ff2d-battle-log');
    if (!logEl || !text) return;
    const item = document.createElement('div');
    item.className = `ff2d-log-entry ff2d-log-${kind}`;
    item.textContent = text;
    logEl.prepend(item);
    while (logEl.children.length > 24) {
      logEl.lastElementChild?.remove();
    }
  }

  showCenterCallout(text, variant = 'special') {
    const el = document.getElementById('ff2d-center-callout');
    if (!el) return;
    el.className = `ff2d-callout ${variant}`;
    el.textContent = text;
    el.style.display = 'block';
    setTimeout(() => {
      if (el.textContent === text) el.style.display = 'none';
    }, Math.max(350, 900 / this.speedMultiplier));
  }

  async processNextEvent(token) {
    if (!this.isPlaying || token !== this.playbackToken) return;
    if (this.eventQueue.length === 0) {
      this.isPlaying = false;
      this.onComplete();
      return;
    }

    const event = this.eventQueue.shift();
    this.onEvent(event);

    const baseDelay = 680 / this.speedMultiplier;

    switch (event.eventType) {
      case 'normal_attack':
        await this.animateAttack(event.payload, token);
        break;
      case 'special_ability':
        await this.animateSpecial(event.payload, token);
        break;
      case 'combo_activation':
      case 'combo_ability':
        await this.animateCombo(event.payload, token);
        break;
      case 'round_start':
        this.sound.playDash();
        this.appendBattleLog(`Round ${event.roundNumber} began`, 'round');
        await this.waitMs(baseDelay * 0.45);
        break;
      case 'battle_end':
        this.sound.playVictory();
        await this.animateVictory(event.payload);
        break;
      default:
        await this.waitMs(baseDelay * 0.2);
    }

    if (token === this.playbackToken) {
      this.processNextEvent(token);
    }
  }

  getUnitEl(battleId) {
    return document.getElementById(`ff2d-${battleId}`);
  }

  spawnFloatingBadge(battleId, text, variant = 'dmg') {
    const layer = document.getElementById(`ff2d-fx-${battleId}`);
    if (!layer) return;
    const badge = document.createElement('span');
    badge.className = `ff2d-float-badge ${variant}`;
    badge.textContent = text;
    layer.appendChild(badge);
    setTimeout(() => badge.remove(), Math.max(250, 820 / this.speedMultiplier));
  }

  updateEntityVitals(target, remainingHp, shieldRemaining) {
    if (!target) return;
    if (remainingHp !== undefined) {
      target.currentHp = Math.max(0, Number(remainingHp));
    }
    if (shieldRemaining !== undefined) {
      target.shield = Math.max(0, Number(shieldRemaining));
    }

    const pct = target.maxHp > 0 ? Math.max(0, Math.min(100, (target.currentHp / target.maxHp) * 100)) : 0;
    const hpBar = document.getElementById(`ff2d-hpbar-${target.battleId}`);
    const hpText = document.getElementById(`ff2d-hptext-${target.battleId}`);
    const shieldBadge = document.getElementById(`ff2d-shield-${target.battleId}`);
    const unitEl = this.getUnitEl(target.battleId);

    if (hpBar) {
      hpBar.style.width = `${pct}%`;
      if (pct > 50) hpBar.style.background = '#10B981';
      else if (pct > 25) hpBar.style.background = '#F59E0B';
      else hpBar.style.background = '#EF4444';
    }
    if (hpText) {
      hpText.textContent = `${target.currentHp} / ${target.maxHp}`;
    }
    if (shieldBadge) {
      if (target.shield > 0) {
        shieldBadge.style.display = 'inline-flex';
        shieldBadge.textContent = `🛡️ ${target.shield}`;
      } else {
        shieldBadge.style.display = 'none';
      }
    }

    if (target.currentHp <= 0 && target.isAlive) {
      target.isAlive = false;
      this.sound.playKnockout();
      if (unitEl) unitEl.classList.add('knocked-out');
      this.appendBattleLog(`💀 ${target.name} was knocked out!`, 'ko');
    }
  }

  async animateAttack(payload, token) {
    const attacker = this.entities.get(payload?.actorBattleId);
    const target = this.entities.get(payload?.targetBattleId);
    if (!attacker || !target || token !== this.playbackToken) return;

    const atkEl = this.getUnitEl(attacker.battleId);
    const tgtEl = this.getUnitEl(target.battleId);
    const dmg = payload.damageDealt ?? payload.damage ?? 0;
    const isCrit = Boolean(payload.isCrit);

    this.sound.playDash();
    if (atkEl && !this.prefersReducedMotion) atkEl.classList.add('is-attacking');
    await this.waitMs(140 / this.speedMultiplier);

    this.sound.playHit(isCrit);
    if (tgtEl && !this.prefersReducedMotion) tgtEl.classList.add(isCrit ? 'is-crit-hit' : 'is-hit');
    this.updateEntityVitals(
      target,
      payload.targetRemainingHp !== undefined ? payload.targetRemainingHp : target.currentHp - dmg,
      payload.targetShieldRemaining
    );
    this.spawnFloatingBadge(target.battleId, isCrit ? `💥 -${dmg}!` : `-${dmg}`, isCrit ? 'crit' : 'dmg');
    this.appendBattleLog(`${attacker.name} attacks ${target.name} for ${dmg} DMG`);

    await this.waitMs(220 / this.speedMultiplier);
    if (atkEl) atkEl.classList.remove('is-attacking');
    if (tgtEl) tgtEl.classList.remove('is-hit', 'is-crit-hit');
  }

  async animateSpecial(payload, token) {
    const actor = this.entities.get(payload?.actorBattleId);
    if (!actor || token !== this.playbackToken) return;

    const actorEl = this.getUnitEl(actor.battleId);
    const abilityName = payload.name || payload.abilityName || 'Special Ability';

    this.sound.playSpecial();
    this.showCenterCallout(`✨ ${actor.name}: ${abilityName}`, 'special');
    if (actorEl) actorEl.classList.add('is-casting');
    await this.waitMs(200 / this.speedMultiplier);

    const effects = Array.isArray(payload.effects) && payload.effects.length > 0
      ? payload.effects
      : (payload.targetBattleId ? [{ target: payload.targetBattleId, type: 'damage', damageDealt: payload.damage, targetRemainingHp: payload.targetRemainingHp }] : []);

    for (const eff of effects) {
      const target = this.entities.get(eff.target || eff.targetBattleId);
      if (!target) continue;
      const tgtEl = this.getUnitEl(target.battleId);

      if (eff.type === 'heal' || eff.type === 'shield') {
        const isShield = eff.type === 'shield';
        this.updateEntityVitals(target, eff.remainingHp, eff.shieldRemaining);
        this.spawnFloatingBadge(
          target.battleId,
          isShield ? `🛡️ +${eff.amount || 0}` : `+${eff.amount || 0} HP`,
          isShield ? 'shield' : 'heal'
        );
        this.appendBattleLog(
          `${actor.name} uses ${abilityName} on ${target.name} (${isShield ? '+' + (eff.amount || 0) + ' Shield' : '+' + (eff.amount || 0) + ' HP'})`,
          isShield ? 'shield' : 'heal'
        );
      } else {
        const dmg = eff.damageDealt ?? eff.damage ?? 0;
        this.sound.playHit(true);
        if (tgtEl && !this.prefersReducedMotion) tgtEl.classList.add('is-crit-hit');
        this.updateEntityVitals(target, eff.targetRemainingHp, eff.targetShieldRemaining);
        this.spawnFloatingBadge(target.battleId, `✨ -${dmg}`, 'special');
        this.appendBattleLog(`✨ ${actor.name} casts ${abilityName} → ${target.name} (-${dmg} DMG)`, 'special');
        setTimeout(() => tgtEl?.classList.remove('is-crit-hit'), Math.max(120, 260 / this.speedMultiplier));
      }
    }

    await this.waitMs(240 / this.speedMultiplier);
    if (actorEl) actorEl.classList.remove('is-casting');
  }

  async animateCombo(payload, token) {
    if (token !== this.playbackToken) return;
    const comboName = payload.name || payload.comboName || 'Dual Synergy';
    const actor = this.entities.get(payload.actorBattleId);
    const partner = this.entities.get(payload.partnerBattleId);

    this.sound.playCombo();
    this.showCenterCallout(`⚡ SYNERGY COMBO: ${comboName}`, 'combo');

    const actorEl = actor ? this.getUnitEl(actor.battleId) : null;
    const partnerEl = partner ? this.getUnitEl(partner.battleId) : null;
    actorEl?.classList.add('is-combo');
    partnerEl?.classList.add('is-combo');

    await this.waitMs(220 / this.speedMultiplier);

    const effects = Array.isArray(payload.effects) && payload.effects.length > 0
      ? payload.effects
      : (payload.targetBattleId ? [{ target: payload.targetBattleId, type: 'damage', damageDealt: payload.damage, targetRemainingHp: payload.targetRemainingHp }] : []);

    for (const eff of effects) {
      const target = this.entities.get(eff.target || eff.targetBattleId);
      if (!target) continue;
      const tgtEl = this.getUnitEl(target.battleId);

      if (eff.type === 'heal' || eff.type === 'shield') {
        const isShield = eff.type === 'shield';
        this.updateEntityVitals(target, eff.remainingHp, eff.shieldRemaining);
        this.spawnFloatingBadge(
          target.battleId,
          isShield ? `🛡️ +${eff.amount || 0}` : `+${eff.amount || 0} HP`,
          isShield ? 'shield' : 'heal'
        );
      } else {
        const dmg = eff.damageDealt ?? eff.damage ?? 0;
        if (tgtEl && !this.prefersReducedMotion) tgtEl.classList.add('is-crit-hit');
        this.updateEntityVitals(target, eff.targetRemainingHp, eff.targetShieldRemaining);
        this.spawnFloatingBadge(target.battleId, `⚡ -${dmg}`, 'combo');
        setTimeout(() => tgtEl?.classList.remove('is-crit-hit'), Math.max(120, 260 / this.speedMultiplier));
      }
    }

    this.appendBattleLog(`⚡ ${comboName} activated!`, 'combo');
    await this.waitMs(280 / this.speedMultiplier);
    actorEl?.classList.remove('is-combo');
    partnerEl?.classList.remove('is-combo');
  }

  async animateVictory(payload) {
    const result = payload?.result || '';
    const winningTeam = result === 'p1_win' ? 1 : (result === 'p2_win' ? 2 : 0);
    for (const [, entity] of this.entities) {
      if (entity.team === winningTeam && entity.isAlive) {
        this.getUnitEl(entity.battleId)?.classList.add('is-winner');
      }
    }
    this.appendBattleLog(`🏆 Battle ended (${result || 'complete'})`, 'round');
    await this.waitMs(450 / this.speedMultiplier);
  }
}
