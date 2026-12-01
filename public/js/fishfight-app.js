import { FishFightArena3D } from './fishfight-arena3d.js?v=4.3';

class FishFightApp {
  constructor() {
    this.currentUser = null;
    this.currentMatchId = null;
    this.currentChallengeToken = null;
    this.currentMatchMeta = null;
    this.currentReplay = null;
    this.selectedAiLevel = 5;
    this._oauthInFlight = false;

    this.selectedSlots = [null, null, null, null, null]; // 5 slots
    this.currentFormation = 'balanced';
    this.currentTactic = 'balanced';
    this.availableInventory = [];
    this.codexFishList = [];
    this.combosList = [];
    this.codexFilter = { search: '', rarity: 'all', role: 'all' };

    this.arena = null;
    this.prepTimerInterval = null;
    this.opponentPoller = null;

    this.init();
  }

  showStatusBanner(type, messageHtml) {
    const banner = document.getElementById('ff-status-banner');
    const body = document.getElementById('ff-status-banner-body');
    if (!banner || !body) return;

    const styles = {
      error: { border: 'rgba(239,68,68,0.45)', bg: 'rgba(239,68,68,0.12)', color: '#FCA5A5' },
      warning: { border: 'rgba(245,158,11,0.45)', bg: 'rgba(245,158,11,0.12)', color: '#FDE68A' },
      info: { border: 'rgba(56,189,248,0.45)', bg: 'rgba(56,189,248,0.12)', color: '#BAE6FD' },
      success: { border: 'rgba(16,185,129,0.45)', bg: 'rgba(16,185,129,0.12)', color: '#A7F3D0' }
    };
    const s = styles[type] || styles.info;
    banner.style.borderColor = s.border;
    banner.style.background = s.bg;
    banner.style.color = s.color;
    body.innerHTML = messageHtml;
    banner.style.display = 'flex';
  }

  clearStatusBanner() {
    const banner = document.getElementById('ff-status-banner');
    if (banner) banner.style.display = 'none';
  }

  async init() {
    document.getElementById('ff-status-banner-close')?.addEventListener('click', () => this.clearStatusBanner());

    const url = new URL(window.location.href);
    const authError = url.searchParams.get('auth_error');
    if (authError) {
      const msg = decodeURIComponent(url.searchParams.get('message') || authError);
      const errBox = document.getElementById('ff-auth-error-box');
      if (errBox) {
        errBox.textContent = msg;
        errBox.style.display = 'block';
      }
      this.showStatusBanner('error', `<strong>Google Sign-In Error:</strong> ${this.escapeHtml(msg)}`);
      url.searchParams.delete('auth_error');
      url.searchParams.delete('message');
      window.history.replaceState({}, document.title, url.pathname + (url.search || ''));
    }

    // Clean up any legacy query parameter without trusting client-supplied session tokens
    if (url.searchParams.has('session')) {
      url.searchParams.delete('session');
      window.history.replaceState({}, document.title, url.pathname + (url.search || ''));
    }

    this.bindGlobalEvents();
    this.initSubtabs();
    this.initAuthRequiredView();
    await this.restoreAuthSession();
    this.routeFromUrl();
    if (this.currentUser) {
      // Preload 3D engine & player's Fish Fight inventory immediately in background so AI Battle opens instantaneously
      this.ensureThreeLoaded().catch(() => {});
      this.prefetchInventory();

      // Load secondary lobby catalogs after initial view renders so FCP/TTI stay instant
      const path = window.location.pathname;
      const isDirectChallengeOrMatch = path.includes('/c/') || path.includes('/match/') || url.searchParams.has('c') || url.searchParams.has('m');
      if (!isDirectChallengeOrMatch) {
        setTimeout(() => {
          this.loadCodexData();
          this.loadCombosData();
        }, 80);
      }
    }
  }

