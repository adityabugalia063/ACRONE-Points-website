/**
 * FishFightArena3D — Optimized Three.js Underwater Battle Scene
 * Visualizes the server's deterministic battle events in real-time or replay mode.
 *
 * Optimizations:
 * - Single unified requestAnimationFrame loop (all tweens, particles, shakes, floating text)
 * - Shared geometries & static materials across all 10 fish and effects (zero per-match buffer bloat)
 * - Texture caching per team+fish species (no redundant canvas redraws or duplicate SVG loads)
 * - Capped pixel ratio (max 1.5) & shadow-map-free ground shadow discs for smooth 60 FPS on mobile
 * - Automatic render-loop pause when arena is hidden, and full cleanup on rematch/exit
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
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  playDash() {
    this.ensureInit();
    if (!this.ctx || this.muted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(100, now);
      osc.frequency.exponentialRampToValueAtTime(420, now + 0.14);
      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.15);
    } catch {}
  }

  playHit(isCrit = false) {
    this.ensureInit();
    if (!this.ctx || this.muted) return;
    try {
      const now = this.ctx.currentTime;

      const subOsc = this.ctx.createOscillator();
      const subGain = this.ctx.createGain();
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(isCrit ? 140 : 95, now);
      subOsc.frequency.exponentialRampToValueAtTime(25, now + (isCrit ? 0.28 : 0.16));
      subGain.gain.setValueAtTime(isCrit ? 0.38 : 0.24, now);
      subGain.gain.exponentialRampToValueAtTime(0.001, now + (isCrit ? 0.28 : 0.16));
      subOsc.connect(subGain);
      subGain.connect(this.ctx.destination);
      subOsc.start(now);
      subOsc.stop(now + (isCrit ? 0.29 : 0.17));

      const snapOsc = this.ctx.createOscillator();
      const snapGain = this.ctx.createGain();
      snapOsc.type = isCrit ? 'sawtooth' : 'triangle';
      snapOsc.frequency.setValueAtTime(isCrit ? 520 : 320, now);
      snapOsc.frequency.exponentialRampToValueAtTime(60, now + 0.12);
      snapGain.gain.setValueAtTime(isCrit ? 0.28 : 0.16, now);
      snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      snapOsc.connect(snapGain);
      snapGain.connect(this.ctx.destination);
      snapOsc.start(now);
      snapOsc.stop(now + 0.13);
    } catch {}
  }

  playKnockout() {
    this.ensureInit();
    if (!this.ctx || this.muted) return;
    try {
      const now = this.ctx.currentTime;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(180, now);
      osc.frequency.exponentialRampToValueAtTime(32, now + 0.38);
      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.39);
    } catch {}
  }

  playSpecial() {
    this.ensureInit();
    if (!this.ctx || this.muted) return;
    try {
      const now = this.ctx.currentTime;
      [280, 420, 640, 960].forEach((freq, idx) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.05);
        gain.gain.setValueAtTime(0.16, now + idx * 0.05);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.05 + 0.26);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now + idx * 0.05);
        osc.stop(now + idx * 0.05 + 0.28);
      });
    } catch {}
  }

  playCombo() {
    this.ensureInit();
    if (!this.ctx || this.muted) return;
    try {
      const now = this.ctx.currentTime;
      [220, 330, 440, 660, 990, 1320].forEach((freq, idx) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.05);
        gain.gain.setValueAtTime(0.24, now + idx * 0.05);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.05 + 0.36);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now + idx * 0.05);
        osc.stop(now + idx * 0.05 + 0.38);
      });
    } catch {}
  }

  playVictory() {
    this.ensureInit();
    if (!this.ctx || this.muted) return;
    try {
      const now = this.ctx.currentTime;
      [440, 554, 659, 880].forEach((freq, idx) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, now + idx * 0.09);
        gain.gain.setValueAtTime(0.16, now + idx * 0.09);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.09 + 0.4);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now + idx * 0.09);
        osc.stop(now + idx * 0.09 + 0.42);
      });
    } catch {}
  }
}

export class FishFightArena3D {
  constructor(canvasContainerId, onEventCallback, onMatchCompleteCallback) {
    this.container = document.getElementById(canvasContainerId);
    this.onEvent = onEventCallback || (() => {});
    this.onComplete = onMatchCompleteCallback || (() => {});

    this.scene = null;
    this.camera = null;
    this.renderer = null;
    this.clock = null;
    this.bubbleParticles = null;
    this.causticLight = null;

    this.entities = new Map();
    this.textureCache = new Map();
    this.activeAnimations = [];
    this.eventQueue = [];
    this.isPlaying = false;
    this.speedMultiplier = 1.0;
    this.playbackToken = 0;
    this._rafId = null;
    this._isRendering = false;
    this._shakeEndTime = 0;
    this._shakeIntensity = 0;
    this._zoomState = null;

    this.sound = new AquaticSoundFX();

    this.initSharedResources();
    this.initScene();
    this.initEnvironment();

    this.animate = this.animate.bind(this);
    this._onResizeBound = this.onWindowResize.bind(this);
    window.addEventListener('resize', this._onResizeBound);
    window.addEventListener('orientationchange', this._onResizeBound);
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', this._onResizeBound);
    }
    this.resumeRendering();
  }

  initSharedResources() {
    this.sharedFishGeo = new THREE.PlaneGeometry(2.6, 2.6);
    this.sharedBarFrameGeo = new THREE.PlaneGeometry(2.2, 0.26);
    this.sharedBarFillGeo = new THREE.PlaneGeometry(2.1, 0.19);
    this.sharedShadowGeo = new THREE.CircleGeometry(1.15, 14);
    this.sharedRingGeo = new THREE.RingGeometry(0.2, 0.45, 24);
    this.sharedProjectileGeo = new THREE.SphereGeometry(0.4, 10, 10);

    this.sharedBarFrameMat = new THREE.MeshBasicMaterial({ color: 0x090d16 });
    this.sharedShadowMat = new THREE.MeshBasicMaterial({
      color: 0x01060e,
      transparent: true,
      opacity: 0.5
    });
  }

  initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x020a16);
    this.scene.fog = new THREE.FogExp2(0x020a16, 0.02);

    const width = this.container?.clientWidth || window.innerWidth;
    const height = this.container?.clientHeight || window.innerHeight;
    const aspect = width / Math.max(1, height);
    const camZ = aspect < 1.35 ? Math.min(38, 21 * (1.45 / Math.max(0.45, aspect))) : 21;

    this.camera = new THREE.PerspectiveCamera(45, aspect, 0.5, 100);
    this.camera.position.set(0, 4.5, camZ);
    this.camera.lookAt(0, 0, 0);
    this.cameraBasePos = this.camera.position.clone();

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance'
    });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.shadowMap.enabled = false;
    this.renderer.domElement.id = 'ff-three-canvas';
    this.renderer.domElement.style.display = 'block';

    if (this.container) {
      this.container.querySelectorAll('canvas').forEach(c => c.remove());
      this.container.prepend(this.renderer.domElement);
    }

    this.clock = new THREE.Clock();

    const ambient = new THREE.AmbientLight(0x38bdf8, 0.95);
    this.scene.add(ambient);

    const sun = new THREE.DirectionalLight(0xffffff, 1.15);
    sun.position.set(4, 18, 12);
    this.scene.add(sun);

    this.causticLight = new THREE.PointLight(0x38bdf8, 2.0, 35);
    this.causticLight.position.set(0, 8, 0);
    this.scene.add(this.causticLight);
  }

  initEnvironment() {
    const floorGeo = new THREE.PlaneGeometry(80, 50);
    const floorMat = new THREE.MeshLambertMaterial({ color: 0x071b2d });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -5.5;
    this.scene.add(floor);

    const bubbleCount = 72;
    const bubbleGeo = new THREE.BufferGeometry();
    const positions = new Float32Array(bubbleCount * 3);
    for (let i = 0; i < bubbleCount * 3; i += 3) {
      positions[i] = (Math.random() - 0.5) * 34;
      positions[i + 1] = Math.random() * 19 - 5.5;
      positions[i + 2] = (Math.random() - 0.5) * 20;
    }
    bubbleGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const bubbleMat = new THREE.PointsMaterial({
      color: 0xbae6fd,
      size: 0.28,
      transparent: true,
      opacity: 0.58
    });
    this.bubbleParticles = new THREE.Points(bubbleGeo, bubbleMat);
    this.scene.add(this.bubbleParticles);
  }

  pauseRendering() {
    this._isRendering = false;
    this.isPlaying = false;
    this.playbackToken++;
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  resumeRendering() {
    if (this._isRendering) return;
    this._isRendering = true;
    if (this.clock) this.clock.getDelta();
    this._rafId = requestAnimationFrame(this.animate);
  }

  onWindowResize() {
    if (!this.container || !this.renderer || !this.camera) return;
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (!width || !height) return;
    const aspect = width / height;
    const camZ = aspect < 1.35 ? Math.min(38, 21 * (1.45 / Math.max(0.45, aspect))) : 21;
    this.camera.aspect = aspect;
    if (this.cameraBasePos) this.cameraBasePos.z = camZ;
    this.camera.position.z = camZ;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  drawRoundedRect(ctx, x, y, w, h, r) {
    if (typeof ctx.roundRect === 'function') {
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, r);
      return;
    }
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  createFishCanvasTexture(itemId, teamNumber) {
    const cacheKey = `${teamNumber}_${itemId}`;
    const cached = this.textureCache.get(cacheKey);
    if (cached) return cached;

    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');

    const isT1 = teamNumber === 1;
    const borderColor = isT1 ? '#38bdf8' : '#f43f5e';
    const glowColor = isT1 ? 'rgba(56, 189, 248, 0.35)' : 'rgba(244, 63, 94, 0.35)';

    const renderCard = () => {
      ctx.clearRect(0, 0, 256, 256);
      ctx.save();
      this.drawRoundedRect(ctx, 10, 10, 236, 236, 28);
      ctx.fillStyle = 'rgba(11, 18, 33, 0.94)';
      ctx.fill();
      ctx.lineWidth = 6;
      ctx.strokeStyle = borderColor;
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = 14;
      ctx.stroke();
      ctx.restore();

      ctx.strokeStyle = isT1 ? 'rgba(56, 189, 248, 0.15)' : 'rgba(244, 63, 94, 0.15)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(20, 190);
      ctx.bezierCurveTo(80, 170, 160, 210, 236, 190);
      ctx.stroke();
    };

    renderCard();

    const texture = new THREE.CanvasTexture(canvas);
    texture.minFilter = THREE.LinearFilter;
    texture.magFilter = THREE.LinearFilter;
    this.textureCache.set(cacheKey, texture);

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      renderCard();
      ctx.drawImage(img, 28, 28, 200, 200);
      texture.needsUpdate = true;
    };
    img.onerror = () => {
      renderCard();
      ctx.fillStyle = borderColor;
      ctx.beginPath();
      ctx.ellipse(128, 128, 65, 38, 0, 0, Math.PI * 2);
      ctx.fill();
      texture.needsUpdate = true;
    };
    img.src = `/assets/items/${itemId}.svg`;

    return texture;
  }

  spawnTeams(team1Slots, team2Slots) {
    this.clearEntities();
    this.resumeRendering();

    team1Slots.forEach((slot, index) => {
      const isFront = slot.row === 'front';
      const x = isFront ? -3.8 : -7.4;
      const y = (index % 3) * 2.3 - 1.8;
      const z = (Math.floor(index / 3) - 0.5) * 3.4;
      this.createFishEntity(slot, 1, new THREE.Vector3(x, y, z));
    });

    team2Slots.forEach((slot, index) => {
      const isFront = slot.row === 'front';
      const x = isFront ? 4.2 : 7.8;
      const y = (index % 3) * 2.3 - 1.8;
      const z = (Math.floor(index / 3) - 0.5) * 3.4;
      this.createFishEntity(slot, 2, new THREE.Vector3(x, y, z));
    });
  }

  createFishEntity(slot, teamNumber, position) {
    const group = new THREE.Group();
    group.position.copy(position);

    const isT1 = teamNumber === 1;
    const texture = this.createFishCanvasTexture(slot.itemId, teamNumber);
    const fishMat = new THREE.MeshLambertMaterial({
      map: texture,
      transparent: true,
      side: THREE.DoubleSide
    });
    const fishMesh = new THREE.Mesh(this.sharedFishGeo, fishMat);
    fishMesh.rotation.y = isT1 ? 0 : Math.PI;
    group.add(fishMesh);

    const barFrame = new THREE.Mesh(this.sharedBarFrameGeo, this.sharedBarFrameMat);
    barFrame.position.set(0, 1.6, 0);

    const barFillMat = new THREE.MeshBasicMaterial({ color: 0x10b981 });
    const barFill = new THREE.Mesh(this.sharedBarFillGeo, barFillMat);
    barFill.position.set(0, 0, 0.01);
    barFrame.add(barFill);
    group.add(barFrame);

    const shadowMesh = new THREE.Mesh(this.sharedShadowGeo, this.sharedShadowMat);
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.set(position.x, -5.45, position.z);
    this.scene.add(shadowMesh);

    this.scene.add(group);

    const battleId = `team${teamNumber}_slot_${slot.slotNumber}`;
    this.entities.set(battleId, {
      battleId,
      group,
      fishMesh,
      fishMat,
      shadowMesh,
      hpBarFill: barFill,
      currentHp: slot.maxHp || 120,
      maxHp: slot.maxHp || 120,
      initialPos: position.clone(),
      team: teamNumber,
      itemId: slot.itemId,
      name: slot.name || slot.itemId,
      isAlive: true,
      knockbackUntil: 0,
      knockoutAnim: null
    });
  }

  clearEntities() {
    this.playbackToken++;
    this.isPlaying = false;
    this.eventQueue = [];

    for (const anim of this.activeAnimations) {
      if (typeof anim.cleanup === 'function') {
        try { anim.cleanup(); } catch {}
      }
      if (typeof anim.resolve === 'function') {
        try { anim.resolve(); } catch {}
      }
    }
    this.activeAnimations = [];

    this._shakeEndTime = 0;
    this._zoomState = null;
    if (this.camera && this.cameraBasePos) {
      this.camera.position.copy(this.cameraBasePos);
      this.camera.fov = 45;
      this.camera.updateProjectionMatrix();
    }

    for (const [, entity] of this.entities) {
      this.scene.remove(entity.group);
      if (entity.fishMat) entity.fishMat.dispose();
      if (entity.hpBarFill?.material) entity.hpBarFill.material.dispose();
      if (entity.shadowMesh) this.scene.remove(entity.shadowMesh);
    }
    this.entities.clear();
  }

  loadBattleReplay(events) {
    this.playbackToken++;
    const token = this.playbackToken;
    this.eventQueue = [...events];
    this.isPlaying = true;
    this.resumeRendering();
    this.processNextEvent(token);
  }

  setSpeed(multiplier) {
    this.speedMultiplier = Math.max(0.5, Math.min(100, multiplier));
  }

  skipToFinish() {
    this.speedMultiplier = 100;
  }

  isSkipMode() {
    return this.speedMultiplier >= 50;
  }

  waitMs(ms) {
    if (this.isSkipMode() || ms <= 0) return Promise.resolve();
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  async processNextEvent(token) {
    if (token !== this.playbackToken || !this.isPlaying) return;

    if (this.eventQueue.length === 0) {
      this.isPlaying = false;
      this.onComplete();
      return;
    }

    const event = this.eventQueue.shift();
    this.onEvent(event);

    const baseDelay = 750 / this.speedMultiplier;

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
        if (!this.isSkipMode()) {
          this.sound.playDash();
          await this.waitMs(Math.max(40, baseDelay * 0.45));
        }
        break;
      case 'battle_end':
        this.sound.playVictory();
        await this.animateVictory(event.payload);
        break;
      default:
        await this.waitMs(Math.max(15, baseDelay * 0.2));
    }

    if (token === this.playbackToken) {
      this.processNextEvent(token);
    }
  }

  async animateAttack(payload, token) {
    const attacker = this.entities.get(payload.actorBattleId);
    const target = this.entities.get(payload.targetBattleId);
    if (!attacker || !target) return;

    const dmg = payload.damageDealt ?? payload.damage ?? 0;
    const isCrit = Boolean(payload.isCrit);

    if (this.isSkipMode()) {
      this.applyDamageToEntity(target, dmg, payload.targetRemainingHp);
      return;
    }

    const startPos = attacker.initialPos.clone();
    const targetPos = target.initialPos.clone();
    const attackDir = targetPos.clone().sub(startPos).normalize();

    this.sound.playDash();
    const windupPos = startPos.clone().sub(attackDir.clone().multiplyScalar(0.65));
    attacker.group.rotation.z = attacker.team === 1 ? -0.22 : 0.22;
    await this.tweenPosition(attacker.group, startPos, windupPos, Math.max(25, 85 / this.speedMultiplier));
    if (token !== this.playbackToken) return;

    const strikePos = targetPos.clone().sub(attackDir.clone().multiplyScalar(0.95));
    attacker.group.rotation.z = attacker.team === 1 ? 0.36 : -0.36;
    await this.tweenPosition(attacker.group, windupPos, strikePos, Math.max(35, 125 / this.speedMultiplier));
    if (token !== this.playbackToken) return;

    this.sound.playHit(isCrit);
    this.triggerCameraShake(isCrit ? 0.42 : 0.2);
    if (isCrit) this.triggerPunchZoom(1.14);

    this.spawnShockwave(target.group.position, isCrit ? 0xf43f5e : 0x38bdf8, isCrit ? 3.5 : 2.3);
    this.spawnImpactParticles(target.group.position, isCrit ? 0xf43f5e : 0x38bdf8, isCrit ? 20 : 12);

    this.flashEntity(target, isCrit);
    this.knockbackEntity(target, attackDir, isCrit);

    this.applyDamageToEntity(target, dmg, payload.targetRemainingHp);
    this.spawnFloatingDamage(target.group.position, dmg, isCrit);

    attacker.group.rotation.z = 0;
    await this.tweenPosition(attacker.group, strikePos, startPos, Math.max(35, 145 / this.speedMultiplier));
  }

  async animateSpecial(payload, token) {
    const actor = this.entities.get(payload.actorBattleId);
    if (!actor) return;

    const effects = Array.isArray(payload.effects) && payload.effects.length > 0
      ? payload.effects
      : (payload.targetBattleId ? [{ target: payload.targetBattleId, type: 'damage', damageDealt: payload.damage, targetRemainingHp: payload.targetRemainingHp }] : []);

    if (this.isSkipMode()) {
      for (const eff of effects) {
        const target = this.entities.get(eff.target || eff.targetBattleId);
        if (!target) continue;
        if (eff.type === 'heal' || eff.type === 'shield') {
          if (eff.remainingHp !== undefined) this.applyDamageToEntity(target, 0, eff.remainingHp);
        } else {
          this.applyDamageToEntity(target, eff.damageDealt ?? eff.damage ?? 0, eff.targetRemainingHp);
        }
      }
      return;
    }

    this.sound.playSpecial();
    const origScale = actor.group.scale.clone();
    actor.group.scale.set(1.32, 1.32, 1.32);
    this.spawnShockwave(actor.group.position, 0x38bdf8, 1.8);
    await this.waitMs(Math.max(35, 200 / this.speedMultiplier));
    actor.group.scale.copy(origScale);
    if (token !== this.playbackToken) return;

    for (const eff of effects) {
      if (token !== this.playbackToken) return;
      const target = this.entities.get(eff.target || eff.targetBattleId);
      if (!target) continue;

      if (eff.type === 'heal' || eff.type === 'shield') {
        if (eff.remainingHp !== undefined) this.applyDamageToEntity(target, 0, eff.remainingHp);
        this.spawnShockwave(target.group.position, eff.type === 'heal' ? 0x10b981 : 0x38bdf8, 2.3);
        this.spawnFloatingHeal(target.group.position, eff.amount || 0, eff.type === 'shield');
        continue;
      }

      await this.spawnEnergyProjectile(actor.group.position, target.group.position, 0x38bdf8);
      if (token !== this.playbackToken) return;

      this.sound.playHit(true);
      this.triggerCameraShake(0.32);
      this.triggerPunchZoom(1.1);

      this.spawnShockwave(target.group.position, 0x06b6d4, 3.0);
      this.spawnImpactParticles(target.group.position, 0x06b6d4, 18);
      this.flashEntity(target, true);

      const attackDir = target.group.position.clone().sub(actor.group.position).normalize();
      this.knockbackEntity(target, attackDir, true);

      const dmg = eff.damageDealt ?? eff.damage ?? 0;
      if (dmg > 0) {
        this.applyDamageToEntity(target, dmg, eff.targetRemainingHp);
        this.spawnFloatingDamage(target.group.position, dmg, true);
      }
    }
  }

  async animateCombo(payload, token) {
    const effects = Array.isArray(payload.effects) && payload.effects.length > 0
      ? payload.effects
      : (payload.targetBattleId ? [{ target: payload.targetBattleId, type: 'damage', damageDealt: payload.damage, targetRemainingHp: payload.targetRemainingHp }] : []);

    if (this.isSkipMode()) {
      for (const eff of effects) {
        const target = this.entities.get(eff.target || eff.targetBattleId);
        if (!target) continue;
        if (eff.type === 'heal' || eff.type === 'shield') {
          if (eff.remainingHp !== undefined) this.applyDamageToEntity(target, 0, eff.remainingHp);
        } else {
          this.applyDamageToEntity(target, eff.damageDealt ?? eff.damage ?? 0, eff.targetRemainingHp);
        }
      }
      return;
    }

    this.sound.playCombo();
    this.triggerCameraShake(0.48);
    this.triggerPunchZoom(1.18);

    if (this.causticLight) {
      const origIntensity = this.causticLight.intensity;
      this.causticLight.intensity = 5.0;
      setTimeout(() => { if (this.causticLight) this.causticLight.intensity = origIntensity; }, 280);
    }

    for (const eff of effects) {
      if (token !== this.playbackToken) return;
      const target = this.entities.get(eff.target || eff.targetBattleId);
      if (!target) continue;

      if (eff.type === 'heal' || eff.type === 'shield') {
        if (eff.remainingHp !== undefined) this.applyDamageToEntity(target, 0, eff.remainingHp);
        this.spawnShockwave(target.group.position, 0x10b981, 2.8);
        this.spawnFloatingHeal(target.group.position, eff.amount || 0, eff.type === 'shield');
        continue;
      }

      const dmg = eff.damageDealt ?? eff.damage ?? 0;
      if (dmg > 0) {
        this.spawnShockwave(target.group.position, 0xfacc15, 4.0);
        this.spawnImpactParticles(target.group.position, 0xfacc15, 22);
        this.flashEntity(target, true);

        const attackDir = new THREE.Vector3(target.team === 1 ? 1 : -1, 0, 0);
        this.knockbackEntity(target, attackDir, true);

        this.applyDamageToEntity(target, dmg, eff.targetRemainingHp);
        this.spawnFloatingDamage(target.group.position, dmg, true);
      }
    }
  }

  spawnShockwave(worldPos, colorHex = 0x38bdf8, maxRadius = 2.6) {
    const ringMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide
    });
    const ring = new THREE.Mesh(this.sharedRingGeo, ringMat);
    ring.position.copy(worldPos);
    ring.lookAt(this.camera.position);
    this.scene.add(ring);

    const startTime = performance.now();
    const duration = Math.max(60, 260 / this.speedMultiplier);

    this.activeAnimations.push({
      tick: (now) => {
        const progress = Math.min(1, (now - startTime) / duration);
        const scale = 1 + progress * (maxRadius / 0.45);
        ring.scale.set(scale, scale, scale);
        ringMat.opacity = Math.max(0, 0.9 * (1 - progress));
        return progress < 1;
      },
      cleanup: () => {
        this.scene.remove(ring);
        ringMat.dispose();
      }
    });
  }

  flashEntity(entity, isCrit = false) {
    if (!entity || !entity.fishMat) return;
    const mat = entity.fishMat;
    if (!mat.emissive) mat.emissive = new THREE.Color(0x000000);
    mat.emissive.setHex(isCrit ? 0xff2244 : 0xffffff);
    mat.emissiveIntensity = isCrit ? 0.9 : 0.6;

    setTimeout(() => {
      if (mat.emissive) {
        mat.emissive.setHex(0x000000);
        mat.emissiveIntensity = 0;
      }
    }, Math.max(35, 100 / this.speedMultiplier));
  }

  knockbackEntity(entity, attackDir, isCrit = false) {
    if (!entity || !entity.group) return;
    const recoilDist = isCrit ? 1.2 : 0.65;
    const hitPos = entity.initialPos.clone().addScaledVector(attackDir, recoilDist);
    const startTime = performance.now();
    const duration = Math.max(50, 210 / this.speedMultiplier);
    entity.knockbackUntil = startTime + duration;

    this.activeAnimations.push({
      tick: (now) => {
        if (!entity.isAlive) return false;
        const progress = Math.min(1, (now - startTime) / duration);
        if (progress < 0.25) {
          entity.group.position.lerpVectors(entity.initialPos, hitPos, progress / 0.25);
        } else {
          const rec = (progress - 0.25) / 0.75;
          entity.group.position.lerpVectors(hitPos, entity.initialPos, rec);
          entity.group.position.x += Math.cos(rec * Math.PI * 2) * (1 - rec) * 0.1;
        }
        if (progress >= 1) {
          entity.group.position.copy(entity.initialPos);
          return false;
        }
        return true;
      }
    });
  }

  triggerPunchZoom(zoomFactor = 1.15) {
    if (!this.camera) return;
    const targetFov = 45 / zoomFactor;
    this.camera.fov = targetFov;
    this.camera.updateProjectionMatrix();
    this._zoomState = {
      startTime: performance.now(),
      duration: Math.max(60, 180 / this.speedMultiplier),
      targetFov,
      origFov: 45
    };
  }

  applyDamageToEntity(entity, damage, remainingHp) {
    entity.currentHp = Math.max(0, remainingHp !== undefined ? remainingHp : entity.currentHp - damage);
    const pct = Math.max(0, entity.currentHp / entity.maxHp);

    entity.hpBarFill.scale.x = Math.max(0.001, pct);
    entity.hpBarFill.position.x = -(2.1 * (1 - pct)) / 2;

    if (pct > 0.5) {
      entity.hpBarFill.material.color.setHex(0x10b981);
    } else if (pct > 0.25) {
      entity.hpBarFill.material.color.setHex(0xf59e0b);
    } else {
      entity.hpBarFill.material.color.setHex(0xef4444);
    }

    if (entity.currentHp <= 0 && entity.isAlive) {
      entity.isAlive = false;
      this.animateKnockout(entity);
    }
  }

  animateKnockout(entity) {
    if (!entity || !entity.group) return;
    if (this.isSkipMode()) {
      entity.group.position.y = -4.6;
      entity.group.rotation.z = (entity.team === 1 ? -1 : 1) * Math.PI * 0.9;
      if (entity.fishMat) entity.fishMat.opacity = 0.25;
      return;
    }

    this.sound.playKnockout();
    const startRotZ = entity.group.rotation.z;
    const targetRotZ = (entity.team === 1 ? -1 : 1) * Math.PI * 0.9;
    const startY = entity.group.position.y;
    const targetY = -4.6;

    this.spawnGhostBubbles(entity.group.position);

    const startTime = performance.now();
    const duration = Math.max(120, 800 / this.speedMultiplier);

    this.activeAnimations.push({
      tick: (now) => {
        const progress = Math.min(1, (now - startTime) / duration);
        entity.group.rotation.z = startRotZ + (targetRotZ - startRotZ) * progress;
        entity.group.position.y = startY + (targetY - startY) * progress;
        if (entity.fishMat) {
          entity.fishMat.opacity = Math.max(0.22, 1 - progress * 0.72);
        }
        return progress < 1;
      }
    });
  }

  spawnGhostBubbles(worldPos) {
    const count = 12;
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);
    const velocities = [];

    for (let i = 0; i < count; i++) {
      positions[i * 3] = worldPos.x + (Math.random() - 0.5) * 1.1;
      positions[i * 3 + 1] = worldPos.y + (Math.random() - 0.5) * 0.7;
      positions[i * 3 + 2] = worldPos.z + (Math.random() - 0.5) * 1.1;
      velocities.push({
        x: (Math.random() - 0.5) * 0.35,
        y: 1.1 + Math.random() * 1.5,
        z: (Math.random() - 0.5) * 0.35
      });
    }
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const mat = new THREE.PointsMaterial({
      color: 0x7dd3fc,
      size: 0.34,
      transparent: true,
      opacity: 0.85
    });
    const pSystem = new THREE.Points(geo, mat);
    this.scene.add(pSystem);

    const startTime = performance.now();
    this.activeAnimations.push({
      tick: (now) => {
        const elapsed = (now - startTime) / 1000;
        if (elapsed >= 1.0) return false;
        const posArray = pSystem.geometry.attributes.position.array;
        for (let i = 0; i < count; i++) {
          posArray[i * 3] += velocities[i].x * 0.02;
          posArray[i * 3 + 1] += velocities[i].y * 0.032;
          posArray[i * 3 + 2] += velocities[i].z * 0.02;
        }
        pSystem.geometry.attributes.position.needsUpdate = true;
        mat.opacity = Math.max(0, 0.85 * (1 - elapsed));
        return true;
      },
      cleanup: () => {
        this.scene.remove(pSystem);
        geo.dispose();
        mat.dispose();
      }
    });
  }

  async animateVictory(payload) {
    const result = payload?.result || '';
    const winner = payload?.winner || '';
    const winningTeam = (result === 'p1_win' || winner === 'player1')
      ? 1
      : ((result === 'p2_win' || winner === 'player2') ? 2 : 0);

    for (const [, entity] of this.entities) {
      if (entity.team === winningTeam && entity.isAlive) {
        entity.group.position.y += 1.0;
        if (!this.isSkipMode()) {
          this.spawnShockwave(entity.group.position, 0x10b981, 2.8);
        }
      }
    }
    await this.waitMs(Math.max(80, 800 / this.speedMultiplier));
  }

  triggerCameraShake(intensity = 0.25) {
    this._shakeIntensity = intensity;
    this._shakeEndTime = performance.now() + 170;
  }

  spawnImpactParticles(worldPos, colorHex = 0x38bdf8, count = 14) {
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);
    const velocities = [];

    for (let i = 0; i < count; i++) {
      positions[i * 3] = worldPos.x;
      positions[i * 3 + 1] = worldPos.y;
      positions[i * 3 + 2] = worldPos.z;
      velocities.push({
        x: (Math.random() - 0.5) * 5.5,
        y: (Math.random() - 0.2) * 5.5,
        z: (Math.random() - 0.5) * 5.5
      });
    }
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const mat = new THREE.PointsMaterial({
      color: colorHex,
      size: 0.3,
      transparent: true,
      opacity: 0.95
    });
    const pSystem = new THREE.Points(geo, mat);
    this.scene.add(pSystem);

    const startTime = performance.now();
    this.activeAnimations.push({
      tick: (now) => {
        const elapsed = (now - startTime) / 1000;
        if (elapsed >= 0.48) return false;
        const posArray = pSystem.geometry.attributes.position.array;
        for (let i = 0; i < count; i++) {
          posArray[i * 3] += velocities[i].x * 0.032;
          posArray[i * 3 + 1] += velocities[i].y * 0.032 - (elapsed * 0.09);
          posArray[i * 3 + 2] += velocities[i].z * 0.032;
        }
        pSystem.geometry.attributes.position.needsUpdate = true;
        mat.opacity = Math.max(0, 0.95 * (1 - elapsed / 0.48));
        return true;
      },
      cleanup: () => {
        this.scene.remove(pSystem);
        geo.dispose();
        mat.dispose();
      }
    });
  }

  spawnFloatingText(worldPos, text, isCrit = false, fillColor = null, shadowColor = null) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');

    ctx.font = isCrit ? '900 48px Rajdhani, sans-serif' : '800 42px Rajdhani, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#020617';
    ctx.strokeText(text, 128, 64);

    ctx.fillStyle = fillColor || (isCrit ? '#f43f5e' : '#f8fafc');
    ctx.shadowColor = shadowColor || (isCrit ? '#e11d48' : '#38bdf8');
    ctx.shadowBlur = isCrit ? 16 : 6;
    ctx.fillText(text, 128, 64);

    const texture = new THREE.CanvasTexture(canvas);
    const spriteMat = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(spriteMat);
    const baseScaleX = isCrit ? 2.7 : 2.0;
    const baseScaleY = isCrit ? 1.35 : 1.0;
    const startY = worldPos.y + 1.8;
    sprite.scale.set(baseScaleX * 0.3, baseScaleY * 0.3, 1);
    sprite.position.set(worldPos.x, startY, worldPos.z);
    this.scene.add(sprite);

    const startTime = performance.now();
    const duration = Math.max(140, 720 / this.speedMultiplier);

    this.activeAnimations.push({
      tick: (now) => {
        const progress = Math.min(1, (now - startTime) / duration);
        let scaleMult = 1.0;
        if (progress < 0.2) {
          scaleMult = 0.3 + (progress / 0.2) * 1.05;
        } else if (progress < 0.4) {
          scaleMult = 1.35 - ((progress - 0.2) / 0.2) * 0.35;
        }
        sprite.scale.set(baseScaleX * scaleMult, baseScaleY * scaleMult, 1);
        sprite.position.y = startY + progress * 1.7;
        spriteMat.opacity = Math.max(0, 1 - Math.pow(progress, 1.8));
        return progress < 1;
      },
      cleanup: () => {
        this.scene.remove(sprite);
        texture.dispose();
        spriteMat.dispose();
      }
    });
  }

  spawnFloatingDamage(worldPos, damage, isCrit = false) {
    const text = isCrit ? `💥 CRIT -${damage}!` : `-${damage}`;
    this.spawnFloatingText(worldPos, text, isCrit);
  }

  spawnFloatingHeal(worldPos, amount, isShield = false) {
    const text = isShield ? `🛡️ +${amount}` : `+${amount} HP`;
    this.spawnFloatingText(worldPos, text, false, isShield ? '#38bdf8' : '#10b981', '#065f46');
  }

  spawnEnergyProjectile(fromPos, toPos, colorHex = 0x38bdf8) {
    return new Promise(resolve => {
      const mat = new THREE.MeshBasicMaterial({ color: colorHex });
      const projectile = new THREE.Mesh(this.sharedProjectileGeo, mat);
      projectile.position.copy(fromPos);
      this.scene.add(projectile);

      const startTime = performance.now();
      const duration = Math.max(50, 210 / this.speedMultiplier);

      this.activeAnimations.push({
        resolve,
        tick: (now) => {
          const progress = Math.min(1, (now - startTime) / duration);
          projectile.position.lerpVectors(fromPos, toPos, progress);
          if (progress >= 1) {
            resolve();
            return false;
          }
          return true;
        },
        cleanup: () => {
          this.scene.remove(projectile);
          mat.dispose();
        }
      });
    });
  }

  tweenPosition(object, from, to, durationMs) {
    if (this.isSkipMode() || durationMs <= 0) {
      object.position.copy(to);
      return Promise.resolve();
    }
    return new Promise(resolve => {
      const startTime = performance.now();
      this.activeAnimations.push({
        resolve,
        tick: (now) => {
          const progress = Math.min(1, (now - startTime) / durationMs);
          object.position.lerpVectors(from, to, progress);
          if (progress >= 1) {
            resolve();
            return false;
          }
          return true;
        }
      });
    });
  }

  animate() {
    if (!this._isRendering) {
      this._rafId = null;
      return;
    }
    this._rafId = requestAnimationFrame(this.animate);

    const now = performance.now();
    const delta = Math.min(0.05, this.clock.getDelta());
    const time = this.clock.getElapsedTime();

    // 1. Tick all active pooled animations in a single unified frame pass
    for (let i = this.activeAnimations.length - 1; i >= 0; i--) {
      const anim = this.activeAnimations[i];
      const keepAlive = anim.tick(now);
      if (!keepAlive) {
        if (typeof anim.cleanup === 'function') {
          try { anim.cleanup(); } catch {}
        }
        this.activeAnimations.splice(i, 1);
      }
    }

    // 2. Camera shake & punch zoom
    if (this.camera && this.cameraBasePos) {
      if (now < this._shakeEndTime) {
        const decay = (this._shakeEndTime - now) / 170;
        this.camera.position.x = this.cameraBasePos.x + (Math.random() - 0.5) * this._shakeIntensity * decay;
        this.camera.position.y = this.cameraBasePos.y + (Math.random() - 0.5) * this._shakeIntensity * decay;
      } else if (this.camera.position.x !== this.cameraBasePos.x || this.camera.position.y !== this.cameraBasePos.y) {
        this.camera.position.copy(this.cameraBasePos);
      }
    }

    if (this._zoomState && this.camera) {
      const p = Math.min(1, (now - this._zoomState.startTime) / this._zoomState.duration);
      this.camera.fov = this._zoomState.targetFov + (this._zoomState.origFov - this._zoomState.targetFov) * p;
      this.camera.updateProjectionMatrix();
      if (p >= 1) this._zoomState = null;
    }

    // 3. Procedural organic fish swimming (skip position override during knockback)
    for (const [, entity] of this.entities) {
      if (entity.isAlive) {
        entity.fishMesh.rotation.z = Math.sin(time * 3.5 + entity.initialPos.x) * 0.085;
        if (now >= entity.knockbackUntil) {
          entity.group.position.y = entity.initialPos.y + Math.sin(time * 2.2 + entity.initialPos.z) * 0.16;
        }
      }
    }

    // 4. Dynamic caustic light sweep
    if (this.causticLight) {
      this.causticLight.position.x = Math.sin(time * 0.8) * 6;
      this.causticLight.position.z = Math.cos(time * 0.6) * 4;
    }

    // 5. Rising bubble particles
    if (this.bubbleParticles) {
      const pos = this.bubbleParticles.geometry.attributes.position.array;
      for (let i = 1; i < pos.length; i += 3) {
        pos[i] += delta * 1.5;
        if (pos[i] > 13.5) pos[i] = -5.5;
      }
      this.bubbleParticles.geometry.attributes.position.needsUpdate = true;
    }

    this.renderer.render(this.scene, this.camera);
  }
}
