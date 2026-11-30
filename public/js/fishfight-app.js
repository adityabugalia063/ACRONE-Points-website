import { FishFightArena3D } from './fishfight-arena3d.js';

class FishFightApp {
  constructor() {
    this.sessionToken = localStorage.getItem('ff_session_token') || null;
    this.currentUser = null;
    this.currentMatchId = null;
    this.currentChallengeToken = null;
    this.currentMatchPlayerPublicId = null;
    this.selectedAiLevel = 5;

    this.selectedSlots = [null, null, null, null, null]; // 5 slots
    this.currentFormation = 'balanced';
    this.currentTactic = 'balanced';
    this.availableInventory = [];
    this.codexFishList = [];
    this.combosList = [];
    this.codexFilter = { search: '', rarity: 'all', role: 'all' };

    this.arena = null;
    this.prepTimerInterval = null;

    this.init();
  }

  async init() {
    const url = new URL(window.location.href);
    const authError = url.searchParams.get('auth_error');
    if (authError) {
      const msg = url.searchParams.get('message') || authError;
      alert(`Google Login Notice: ${decodeURIComponent(msg)}`);
      url.searchParams.delete('auth_error');
      url.searchParams.delete('message');
      window.history.replaceState({}, document.title, url.pathname + (url.search || ''));
    }

    const sessionFromQuery = url.searchParams.get('session');
    if (sessionFromQuery) {
      this.sessionToken = sessionFromQuery;
      localStorage.setItem('ff_session_token', sessionFromQuery);
      url.searchParams.delete('session');
      window.history.replaceState({}, document.title, url.pathname + (url.search || ''));
    }

    this.bindGlobalEvents();
    this.initSubtabs();
    this.initAuthRequiredView();
    await this.restoreAuthSession();
    if (this.currentUser) {
      this.loadCodexData();
      this.loadCombosData();
    }
    this.routeFromUrl();
  }

