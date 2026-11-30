/**
 * FishFightArena3D — Authoritative Three.js Underwater Battle Scene
 * Visualizes the server's deterministic battle events in real-time or replay mode.
 * Features:
 * - High-res 256x256 Canvas Texture pipeline (100% reliable SVG rendering, never blank)
 * - Dynamic 3D damage numbers (Normal, Crit, Heal) with floating ease-out
 * - Camera impact shake & dynamic lighting pulses
 * - Water splash & bubble impact particle bursts
 * - Energy projectile blasts for special abilities
 * - Dual synergy combo golden charging aura
 * - Zero-asset Web Audio API retro aquatic sound synthesizer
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
      
      // Layer 1: Sub-bass punch (thud)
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

      // Layer 2: High-end slap/crunch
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

    this.entities = new Map(); // battleId -> entity object
    this.floatingSprites = [];
    this.particleSystems = [];
    this.projectiles = [];

    this.eventQueue = [];
    this.isPlaying = false;
    this.isPaused = false;
    this.speedMultiplier = 1.0;

    this.sound = new AquaticSoundFX();

    this.initScene();
    this.initEnvironment();
    this.animate = this.animate.bind(this);
    requestAnimationFrame(this.animate);

    window.addEventListener('resize', this.onWindowResize.bind(this));
  }

  initScene() {
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x020a16);
    this.scene.fog = new THREE.FogExp2(0x020a16, 0.02);

    const width = this.container.clientWidth || window.innerWidth;
    const height = this.container.clientHeight || window.innerHeight;

    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.5, 120);
    this.camera.position.set(0, 4.5, 21);
    this.camera.lookAt(0, 0, 0);
    this.cameraBasePos = this.camera.position.clone();

    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    this.renderer.setSize(width, height);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.id = 'ff-three-canvas';
    this.renderer.domElement.style.display = 'block';
    this.container.querySelectorAll('canvas').forEach(c => c.remove());
    this.container.prepend(this.renderer.domElement);

    this.clock = new THREE.Clock();

    // Lighting
    const ambient = new THREE.AmbientLight(0x38bdf8, 0.7);
    this.scene.add(ambient);

    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(4, 18, 12);
    sun.castShadow = true;
    sun.shadow.mapSize.width = 1024;
    sun.shadow.mapSize.height = 1024;
    this.scene.add(sun);

    this.causticLight = new THREE.PointLight(0x38bdf8, 2.2, 35);
    this.causticLight.position.set(0, 8, 0);
    this.scene.add(this.causticLight);
  }

  initEnvironment() {
    // 1. Sandy Oceanic Seabed
    const floorGeo = new THREE.PlaneGeometry(80, 50);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x071b2d,
      roughness: 0.85,
      metalness: 0.15
    });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -5.5;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // 2. Rising Bubble Particles
    const bubbleCount = 160;
    const bubbleGeo = new THREE.BufferGeometry();
    const positions = new Float32Array(bubbleCount * 3);
    for (let i = 0; i < bubbleCount * 3; i += 3) {
      positions[i] = (Math.random() - 0.5) * 36;
      positions[i + 1] = Math.random() * 20 - 5.5;
      positions[i + 2] = (Math.random() - 0.5) * 24;
    }
    bubbleGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const bubbleMat = new THREE.PointsMaterial({
      color: 0xbae6fd,
      size: 0.28,
      transparent: true,
      opacity: 0.65
    });
    this.bubbleParticles = new THREE.Points(bubbleGeo, bubbleMat);
    this.scene.add(this.bubbleParticles);
  }

  onWindowResize() {
    if (!this.container || !this.renderer || !this.camera) return;
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (!width || !height) return;
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  /**
   * Generates a 256x256 Canvas Texture with glowing team frame.
   * Guarantees 100% reliable rendering of SVG fish art without WebGL black-box bugs.
   */
  createFishCanvasTexture(itemId, teamNumber) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');

    const isT1 = teamNumber === 1;
    const borderColor = isT1 ? '#38bdf8' : '#f43f5e';
    const glowColor = isT1 ? 'rgba(56, 189, 248, 0.4)' : 'rgba(244, 63, 94, 0.4)';

    const renderCard = () => {
      ctx.clearRect(0, 0, 256, 256);

      // Rounded rectangular plate
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(10, 10, 236, 236, 28);
      ctx.fillStyle = 'rgba(11, 18, 33, 0.94)';
      ctx.fill();

      // Glowing outer border
      ctx.lineWidth = 6;
      ctx.strokeStyle = borderColor;
      ctx.shadowColor = glowColor;
      ctx.shadowBlur = 18;
      ctx.stroke();
      ctx.restore();

      // Ambient underwater wave pattern on card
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

    // Load fish SVG vector art
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      renderCard();
      // Draw SVG centered and crisp
      ctx.drawImage(img, 28, 28, 200, 200);
      texture.needsUpdate = true;
    };
    img.onerror = () => {
      // Fallback silhouette if image fails to load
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

  /**
   * Spawns both 5-fish teams into the 3D scene using stylized billboard plates.
   */
  spawnTeams(team1Slots, team2Slots) {
    this.clearEntities();

    // Team 1: Left side (X negative)
    team1Slots.forEach((slot, index) => {
      const isFront = slot.row === 'front';
      const x = isFront ? -4.2 : -7.8;
      const y = (index % 3) * 2.3 - 2;
      const z = (Math.floor(index / 3) - 0.5) * 3.4;
      this.createFishEntity(slot, 1, new THREE.Vector3(x, y, z));
    });

    // Team 2: Right side (X positive)
    team2Slots.forEach((slot, index) => {
      const isFront = slot.row === 'front';
      const x = isFront ? 4.2 : 7.8;
      const y = (index % 3) * 2.3 - 2;
      const z = (Math.floor(index / 3) - 0.5) * 3.4;
      this.createFishEntity(slot, 2, new THREE.Vector3(x, y, z));
    });
  }

  createFishEntity(slot, teamNumber, position) {
    const group = new THREE.Group();
    group.position.copy(position);

    const isT1 = teamNumber === 1;

    // 1. High-tech 3D Fish Billboard Card
    const texture = this.createFishCanvasTexture(slot.itemId, teamNumber);
    const fishGeo = new THREE.PlaneGeometry(2.6, 2.6);
    const fishMat = new THREE.MeshStandardMaterial({
      map: texture,
      transparent: true,
      roughness: 0.35,
      metalness: 0.25,
      side: THREE.DoubleSide
    });
    const fishMesh = new THREE.Mesh(fishGeo, fishMat);
    fishMesh.castShadow = true;
    fishMesh.rotation.y = isT1 ? 0 : Math.PI;
    group.add(fishMesh);

    // 2. Health Bar Frame
    const barFrameGeo = new THREE.PlaneGeometry(2.2, 0.26);
    const barFrameMat = new THREE.MeshBasicMaterial({ color: 0x090d16 });
    const barFrame = new THREE.Mesh(barFrameGeo, barFrameMat);
    barFrame.position.set(0, 1.6, 0);

    // 3. Dynamic Health Bar Fill
    const barFillGeo = new THREE.PlaneGeometry(2.1, 0.19);
    const barFillMat = new THREE.MeshBasicMaterial({ color: 0x10b981 });
    const barFill = new THREE.Mesh(barFillGeo, barFillMat);
    barFill.position.set(0, 0, 0.01);
    barFrame.add(barFill);
    group.add(barFrame);

    // 4. Ground Shadow Blob on Seabed
    const shadowGeo = new THREE.CircleGeometry(1.2, 16);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x01060e,
      transparent: true,
      opacity: 0.55
    });
    const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    shadowMesh.rotation.x = -Math.PI / 2;
    shadowMesh.position.set(position.x, -5.45, position.z);
    this.scene.add(shadowMesh);

    this.scene.add(group);

    const battleId = `team${teamNumber}_slot_${slot.slotNumber}`;
    this.entities.set(battleId, {
      battleId,
      group,
      fishMesh,
      shadowMesh,
      hpBarFill: barFill,
      currentHp: slot.maxHp || 120,
      maxHp: slot.maxHp || 120,
      initialPos: position.clone(),
      team: teamNumber,
      itemId: slot.itemId,
      name: slot.name || slot.itemId,
      isAlive: true
    });
  }

  clearEntities() {
    for (const [id, entity] of this.entities) {
      this.scene.remove(entity.group);
      if (entity.shadowMesh) {
        this.scene.remove(entity.shadowMesh);
        entity.shadowMesh.geometry.dispose();
        entity.shadowMesh.material.dispose();
      }
    }
    this.entities.clear();
  }

  loadBattleReplay(events) {
    this.eventQueue = [...events];
    this.isPlaying = true;
    this.processNextEvent();
  }

  setSpeed(multiplier) {
    this.speedMultiplier = Math.max(0.5, Math.min(4.0, multiplier));
  }

  skipToFinish() {
    this.speedMultiplier = 100;
  }

  async processNextEvent() {
    if (!this.isPlaying || this.eventQueue.length === 0) {
      this.isPlaying = false;
      this.onComplete();
      return;
    }

    const event = this.eventQueue.shift();
    this.onEvent(event);

    const baseDelay = 850 / this.speedMultiplier;

    switch (event.eventType) {
      case 'normal_attack':
        await this.animateAttack(event.payload);
        break;
      case 'special_ability':
        await this.animateSpecial(event.payload);
        break;
      case 'combo_activation':
      case 'combo_ability':
        await this.animateCombo(event.payload);
        break;
      case 'round_start':
        this.sound.playDash();
        await new Promise(r => setTimeout(r, Math.max(40, baseDelay * 0.5)));
        break;
      case 'battle_end':
        this.sound.playVictory();
        await this.animateVictory(event.payload);
        break;
      default:
        await new Promise(r => setTimeout(r, Math.max(20, baseDelay * 0.25)));
    }

    this.processNextEvent();
  }

  async animateAttack(payload) {
    const attacker = this.entities.get(payload.actorBattleId);
    const target = this.entities.get(payload.targetBattleId);

    if (!attacker || !target) return;

    const startPos = attacker.initialPos.clone();
    const targetPos = target.initialPos.clone();
    const attackDir = targetPos.clone().sub(startPos).normalize();

    // 1. Wind-Up Surge: Coils backward & tilts like an attacking shark
    this.sound.playDash();
    const windupPos = startPos.clone().sub(attackDir.clone().multiplyScalar(0.7));
    attacker.group.rotation.z = (attacker.team === 1 ? -0.25 : 0.25);
    await this.tweenPosition(attacker.group, startPos, windupPos, Math.max(30, 95 / this.speedMultiplier));

    // 2. High-speed strike dash with forward lunge angle
    const strikePos = targetPos.clone().sub(attackDir.clone().multiplyScalar(0.95));
    attacker.group.rotation.z = (attacker.team === 1 ? 0.38 : -0.38);
    await this.tweenPosition(attacker.group, windupPos, strikePos, Math.max(40, 140 / this.speedMultiplier));

    const dmg = payload.damageDealt ?? payload.damage ?? 0;
    const isCrit = Boolean(payload.isCrit);

    // Impact Juice
    this.sound.playHit(isCrit);
    this.triggerCameraShake(isCrit ? 0.45 : 0.22);
    if (isCrit) this.triggerPunchZoom(1.16);

    // Shockwave ring & splash particles
    this.spawnShockwave(target.group.position, isCrit ? 0xf43f5e : 0x38bdf8, isCrit ? 3.8 : 2.5);
    this.spawnImpactParticles(target.group.position, isCrit ? 0xf43f5e : 0x38bdf8, isCrit ? 26 : 14);

    // Flash target material and apply physical knockback recoil
    this.flashEntity(target, isCrit);
    this.knockbackEntity(target, attackDir, isCrit);

    // Apply damage & pop-in floating combat number
    this.applyDamageToEntity(target, dmg, payload.targetRemainingHp);
    this.spawnFloatingDamage(target.group.position, dmg, isCrit);

    // 4. Return gracefully to initial position
    attacker.group.rotation.z = 0;
    await this.tweenPosition(attacker.group, strikePos, startPos, Math.max(40, 160 / this.speedMultiplier));
  }

  async animateSpecial(payload) {
    const actor = this.entities.get(payload.actorBattleId);
    if (!actor) return;

    this.sound.playSpecial();

    // Charge-up scaling pulse
    const origScale = actor.group.scale.clone();
    actor.group.scale.set(1.4, 1.4, 1.4);
    this.spawnShockwave(actor.group.position, 0x38bdf8, 1.8);
    await new Promise(r => setTimeout(r, Math.max(40, 240 / this.speedMultiplier)));
    actor.group.scale.copy(origScale);

    const effects = Array.isArray(payload.effects) && payload.effects.length > 0
      ? payload.effects
      : (payload.targetBattleId ? [{ target: payload.targetBattleId, type: 'damage', damageDealt: payload.damage, targetRemainingHp: payload.targetRemainingHp }] : []);

    for (const eff of effects) {
      const target = this.entities.get(eff.target || eff.targetBattleId);
      if (!target) continue;

      if (eff.type === 'heal' || eff.type === 'shield') {
        if (eff.remainingHp !== undefined) {
          this.applyDamageToEntity(target, 0, eff.remainingHp);
        }
        this.spawnShockwave(target.group.position, eff.type === 'heal' ? 0x10b981 : 0x38bdf8, 2.4);
        this.spawnFloatingHeal(target.group.position, eff.amount || 0, eff.type === 'shield');
        continue;
      }

      await this.spawnEnergyProjectile(actor.group.position, target.group.position, 0x38bdf8);
      this.sound.playHit(true);
      this.triggerCameraShake(0.35);
      this.triggerPunchZoom(1.12);

      this.spawnShockwave(target.group.position, 0x06b6d4, 3.2);
      this.spawnImpactParticles(target.group.position, 0x06b6d4, 22);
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

  async animateCombo(payload) {
    this.sound.playCombo();
    this.triggerCameraShake(0.55);
    this.triggerPunchZoom(1.22);

    // Dramatic arena caustic surge
    if (this.causticLight) {
      const origIntensity = this.causticLight.intensity;
      this.causticLight.intensity = 5.5;
      setTimeout(() => { if (this.causticLight) this.causticLight.intensity = origIntensity; }, 320);
    }

    const effects = Array.isArray(payload.effects) && payload.effects.length > 0
      ? payload.effects
      : (payload.targetBattleId ? [{ target: payload.targetBattleId, type: 'damage', damageDealt: payload.damage, targetRemainingHp: payload.targetRemainingHp }] : []);

    for (const eff of effects) {
      const target = this.entities.get(eff.target || eff.targetBattleId);
      if (!target) continue;

      if (eff.type === 'heal' || eff.type === 'shield') {
        if (eff.remainingHp !== undefined) {
          this.applyDamageToEntity(target, 0, eff.remainingHp);
        }
        this.spawnShockwave(target.group.position, 0x10b981, 3.0);
        this.spawnFloatingHeal(target.group.position, eff.amount || 0, eff.type === 'shield');
        continue;
      }

      const dmg = eff.damageDealt ?? eff.damage ?? 0;
      if (dmg > 0) {
        this.spawnShockwave(target.group.position, 0xfacc15, 4.5);
        this.spawnImpactParticles(target.group.position, 0xfacc15, 32);
        this.flashEntity(target, true);

        const attackDir = new THREE.Vector3(target.team === 1 ? 1 : -1, 0, 0);
        this.knockbackEntity(target, attackDir, true);

        this.applyDamageToEntity(target, dmg, eff.targetRemainingHp);
        this.spawnFloatingDamage(target.group.position, dmg, true);
      }
    }
  }

  spawnShockwave(worldPos, colorHex = 0x38bdf8, maxRadius = 2.6) {
    const ringGeo = new THREE.RingGeometry(0.2, 0.45, 32);
    const ringMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.95,
      side: THREE.DoubleSide
    });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.copy(worldPos);
    ring.lookAt(this.camera.position);
    this.scene.add(ring);

    const startTime = performance.now();
    const duration = 280 / this.speedMultiplier;

    const animateRing = () => {
      const elapsed = performance.now() - startTime;
      const progress = Math.min(1, elapsed / duration);
      const scale = 1 + progress * (maxRadius / 0.45);
      ring.scale.set(scale, scale, scale);
      ringMat.opacity = Math.max(0, 0.95 * (1 - progress));

      if (progress < 1) {
        requestAnimationFrame(animateRing);
      } else {
        this.scene.remove(ring);
        ringGeo.dispose();
        ringMat.dispose();
      }
    };
    animateRing();
  }

  flashEntity(entity, isCrit = false) {
    if (!entity || !entity.fishMesh || !entity.fishMesh.material) return;
    const mat = entity.fishMesh.material;
    const origEmissive = mat.emissive ? mat.emissive.clone() : new THREE.Color(0x000000);
    if (!mat.emissive) mat.emissive = new THREE.Color(0x000000);

    mat.emissive.setHex(isCrit ? 0xff2244 : 0xffffff);
    mat.emissiveIntensity = isCrit ? 0.95 : 0.65;

    setTimeout(() => {
      if (mat.emissive) {
        mat.emissive.copy(origEmissive);
        mat.emissiveIntensity = 0;
      }
    }, Math.max(40, 110 / this.speedMultiplier));
  }

  knockbackEntity(entity, attackDir, isCrit = false) {
    if (!entity || !entity.group) return;
    const recoilDist = isCrit ? 1.3 : 0.7;
    const recoilOffset = attackDir.clone().multiplyScalar(recoilDist);
    const hitPos = entity.initialPos.clone().add(recoilOffset);

    const startTime = performance.now();
    const duration = 220 / this.speedMultiplier;

    const recoilTick = () => {
      const elapsed = performance.now() - startTime;
      const progress = Math.min(1, elapsed / duration);

      if (progress < 0.25) {
        entity.group.position.lerpVectors(entity.initialPos, hitPos, progress / 0.25);
      } else {
        const recoveryProgress = (progress - 0.25) / 0.75;
        const wobble = Math.cos(recoveryProgress * Math.PI * 2) * (1 - recoveryProgress) * 0.12;
        entity.group.position.lerpVectors(hitPos, entity.initialPos, recoveryProgress);
        entity.group.position.x += wobble;
      }

      if (progress < 1 && entity.isAlive) {
        requestAnimationFrame(recoilTick);
      } else if (entity.isAlive) {
        entity.group.position.copy(entity.initialPos);
      }
    };
    recoilTick();
  }

  triggerPunchZoom(zoomFactor = 1.15) {
    if (!this.camera) return;
    const origFov = 45;
    const targetFov = 45 / zoomFactor;
    this.camera.fov = targetFov;
    this.camera.updateProjectionMatrix();

    const startTime = performance.now();
    const duration = 200 / this.speedMultiplier;

    const unzoom = () => {
      const elapsed = performance.now() - startTime;
      const progress = Math.min(1, elapsed / duration);
      this.camera.fov = targetFov + (origFov - targetFov) * progress;
      this.camera.updateProjectionMatrix();

      if (progress < 1) {
        requestAnimationFrame(unzoom);
      } else {
        this.camera.fov = origFov;
        this.camera.updateProjectionMatrix();
      }
    };
    unzoom();
  }

  applyDamageToEntity(entity, damage, remainingHp) {
    entity.currentHp = Math.max(0, remainingHp !== undefined ? remainingHp : entity.currentHp - damage);
    const pct = Math.max(0, entity.currentHp / entity.maxHp);

    entity.hpBarFill.scale.x = pct;
    entity.hpBarFill.position.x = -(2.1 * (1 - pct)) / 2;

    // Dynamic HP color shift: Green -> Amber -> Red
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

    this.sound.playKnockout();

    const startRotZ = entity.group.rotation.z;
    const targetRotZ = (entity.team === 1 ? -1 : 1) * Math.PI * 0.9;
    const startY = entity.group.position.y;
    const targetY = -4.6; // Sink near ocean floor

    this.spawnGhostBubbles(entity.group.position);

    const startTime = performance.now();
    const duration = 900 / this.speedMultiplier;

    const sink = () => {
      const elapsed = performance.now() - startTime;
      const progress = Math.min(1, elapsed / duration);

      // Rotate upside down like a defeated fish and sink
      entity.group.rotation.z = startRotZ + (targetRotZ - startRotZ) * progress;
      entity.group.position.y = startY + (targetY - startY) * progress;

      // Fade opacity to ghostly silhouette
      entity.group.traverse(child => {
        if (child.material) {
          child.material.transparent = true;
          child.material.opacity = Math.max(0.2, 1 - progress * 0.75);
        }
      });

      if (progress < 1) {
        requestAnimationFrame(sink);
      }
    };
    sink();
  }

  spawnGhostBubbles(worldPos) {
    const count = 18;
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);
    const velocities = [];

    for (let i = 0; i < count; i++) {
      positions[i * 3] = worldPos.x + (Math.random() - 0.5) * 1.2;
      positions[i * 3 + 1] = worldPos.y + (Math.random() - 0.5) * 0.8;
      positions[i * 3 + 2] = worldPos.z + (Math.random() - 0.5) * 1.2;
      velocities.push({
        x: (Math.random() - 0.5) * 0.4,
        y: 1.2 + Math.random() * 1.8,
        z: (Math.random() - 0.5) * 0.4
      });
    }
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const mat = new THREE.PointsMaterial({
      color: 0x7dd3fc,
      size: 0.35,
      transparent: true,
      opacity: 0.85
    });
    const pSystem = new THREE.Points(geo, mat);
    this.scene.add(pSystem);

    const startTime = performance.now();
    const animateBubbles = () => {
      const elapsed = (performance.now() - startTime) / 1000;
      if (elapsed < 1.2) {
        const posArray = pSystem.geometry.attributes.position.array;
        for (let i = 0; i < count; i++) {
          posArray[i * 3] += velocities[i].x * 0.02;
          posArray[i * 3 + 1] += velocities[i].y * 0.035;
          posArray[i * 3 + 2] += velocities[i].z * 0.02;
        }
        pSystem.geometry.attributes.position.needsUpdate = true;
        mat.opacity = Math.max(0, 0.85 * (1 - elapsed / 1.2));
        requestAnimationFrame(animateBubbles);
      } else {
        this.scene.remove(pSystem);
        geo.dispose();
        mat.dispose();
      }
    };
    animateBubbles();
  }

  async animateVictory(payload) {
    const result = payload?.result || '';
    const winner = payload?.winner || '';
    const winningTeam = (result === 'p1_win' || winner === 'player1')
      ? 1
      : ((result === 'p2_win' || winner === 'player2') ? 2 : 0);

    for (const [id, entity] of this.entities) {
      if (entity.team === winningTeam && entity.isAlive) {
        entity.group.position.y += 1.0;
        this.spawnShockwave(entity.group.position, 0x10b981, 2.8);
      }
    }
    await new Promise(r => setTimeout(r, Math.max(100, 1000 / this.speedMultiplier)));
  }

  spawnFloatingHeal(worldPos, amount, isShield = false) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');

    const text = isShield ? `🛡️ +${amount}` : `+${amount} HP`;
    ctx.font = '800 42px Rajdhani, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 6;
    ctx.strokeStyle = '#020617';
    ctx.strokeText(text, 128, 64);
    ctx.fillStyle = isShield ? '#38bdf8' : '#10b981';
    ctx.fillText(text, 128, 64);

    const texture = new THREE.CanvasTexture(canvas);
    const spriteMat = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.scale.set(2.0, 1.0, 1);
    sprite.position.set(worldPos.x, worldPos.y + 1.8, worldPos.z);
    this.scene.add(sprite);

    const startTime = performance.now();
    const duration = 750 / this.speedMultiplier;
    const tick = () => {
      const progress = Math.min(1, (performance.now() - startTime) / duration);
      sprite.position.y = worldPos.y + 1.8 + progress * 1.5;
      spriteMat.opacity = Math.max(0, 1 - progress);
      if (progress < 1) {
        requestAnimationFrame(tick);
      } else {
        this.scene.remove(sprite);
        texture.dispose();
        spriteMat.dispose();
      }
    };
    tick();
  }

  triggerCameraShake(intensity = 0.25) {
    if (!this.camera || !this.cameraBasePos) return;
    const startTime = performance.now();
    const duration = 180;

    const shake = () => {
      const elapsed = performance.now() - startTime;
      if (elapsed < duration) {
        const decay = 1 - (elapsed / duration);
        this.camera.position.x = this.cameraBasePos.x + (Math.random() - 0.5) * intensity * decay;
        this.camera.position.y = this.cameraBasePos.y + (Math.random() - 0.5) * intensity * decay;
        requestAnimationFrame(shake);
      } else {
        this.camera.position.copy(this.cameraBasePos);
      }
    };
    shake();
  }

  spawnImpactParticles(worldPos, colorHex = 0x38bdf8, count = 16) {
    const geo = new THREE.BufferGeometry();
    const positions = new Float32Array(count * 3);
    const velocities = [];

    for (let i = 0; i < count; i++) {
      positions[i * 3] = worldPos.x;
      positions[i * 3 + 1] = worldPos.y;
      positions[i * 3 + 2] = worldPos.z;
      velocities.push(new THREE.Vector3(
        (Math.random() - 0.5) * 6,
        (Math.random() - 0.2) * 6,
        (Math.random() - 0.5) * 6
      ));
    }
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const mat = new THREE.PointsMaterial({
      color: colorHex,
      size: 0.32,
      transparent: true,
      opacity: 0.95
    });
    const pSystem = new THREE.Points(geo, mat);
    this.scene.add(pSystem);

    const startTime = performance.now();
    const animateParticles = () => {
      const elapsed = (performance.now() - startTime) / 1000;
      if (elapsed < 0.55) {
        const posArray = pSystem.geometry.attributes.position.array;
        for (let i = 0; i < count; i++) {
          posArray[i * 3] += velocities[i].x * 0.035;
          posArray[i * 3 + 1] += velocities[i].y * 0.035 - (elapsed * 0.1);
          posArray[i * 3 + 2] += velocities[i].z * 0.035;
        }
        pSystem.geometry.attributes.position.needsUpdate = true;
        mat.opacity = Math.max(0, 0.95 * (1 - elapsed / 0.55));
        requestAnimationFrame(animateParticles);
      } else {
        this.scene.remove(pSystem);
        geo.dispose();
        mat.dispose();
      }
    };
    animateParticles();
  }

  spawnFloatingDamage(worldPos, damage, isCrit = false) {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');

    const text = isCrit ? `💥 CRIT -${damage}!` : `-${damage}`;
    ctx.font = isCrit ? '900 50px Rajdhani, sans-serif' : '800 44px Rajdhani, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.lineWidth = 6;
    ctx.strokeStyle = '#020617';
    ctx.strokeText(text, 128, 64);

    ctx.fillStyle = isCrit ? '#f43f5e' : '#f8fafc';
    ctx.shadowColor = isCrit ? '#e11d48' : '#38bdf8';
    ctx.shadowBlur = isCrit ? 20 : 8;
    ctx.fillText(text, 128, 64);

    const texture = new THREE.CanvasTexture(canvas);
    const spriteMat = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false });
    const sprite = new THREE.Sprite(spriteMat);
    const baseScaleX = isCrit ? 2.8 : 2.0;
    const baseScaleY = isCrit ? 1.4 : 1.0;
    sprite.scale.set(baseScaleX * 0.3, baseScaleY * 0.3, 1);
    sprite.position.set(worldPos.x, worldPos.y + 1.8, worldPos.z);
    this.scene.add(sprite);

    const startTime = performance.now();
    const duration = 800 / this.speedMultiplier;

    const animateSprite = () => {
      const elapsed = performance.now() - startTime;
      const progress = Math.min(1, elapsed / duration);

      // Pop-in bounce scale
      let scaleMult = 1.0;
      if (progress < 0.2) {
        scaleMult = 0.3 + (progress / 0.2) * 1.05; // 0.3 -> 1.35
      } else if (progress < 0.4) {
        scaleMult = 1.35 - ((progress - 0.2) / 0.2) * 0.35; // 1.35 -> 1.0
      } else {
        scaleMult = 1.0;
      }
      sprite.scale.set(baseScaleX * scaleMult, baseScaleY * scaleMult, 1);

      // Upward float and fade out
      sprite.position.y = worldPos.y + 1.8 + progress * 1.8;
      spriteMat.opacity = Math.max(0, 1 - Math.pow(progress, 1.8));

      if (progress < 1) {
        requestAnimationFrame(animateSprite);
      } else {
        this.scene.remove(sprite);
        texture.dispose();
        spriteMat.dispose();
      }
    };
    animateSprite();
  }

  spawnEnergyProjectile(fromPos, toPos, colorHex = 0x38bdf8) {
    return new Promise(resolve => {
      const geo = new THREE.SphereGeometry(0.42, 14, 14);
      const mat = new THREE.MeshBasicMaterial({ color: colorHex });
      const projectile = new THREE.Mesh(geo, mat);
      projectile.position.copy(fromPos);
      this.scene.add(projectile);

      const startTime = performance.now();
      const duration = Math.max(60, 240 / this.speedMultiplier);

      const tick = () => {
        const elapsed = performance.now() - startTime;
        const progress = Math.min(1, elapsed / duration);
        projectile.position.lerpVectors(fromPos, toPos, progress);

        if (progress < 1) {
          requestAnimationFrame(tick);
        } else {
          this.scene.remove(projectile);
          geo.dispose();
          mat.dispose();
          resolve();
        }
      };
      tick();
    });
  }

  tweenPosition(object, from, to, durationMs) {
    return new Promise(resolve => {
      const startTime = performance.now();
      const tick = (now) => {
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / durationMs);
        object.position.lerpVectors(from, to, progress);
        if (progress < 1) {
          requestAnimationFrame(tick);
        } else {
          resolve();
        }
      };
      requestAnimationFrame(tick);
    });
  }

  animate() {
    requestAnimationFrame(this.animate);

    const delta = this.clock.getDelta();
    const time = this.clock.getElapsedTime();

    // Procedural organic fish swimming (tail waggle + vertical bobbing)
    for (const [id, entity] of this.entities) {
      if (entity.isAlive) {
        entity.fishMesh.rotation.z = Math.sin(time * 3.5 + entity.initialPos.x) * 0.09;
        entity.group.position.y = entity.initialPos.y + Math.sin(time * 2.2 + entity.initialPos.z) * 0.18;
      }
    }

    // Dynamic caustic light sweep
    if (this.causticLight) {
      this.causticLight.position.x = Math.sin(time * 0.8) * 6;
      this.causticLight.position.z = Math.cos(time * 0.6) * 4;
    }

    // Rise bubble particles
    if (this.bubbleParticles) {
      const pos = this.bubbleParticles.geometry.attributes.position.array;
      for (let i = 1; i < pos.length; i += 3) {
        pos[i] += delta * 1.6;
        if (pos[i] > 14) pos[i] = -5.5;
      }
      this.bubbleParticles.geometry.attributes.position.needsUpdate = true;
    }

    this.renderer.render(this.scene, this.camera);
  }
}