  prefetchInventory(force = false) {
    const pubId = this.currentUser?.publicPlayerId;
    if (!pubId) return null;
    if (!force && this._prefetchedInventory && Date.now() - this._prefetchedInventory.ts < 20000) {
      return Promise.resolve(this._prefetchedInventory.data);
    }
    if (!force && this._invFetchPromise) return this._invFetchPromise;

    this._invFetchPromise = fetch(`/api/v1/fishfight/players/${encodeURIComponent(pubId)}/inventory`, {
      credentials: 'same-origin'
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.inventory)) {
          this._prefetchedInventory = { ts: Date.now(), pubId, data };
        }
        return data;
      })
      .catch(() => null)
      .finally(() => {
        this._invFetchPromise = null;
      });
    return this._invFetchPromise;
  }

  ensureThreeLoaded() {
    if (window.THREE) return Promise.resolve(window.THREE);
    if (this._threePromise) return this._threePromise;
    this._threePromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js';
      script.async = true;
      script.onload = () => resolve(window.THREE);
      script.onerror = () => {
        this._threePromise = null;
        reject(new Error('Failed to load 3D engine (Three.js). Check your connection.'));
      };
      document.head.appendChild(script);
    });
    return this._threePromise;
  }

  initAuthRequiredView() {
    const btn = document.getElementById('btn-ff-login-required');
    btn?.addEventListener('click', () => {
      this.startGoogleOAuth(window.location.pathname + window.location.search, btn);
    });
  }

  initSubtabs() {
    const subnavBtns = document.querySelectorAll('.tab-btn[data-subtab], .ff-subnav-btn[data-subtab]');
    subnavBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const subtab = btn.dataset.subtab;
        this.switchSubtab(subtab);
      });
    });

    const guideBtn = document.getElementById('prep-view-guide-btn');
    if (guideBtn) {
      guideBtn.addEventListener('click', () => {
        this.switchView('view-home');
        this.switchSubtab('codex');
      });
    }
  }

  switchSubtab(subtab) {
    if (!this.currentUser) {
      this.switchView('view-auth-required');
      return;
    }
    if (subtab === 'codex' && !this.codexFishList.length) {
      this.loadCodexData();
    } else if (subtab === 'combos' && !this.combosList.length) {
      this.loadCombosData();
    }
    document.querySelectorAll('.tab-btn[data-subtab], .ff-subnav-btn[data-subtab]').forEach(b => {
      if (b.dataset.subtab === subtab) b.classList.add('active');
      else b.classList.remove('active');
    });

    document.querySelectorAll('.ff-subtab-pane').forEach(pane => {
      if (pane.id === `subtab-${subtab}`) pane.classList.add('active');
      else pane.classList.remove('active');
    });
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

  async loadCodexData() {
    try {
      const res = await fetch('/api/v1/fishfight/combat-catalog');
      if (!res.ok) throw new Error('Catalog failed to load');
      const data = await res.json();
      this.codexFishList = data.items || [];
      this.setupCodexFilters();
      this.renderCodex();
    } catch (err) {
      const grid = document.getElementById('codex-fish-grid');
      if (grid) {
        grid.innerHTML = `<p style="color:var(--accent-crimson);padding:30px;text-align:center;">Failed to load fish codex: ${err.message}</p>`;
      }
    }
  }

  setupCodexFilters() {
    const searchInput = document.getElementById('codex-search-input');
    if (searchInput) {
      let debounceTimer = null;
      searchInput.addEventListener('input', (e) => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          this.codexFilter.search = e.target.value.trim().toLowerCase();
          this.renderCodex();
        }, 150);
      });
    }

    const rarityBtns = document.querySelectorAll('#codex-rarity-filters .filter-pill, #codex-rarity-filters .ff-pill-btn');
    rarityBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        rarityBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.codexFilter.rarity = btn.dataset.rarity || 'all';
        this.renderCodex();
      });
    });

    const roleBtns = document.querySelectorAll('#codex-role-filters .filter-pill, #codex-role-filters .ff-pill-btn');
    roleBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        roleBtns.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        this.codexFilter.role = btn.dataset.role || 'all';
        this.renderCodex();
      });
    });
  }

  renderCodex() {
    const grid = document.getElementById('codex-fish-grid');
    if (!grid) return;

    const { search, rarity, role } = this.codexFilter;

    const filtered = this.codexFishList.filter(fish => {
      if (rarity !== 'all' && fish.rarity.toLowerCase() !== rarity.toLowerCase()) {
        return false;
      }
      if (role !== 'all' && fish.role.toLowerCase() !== role.toLowerCase()) {
        return false;
      }
      if (search) {
        const nameMatch = fish.name.toLowerCase().includes(search);
        const roleMatch = fish.role.toLowerCase().includes(search);
        const abilityNameMatch = (fish.specialAbility?.name || '').toLowerCase().includes(search);
        const abilityDescMatch = (fish.specialAbility?.proposedEffect || '').toLowerCase().includes(search);
        if (!nameMatch && !roleMatch && !abilityNameMatch && !abilityDescMatch) {
          return false;
        }
      }
      return true;
    });

    if (filtered.length === 0) {
      grid.innerHTML = `
        <div style="grid-column: 1 / -1; text-align: center; padding: 48px 20px; background: #16161D; border: 1px solid #282832; border-radius: 8px;">
          <div style="font-size: 2rem; margin-bottom: 8px;">🔍</div>
          <h4 style="font-size: 1.1rem; color: #F4F4F6; margin-bottom: 4px;">No Fish Found</h4>
          <p style="color: var(--text-muted); font-size: 0.85rem;">Try adjusting your search query, rarity, or role filter.</p>
        </div>
      `;
      return;
    }

    grid.innerHTML = filtered.map(fish => {
      const imgPath = fish.existingImagePath || `/assets/items/${fish.itemId}.svg`;
      const rarityUpper = (fish.rarity || 'common').toUpperCase();
      const roleUpper = (fish.role || 'striker').toUpperCase();
      const hp = fish.baseStats?.hp || 100;
      const atk = fish.baseStats?.attack || 30;
      const def = fish.baseStats?.defence || 15;
      const spd = fish.baseStats?.speed || 25;
      const bp = fish.basePower || Math.floor((hp * 0.25) + (atk * 1.5) + (def * 1.0) + (spd * 1.2));

      const abilityName = fish.specialAbility?.name || 'Inherent Strike';
      const abilityDesc = fish.specialAbility?.proposedEffect || fish.specialAbility?.description || 'Standard underwater combat strike.';

      return `
        <div class="ff-codex-fish-card">
          <div>
            <div class="ff-codex-card-top">
              <div class="ff-codex-art-wrap">
                <img src="${imgPath}" loading="lazy" decoding="async" alt="${this.escapeHtml(fish.name)}" onerror="this.onerror=null;this.src='/assets/items/fallback_item.svg'" />
              </div>
              <div class="ff-codex-info">
                <div class="ff-codex-badges-row">
                  <span class="ff-rarity-badge ${fish.rarity}">${rarityUpper}</span>
                  <span class="ff-role-badge">${roleUpper}</span>
                </div>
                <h4 class="ff-codex-name" title="${this.escapeHtml(fish.name)}">${this.escapeHtml(fish.name)}</h4>
                <span class="ff-codex-bp-tag">⚡ BP ${bp}</span>
              </div>
            </div>

            <div class="ff-codex-stats-grid">
              <div class="ff-stat-tile"><span class="lbl">HP</span><span class="val">${hp}</span></div>
              <div class="ff-stat-tile"><span class="lbl">ATK</span><span class="val">${atk}</span></div>
              <div class="ff-stat-tile"><span class="lbl">DEF</span><span class="val">${def}</span></div>
              <div class="ff-stat-tile"><span class="lbl">SPD</span><span class="val">${spd}</span></div>
            </div>
          </div>

          <div class="ff-codex-ability-box">
            <div class="ff-codex-ability-name">✨ ${this.escapeHtml(abilityName)}</div>
            <div class="ff-codex-ability-desc">${this.escapeHtml(abilityDesc)}</div>
          </div>
        </div>
      `;
    }).join('');
  }

  async loadCombosData() {
    try {
      const res = await fetch('/api/v1/fishfight/combos');
      if (!res.ok) throw new Error('Combos failed to load');
      const data = await res.json();
      this.combosList = data.combos || [];
      this.renderCombos();
    } catch (err) {
      console.warn('Could not load combos:', err);
    }
  }

  renderCombos() {
    const grid = document.getElementById('combos-reference-grid');
    if (!grid) return;

    if (!this.combosList.length) {
      grid.innerHTML = `<p style="color:var(--text-muted);padding:20px;text-align:center;">No synergy combos found.</p>`;
      return;
    }

    grid.innerHTML = this.combosList.map(combo => {
      const reqFishPills = (combo.requiredFish || []).map(fId => {
        const found = this.codexFishList.find(f => f.itemId === fId);
        const name = found ? found.name : fId.replace('fish_', '').replace(/_/g, ' ');
        return `<span class="ff-req-pill">🐟 ${this.escapeHtml(name)}</span>`;
      }).join('');

      return `
        <div class="ff-combo-card">
          <div>
            <div class="ff-combo-head">
              <h3 class="ff-combo-title">⚡ ${this.escapeHtml(combo.name)}</h3>
              <span class="ff-strat-badge tactic">Round 2+</span>
            </div>
            <div class="ff-combo-req-pills">
              <span style="font-size:0.75rem;color:var(--text-muted);margin-right:2px;">Requires:</span>
              ${reqFishPills}
            </div>
          </div>
          <div class="ff-combo-effect-text">
            ${this.escapeHtml(combo.description || '')}
          </div>
        </div>
      `;
    }).join('');
  }

  bindGlobalEvents() {
    // Speed buttons
    document.querySelectorAll('.ff-speed-btn[data-speed]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        document.querySelectorAll('.ff-speed-btn[data-speed]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const spd = btn.dataset.speed;
        if (this.arena) {
          if (spd === 'skip') this.arena.skipToFinish();
          else this.arena.setSpeed(parseFloat(spd));
        }
      });
    });

    // Sound toggle
    const soundBtn = document.getElementById('sound-toggle-btn');
    if (soundBtn) {
      soundBtn.addEventListener('click', () => {
        if (this.arena?.sound) {
          this.arena.sound.muted = !this.arena.sound.muted;
          soundBtn.innerText = this.arena.sound.muted ? '🔇' : '🔊';
        }
      });
    }

    // Left-side Battle Log toggle & collapse buttons
    const logToggleBtn = document.getElementById('log-toggle-btn');
    const logPanel = document.getElementById('ff-battle-log-panel');
    const logCollapseBtn = document.getElementById('ff-log-collapse-btn');
    if (logToggleBtn && logPanel) {
      logToggleBtn.addEventListener('click', () => {
        const isHidden = logPanel.classList.toggle('hidden');
        logToggleBtn.classList.toggle('active', !isHidden);
      });
    }
    if (logCollapseBtn && logPanel) {
      logCollapseBtn.addEventListener('click', () => {
        const isCollapsed = logPanel.classList.toggle('collapsed');
        logCollapseBtn.innerText = isCollapsed ? '+' : '−';
      });
    }

    // Fullscreen toggle
    const fsBtn = document.getElementById('fullscreen-toggle-btn');
    if (fsBtn) {
      fsBtn.addEventListener('click', () => this.toggleFullscreen());
    }

    document.addEventListener('fullscreenchange', () => {
      const isFs = Boolean(document.fullscreenElement || document.webkitFullscreenElement);
      if (fsBtn) {
        fsBtn.innerText = isFs ? '🗗' : '⛶';
        fsBtn.title = isFs ? 'Exit Fullscreen' : 'Toggle Fullscreen';
      }
      setTimeout(() => {
        if (this.arena?.onWindowResize) this.arena.onWindowResize();
      }, 120);
    });

    // Arena Exit / Leave button
    const exitBtn = document.getElementById('arena-leave-btn');
    if (exitBtn) {
      exitBtn.addEventListener('click', () => {
        if (document.fullscreenElement && document.exitFullscreen) {
          document.exitFullscreen().catch(() => {});
        }
        if (screen.orientation && screen.orientation.unlock) {
          try { screen.orientation.unlock(); } catch (e) {}
        }
        this.switchView('view-home');
      });
    }

    // Auto-rotate toggle on mobile
    const rotateBtn = document.getElementById('orientation-toggle-btn');
    if (rotateBtn) {
      rotateBtn.addEventListener('click', () => {
        const arenaEl = document.getElementById('view-arena');
        if (arenaEl) {
          arenaEl.classList.toggle('force-portrait');
          setTimeout(() => {
            if (this.arena?.onWindowResize) this.arena.onWindowResize();
          }, 150);
        }
      });
    }

    // Formation change
    const formSelect = document.getElementById('formation-select');
    if (formSelect) {
      formSelect.addEventListener('change', (e) => {
        this.currentFormation = e.target.value;
        this.renderSlots();
      });
    }

    // Tactic change
    const tacticSelect = document.getElementById('tactic-select');
    if (tacticSelect) {
      tacticSelect.addEventListener('change', (e) => {
        this.currentTactic = e.target.value;
      });
    }

    // Lock Team button
    const lockBtn = document.getElementById('lock-team-btn');
    if (lockBtn) {
      lockBtn.addEventListener('click', () => this.lockTeam());
    }

    // Modal close
    const modalBtn = document.getElementById('result-close-btn');
    if (modalBtn) {
      modalBtn.addEventListener('click', () => {
        document.getElementById('result-modal').classList.remove('active');
        window.location.href = '/';
      });
    }

    // Rematch / Battle Again button
    const rematchBtn = document.getElementById('result-rematch-btn');
    if (rematchBtn) {
      rematchBtn.addEventListener('click', () => {
        document.getElementById('result-modal').classList.remove('active');
        this.selectedSlots = [null, null, null, null, null];
        this.currentMatchId = null;
        const lockBtn = document.getElementById('lock-team-btn');
        if (lockBtn) {
          lockBtn.disabled = false;
          lockBtn.innerText = 'LOCK TEAM & ENTER BATTLE';
        }
        this.switchView('view-home');
      });
    }

    // AI Guardian Difficulty & Quick Battle Controls
    const tierCards = document.querySelectorAll('.ff-ai-tier-card');
    const levelSlider = document.getElementById('ai-level-slider');
    const levelDisplay = document.getElementById('ai-level-display');
    const quickBtns = document.querySelectorAll('.ff-quick-lvl-btn');

    const syncLevel = (lvl) => {
      this.selectedAiLevel = lvl;
      if (levelSlider) levelSlider.value = lvl;
      if (levelDisplay) levelDisplay.innerText = `Lv. ${lvl}`;

      tierCards.forEach(c => {
        const cLvl = parseInt(c.dataset.level, 10);
        if ((lvl <= 10 && cLvl === 5) ||
            (lvl > 10 && lvl <= 25 && cLvl === 20) ||
            (lvl > 25 && lvl <= 40 && cLvl === 35) ||
            (lvl > 40 && cLvl === 50)) {
          c.classList.add('active');
        } else {
          c.classList.remove('active');
        }
      });

      quickBtns.forEach(btn => {
        if (parseInt(btn.dataset.level, 10) === lvl) {
          btn.classList.add('active');
        } else {
          btn.classList.remove('active');
        }
      });

      this.updateGuardianPreview(lvl);
    };

    tierCards.forEach(card => {
      card.addEventListener('click', () => {
        const lvl = parseInt(card.dataset.level, 10) || 5;
        syncLevel(lvl);
      });
    });

    if (levelSlider) {
      levelSlider.addEventListener('input', (e) => {
        const lvl = parseInt(e.target.value, 10);
        syncLevel(lvl);
      });
    }

    quickBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const lvl = parseInt(btn.dataset.level, 10) || 5;
        syncLevel(lvl);
      });
    });

    // Stream chat copy buttons
    document.querySelectorAll('.ff-copy-cmd-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const textToCopy = btn.dataset.copy;
        if (!textToCopy) return;
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(textToCopy);
          } else {
            const ta = document.createElement('textarea');
            ta.value = textToCopy;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
          }
          const origText = btn.innerText;
          btn.innerText = '✓ COPIED!';
          btn.classList.add('copied');
          setTimeout(() => {
            btn.innerText = origText;
            btn.classList.remove('copied');
          }, 1800);
        } catch (err) {
          console.warn('Copy failed:', err);
        }
      });
    });

    // Initial guardian preview update
    this.updateGuardianPreview(this.selectedAiLevel || 5);

    const startAiBtn = document.getElementById('start-ai-battle-btn');
    if (startAiBtn) {
      startAiBtn.addEventListener('click', () => this.startAiBattle());
    }
  }

  updateGuardianPreview(lvl) {
    const level = Math.min(50, Math.max(1, lvl || 5));
    const imgEl = document.getElementById('guardian-preview-img');
    const lvlEl = document.getElementById('guardian-preview-level');
    const badgeEl = document.getElementById('guardian-preview-badge');
    const archEl = document.getElementById('guardian-preview-archetype');
    const nameEl = document.getElementById('guardian-preview-name');
    const auraEl = document.getElementById('guardian-preview-aura');
    const tacticEl = document.getElementById('guardian-preview-tactic');
    const traitEl = document.getElementById('guardian-preview-trait');

    const castleLvl = String(level).padStart(2, '0');
    if (this._imgDebounce) clearTimeout(this._imgDebounce);
    this._imgDebounce = setTimeout(() => {
      if (imgEl) imgEl.src = `/assets/castles/water_castle_level_${castleLvl}.png`;
    }, 150);
    if (lvlEl) lvlEl.innerText = `LV. ${level}`;

    const auraPct = (level * 0.2).toFixed(1);
    if (auraEl) auraEl.innerText = `+${auraPct}% ATK/HP`;

    let tierClass = 'tier-novice';
    let tierText = 'TIER 1 • NOVICE';
    let name = 'Coastal Guardian';
    let arch = 'Balanced Formation';
    let tactic = 'Balanced Strike';
    let trait = 'Standard Vanguard';

    if (level <= 10) {
      tierClass = 'tier-novice';
      tierText = 'TIER 1 • NOVICE';
      name = 'Coastal Guardian';
      arch = 'Balanced Formation';
      tactic = 'Balanced Strike';
      trait = 'Standard Vanguard';
    } else if (level <= 25) {
      tierClass = 'tier-challenger';
      tierText = 'TIER 2 • CHALLENGER';
      name = 'Reef Warlord';
      arch = 'Vanguard Formation';
      tactic = 'Aggressive Assault';
      trait = 'Shielded Frontline';
    } else if (level <= 40) {
      tierClass = 'tier-master';
      tierText = 'TIER 3 • MASTER';
      name = 'Abyssal Sentinel';
      arch = 'Dual Synergies';
      tactic = 'Flank & Ambush';
      trait = '⚡ Electric Ambush';
    } else {
      tierClass = 'tier-mythic';
      tierText = 'TIER 4 • MYTHIC';
      name = 'Ocean Sovereign Leviathan';
      arch = 'Kraken Formation';
      tactic = 'Leviathan Overwhelm';
      trait = '🐉 Dragon Fury (+10%)';
    }

    if (badgeEl) {
      badgeEl.className = `tier-badge ${tierClass}`;
      badgeEl.innerText = tierText;
    }
    if (nameEl) nameEl.innerText = name;
    if (archEl) archEl.innerText = arch;
    if (tacticEl) tacticEl.innerText = tactic;
    if (traitEl) traitEl.innerText = trait;
  }

  async startAiBattle() {
    if (!this.currentUser) {
      this.showStatusBanner('error', 'Please sign in with Google and verify your YouTube channel to enter AI Fish Fight.');
      this.switchView('view-auth-required');
      return;
    }

    const startAiBtn = document.getElementById('start-ai-battle-btn');
    if (startAiBtn) {
      startAiBtn.disabled = true;
      startAiBtn.innerText = 'Creating AI Battle...';
    }
    this.showStatusBanner('info', '⚔️ Creating AI Battle and verifying your fish collection...');

    try {
      // Reuse warm-prefetched inventory & Three.js if available, otherwise fetch in parallel with AI match creation
      this.ensureThreeLoaded().catch(() => {});
      const invPromise = this.prefetchInventory() || Promise.resolve(null);

      const res = await fetch('/api/v1/fishfight/ai/challenge', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          aiLevel: this.selectedAiLevel || 5
        })
      });

      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        this.currentUser = null;
        this.renderUserBadge();
        this.showStatusBanner('error', 'Session expired. Please sign in with Google again.');
        this.switchView('view-auth-required');
        return;
      }

      if (!res.ok) {
        console.error('[FishFight] AI challenge creation failed:', res.status, data);
        if (data.error === 'INSUFFICIENT_FISH') {
          const colUrl = `/u/${encodeURIComponent(this.currentUser.publicPlayerId)}/fish`;
          this.showStatusBanner(
            'warning',
            `<strong>5 Fish Required:</strong> ${this.escapeHtml(data.message || 'You need at least 5 usable fish in your collection to battle.')} <a href="${colUrl}" style="color:#38BDF8;text-decoration:underline;font-weight:700;margin-left:6px;">🐟 View Your Collection</a>`
          );
        } else {
          this.showStatusBanner('error', `<strong>AI Battle Error:</strong> ${this.escapeHtml(data.message || 'Could not start AI battle.')}`);
        }
        return;
      }

      this.clearStatusBanner();
      this.currentMatchId = data.matchId;
      this.selectedSlots = [null, null, null, null, null];
      const prefetchedInvData = await invPromise;
      await this.loadMatch(data.matchId, data.match || null, prefetchedInvData);
    } catch (err) {
      console.error('[FishFight] Error starting AI practice:', err);
      this.showStatusBanner('error', `<strong>Error starting AI battle:</strong> ${this.escapeHtml(err.message)}`);
    } finally {
      if (startAiBtn) {
        startAiBtn.disabled = false;
        startAiBtn.innerText = '⚔️ ENTER FREE AI PRACTICE BATTLE';
      }
    }
  }

  async restoreAuthSession() {
    const authPill = document.getElementById('auth-pill');
    if (authPill) authPill.innerHTML = '<span>Loading your GOTI account...</span>';

    try {
      const earlyPromise = window.__EARLY_FF_AUTH_PROMISE;
      window.__EARLY_FF_AUTH_PROMISE = null;
      let res = (earlyPromise ? await earlyPromise : null) || await fetch('/api/v1/auth/me', {
        credentials: 'same-origin',
        cache: 'no-store'
      });
      if (!res || res.status >= 500) {
        await new Promise((r) => setTimeout(r, 400));
        res = await fetch('/api/v1/auth/me', {
          credentials: 'same-origin',
          cache: 'no-store'
        });
      }
      if (res && res.ok) {
        const data = await res.json();
        if (data && data.authenticated && data.publicPlayerId) {
          this.currentUser = data;
          this.renderUserBadge();
          return;
        }
      }
      this.currentUser = null;
      this.renderUserBadge();
    } catch (err) {
      console.error('[FishFight] Failed to restore session:', err);
      this.currentUser = null;
      this.renderUserBadge();
    }
  }

  renderUserBadge() {
    const authPill = document.getElementById('auth-pill');
    if (!authPill) return;

    if (this.currentUser) {
      authPill.innerHTML = `
        <div style="display:flex;align-items:center;gap:8px;">
          <img src="${this.currentUser.avatarUrl || '/assets/castles/fallback_castle.svg'}" onerror="this.onerror=null;this.src='/assets/castles/fallback_castle.svg'" style="width:24px;height:24px;border-radius:50%;object-fit:cover;" />
          <span style="font-weight:700;">${this.escapeHtml(this.currentUser.displayName)}</span>
          <span style="background:#10B981;color:#09090C;font-size:10px;font-weight:900;width:14px;height:14px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;" title="Verified YouTube Account">✓</span>
          <button id="ff-logout-btn" style="background:none;border:none;color:#A2A2AD;font-size:0.75rem;cursor:pointer;margin-left:4px;padding:2px 6px;" title="Logout">🚪</button>
        </div>
      `;
      document.getElementById('ff-logout-btn')?.addEventListener('click', async () => {
        try {
          await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'same-origin' });
        } catch (err) {
          console.error('[FishFight] Logout error:', err);
        }
        this.currentUser = null;
        if (this.prepTimerInterval) clearInterval(this.prepTimerInterval);
        if (this.opponentPoller) clearInterval(this.opponentPoller);
        this.renderUserBadge();
        this.switchView('view-auth-required');
      });
    } else {
      authPill.innerHTML = `<button type="button" class="ff-btn ff-btn-secondary" style="padding:4px 12px;font-size:0.8rem;" id="login-nav-btn">Login with Google</button>`;
      const navBtn = document.getElementById('login-nav-btn');
      navBtn?.addEventListener('click', () => this.startGoogleOAuth(window.location.pathname + window.location.search, navBtn));
    }
  }

  async startGoogleOAuth(returnUrl = null, triggerBtn = null) {
    if (this._oauthInFlight) return;
    this._oauthInFlight = true;

    const btn = triggerBtn || document.getElementById('btn-ff-login-required') || document.getElementById('login-nav-btn');
    const origHtml = btn ? btn.innerHTML : null;
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span>Signing in with Google...</span>';
    }
    this.showStatusBanner('info', '🔐 Signing in with Google... Redirecting to Google authentication.');

    try {
      const target = (typeof returnUrl === 'string' && returnUrl.trim())
        ? returnUrl.trim()
        : (window.location.pathname + window.location.search);

      const res = await fetch(`/api/v1/auth/google/url?return_url=${encodeURIComponent(target)}`, {
        credentials: 'same-origin'
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) {
        const msg = data.message || `Server returned ${res.status} while generating Google Sign-In URL.`;
        console.error('[FishFight Auth] OAuth URL failed:', res.status, data);
        const errBox = document.getElementById('ff-auth-error-box');
        if (errBox) {
          errBox.textContent = msg;
          errBox.style.display = 'block';
        }
        this.showStatusBanner('error', `<strong>Google Sign-In Error:</strong> ${this.escapeHtml(msg)}`);
        return;
      }
      window.location.href = data.url;
    } catch (e) {
      console.error('[FishFight Auth] Could not start Google login:', e);
      const errBox = document.getElementById('ff-auth-error-box');
      if (errBox) {
        errBox.textContent = 'Could not start Google login: ' + e.message;
        errBox.style.display = 'block';
      }
      this.showStatusBanner('error', `<strong>Could not start Google login:</strong> ${this.escapeHtml(e.message)}`);
    } finally {
      this._oauthInFlight = false;
      if (btn && origHtml) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
  }

  routeFromUrl() {
    const url = new URL(window.location.href);
    const path = url.pathname;
    const tokenFromQuery = url.searchParams.get('c');
    const matchFromQuery = url.searchParams.get('m');

    // 1. Check for Challenge preview (public challenge preview is allowed for unauthenticated visitors)
    if (path.includes('/c/') || tokenFromQuery) {
      const token = tokenFromQuery || path.split('/c/')[1].replace('/', '');
      this.currentChallengeToken = token;
      this.showChallengePreview(token);
      return;
    }

    // 2. Without login you cannot open fish fight — only challenge preview is permitted
    if (!this.currentUser) {
      this.switchView('view-auth-required');
      return;
    }

    // 3. Authenticated: Check for Match Preparation or Replay
    if (path.includes('/match/') || matchFromQuery) {
      const matchId = matchFromQuery || path.split('/match/')[1].replace('/', '');
      this.currentMatchId = matchId;
      this.loadMatch(matchId);
      return;
    }

    // 4. Authenticated default: show tournament lobby
    this.switchView('view-home');
  }

  toggleFullscreen() {
    const arenaEl = document.getElementById('view-arena') || document.documentElement;
    if (!document.fullscreenElement && !document.webkitFullscreenElement) {
      if (arenaEl.requestFullscreen) {
        arenaEl.requestFullscreen().catch(() => {});
      } else if (arenaEl.webkitRequestFullscreen) {
        arenaEl.webkitRequestFullscreen();
      }
      if (screen.orientation && screen.orientation.lock) {
        screen.orientation.lock('landscape').catch(() => {});
      }
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      } else if (document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
      if (screen.orientation && screen.orientation.unlock) {
        try { screen.orientation.unlock(); } catch (e) {}
      }
    }
  }

  switchView(viewId) {
    if (!this.currentUser && viewId !== 'view-preview' && viewId !== 'view-auth-required') {
      viewId = 'view-auth-required';
    }
    if (viewId !== 'view-arena') {
      if (this.arena?.pauseRendering) {
        this.arena.pauseRendering();
      }
      if (screen.orientation && screen.orientation.unlock) {
        try { screen.orientation.unlock(); } catch (e) {}
      }
    } else if (this.arena?.resumeRendering) {
      this.arena.resumeRendering();
    }
    document.querySelectorAll('.ff-view').forEach(v => v.classList.remove('active'));
    const target = document.getElementById(viewId);
    if (target) target.classList.add('active');
  }

  // View A: Challenge Preview
  async showChallengePreview(token) {
    this.switchView('view-preview');
    try {
      const res = await fetch(`/api/v1/fishfight/challenges/${token}`);
      if (!res.ok) {
        document.getElementById('preview-content').innerHTML = `
          <h2>Challenge Expired or Unavailable</h2>
          <p>This 60-second challenge link has expired or has already been completed.</p>
          <a href="/" class="ff-btn ff-btn-secondary" style="display:inline-block;margin-top:16px;">Return to Collection</a>
        `;
        return;
      }

      const data = await res.json();
      this.renderPreviewCard(data, token);
    } catch (e) {
      alert('Failed to load challenge: ' + e.message);
    }
  }

  renderPreviewCard(data, token) {
    const container = document.getElementById('preview-content');
    const aura = data.challenger?.castleAuraPercent || 0;
    const isChallenger = this.currentUser && this.currentUser.publicPlayerId === data.challenger.publicPlayerId;

    const stake = data.stakePerPlayer || 0;
    const pool = data.totalPool || (stake * 2);
    const payout = data.proposedWinnerPayout || (pool > 0 ? Math.floor(pool * 0.95) : 0);
    const profit = payout - stake;

    container.innerHTML = `
      <div class="ff-countdown-banner">
        ⏱️ Challenge Expires in <span id="preview-countdown">${data.remainingSeconds || 60}s</span>
      </div>
      <img class="ff-profile-avatar-large" src="${data.challenger.avatarUrl || '/assets/castles/fallback_castle.svg'}" onerror="this.onerror=null;this.src='/assets/castles/fallback_castle.svg'" />
      <h2>${this.escapeHtml(data.challenger.displayName)}</h2>
      <div class="ff-castle-aura-tag">🏰 Water Castle Level ${data.challenger.castleLevel} (+${aura}% Aura)</div>

      <div class="ff-stake-box" style="display:grid;grid-template-columns:repeat(auto-fit, minmax(130px, 1fr));gap:10px;margin:20px 0;">
        <div class="ff-stake-item" style="background:#0E0E12;padding:12px;border-radius:6px;border:1px solid #202028;text-align:center;">
          <span style="font-size:0.75rem;color:var(--text-muted);display:block;text-transform:uppercase;font-weight:700;">Wager Stake</span>
          <strong style="color:#F4F4F6;font-size:1.05rem;">${stake > 0 ? stake.toLocaleString() + ' GOTI' : 'Free Match'}</strong>
        </div>
        <div class="ff-stake-item" style="background:#0E0E12;padding:12px;border-radius:6px;border:1px solid #202028;text-align:center;">
          <span style="font-size:0.75rem;color:var(--text-muted);display:block;text-transform:uppercase;font-weight:700;">Total Prize Pool</span>
          <strong style="color:var(--accent-gold);font-size:1.05rem;">${pool.toLocaleString()} GOTI</strong>
        </div>
        <div class="ff-stake-item" style="background:#0E0E12;padding:12px;border-radius:6px;border:1px solid #202028;text-align:center;">
          <span style="font-size:0.75rem;color:var(--text-muted);display:block;text-transform:uppercase;font-weight:700;">Winner Payout</span>
          <strong style="color:#10B981;font-size:1.05rem;">${payout > 0 ? payout.toLocaleString() + ' (95%)' : 'Glory & Stats'}</strong>
        </div>
        <div class="ff-stake-item" style="background:#0E0E12;padding:12px;border-radius:6px;border:1px solid #202028;text-align:center;">
          <span style="font-size:0.75rem;color:var(--text-muted);display:block;text-transform:uppercase;font-weight:700;">Net Profit</span>
          <strong style="color:#38BDF8;font-size:1.05rem;">+${Math.max(0, profit).toLocaleString()} GOTI</strong>
        </div>
      </div>

      ${isChallenger
        ? `<button class="ff-btn" disabled>Waiting for an Opponent to Accept...</button>`
        : `<button class="ff-btn" id="accept-challenge-btn">ACCEPT FISH FIGHT CHALLENGE</button>`
      }
    `;

    document.getElementById('accept-challenge-btn')?.addEventListener('click', () => this.acceptChallenge(token));

    // Start 60s countdown
    let remaining = data.remainingSeconds || 60;
    const timer = setInterval(() => {
      remaining--;
      const el = document.getElementById('preview-countdown');
      if (el) el.innerText = `${remaining}s`;
      if (remaining <= 0) {
        clearInterval(timer);
        this.showChallengePreview(token);
      }
    }, 1000);
  }

  async acceptChallenge(token) {
    const acceptBtn = document.getElementById('accept-challenge-btn');
    if (!this.currentUser) {
      // Must authenticate with Google first, preserving exact challenge URL
      this.startGoogleOAuth(window.location.pathname + window.location.search, acceptBtn);
      return;
    }

    if (acceptBtn) {
      acceptBtn.disabled = true;
      acceptBtn.innerText = 'Accepting Challenge...';
    }

    try {
      const res = await fetch(`/api/v1/fishfight/challenges/${token}/accept`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });

      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        this.currentUser = null;
        this.renderUserBadge();
        this.showStatusBanner('error', 'Session expired. Please sign in with Google to accept this challenge.');
        this.startGoogleOAuth(window.location.pathname + window.location.search, acceptBtn);
        return;
      }

      if (!res.ok) {
        console.error('[FishFight] Challenge accept error:', res.status, data);
        if (data.error === 'INSUFFICIENT_FISH') {
          const colUrl = `/u/${encodeURIComponent(this.currentUser.publicPlayerId)}/fish`;
          this.showStatusBanner(
            'warning',
            `<strong>5 Fish Required:</strong> ${this.escapeHtml(data.message)} <a href="${colUrl}" style="color:#38BDF8;text-decoration:underline;font-weight:700;margin-left:6px;">🐟 View Collection</a>`
          );
        } else {
          this.showStatusBanner('error', `<strong>Could not accept challenge:</strong> ${this.escapeHtml(data.message || 'Unknown error')}`);
        }
        return;
      }

      this.clearStatusBanner();
      this.currentMatchId = data.matchId;
      this.selectedSlots = [null, null, null, null, null];
      await this.loadMatch(data.matchId);
    } catch (e) {
      console.error('[FishFight] Accept error:', e);
      this.showStatusBanner('error', `<strong>Accept error:</strong> ${this.escapeHtml(e.message)}`);
    } finally {
      if (acceptBtn) {
        acceptBtn.disabled = false;
        acceptBtn.innerText = 'ACCEPT FISH FIGHT CHALLENGE';
      }
    }
  }

  // View B: Lineup Preparation & Slot Selection
  async loadMatch(matchId, prefetchedMatch = null, prefetchedInvRes = null) {
    this.showStatusBanner('info', '🐟 Preparing your team & loading fish inventory...');
    // Background prefetch Three.js while user reviews opponent and team slots
    this.ensureThreeLoaded().catch(() => {});

    try {
      const knownPubId = this.currentUser?.publicPlayerId || null;
      let match = prefetchedMatch;
      let invRes = prefetchedInvRes;

      if (!match) {
        const [res, fetchedInvRes] = await Promise.all([
          fetch(`/api/v1/fishfight/matches/${matchId}`, { credentials: 'same-origin' }),
          !invRes && knownPubId
            ? fetch(`/api/v1/fishfight/players/${encodeURIComponent(knownPubId)}/inventory`, { credentials: 'same-origin' })
            : Promise.resolve(invRes)
        ]);
        invRes = fetchedInvRes;
        match = await res.json().catch(() => ({}));
        if (!res.ok) {
          console.error('[FishFight] Failed to fetch match:', res.status, match);
          this.showStatusBanner('error', `<strong>Match Load Error:</strong> ${this.escapeHtml(match.message || 'Could not load match')}`);
          return;
        }
      }

      if (match.status === 'completed') {
        this.clearStatusBanner();
        this.startArenaReplay(matchId);
        return;
      }

      if (match.status === 'aborted' || match.status === 'forfeit') {
        this.showStatusBanner('warning', `This match has ended (${this.escapeHtml(match.status)}). <a href="/fishfight" style="color:#38BDF8;text-decoration:underline;margin-left:6px;">Return to Lobby</a>`);
        this.switchView('view-home');
        return;
      }

      this.switchView('view-prep');
      this.startPrepTimer(match.prepRemainingSeconds || 120);

      const isP1 = !this.currentUser || this.currentUser.publicPlayerId === match.player1PublicId;
      const oppNameText = isP1 ? match.player2DisplayName : match.player1DisplayName;
      const oppCastleLvl = isP1 ? match.p2CastleLevel : match.p1CastleLevel;
      const oppCastleAura = isP1 ? match.p2CastleAura : match.p1CastleAura;
      const oppCastleImg = isP1 ? match.p2CastleImage : match.p1CastleImage;
      const oppIsLocked = isP1 ? match.p2Locked : match.p1Locked;

      // Opponent Banner in preparation view
      const oppBanner = document.getElementById('prep-opponent-banner');
      const oppName = document.getElementById('prep-opp-name');
      const oppDetails = document.getElementById('prep-opp-details');
      const oppImg = document.getElementById('prep-opp-img');
      const oppStatus = document.getElementById('prep-opp-status');

      const stakeVal = document.getElementById('prep-stake-val');
      const poolVal = document.getElementById('prep-pool-val');
      const payoutVal = document.getElementById('prep-payout-val');
      const profitVal = document.getElementById('prep-profit-val');

      if (oppBanner) {
        oppBanner.style.display = 'grid';
        if (oppName) oppName.innerText = oppNameText || 'Opponent';
        if (oppDetails) oppDetails.innerText = `Castle Level ${oppCastleLvl || 0} • +${oppCastleAura || 0}% Castle Aura`;
        if (oppImg) oppImg.src = oppCastleImg || '/assets/castles/fallback_castle.svg';
        if (oppStatus) {
          oppStatus.innerText = oppIsLocked ? '✓ Lineup Locked & Ready' : 'Lineup Preparing...';
          oppStatus.style.background = oppIsLocked ? 'rgba(34,197,94,0.15)' : 'rgba(234,179,8,0.15)';
          oppStatus.style.color = oppIsLocked ? '#4ade80' : '#facc15';
        }

        const stake = match.stakePerPlayer || 0;
        const pool = match.totalPool || (stake * 2);
        const payout = match.winnerPayout || (pool > 0 ? Math.floor(pool * 0.95) : 0);
        const profit = match.netProfit !== undefined ? match.netProfit : (payout - stake);

        if (stakeVal) stakeVal.innerText = stake > 0 ? `${stake.toLocaleString()} GOTI` : 'Free Match';
        if (poolVal) poolVal.innerText = pool > 0 ? `${pool.toLocaleString()} GOTI` : '0 GOTI';
        if (payoutVal) payoutVal.innerText = payout > 0 ? `${payout.toLocaleString()} GOTI (95%)` : 'Glory & Stats';
        if (profitVal) {
          profitVal.innerText = profit > 0 ? `+${profit.toLocaleString()} GOTI` : '+0 GOTI';
          profitVal.style.color = profit > 0 ? '#38BDF8' : '#A2A2AD';
        }
      }

      // Load inventory (reuse warm-prefetched JSON or Response if available)
      const pubId = knownPubId || match.player1PublicId;
      const lockBtn = document.getElementById('lock-team-btn');
      if (pubId) {
        let invData = (invRes && Array.isArray(invRes.inventory)) ? invRes : null;
        if (!invData) {
          const finalInvRes = (invRes && typeof invRes.json === 'function' && invRes.ok)
            ? invRes
            : await fetch(`/api/v1/fishfight/players/${encodeURIComponent(pubId)}/inventory`, {
                credentials: 'same-origin'
              });
          invData = await finalInvRes.json().catch(() => ({}));
          if (!finalInvRes.ok) {
            throw new Error(invData.message || 'Could not load fish inventory');
          }
        }
        this.availableInventory = invData.inventory || [];
        const totalUsable = this.availableInventory.reduce((sum, f) => sum + (f.availableQuantity || 0), 0);

        if (totalUsable < 5) {
          const colUrl = `/u/${encodeURIComponent(pubId)}/fish`;
          this.showStatusBanner(
            'warning',
            `<strong>5 Fish Required:</strong> You need at least 5 usable fish in your collection (you currently have ${totalUsable}). <a href="${colUrl}" style="color:#38BDF8;text-decoration:underline;font-weight:700;margin-left:6px;">🐟 Open Collection</a>`
          );
          if (lockBtn) lockBtn.disabled = true;
        } else {
          this.clearStatusBanner();
          if (lockBtn) {
            lockBtn.disabled = false;
            lockBtn.innerText = 'LOCK TEAM & ENTER BATTLE';
          }
          // Auto-assign first 5 available fish copies into slots if empty
          if (this.selectedSlots.every(s => s === null)) {
            let slotIdx = 0;
            for (const fish of this.availableInventory) {
              const qty = fish.availableQuantity || 0;
              for (let c = 0; c < qty && slotIdx < 5; c++) {
                this.selectedSlots[slotIdx++] = fish;
              }
              if (slotIdx >= 5) break;
            }
          }
        }
        this.renderInventory();
      }

      this.renderSlots();
    } catch (e) {
      console.error('[FishFight] Failed to load match:', e);
      this.showStatusBanner('error', `<strong>Failed to load match:</strong> ${this.escapeHtml(e.message)}`);
    }
  }

  startPrepTimer(seconds) {
    if (this.prepTimerInterval) clearInterval(this.prepTimerInterval);
    let remaining = Math.max(0, Number(seconds) || 0);
    const total = Math.max(1, remaining);

    const fill = document.getElementById('prep-timer-fill');
    const text = document.getElementById('prep-timer-text');
    if (fill) fill.style.width = '100%';
    if (text) text.innerText = `${remaining}s`;

    this.prepTimerInterval = setInterval(() => {
      remaining--;
      if (fill) fill.style.width = `${Math.max(0, (remaining / total) * 100)}%`;
      if (text) text.innerText = `${Math.max(0, remaining)}s`;

      if (remaining <= 0) {
        clearInterval(this.prepTimerInterval);
        this.checkMatchStatus();
      }
    }, 1000);
  }

  async checkMatchStatus() {
    if (!this.currentMatchId) return;
    try {
      const res = await fetch(`/api/v1/fishfight/matches/${this.currentMatchId}`, {
        credentials: 'same-origin'
      });
      if (!res.ok) return;
      const match = await res.json();
      if (match.status === 'completed') {
        this.startArenaReplay(this.currentMatchId);
      } else if (match.status === 'forfeit' || match.status === 'aborted') {
        this.showStatusBanner('warning', `Preparation time expired — match status: ${this.escapeHtml(match.status)}.`);
        this.switchView('view-home');
      }
    } catch (err) {
      console.error('[FishFight] checkMatchStatus failed:', err);
    }
  }

  renderSlots() {
    const container = document.getElementById('slots-grid');
    if (!container) return;
    container.innerHTML = '';

    const isVanguard = this.currentFormation === 'vanguard_offensive';
    const isBulwark = this.currentFormation === 'bulwark_defensive';
    const frontSlots = isVanguard ? [1, 2, 3] : (isBulwark ? [1] : [1, 2]);

    for (let i = 0; i < 5; i++) {
      const slotNum = i + 1;
      const fish = this.selectedSlots[i];
      const row = frontSlots.includes(slotNum) ? 'front' : 'back';

      const card = document.createElement('div');
      card.className = `ff-slot-card ${fish ? 'filled' : ''}`;
      card.innerHTML = `
        <span class="ff-slot-number">#${slotNum}</span>
        <span class="ff-slot-row-badge">${row}</span>
        ${fish
          ? `<img src="${fish.existingImagePath || '/assets/items/' + fish.itemId + '.svg'}" onerror="this.onerror=null;this.src='/assets/items/fallback_item.svg'" />
             <div class="name">${fish.name}</div>
             <div class="stats">HP ${fish.baseStats?.hp || 100} • ATK ${fish.baseStats?.attack || 30}</div>`
          : `<div style="color:var(--text-muted);font-size:0.8rem;margin-top:20px;">Empty Slot<br><span style="font-size:0.7rem;">Click fish to assign</span></div>`
        }
      `;

      card.addEventListener('click', () => {
        if (this.selectedSlots[i]) {
          this.selectedSlots[i] = null;
          this.renderSlots();
          this.renderInventory();
        }
      });

      container.appendChild(card);
    }
  }

  renderInventory() {
    const container = document.getElementById('inventory-grid');
    if (!container) return;
    container.innerHTML = '';

    // Calculate currently used counts
    const usedCounts = {};
    for (const s of this.selectedSlots) {
      if (s) usedCounts[s.itemId] = (usedCounts[s.itemId] || 0) + 1;
    }

    this.availableInventory.forEach(fish => {
      const used = usedCounts[fish.itemId] || 0;
      const available = Math.max(0, (fish.availableQuantity ?? fish.ownedQuantity) - used);

      const chip = document.createElement('div');
      chip.className = 'ff-fish-chip';
      chip.style.opacity = available > 0 ? '1' : '0.4';
      chip.innerHTML = `
        <span class="chip-qty">${available}</span>
        <img src="${fish.existingImagePath || '/assets/items/' + fish.itemId + '.svg'}" loading="lazy" decoding="async" onerror="this.onerror=null;this.src='/assets/items/fallback_item.svg'" />
        <div class="chip-name">${fish.name}</div>
      `;

      if (available > 0) {
        chip.addEventListener('click', () => {
          // Find first empty slot
          const emptyIdx = this.selectedSlots.findIndex(s => s === null);
          if (emptyIdx !== -1) {
            this.selectedSlots[emptyIdx] = fish;
            this.renderSlots();
            this.renderInventory();
          } else {
            alert('All 5 battle slots are filled. Click a slot to remove it.');
          }
        });
      }

      container.appendChild(chip);
    });
  }

  async lockTeam() {
    if (!this.currentUser) {
      this.showStatusBanner('error', 'Session expired. Please sign in with Google to lock your team.');
      this.switchView('view-auth-required');
      return;
    }

    const emptySlot = this.selectedSlots.some(s => s === null);
    if (emptySlot) {
      this.showStatusBanner('warning', 'You must select exactly five fish for your battle team!');
      return;
    }

    const lockBtn = document.getElementById('lock-team-btn');
    if (lockBtn) {
      lockBtn.disabled = true;
      lockBtn.innerText = 'Starting battle...';
    }
    this.showStatusBanner('info', '⚔️ Locking your 5-fish lineup and starting battle simulation...');

    try {
      const res = await fetch(`/api/v1/fishfight/matches/${this.currentMatchId}/lock`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          formation: this.currentFormation,
          tactic: this.currentTactic,
          teamSlots: this.selectedSlots.map((fish, idx) => ({
            slotNumber: idx + 1,
            itemId: fish.itemId
          }))
        })
      });

      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        this.currentUser = null;
        this.renderUserBadge();
        this.showStatusBanner('error', 'Session expired. Please sign in with Google again.');
        this.switchView('view-auth-required');
        return;
      }

      if (!res.ok) {
        console.error('[FishFight] Team lock failed:', res.status, data);
        this.showStatusBanner('error', `<strong>Team Lock Error:</strong> ${this.escapeHtml(data.message || 'Team lock failed')}`);
        if (lockBtn) {
          lockBtn.disabled = false;
          lockBtn.innerText = 'LOCK TEAM & ENTER BATTLE';
        }
        return;
      }

      if (data.matchStatus === 'completed' || data.status === 'completed') {
        this.clearStatusBanner();
        const prefetched = (data.match && data.replay)
          ? { matchRes: data.match, replayRes: data.replay }
          : null;
        this.startArenaReplay(this.currentMatchId, prefetched);
      } else {
        this.showStatusBanner('info', 'Lineup locked! Waiting for opponent to lock their team...');
        if (lockBtn) lockBtn.innerText = 'Locked! Waiting for opponent...';
        this.pollOpponentLock();
      }
    } catch (e) {
      console.error('[FishFight] Lock error:', e);
      this.showStatusBanner('error', `<strong>Lock error:</strong> ${this.escapeHtml(e.message)}`);
      if (lockBtn) {
        lockBtn.disabled = false;
        lockBtn.innerText = 'LOCK TEAM & ENTER BATTLE';
      }
    }
  }

  pollOpponentLock() {
    if (this.opponentPoller) clearInterval(this.opponentPoller);
    this.opponentPoller = setInterval(async () => {
      try {
        const res = await fetch(`/api/v1/fishfight/matches/${this.currentMatchId}`, {
          credentials: 'same-origin'
        });
        if (!res.ok) return;
        const match = await res.json();
        if (match.status === 'completed') {
          clearInterval(this.opponentPoller);
          this.opponentPoller = null;
          this.clearStatusBanner();
          this.startArenaReplay(this.currentMatchId);
        } else if (match.status === 'forfeit' || match.status === 'aborted') {
          clearInterval(this.opponentPoller);
          this.opponentPoller = null;
          this.showStatusBanner('warning', `Match ended (${this.escapeHtml(match.status)}).`);
          this.switchView('view-home');
        }
      } catch (err) {
        console.error('[FishFight] Poll error:', err);
      }
    }, 2000);
  }

  // View C: 3D Battle Arena Playback
  async startArenaReplay(matchId, prefetched = null) {
    if (this.prepTimerInterval) clearInterval(this.prepTimerInterval);
    if (this.opponentPoller) clearInterval(this.opponentPoller);
    this.switchView('view-arena');
    this.showStatusBanner('info', '🎬 Loading battle replay...');

    // Attempt mobile orientation lock to landscape
    if (window.innerWidth <= 900 && screen.orientation && screen.orientation.lock) {
      screen.orientation.lock('landscape').catch(() => {});
    }

    setTimeout(() => {
      if (this.arena?.onWindowResize) this.arena.onWindowResize();
    }, 120);

    try {
      let matchRes = prefetched?.matchRes || null;
      let replayRes = prefetched?.replayRes || null;

      if (matchRes && replayRes) {
        await this.ensureThreeLoaded();
      } else {
        const [matchHttp, replayHttp] = await Promise.all([
          fetch(`/api/v1/fishfight/matches/${matchId}`, { credentials: 'same-origin' }),
          fetch(`/api/v1/fishfight/matches/${matchId}/replay`, { credentials: 'same-origin' }),
          this.ensureThreeLoaded()
        ]);

        matchRes = await matchHttp.json().catch(() => ({}));
        replayRes = await replayHttp.json().catch(() => ({}));
        if (!matchHttp.ok || !replayHttp.ok) {
          throw new Error(replayRes.message || matchRes.message || 'Battle replay unavailable');
        }
      }

      this.clearStatusBanner();
      this.currentMatchMeta = matchRes;
      this.currentReplay = replayRes;

      const t1NameEl = document.getElementById('t1-name');
      const t1AuraEl = document.getElementById('t1-aura');
      const t2NameEl = document.getElementById('t2-name');
      const t2AuraEl = document.getElementById('t2-aura');
      const roundBadgeEl = document.getElementById('round-badge');
      if (t1NameEl) t1NameEl.innerText = matchRes.player1DisplayName || 'Challenger';
      if (t1AuraEl) t1AuraEl.innerText = `+${matchRes.p1CastleAura || 0}% Castle Aura`;
      if (t2NameEl) t2NameEl.innerText = matchRes.player2DisplayName || 'Guardian AI';
      if (t2AuraEl) t2AuraEl.innerText = `+${matchRes.p2CastleAura || 0}% Castle Aura`;
      if (roundBadgeEl) roundBadgeEl.innerText = 'ROUND 1 / 5';

      // Reset speed buttons to 1x
      document.querySelectorAll('.ff-speed-btn[data-speed]').forEach(b => {
        if (b.dataset.speed === '1.0') b.classList.add('active');
        else b.classList.remove('active');
      });

      if (!this.arena) {
        this.arena = new FishFightArena3D(
          'ff-canvas-container',
          (event) => this.handleLiveEvent(event),
          () => this.handleMatchFinished(this.currentReplay)
        );
      } else {
        this.arena.onWindowResize();
      }
      requestAnimationFrame(() => this.arena?.onWindowResize());
      setTimeout(() => this.arena?.onWindowResize(), 200);
      this.arena.setSpeed(1.0);
      this.clearBattleLog();

      // Real slot lineups from server snapshot
      const p1Slots = replayRes.p1TeamSlots?.length ? replayRes.p1TeamSlots : [];
      const p2Slots = replayRes.p2TeamSlots?.length ? replayRes.p2TeamSlots : [];
      if (!p1Slots.length || !p2Slots.length) {
        throw new Error('Match team slots are missing from replay data');
      }

      this.arena.spawnTeams(p1Slots, p2Slots);
      this.arena.loadBattleReplay(replayRes.events || []);
    } catch (e) {
      console.error('[FishFight] Failed to load battle replay:', e);
      this.showStatusBanner('error', `<strong>Failed to load battle replay:</strong> ${this.escapeHtml(e.message)}`);
      this.switchView('view-home');
    }
  }

  clearBattleLog() {
    this._battleLogCount = 0;
    const list = document.getElementById('ff-battle-log-list');
    const countEl = document.getElementById('ff-log-count');
    if (list) list.innerHTML = '';
    if (countEl) countEl.innerText = '0';
  }

  formatFishLogName(battleId) {
    if (!battleId) return 'Fish';
    const entity = this.arena?.entities?.get(battleId);
    const label = this.escapeHtml(entity?.name || battleId);
    const isT1 = String(battleId).startsWith('team1_');
    return `<span class="${isT1 ? 'ff-log-t1' : 'ff-log-t2'}">${label}</span>`;
  }

  appendBattleLogEntry(cls, html, skipCount = false) {
    const list = document.getElementById('ff-battle-log-list');
    if (!list) return;
    const item = document.createElement('div');
    item.className = `ff-log-entry ${cls}`.trim();
    item.innerHTML = html;
    list.appendChild(item);

    // Cap DOM nodes for long battles to keep UI ultra fast
    while (list.children.length > 120) {
      list.removeChild(list.firstChild);
    }
    list.scrollTop = list.scrollHeight;

    if (!skipCount) {
      this._battleLogCount = (this._battleLogCount || 0) + 1;
      const countEl = document.getElementById('ff-log-count');
      if (countEl) countEl.innerText = String(this._battleLogCount);
    }
  }

  appendBattleLog(event) {
    if (!event) return;
    const p = event.payload || {};

    if (event.eventType === 'battle_start') {
      const p1 = this.escapeHtml(p.player1?.name || 'Team 1');
      const p2 = this.escapeHtml(p.player2?.name || 'Team 2');
      this.appendBattleLogEntry('system', `⚔️ <span class="ff-log-t1">${p1}</span> vs <span class="ff-log-t2">${p2}</span>`);
      return;
    }

    if (event.eventType === 'round_start') {
      this.appendBattleLogEntry('round', `ROUND ${event.roundNumber} / 5`);
      return;
    }

    if (event.eventType === 'normal_attack') {
      const isT1 = String(p.actorBattleId || '').startsWith('team1_');
      const dmg = p.damageDealt ?? p.damage ?? 0;
      const crit = p.isCrit ? ' 💥CRIT' : '';
      const shield = p.absorbedByShield > 0 ? ` (🛡️${p.absorbedByShield})` : '';
      const ko = p.knockout ? ' 💀 <strong>KO!</strong>' : '';
      const cls = p.knockout ? 'ko' : (isT1 ? 'attack-t1' : 'attack-t2');
      this.appendBattleLogEntry(
        cls,
        `${this.formatFishLogName(p.actorBattleId)} → ${this.formatFishLogName(p.targetBattleId)} <span class="ff-log-dmg">-${dmg}${crit}</span>${shield}${ko}`
      );
      return;
    }

    if (event.eventType === 'special_ability') {
      const abName = this.escapeHtml(p.name || p.abilityName || 'Special');
      const effects = Array.isArray(p.effects) ? p.effects : [];
      const summary = effects.map(eff => {
        if (eff.type === 'heal') return `${this.formatFishLogName(eff.target)} <span class="ff-log-heal">+${eff.amount || 0} HP</span>`;
        if (eff.type === 'shield') return `${this.formatFishLogName(eff.target)} 🛡️+${eff.amount || 0}`;
        const d = eff.damageDealt ?? eff.damage ?? 0;
        return `${this.formatFishLogName(eff.target)} <span class="ff-log-dmg">-${d}</span>${eff.knockout ? ' 💀KO!' : ''}`;
      }).join(', ');
      this.appendBattleLogEntry(
        'special',
        `✨ ${this.formatFishLogName(p.actorBattleId)} used <strong>${abName}</strong>${summary ? ': ' + summary : ''}`
      );
      return;
    }

    if (event.eventType === 'combo_activation' || event.eventType === 'combo_ability') {
      const cName = this.escapeHtml(p.name || p.comboName || 'Dual Synergy');
      const effects = Array.isArray(p.effects) ? p.effects : [];
      const summary = effects.map(eff => {
        if (eff.type === 'heal') return `${this.formatFishLogName(eff.target)} <span class="ff-log-heal">+${eff.amount || 0} HP</span>`;
        if (eff.type === 'shield') return `${this.formatFishLogName(eff.target)} 🛡️+${eff.amount || 0}`;
        const d = eff.damageDealt ?? eff.damage ?? 0;
        return `${this.formatFishLogName(eff.target)} <span class="ff-log-dmg">-${d}</span>${eff.knockout ? ' 💀KO!' : ''}`;
      }).join(', ');
      this.appendBattleLogEntry(
        'combo',
        `⚡ <strong>${cName}</strong> (${this.formatFishLogName(p.actorBattleId)} + ${this.formatFishLogName(p.partnerBattleId)})${summary ? ' → ' + summary : ''}`
      );
      return;
    }

    if (event.eventType === 'round_end') {
      this.appendBattleLogEntry(
        'system',
        `R${event.roundNumber} End — Alive: <span class="ff-log-t1">${p.team1LivingCount ?? '?'}</span> vs <span class="ff-log-t2">${p.team2LivingCount ?? '?'}</span>`,
        true
      );
      return;
    }

    if (event.eventType === 'battle_end') {
      const resLabel = p.result === 'p1_win'
        ? `🏆 <span class="ff-log-t1">${this.escapeHtml(this.currentMatchMeta?.player1DisplayName || 'Team 1')}</span> Wins!`
        : (p.result === 'p2_win'
          ? `🏆 <span class="ff-log-t2">${this.escapeHtml(this.currentMatchMeta?.player2DisplayName || 'Team 2')}</span> Wins!`
          : '⚖️ Stalemate Draw!');
      this.appendBattleLogEntry('victory', resLabel);
    }
  }

  handleLiveEvent(event) {
    const ticker = document.getElementById('event-ticker');
    const roundBadge = document.getElementById('round-badge');

    if (roundBadge && event.roundNumber > 0) {
      roundBadge.innerText = `ROUND ${event.roundNumber} / 5`;
    }

    this.appendBattleLog(event);

    const resolveFishLabel = (battleId) => {
      if (!battleId) return 'Fish';
      const entity = this.arena?.entities?.get(battleId);
      return entity?.name || battleId;
    };

    if (ticker) {
      if (event.eventType === 'battle_start') {
        ticker.innerText = '⚔️ Battle started! All 10 fish entering arena...';
      } else if (event.eventType === 'normal_attack') {
        const dmg = event.payload?.damageDealt ?? event.payload?.damage ?? 0;
        const crit = event.payload?.isCrit ? ' 💥 CRITICAL HIT!' : '';
        ticker.innerText = `${resolveFishLabel(event.payload?.actorBattleId)} strikes ${resolveFishLabel(event.payload?.targetBattleId)} for ${dmg} damage!${crit}`;
      } else if (event.eventType === 'special_ability') {
        const abName = event.payload?.name || event.payload?.abilityName || 'Special Ability';
        ticker.innerText = `✨ ${resolveFishLabel(event.payload?.actorBattleId)} activates ${abName}!`;
      } else if (event.eventType === 'combo_activation' || event.eventType === 'combo_ability') {
        const cName = event.payload?.name || event.payload?.comboName || 'Dual Synergy';
        ticker.innerText = `⚡ DUAL SYNERGY: ${cName} activated!`;
      } else if (event.eventType === 'round_start') {
        ticker.innerText = `Round ${event.roundNumber} has begun!`;
      } else if (event.eventType === 'round_end') {
        ticker.innerText = `Round ${event.roundNumber} complete!`;
      } else if (event.eventType === 'battle_end') {
        ticker.innerText = `Battle Concluded!`;
      }
    }
  }

  handleMatchFinished(replay) {
    this._prefetchedInventory = null;
    const modal = document.getElementById('result-modal');
    const title = document.getElementById('result-title');
    const desc = document.getElementById('result-desc');
    const emoji = document.getElementById('result-emoji');

    if (title && desc && replay) {
      const viewerIsP2 = Boolean(
        this.currentUser?.publicPlayerId &&
        this.currentMatchMeta?.player2PublicId &&
        this.currentUser.publicPlayerId === this.currentMatchMeta.player2PublicId
      );
      const isDraw = replay.result === 'draw';
      const didViewerWin = viewerIsP2 ? replay.result === 'p2_win' : replay.result === 'p1_win';

      if (isDraw) {
        if (emoji) emoji.innerText = '⚖️';
        title.innerText = 'STALEMATE DRAW!';
        desc.innerText = `Both teams fought fiercely! Tie resolved by remaining HP % across ${replay.totalRounds} round(s).`;
      } else if (didViewerWin) {
        if (emoji) emoji.innerText = '🏆';
        title.innerText = 'VICTORY!';
        desc.innerText = `Congratulations! You conquered the arena in ${replay.totalRounds} round(s)!`;
      } else {
        if (emoji) emoji.innerText = '💀';
        title.innerText = 'DEFEAT!';
        desc.innerText = `The opponent was victorious this time after ${replay.totalRounds} round(s). Adjust your formation and try again!`;
      }
    }

    if (modal) modal.classList.add('active');
  }
}

// Start app on DOMContentLoaded
window.addEventListener('DOMContentLoaded', () => {
  window.ffApp = new FishFightApp();
});