  initAuthRequiredView() {
    document.getElementById('btn-ff-login-required')?.addEventListener('click', () => {
      this.startGoogleOAuth(window.location.href);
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
                <img src="${imgPath}" alt="${this.escapeHtml(fish.name)}" onerror="this.onerror=null;this.src='/assets/items/fallback_item.svg'" />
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
    const startAiBtn = document.getElementById('start-ai-battle-btn');
    if (startAiBtn) {
      startAiBtn.disabled = true;
      startAiBtn.innerText = 'Summoning AI Guardian...';
    }

    try {
      const body = {
        aiLevel: this.selectedAiLevel || 5
      };
      if (this.currentUser?.publicPlayerId) {
        body.playerPublicId = this.currentUser.publicPlayerId;
      } else {
        body.guestName = 'Challenger';
      }

      const res = await fetch('/api/v1/fishfight/ai/challenge', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.sessionToken ? { Authorization: `Bearer ${this.sessionToken}` } : {})
        },
        body: JSON.stringify(body)
      });

      const data = await res.json();
      if (!res.ok) {
        alert(data.message || 'Could not start AI battle');
        if (startAiBtn) {
          startAiBtn.disabled = false;
          startAiBtn.innerText = '⚔️ ENTER FREE AI PRACTICE BATTLE';
        }
        return;
      }

      if (data.player1) {
        this.currentMatchPlayerPublicId = data.player1.publicPlayerId;
        if (!this.currentUser) {
          this.currentUser = {
            publicPlayerId: data.player1.publicPlayerId,
            displayName: data.player1.displayName,
            avatarUrl: '/assets/castles/water_castle_level_00.png'
          };
          this.renderUserBadge();
        }
      }

      this.currentMatchId = data.matchId;
      await this.loadMatch(data.matchId);
    } catch (err) {
      alert('Error starting AI practice: ' + err.message);
      if (startAiBtn) {
        startAiBtn.disabled = false;
        startAiBtn.innerText = '⚔️ ENTER FREE AI PRACTICE BATTLE';
      }
    }
  }

  async restoreAuthSession() {
    try {
      const headers = {};
      if (this.sessionToken) {
        headers['Authorization'] = `Bearer ${this.sessionToken}`;
      }
      const res = await fetch('/api/v1/fishfight/auth/me', {
        headers,
        credentials: 'same-origin'
      });
      if (res.ok) {
        const data = await res.json();
        if (data && (data.authenticated || data.publicPlayerId)) {
          this.currentUser = data;
          this.renderUserBadge();
          return;
        }
      }
      if (this.sessionToken) {
        localStorage.removeItem('ff_session_token');
        this.sessionToken = null;
      }
      this.currentUser = null;
      this.renderUserBadge();
    } catch {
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
        } catch (_) {}
        localStorage.removeItem('ff_session_token');
        this.sessionToken = null;
        this.currentUser = null;
        this.renderUserBadge();
        this.switchView('view-auth-required');
      });
    } else {
      authPill.innerHTML = `<button class="ff-btn ff-btn-secondary" style="padding:4px 12px;font-size:0.8rem;" id="login-nav-btn">Login with Google</button>`;
      document.getElementById('login-nav-btn')?.addEventListener('click', () => this.startGoogleOAuth());
    }
  }

  async startGoogleOAuth(returnUrl) {
    try {
      const target = returnUrl || window.location.href;
      const res = await fetch(`/api/v1/fishfight/auth/google/url?return_url=${encodeURIComponent(target)}`);
      const data = await res.json();
      if (data.url) {
        window.location.href = data.url;
      }
    } catch (e) {
      alert('Could not start Google login: ' + e.message);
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
      if (screen.orientation && screen.orientation.unlock) {
        try { screen.orientation.unlock(); } catch (e) {}
      }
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
    if (!this.currentUser) {
      // Must authenticate with Google first, preserving challenge URL
      this.startGoogleOAuth(window.location.href);
      return;
    }

    try {
      const headers = { 'Content-Type': 'application/json' };
      if (this.sessionToken) {
        headers['Authorization'] = `Bearer ${this.sessionToken}`;
      }
      const res = await fetch(`/api/v1/fishfight/challenges/${token}/accept`, {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify({ accepterPublicId: this.currentUser.publicPlayerId })
      });

      const data = await res.json();
      if (!res.ok) {
        alert(data.message || 'Could not accept challenge');
        return;
      }

      this.currentMatchId = data.matchId;
      this.loadMatch(data.matchId);
    } catch (e) {
      alert('Accept error: ' + e.message);
    }
  }

  // View B: Lineup Preparation & Slot Selection
  async loadMatch(matchId) {
    try {
      const res = await fetch(`/api/v1/fishfight/matches/${matchId}`);
      const match = await res.json();

      if (match.status === 'completed') {
        this.startArenaReplay(matchId);
        return;
      }

      this.switchView('view-prep');
      this.startPrepTimer(match.prepRemainingSeconds || 120);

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
        if (oppName) oppName.innerText = match.player2DisplayName || 'Challenger';
        if (oppDetails) oppDetails.innerText = `Castle Level ${match.p2CastleLevel || 0} • +${match.p2CastleAura || 0}% Castle Aura`;
        if (oppImg) oppImg.src = match.p2CastleImage || '/assets/castles/fallback_castle.svg';
        if (oppStatus) {
          oppStatus.innerText = match.p2Locked ? '✓ Lineup Locked & Ready' : 'Lineup Preparing...';
          oppStatus.style.background = match.p2Locked ? 'rgba(34,197,94,0.15)' : 'rgba(234,179,8,0.15)';
          oppStatus.style.color = match.p2Locked ? '#4ade80' : '#facc15';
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

      // Load inventory
      const pubId = this.currentUser?.publicPlayerId || match.player1PublicId;
      if (pubId) {
        this.currentMatchPlayerPublicId = pubId;
        const invRes = await fetch(`/api/v1/fishfight/players/${pubId}/inventory`);
        const invData = await invRes.json();
        this.availableInventory = invData.inventory || [];
        this.renderInventory();

        // Auto-assign first 5 fish into slots if empty
        if (this.selectedSlots.every(s => s === null) && this.availableInventory.length >= 5) {
          for (let i = 0; i < 5; i++) {
            this.selectedSlots[i] = this.availableInventory[i];
          }
        }
      }

      this.renderSlots();
    } catch (e) {
      alert('Failed to load match: ' + e.message);
    }
  }

  startPrepTimer(seconds) {
    if (this.prepTimerInterval) clearInterval(this.prepTimerInterval);
    let remaining = seconds;
    const total = 30;

    const fill = document.getElementById('prep-timer-fill');
    const text = document.getElementById('prep-timer-text');

    this.prepTimerInterval = setInterval(() => {
      remaining--;
      if (fill) fill.style.width = `${Math.max(0, (remaining / total) * 100)}%`;
      if (text) text.innerText = `${remaining}s`;

      if (remaining <= 0) {
        clearInterval(this.prepTimerInterval);
        this.checkMatchStatus();
      }
    }, 1000);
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
      const available = Math.max(0, (fish.availableQuantity || fish.ownedQuantity) - used);

      const chip = document.createElement('div');
      chip.className = 'ff-fish-chip';
      chip.style.opacity = available > 0 ? '1' : '0.4';
      chip.innerHTML = `
        <span class="chip-qty">${available}</span>
        <img src="${fish.existingImagePath || '/assets/items/' + fish.itemId + '.svg'}" onerror="this.onerror=null;this.src='/assets/items/fallback_item.svg'" />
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
    const emptySlot = this.selectedSlots.some(s => s === null);
    if (emptySlot) {
      alert('You must select exactly five fish for your battle team!');
      return;
    }

    const lockBtn = document.getElementById('lock-team-btn');
    if (lockBtn) {
      lockBtn.disabled = true;
      lockBtn.innerText = 'Locking Lineup...';
    }

    try {
      const res = await fetch(`/api/v1/fishfight/matches/${this.currentMatchId}/lock`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.sessionToken}`
        },
        body: JSON.stringify({
          playerPublicId: this.currentUser?.publicPlayerId || this.currentMatchPlayerPublicId,
          formation: this.currentFormation,
          tactic: this.currentTactic,
          teamSlots: this.selectedSlots.map((fish, idx) => ({
            slotNumber: idx + 1,
            itemId: fish.itemId
          }))
        })
      });

      const data = await res.json();
      if (!res.ok) {
        alert(data.message || 'Team lock failed');
        if (lockBtn) {
          lockBtn.disabled = false;
          lockBtn.innerText = 'LOCK TEAM & ENTER BATTLE';
        }
        return;
      }

      if (data.matchStatus === 'completed' || data.status === 'completed') {
        this.startArenaReplay(this.currentMatchId);
      } else {
        if (lockBtn) lockBtn.innerText = 'Locked! Waiting for opponent...';
        this.pollOpponentLock();
      }
    } catch (e) {
      alert('Lock error: ' + e.message);
    }
  }

  pollOpponentLock() {
    const poller = setInterval(async () => {
      try {
        const res = await fetch(`/api/v1/fishfight/matches/${this.currentMatchId}`);
        const match = await res.json();
        if (match.status === 'completed' || match.status === 'forfeit') {
          clearInterval(poller);
          this.startArenaReplay(this.currentMatchId);
        }
      } catch {}
    }, 2000);
  }

  // View C: 3D Battle Arena Playback
  async startArenaReplay(matchId) {
    if (this.prepTimerInterval) clearInterval(this.prepTimerInterval);
    this.switchView('view-arena');

    // Attempt mobile orientation lock to landscape
    if (window.innerWidth <= 900 && screen.orientation && screen.orientation.lock) {
      screen.orientation.lock('landscape').catch(() => {});
    }

    setTimeout(() => {
      if (this.arena?.onWindowResize) this.arena.onWindowResize();
    }, 120);

    try {
      const [matchRes, replayRes] = await Promise.all([
        fetch(`/api/v1/fishfight/matches/${matchId}`).then(r => r.json()),
        fetch(`/api/v1/fishfight/matches/${matchId}/replay`).then(r => r.json())
      ]);

      document.getElementById('t1-name').innerText = matchRes.player1DisplayName || 'Challenger';
      document.getElementById('t1-aura').innerText = `+${matchRes.p1CastleAura || 0}% Castle Aura`;
      document.getElementById('t2-name').innerText = matchRes.player2DisplayName || 'Guardian AI';
      document.getElementById('t2-aura').innerText = `+${matchRes.p2CastleAura || 0}% Castle Aura`;

      if (!this.arena) {
        this.arena = new FishFightArena3D(
          'ff-canvas-container',
          (event) => this.handleLiveEvent(event),
          () => this.handleMatchFinished(replayRes)
        );
      }

      // Real slot lineups from server snapshot
      const p1Slots = replayRes.p1TeamSlots?.length ? replayRes.p1TeamSlots : [];
      const p2Slots = replayRes.p2TeamSlots?.length ? replayRes.p2TeamSlots : [];
      if (!p1Slots.length) {
        for (let i = 1; i <= 5; i++) {
          p1Slots.push({ slotNumber: i, itemId: 'fish_common_sardine', maxHp: 120, row: i <= 2 ? 'front' : 'back' });
        }
      }
      if (!p2Slots.length) {
        for (let i = 1; i <= 5; i++) {
          p2Slots.push({ slotNumber: i, itemId: 'fish_pond_perch', maxHp: 120, row: i <= 2 ? 'front' : 'back' });
        }
      }

      this.arena.spawnTeams(p1Slots, p2Slots);
      this.arena.loadBattleReplay(replayRes.events || []);
    } catch (e) {
      alert('Failed to load battle replay: ' + e.message);
    }
  }

  handleLiveEvent(event) {
    const ticker = document.getElementById('event-ticker');
    const roundBadge = document.getElementById('round-badge');

    if (roundBadge && event.roundNumber > 0) {
      roundBadge.innerText = `ROUND ${event.roundNumber} / 5`;
    }

    if (ticker) {
      if (event.eventType === 'normal_attack') {
        const crit = event.payload.isCrit ? ' 💥 CRITICAL HIT!' : '';
        ticker.innerText = `${event.payload.actorBattleId} attacks ${event.payload.targetBattleId} for ${event.payload.damage} damage!${crit}`;
      } else if (event.eventType === 'special_ability') {
        ticker.innerText = `✨ ${event.payload.actorBattleId} activates ${event.payload.abilityName}!`;
      } else if (event.eventType === 'combo_ability') {
        ticker.innerText = `⚡ DUAL SYNERGY: ${event.payload.comboName} activated!`;
      } else if (event.eventType === 'round_start') {
        ticker.innerText = `Round ${event.roundNumber} has begun!`;
      } else if (event.eventType === 'battle_end') {
        ticker.innerText = `Battle Concluded! Result: ${event.payload.result}`;
      }
    }
  }

  handleMatchFinished(replay) {
    const modal = document.getElementById('result-modal');
    const title = document.getElementById('result-title');
    const desc = document.getElementById('result-desc');
    const emoji = document.getElementById('result-emoji');

    if (title && desc) {
      const isP1Win = replay.result === 'p1_win';
      const isDraw = replay.result === 'draw';

      if (isDraw) {
        if (emoji) emoji.innerText = '⚖️';
        title.innerText = 'STALEMATE DRAW!';
        desc.innerText = `Both teams fought fiercely! Tie resolved by remaining HP % across ${replay.totalRounds} round(s).`;
      } else if (isP1Win) {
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
