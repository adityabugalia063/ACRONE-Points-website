/**
 * ACRONE COLLECTION — PUBLIC CLIENT APPLICATION
 * Single Page Application with native routing and real-time Server-Sent Events.
 */

// Application State
const state = {
  currentRoute: window.location.pathname,
  publicPlayerId: null,
  activeTab: 'overview', // 'overview', 'water-castle', 'fish', 'mining', 'chest', 'achievements'
  player: null,
  stats: null,
  waterCastle: null,
  economyInfo: null,
  transactions: [],
  recentActivity: [],
  collection: null,
  achievements: null,
  pendingContributionKey: null,
  contributing: false,
  castleUpgradedFlash: false,
  adminSecret: '',
  adminConfig: null,
  filters: {
    search: '',
    rarity: 'all',
    status: 'all', // 'all', 'discovered', 'undiscovered'
    sort: 'rarity' // 'rarity', 'quantity', 'name'
  },
  sseStatus: 'disconnected', // 'connected', 'reconnecting', 'disconnected'
  eventSource: null,
  selectedItem: null,
  toastTimeout: null,
  syncMissedEventsTimer: null,
  lastSyncTimestamp: Date.now(),
  loadingWatchdogTimer: null,
  tabCache: {},
  profileCache: {},
  currentUser: null
};

// Global variables initialized safely to avoid Temporal Dead Zone (TDZ)
window.syncMissedEventsTimer = null;
window.lastSyncTimestamp = Date.now();
window.processedEventIds = new Set();
var syncMissedEventsTimer = null;
var lastSyncTimestamp = Date.now();
var processedEventIds = window.processedEventIds;

// Initialize App
function startApp() {
  initRouter();
  checkAuthSession();
  window.addEventListener('popstate', handlePopState);
  document.body.addEventListener('click', handleLinkClick);

  // Delegated search form submission listener
  document.addEventListener('submit', (e) => {
    if (e.target && (e.target.id === 'home-search-form' || e.target.classList.contains('home-search-bar'))) {
      e.preventDefault();
      submitHomeSearch();
    }
  });

  // Delegated search button click listener
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('#home-search-btn, .home-search-btn');
    if (btn && btn.closest('#home-search-form, .home-search-bar')) {
      e.preventDefault();
      submitHomeSearch();
    }

    // Close user dropdown menu when clicking outside
    const userMenuTrigger = e.target.closest('#user-menu-trigger');
    if (!userMenuTrigger) {
      closeUserMenu();
    }
  });
}

/* ==========================================================================
   GOTI SINGLE SIGN-ON & AUTHENTICATION
   ========================================================================== */

async function checkAuthSession() {
  // 1. Check for auth_error query parameters
  try {
    const url = new URL(window.location.href);
    const authError = url.searchParams.get('auth_error');
    const authMsg = url.searchParams.get('message');
    if (authError) {
      const msg = decodeURIComponent(authMsg || authError);
      showToast('Login Notice', msg, '#EF4444');
      url.searchParams.delete('auth_error');
      url.searchParams.delete('message');
      window.history.replaceState({}, document.title, url.pathname + (url.search ? url.search : ''));
    }
  } catch (_) {}

  // 2. Fetch authenticated user profile (reuse early head prefetch if available, retry once on transient failure)
  try {
    const earlyPromise = window.__EARLY_AUTH_PROMISE;
    window.__EARLY_AUTH_PROMISE = null;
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
    if (res.ok) {
      const data = await res.json();
      if (data.authenticated) {
        state.currentUser = data;
        renderHeaderAuth();
        const ffTabBtn = document.querySelector('#category-tabs .tab-btn[data-tab="fishfight"]');
        if (ffTabBtn) ffTabBtn.textContent = '⚔️ Fish Fight';
        if (state.activeTab === 'fishfight' && state.publicPlayerId) {
          loadFishFightSection(state.publicPlayerId);
        }
        return;
      }
    }
    state.currentUser = null;
    renderHeaderAuth();
  } catch (err) {
    console.error('[GOTI Auth] Failed to restore session:', err);
    state.currentUser = null;
    renderHeaderAuth();
  }
}

function renderHeaderAuth() {
  const container = document.getElementById('header-auth-container');
  if (!container) return;

  if (state.currentUser) {
    const u = state.currentUser;
    const name = escapeHtml(u.displayName || 'Player');
    const avatar = u.avatarUrl ? escapeHtml(u.avatarUrl) : '';
    const avatarHtml = avatar
      ? `<img class="user-pill-avatar" src="${avatar}" onerror="this.onerror=null;this.parentElement.innerHTML='<div class=\\'user-pill-avatar\\'>${escapeHtml(name.charAt(0).toUpperCase())}</div>';" alt="${name}" />`
      : `<div class="user-pill-avatar">${escapeHtml(name.charAt(0).toUpperCase())}</div>`;
    const pubId = escapeHtml(u.publicPlayerId || '');
    const balance = Number(u.balance || 0).toLocaleString();
    const castleLvl = u.castleLevel || 0;
    const ffStats = u.fishFightStats || { wins: 0, losses: 0, winRatePercent: 0 };
    const fishCount = u.totalFish || 0;

    container.innerHTML = `
      <div class="user-pill-container" id="user-menu-trigger">
        <button class="user-pill-btn" onclick="window.toggleUserMenu && window.toggleUserMenu(event)" aria-label="User Account Menu">
          ${avatarHtml}
          <span class="user-pill-name">${name}</span>
          <span class="verified-check-badge" title="Verified YouTube Account">✓</span>
          <span class="user-pill-caret">▾</span>
        </button>
        <div class="user-dropdown-menu" id="user-dropdown-menu" style="display:none;">
          <div class="user-menu-header">
            <div>
              <div class="user-menu-name">${name}</div>
              <div class="user-menu-tag">${pubId}</div>
            </div>
            <span class="verified-tag">✓ Verified YouTube</span>
          </div>
          <div class="user-menu-stats-row">
            <div class="user-menu-stat-item">
              <span class="um-label">GOTI BALANCE</span>
              <span class="um-val">🪙 ${balance}</span>
            </div>
            <div class="user-menu-stat-item">
              <span class="um-label">WATER CASTLE</span>
              <span class="um-val">🏰 Lv.${castleLvl}</span>
            </div>
          </div>
          <div class="user-menu-fishfight-row">
            <div class="um-ff-title">
              <span>⚔️ Fish Fight Arena</span>
              <span class="um-ff-fishcount">🐟 ${fishCount} Owned</span>
            </div>
            <div class="um-ff-stats">
              <span>${ffStats.wins}W - ${ffStats.losses}L (${ffStats.winRatePercent}%)</span>
              <a href="/fishfight" style="color:#F87171;text-decoration:underline;font-size:0.75rem;">Fight ➔</a>
            </div>
          </div>
          <div class="user-menu-divider"></div>
          <a href="/u/${pubId}" class="user-menu-link" onclick="window.closeUserMenu && window.closeUserMenu();">
            <span>👤 My Public Collection</span>
          </a>
          <a href="/fishfight" class="user-menu-link" onclick="window.closeUserMenu && window.closeUserMenu();">
            <span>⚔️ Enter Fish Fight Arena</span>
          </a>
          <button class="user-menu-link logout-btn" onclick="window.logoutGoti && window.logoutGoti();">
            <span>🚪 Log Out</span>
          </button>
        </div>
      </div>
    `;
  } else {
    container.innerHTML = `
      <button id="btn-google-login" class="btn-google-login" onclick="window.startGoogleLogin && window.startGoogleLogin()">
        <svg width="16" height="16" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/></svg>
        <span>Login with Google</span>
      </button>
    `;
  }
}

function toggleUserMenu(e) {
  if (e) e.stopPropagation();
  const menu = document.getElementById('user-dropdown-menu');
  if (menu) {
    const isHidden = menu.style.display === 'none';
    menu.style.display = isHidden ? 'block' : 'none';
  }
}

function closeUserMenu() {
  const menu = document.getElementById('user-dropdown-menu');
  if (menu) menu.style.display = 'none';
}

let _googleLoginInFlight = false;

async function startGoogleLogin(customReturnUrl = null) {
  if (_googleLoginInFlight) return;
  _googleLoginInFlight = true;

  const loginBtn = document.getElementById('btn-google-login');
  const origHtml = loginBtn ? loginBtn.innerHTML : null;
  if (loginBtn) {
    loginBtn.disabled = true;
    loginBtn.innerHTML = '<span>Signing in with Google...</span>';
  }

  try {
    const returnUrl = (typeof customReturnUrl === 'string' && customReturnUrl.trim())
      ? customReturnUrl.trim()
      : (window.location.pathname + window.location.search);

    const res = await fetch(`/api/v1/auth/google/url?return_url=${encodeURIComponent(returnUrl)}`, {
      credentials: 'same-origin'
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.url) {
      const msg = data.message || `Server returned ${res.status} while starting Google Sign-In.`;
      console.error('[GOTI Auth] Login URL request failed:', res.status, data);
      showToast('Google Sign-In Error', msg, '#EF4444');
      return;
    }
    window.location.href = data.url;
  } catch (err) {
    console.error('[GOTI Auth] Google Sign-In failed:', err);
    showToast('Google Sign-In Error', err.message || 'Network error starting Google Sign-In', '#EF4444');
  } finally {
    _googleLoginInFlight = false;
    if (loginBtn && origHtml) {
      loginBtn.disabled = false;
      loginBtn.innerHTML = origHtml;
    }
  }
}

async function logoutGoti() {
  try {
    closeUserMenu();
    await fetch('/api/v1/auth/logout', { method: 'POST', credentials: 'same-origin' });
    state.currentUser = null;
    renderHeaderAuth();
    const ffTabBtn = document.querySelector('#category-tabs .tab-btn[data-tab="fishfight"]');
    if (ffTabBtn) ffTabBtn.textContent = '🔒 Fish Fight';
    if (state.activeTab === 'fishfight' && state.publicPlayerId) {
      loadFishFightSection(state.publicPlayerId);
    }
    showToast('Logged Out', 'You have been safely signed out.', '#38BDF8');
  } catch (err) {
    console.error('[GOTI Auth] Logout failed:', err);
    showToast('Logout Error', err.message, '#EF4444');
  }
}

window.startGoogleLogin = startGoogleLogin;
window.logoutGoti = logoutGoti;
window.toggleUserMenu = toggleUserMenu;
window.closeUserMenu = closeUserMenu;


/* ==========================================================================
   ROUTING
   ========================================================================== */

function initRouter() {
  const path = window.location.pathname;
  if (path === '/' || path === '') {
    state.publicPlayerId = null;
    closeSse();
    const searchForm = document.getElementById('home-search-form');
    if (!searchForm) {
      renderHomePage();
    }
    return;
  }
  navigate(path, false);
}

function handlePopState() {
  navigate(window.location.pathname, false);
}

window.handleFishFightNav = function(e) {
  if (!state.currentUser) {
    if (e && e.preventDefault) e.preventDefault();
    showToast('Login Required', 'Without login you can only watch your collection. Please sign in with Google to open Fish Fight.', '#EF4444');
    setTimeout(() => {
      startGoogleLogin('/fishfight');
    }, 450);
    return false;
  }
  return true;
};

function handleLinkClick(e) {
  const link = e.target.closest('a[href^="/"]');
  if (link && !link.target && !e.ctrlKey && !e.metaKey) {
    const href = link.getAttribute('href') || '';
    // Standalone pages like /fishfight and /api routes
    if (href === '/fishfight' || href.startsWith('/fishfight/')) {
      if (!state.currentUser) {
        e.preventDefault();
        showToast('Login Required', 'Without login you can only watch your collection. Please sign in with Google to open Fish Fight.', '#EF4444');
        setTimeout(() => {
          startGoogleLogin(href);
        }, 450);
        return;
      }
      return;
    }
    if (href.startsWith('/api/')) {
      return;
    }
    e.preventDefault();
    navigate(href, true);
  }
}

function navigate(urlPath, pushState = true) {
  // Standalone pages like /fishfight must perform full browser load
  if (urlPath === '/fishfight' || urlPath.startsWith('/fishfight/')) {
    if (!state.currentUser) {
      showToast('Login Required', 'Without login you can only watch your collection. Please sign in with Google to open Fish Fight.', '#EF4444');
      setTimeout(() => {
        startGoogleLogin(urlPath);
      }, 450);
      return;
    }
    window.location.href = urlPath;
    return;
  }

  state.currentRoute = urlPath;
  if (pushState) {
    window.history.pushState({}, '', urlPath);
  }

  // 1. Root: / or /u or /u/
  if (urlPath === '/' || urlPath === '' || urlPath === '/u' || urlPath === '/u/') {
    state.publicPlayerId = null;
    state.player = null;
    state.stats = null;
    state.waterCastle = null;
    state.collection = null;
    closeSse();
    renderHomePage();
    return;
  }

  // 2. Legacy /water-castle and /admin routes -> redirect to home (or player's water-castle)
  if (urlPath === '/admin' || urlPath === '/water-castle' || urlPath === '/water-castle/') {
    navigate('/', true);
    return;
  }
  if (urlPath.startsWith('/water-castle/')) {
    const wcMatch = urlPath.match(/^\/water-castle\/([^/]+)/);
    if (wcMatch) {
      navigate(`/u/${encodeURIComponent(decodeURIComponent(wcMatch[1]))}/water-castle`, true);
      return;
    }
    navigate('/', true);
    return;
  }

  // 3. Profile: /u/:publicPlayerId or /u/:publicPlayerId/:tab
  const match = urlPath.match(/^\/u\/([^/]+)(?:\/([^/]+))?/);
  if (match) {
    const newPlayerId = decodeURIComponent(match[1]);
    const newTab = (match[2] || 'overview').toLowerCase();

    const playerChanged = state.publicPlayerId !== newPlayerId;
    state.publicPlayerId = newPlayerId;
    state.activeTab = ['water-castle', 'fish', 'mining', 'chest', 'achievements', 'fishfight'].includes(newTab)
      ? newTab
      : 'overview';

    if (playerChanged || !state.player) {
      loadPlayerProfile(newPlayerId);
    } else {
      loadCurrentTab();
    }
    return;
  }

  // Unknown route -> render 404
  renderNotFound('Page Not Found');
}

window.navigate = navigate;

function submitHomeSearch() {
  const input = document.getElementById('home-search-input');
  if (!input) return;

  let val = input.value.trim();
  val = val.replace(/^@/, '').trim();

  if (!val) {
    input.focus();
    input.classList.add('input-shake');
    setTimeout(() => input.classList.remove('input-shake'), 600);
    showToast('Input Required', 'Please enter your YouTube username or Collection ID.', '#EF4444');
    return;
  }

  // Instant navigation: the backend resolves both YouTube usernames and usr_... IDs directly
  navigate(`/u/${encodeURIComponent(val)}`, true);
}

window.submitHomeSearch = submitHomeSearch;

/* ==========================================================================
   REAL-TIME SERVER-SENT EVENTS (SSE) & CLOUD SYNC
   ========================================================================== */

function setupSse(publicPlayerId) {
  closeSse();

  lastSyncTimestamp = Date.now() - 5000;
  const streamUrl = `/api/public/players/${publicPlayerId}/stream`;
  state.sseStatus = 'reconnecting';
  updateSseIndicator();

  state.eventSource = new EventSource(streamUrl);

  state.eventSource.addEventListener('connected', () => {
    state.sseStatus = 'connected';
    updateSseIndicator();
    // Catch up on any events that occurred during connection establishment
    syncMissedEvents(publicPlayerId);
  });

  state.eventSource.addEventListener('inventory_updated', (e) => {
    try {
      const data = JSON.parse(e.data);
      handleInventoryUpdateEvent(publicPlayerId, data);
    } catch (err) {
      console.error('SSE Error parsing inventory_updated:', err);
    }
  });

  state.eventSource.addEventListener('stats_updated', (e) => {
    try {
      const newStats = JSON.parse(e.data);
      state.stats = newStats;
      updateStatsDom();
    } catch (err) {
      console.error('SSE Error parsing stats_updated:', err);
    }
  });

  state.eventSource.addEventListener('balance_updated', (e) => {
    try {
      const data = JSON.parse(e.data);
      if (data && typeof data.balance === 'number') {
        if (state.player) state.player.balance = data.balance;
        if (state.waterCastle) state.waterCastle.balance = data.balance;
        const heroEl = document.getElementById('profile-hero-balance') || document.getElementById('hero-balance-val');
        if (heroEl) heroEl.textContent = data.balance.toLocaleString() + ' GOTI';
        const statEl = document.getElementById('stats-balance-val');
        if (statEl) statEl.textContent = data.balance.toLocaleString();
        const wcBalEl = document.getElementById('wc-player-balance');
        if (wcBalEl) wcBalEl.textContent = data.balance.toLocaleString() + ' GOTI';
      }
    } catch (err) {
      console.error('SSE Error parsing balance_updated:', err);
    }
  });

  state.eventSource.addEventListener('castle_updated', (e) => {
    try {
      const data = JSON.parse(e.data);
      if (data) {
        state.waterCastle = data;
        if (state.player && typeof data.balance === 'number') {
          state.player.balance = data.balance;
        }
        if (data.upgraded) {
          state.castleUpgradedFlash = true;
          showToast('🏰 Water Castle Upgraded!', `Reached Level ${data.castleLevel}: ${data.title || ''}`, '#38BDF8');
        }
        updateStatsDom();
        if (state.activeTab === 'water-castle') {
          renderWaterCastleSection(data);
        }
      }
    } catch (err) {
      console.error('SSE Error parsing castle_updated:', err);
    }
  });

  state.eventSource.addEventListener('attendance_updated', (e) => {
    try {
      const data = JSON.parse(e.data);
      if (data && state.player) {
        state.player.attendanceStreak = Number(data.attendanceStreak || 0);
        state.player.longestAttendanceStreak = Number(data.longestAttendanceStreak || 0);
        updateStreakDom();
        if (state.activeTab === 'water-castle' && state.waterCastle) {
          renderWaterCastleSection(state.waterCastle);
        }
      }
    } catch (_) {}
  });

  state.eventSource.addEventListener('achievement_unlocked', (e) => {
    try {
      const ach = JSON.parse(e.data);
      showToast('🏆 Achievement Unlocked!', ach.name, '#10B981');
      if (state.activeTab === 'achievements') {
        loadAchievements(publicPlayerId, false);
      }
    } catch (err) {}
  });

  state.eventSource.addEventListener('achievement_revoked', (e) => {
    try {
      const ach = JSON.parse(e.data);
      showToast('⚠️ Achievement Revoked', `${ach.name} (Requirement lost after sale)`, '#F59E0B');
      if (state.activeTab === 'achievements') {
        loadAchievements(publicPlayerId, false);
      }
    } catch (err) {}
  });

  state.eventSource.addEventListener('sse_unavailable', () => {
    closeSse();
    state.sseStatus = 'connected';
    updateSseIndicator();
  });

  let sseErrorCount = 0;
  state.eventSource.onerror = () => {
    sseErrorCount++;
    if (sseErrorCount >= 3) {
      closeSse();
      state.sseStatus = 'connected';
      updateSseIndicator();
      return;
    }
    state.sseStatus = 'reconnecting';
    updateSseIndicator();
    // Poll missed events during reconnection
    syncMissedEvents(publicPlayerId);
  };

  // Periodic fallback synchronization for multi-instance serverless resilience (20s interval)
  if (state.syncMissedEventsTimer) clearInterval(state.syncMissedEventsTimer);
  state.syncMissedEventsTimer = setInterval(() => {
    if (state.publicPlayerId === publicPlayerId && !document.hidden) {
      syncMissedEvents(publicPlayerId);
    }
  }, 20000);
  window.syncMissedEventsTimer = state.syncMissedEventsTimer;
  syncMissedEventsTimer = state.syncMissedEventsTimer;
}

function handleInventoryUpdateEvent(publicPlayerId, data) {
  const isFound = data.delta > 0;
  const title = isFound ? `Found ${data.itemName}` : `Sold ${data.itemName}`;
  const msg = isFound 
    ? `Added +${data.delta} to collection (Total: ×${data.newQuantity})`
    : `Removed ${Math.abs(data.delta)} from collection (Remaining: ×${data.newQuantity})`;

  showToast(title, msg, data.rarityColor || '#D83C53');

  // Clear tab and sessionStorage cache on new collection events so data is refreshed
  state.tabCache = {};
  state.tabCacheTs = {};
  state.profileCache = {};
  try {
    const cleanId = (publicPlayerId || '').toLowerCase();
    sessionStorage.removeItem(`goti_profile_${cleanId}`);
    if (data.category) sessionStorage.removeItem(`goti_col_${cleanId}_${data.category}`);
    sessionStorage.removeItem(`goti_ach_${cleanId}`);
  } catch (_) {}

  // Refresh current tab data
  if (state.activeTab === 'overview') {
    loadPlayerProfile(publicPlayerId, false);
  } else if (state.activeTab === data.category) {
    loadCollectionCategory(publicPlayerId, data.category, false);
  }
}

async function syncMissedEvents(publicPlayerId) {
  if (!publicPlayerId) return;
  try {
    const res = await fetch(`/api/public/players/${publicPlayerId}/events?since=${lastSyncTimestamp}`);
    if (!res.ok) return;
    const json = await res.json();
    if (!json.events || json.events.length === 0) return;

    for (const ev of json.events) {
      if (processedEventIds.has(ev.id)) continue;
      processedEventIds.add(ev.id);
      if (processedEventIds.size > 200) {
        const oldest = processedEventIds.values().next().value;
        processedEventIds.delete(oldest);
      }

      lastSyncTimestamp = Math.max(lastSyncTimestamp, ev.occurredAt || Date.now());

      const isFound = ev.delta > 0;
      const title = isFound ? `Found ${ev.itemName}` : `Sold ${ev.itemName}`;
      const msg = isFound ? `Added +${ev.delta} to collection` : `Sold ${Math.abs(ev.delta)} item`;
      showToast(title, msg, ev.rarityColor || '#D83C53');
    }

    // Refresh current view with fresh stats
    if (state.activeTab === 'overview') {
      loadPlayerProfile(publicPlayerId, false);
    } else if (['fish', 'mining', 'chest'].includes(state.activeTab)) {
      loadCollectionCategory(publicPlayerId, state.activeTab, false);
    }
  } catch (_) {
    // Non-blocking background catch-up
  }
}

function closeSse() {
  try {
    if (state && state.eventSource) {
      state.eventSource.close();
      state.eventSource = null;
    }
  } catch (_) {}

  try {
    if (state && state.syncMissedEventsTimer) {
      clearInterval(state.syncMissedEventsTimer);
      state.syncMissedEventsTimer = null;
    }
    if (window.syncMissedEventsTimer) {
      clearInterval(window.syncMissedEventsTimer);
      window.syncMissedEventsTimer = null;
    }
  } catch (_) {}

  try {
    if (state) {
      state.sseStatus = 'disconnected';
      updateSseIndicator();
    }
  } catch (err) {
    console.warn('closeSse warning:', err);
  }
}

function updateSseIndicator() {
  const el = document.getElementById('sse-indicator');
  if (!el) return;

  if (state.sseStatus === 'connected') {
    el.innerHTML = `<span class="pulse-dot"></span> Live Sync Active`;
    el.style.borderColor = 'rgba(16, 185, 129, 0.4)';
  } else if (state.sseStatus === 'reconnecting') {
    el.innerHTML = `<span class="pulse-dot" style="background:#F59E0B"></span> Connecting...`;
    el.style.borderColor = 'rgba(245, 158, 11, 0.4)';
  } else {
    el.innerHTML = `<span class="pulse-dot disconnected"></span> Disconnected`;
    el.style.borderColor = 'rgba(239, 68, 68, 0.4)';
  }
}

function showToast(title, message, color = '#D83C53') {
  let toast = document.getElementById('live-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'live-toast';
    toast.className = 'live-toast';
    document.body.appendChild(toast);
  }

  toast.innerHTML = `
    <div style="width: 10px; height: 10px; border-radius: 50%; background: ${color}; flex-shrink: 0; box-shadow: 0 0 8px ${color}"></div>
    <div>
      <div style="font-weight: 700; font-size: 0.85rem; color: #F4F4F6;">${title}</div>
      <div style="font-size: 0.75rem; color: #A2A2AD;">${message}</div>
    </div>
  `;

  toast.style.borderColor = color;
  toast.classList.add('show');

  if (state.toastTimeout) clearTimeout(state.toastTimeout);
  state.toastTimeout = setTimeout(() => {
    toast.classList.remove('show');
  }, 4500);
}

/* ==========================================================================
   DATA FETCHING
   ========================================================================== */

async function loadPlayerProfile(publicPlayerId, showLoading = true) {
  const cleanId = (publicPlayerId || '').trim();
  if (!cleanId) return;

  // Clear any existing watchdog timer
  if (state.loadingWatchdogTimer) {
    clearTimeout(state.loadingWatchdogTimer);
    state.loadingWatchdogTimer = null;
  }

  // 1. Instant Profile Cache Hit (0ms) — in-memory or 30s sessionStorage cache
  let cached = state.profileCache[cleanId.toLowerCase()];
  if (!cached) {
    try {
      const rawSs = sessionStorage.getItem(`goti_profile_${cleanId.toLowerCase()}`);
      if (rawSs) {
        const parsedSs = JSON.parse(rawSs);
        if (parsedSs && parsedSs.data?.player && Date.now() - (parsedSs.ts || 0) < 30000) {
          cached = parsedSs.data;
          state.profileCache[cleanId.toLowerCase()] = cached;
        }
      }
    } catch (_) {}
  }

  if (cached && cached.player) {
    state.player = cached.player;
    state.stats = cached.stats;
    state.waterCastle = cached.waterCastle || null;
    state.recentActivity = cached.recentActivity || [];
    renderProfileShell();
    loadCurrentTab();
    setTimeout(() => setupSse(cached.player.publicPlayerId || cleanId), 120);

    // Silent background revalidation (consume early prefetch if available)
    const earlyBg = (window.__EARLY_PROFILE_ID__ === cleanId && window.__EARLY_PROFILE_PROMISE)
      ? window.__EARLY_PROFILE_PROMISE
      : null;
    if (earlyBg) {
      window.__EARLY_PROFILE_PROMISE = null;
      window.__EARLY_PROFILE_ID__ = null;
    }
    (earlyBg || fetch(`/api/public/players/${encodeURIComponent(cleanId)}`))
      .then(r => (r && r.ok) ? r.json() : null)
      .then(fresh => {
        if (fresh && fresh.player) {
          state.profileCache[cleanId.toLowerCase()] = fresh;
          if (fresh.player.publicPlayerId) {
            state.profileCache[fresh.player.publicPlayerId.toLowerCase()] = fresh;
          }
          try {
            sessionStorage.setItem(`goti_profile_${cleanId.toLowerCase()}`, JSON.stringify({ ts: Date.now(), data: fresh }));
          } catch (_) {}
          state.player = fresh.player;
          state.stats = fresh.stats;
          state.waterCastle = fresh.waterCastle || state.waterCastle;
          state.recentActivity = fresh.recentActivity || [];
          updateStatsDom();
        }
      }).catch(() => {});
    return;
  }

  // 2. Instant Pre-Shell Activation (Keeps <h1> rendered for sub-50ms LCP)
  document.documentElement.classList.remove('route-home');
  document.documentElement.classList.add('route-profile');
  const homeView = document.getElementById('home-view');
  if (homeView) homeView.style.display = 'none';

  const profileView = document.getElementById('profile-view');
  if (profileView) {
    profileView.style.display = 'block';
    const sse = document.getElementById('sse-indicator');
    if (sse) sse.style.display = 'inline-flex';
    const h1 = document.getElementById('profile-hero-title');
    if (h1 && (!h1.textContent || h1.textContent === 'Collector')) {
      h1.textContent = cleanId;
    }
    const av = document.getElementById('profile-avatar-char');
    if (av) av.textContent = cleanId.charAt(0).toUpperCase();

    if (showLoading) {
      const tabContent = document.getElementById('tab-content');
      if (tabContent) {
        const path = window.location.pathname;
        if (state.activeTab === 'water-castle' || path.includes('/water-castle')) {
          tabContent.innerHTML = renderWaterCastleSkeleton();
        } else if (state.activeTab === 'achievements' || path.includes('/achievements')) {
          tabContent.innerHTML = renderAchievementsSkeleton();
        } else if (['fish', 'mining', 'chest'].includes(state.activeTab) || ['/fish', '/mining', '/chest'].some(t => path.includes(t))) {
          const cat = ['fish', 'mining', 'chest'].find(t => path.includes(t)) || state.activeTab;
          tabContent.innerHTML = renderCollectionSkeleton(cat);
        } else {
          tabContent.innerHTML = renderOverviewSkeleton();
        }
      }
    }
  } else {
    const appEl = document.getElementById('app');
    if (appEl && showLoading) {
      appEl.innerHTML = renderLoadingState('Loading Collection...');
    }
  }

  // Safety watchdog: prevent infinite spinner if network request hangs
  state.loadingWatchdogTimer = setTimeout(() => {
    try {
      const loader = document.querySelector('.profile-loader-screen, .catalog-loader');
      if (loader) {
        renderNetworkError(cleanId, 'The server took too long to respond. Please check your connection or try again.');
      }
    } catch (_) {}
  }, 12000);

  try {
    const earlyRes = (window.__EARLY_PROFILE_ID__ === cleanId && window.__EARLY_PROFILE_PROMISE)
      ? window.__EARLY_PROFILE_PROMISE
      : null;
    if (earlyRes) {
      window.__EARLY_PROFILE_PROMISE = null;
      window.__EARLY_PROFILE_ID__ = null;
    }
    const res = (earlyRes ? await earlyRes : null) || await fetch(`/api/public/players/${encodeURIComponent(cleanId)}`);

    if (state.loadingWatchdogTimer) {
      clearTimeout(state.loadingWatchdogTimer);
      state.loadingWatchdogTimer = null;
    }

    if (res.status === 404) {
      try { closeSse(); } catch (_) {}
      renderProfileNotFound(cleanId);
      return;
    }

    if (res.status >= 500 || !res.ok) {
      try { closeSse(); } catch (_) {}
      renderServerError(cleanId, 'The collection database is temporarily unavailable. Please try again in a few moments.');
      return;
    }

    const data = await res.json();
    state.profileCache[cleanId.toLowerCase()] = data;
    if (data.player?.publicPlayerId) {
      state.profileCache[data.player.publicPlayerId.toLowerCase()] = data;
    }
    try {
      sessionStorage.setItem(`goti_profile_${cleanId.toLowerCase()}`, JSON.stringify({ ts: Date.now(), data }));
    } catch (_) {}
    state.player = data.player;
    state.stats = data.stats;
    state.waterCastle = data.waterCastle || null;
    state.recentActivity = data.recentActivity || [];

    renderProfileShell();
    loadCurrentTab();
    setTimeout(() => setupSse(data.player.publicPlayerId || cleanId), 120);
  } catch (err) {
    if (state.loadingWatchdogTimer) {
      clearTimeout(state.loadingWatchdogTimer);
      state.loadingWatchdogTimer = null;
    }
    try { closeSse(); } catch (_) {}
    renderNetworkError(cleanId, 'Unable to connect to the collection server. Please check your internet connection.');
  }
}

function loadCurrentTab() {
  if (state.activeTab === 'overview') {
    renderOverviewTab();
  } else if (state.activeTab === 'water-castle') {
    loadWaterCastleSection(state.publicPlayerId);
  } else if (state.activeTab === 'achievements') {
    loadAchievements(state.publicPlayerId);
  } else if (state.activeTab === 'fishfight') {
    loadFishFightSection(state.publicPlayerId);
  } else {
    loadCollectionCategory(state.publicPlayerId, state.activeTab);
  }
  updateActiveTabButton();
}

async function loadFishFightSection(publicPlayerId) {
  const tabContent = document.getElementById('tab-content');
  if (!tabContent) return;

  const toolbar = document.getElementById('filter-toolbar');
  if (toolbar) toolbar.style.display = 'none';

  // Without login, you cannot open Fish Fight — you can only watch collection!
  if (!state.currentUser) {
    tabContent.innerHTML = `
      <div style="background:var(--bg-card);border:1px solid var(--border-subtle);border-radius:var(--radius-lg);padding:48px 24px;text-align:center;">
        <div style="font-size:3rem;margin-bottom:12px;">🔒</div>
        <div style="display:inline-flex;align-items:center;gap:6px;background:rgba(216,60,83,0.12);border:1px solid rgba(216,60,83,0.3);padding:3px 10px;border-radius:9999px;margin-bottom:12px;">
          <span style="font-size:0.75rem;font-weight:800;color:#F87171;letter-spacing:0.5px;">⚔️ FISH FIGHT ARENA</span>
        </div>
        <h3 style="font-size:1.5rem;font-weight:900;margin-bottom:8px;color:var(--text-main);">Sign In Required to Open Fish Fight</h3>
        <p style="color:var(--text-secondary);max-width:500px;margin:0 auto 24px;line-height:1.6;font-size:0.95rem;">
          Without login, you can only watch your collection. Please sign in with your Google account to access Fish Fight Arena records, combat standings, and live 3D battles.
        </p>
        <button class="btn-google-login" style="margin:0 auto;display:inline-flex;" onclick="window.startGoogleLogin && window.startGoogleLogin('/u/${publicPlayerId}/fishfight')">
          <svg width="16" height="16" viewBox="0 0 24 24"><path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/><path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/><path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/></svg>
          <span>Sign in with Google</span>
        </button>
      </div>
    `;
    return;
  }

  tabContent.innerHTML = `
    <div style="background:var(--bg-card);border:1px solid var(--border-subtle);border-radius:var(--radius-lg);padding:32px;text-align:center;">
      <div class="pulse-dot" style="margin: 0 auto 16px; background:var(--accent-crimson);width:16px;height:16px;"></div>
      <p style="color:var(--text-muted);">Loading Fish Fight Combat Standings...</p>
    </div>
  `;

  try {
    const res = await fetch(`/api/v1/fishfight/players/${publicPlayerId}/profile`);
    if (!res.ok) throw new Error('Could not load profile');
    const data = await res.json();

    const stats = data.stats || {};
    const aura = data.castleAuraPercent || 0;
    const recent = data.recentMatches || [];

    const recentRows = recent.length > 0
      ? recent.map(m => {
          const isWin = m.outcome === 'win';
          const isDraw = m.outcome === 'draw';
          const badgeColor = isDraw ? '#F59E0B' : (isWin ? '#10B981' : '#EF4444');
          const outcomeLabel = isDraw ? 'DRAW' : (isWin ? 'VICTORY' : 'DEFEAT');

          return `
            <div style="display:flex;align-items:center;justify-content:space-between;padding:14px 18px;background:var(--bg-card);border:1px solid var(--border-subtle);border-radius:var(--radius-md);margin-bottom:10px;">
              <div>
                <span style="display:inline-block;padding:2px 8px;border-radius:4px;font-size:0.75rem;font-weight:800;background:${badgeColor}22;color:${badgeColor};border:1px solid ${badgeColor}44;margin-right:8px;">
                  ${outcomeLabel}
                </span>
                <strong style="color:#F4F4F6;font-size:0.95rem;">vs ${escapeHtml(m.opponent?.displayName || 'Challenger')}</strong>
                <span style="color:var(--text-muted);font-size:0.8rem;margin-left:8px;">(${m.totalRounds} rounds)</span>
              </div>
              <div style="display:flex;align-items:center;gap:12px;">
                <span style="color:var(--text-muted);font-size:0.8rem;">${formatTimeAgo(m.completedAt)}</span>
              </div>
            </div>
          `;
        }).join('')
      : `<div style="text-align:center;padding:30px;color:var(--text-muted);font-size:0.9rem;">No completed Fish Fight matches yet. Type <code>!fishfight 500</code> or <code>!ff 500</code> in stream chat to challenge!</div>`;

    tabContent.innerHTML = `
      <div style="display:grid;grid-template-columns:1fr;gap:24px;">
        <!-- Standings Banner Card -->
        <div style="background:var(--bg-card);border:1px solid var(--border-subtle);border-radius:var(--radius-lg);padding:28px;position:relative;overflow:hidden;">
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:16px;margin-bottom:24px;">
            <div>
              <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px;">
                <h3 style="font-size:1.4rem;font-weight:900;">⚔️ Fish Fight Arena Record</h3>
                <span style="background:rgba(216,60,83,0.15);color:#F87171;border:1px solid rgba(216,60,83,0.3);padding:2px 8px;border-radius:9999px;font-size:0.75rem;font-weight:800;">SEASON 1</span>
              </div>
              <div style="font-size:0.85rem;color:var(--text-secondary);">
                🏰 Water Castle Level ${data.castleLevel} provides <strong>+${aura}% Aura</strong> to outgoing attack damage, defense, and healing.
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;background:rgba(255,255,255,0.04);border:1px solid var(--border-subtle);padding:8px 14px;border-radius:var(--radius-md);font-size:0.85rem;">
              <span style="color:var(--text-muted);font-weight:600;">Stream PvP:</span>
              <code style="color:#38BDF8;background:rgba(56,189,248,0.1);padding:3px 8px;border-radius:4px;font-weight:700;border:1px solid rgba(56,189,248,0.2);">!fishfight 500</code>
              <span style="color:var(--text-muted);">or</span>
              <code style="color:#38BDF8;background:rgba(56,189,248,0.1);padding:3px 8px;border-radius:4px;font-weight:700;border:1px solid rgba(56,189,248,0.2);">!ff 500</code>
            </div>
          </div>

          <!-- Metrics Row -->
          <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(130px, 1fr));gap:12px;">
            <div style="background:rgba(0,0,0,0.3);border:1px solid var(--border-subtle);border-radius:var(--radius-md);padding:14px;text-align:center;">
              <span style="font-size:0.75rem;color:var(--text-muted);text-transform:uppercase;font-weight:700;">Win Rate</span>
              <div style="font-size:1.6rem;font-weight:900;color:#10B981;margin-top:4px;">${stats.winRatePercent || 0}%</div>
            </div>
            <div style="background:rgba(0,0,0,0.3);border:1px solid var(--border-subtle);border-radius:var(--radius-md);padding:14px;text-align:center;">
              <span style="font-size:0.75rem;color:var(--text-muted);text-transform:uppercase;font-weight:700;">Wins</span>
              <div style="font-size:1.6rem;font-weight:900;color:#F4F4F6;margin-top:4px;">${stats.wins || 0}</div>
            </div>
            <div style="background:rgba(0,0,0,0.3);border:1px solid var(--border-subtle);border-radius:var(--radius-md);padding:14px;text-align:center;">
              <span style="font-size:0.75rem;color:var(--text-muted);text-transform:uppercase;font-weight:700;">Losses</span>
              <div style="font-size:1.6rem;font-weight:900;color:var(--text-muted);margin-top:4px;">${stats.losses || 0}</div>
            </div>
            <div style="background:rgba(0,0,0,0.3);border:1px solid var(--border-subtle);border-radius:var(--radius-md);padding:14px;text-align:center;">
              <span style="font-size:0.75rem;color:var(--text-muted);text-transform:uppercase;font-weight:700;">Current Streak</span>
              <div style="font-size:1.6rem;font-weight:900;color:#F59E0B;margin-top:4px;">🔥 ${stats.currentStreak || 0}</div>
            </div>
            <div style="background:rgba(0,0,0,0.3);border:1px solid var(--border-subtle);border-radius:var(--radius-md);padding:14px;text-align:center;">
              <span style="font-size:0.75rem;color:var(--text-muted);text-transform:uppercase;font-weight:700;">Longest Streak</span>
              <div style="font-size:1.6rem;font-weight:900;color:#38BDF8;margin-top:4px;">🏆 ${stats.longestStreak || 0}</div>
            </div>
          </div>
        </div>

        <!-- Recent Battles List -->
        <div>
          <h4 style="font-size:1.1rem;margin-bottom:14px;">Recent Arena Battles</h4>
          <div>${recentRows}</div>
        </div>
      </div>
    `;
  } catch (err) {
    tabContent.innerHTML = `
      <div style="background:var(--bg-card);border:1px solid var(--border-subtle);border-radius:var(--radius-lg);padding:32px;text-align:center;">
        <p style="color:#EF4444;font-size:0.95rem;">Failed to load Fish Fight profile: ${escapeHtml(err.message)}</p>
      </div>
    `;
  }
}

function consumeEarlyTabPromise(tabKey) {
  if (window.__EARLY_TAB_KEY__ === tabKey && window.__EARLY_TAB_PROMISE) {
    const p = window.__EARLY_TAB_PROMISE;
    window.__EARLY_TAB_KEY__ = null;
    window.__EARLY_TAB_PROMISE = null;
    return p;
  }
  return null;
}

const RARITY_RANK_MAP = { mythic: 6, legendary: 5, epic: 4, rare: 3, uncommon: 2, common: 1 };

function filterAndSortCollection(baseData, filters) {
  const { rarity, status, sort } = filters;
  let scoped = baseData.items || [];
  if (rarity && rarity !== 'all') {
    scoped = scoped.filter((i) => i.rarityId === rarity);
  }

  let discoveredCount = 0;
  for (let idx = 0; idx < scoped.length; idx++) {
    if (scoped[idx].isDiscovered) discoveredCount++;
  }
  const totalCount = scoped.length;
  const completionPercentage = totalCount > 0 ? Math.round((discoveredCount / totalCount) * 1000) / 10 : 0;

  let filtered = scoped;
  if (status === 'discovered') {
    filtered = scoped.filter((i) => i.isDiscovered);
  } else if (status === 'undiscovered') {
    filtered = scoped.filter((i) => !i.isDiscovered);
  } else {
    filtered = scoped.slice();
  }

  if (sort === 'quantity') {
    filtered.sort((a, b) => {
      const qDiff = (b.quantity || 0) - (a.quantity || 0);
      if (qDiff !== 0) return qDiff;
      const rDiff = (RARITY_RANK_MAP[b.rarityId] || 0) - (RARITY_RANK_MAP[a.rarityId] || 0);
      if (rDiff !== 0) return rDiff;
      return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
    });
  } else if (sort === 'name') {
    filtered.sort((a, b) => (a.name < b.name ? -1 : (a.name > b.name ? 1 : 0)));
  }

  return {
    category: baseData.category,
    summary: {
      discovered: discoveredCount,
      total: totalCount,
      completionPercentage
    },
    items: filtered
  };
}

async function loadCollectionCategory(publicPlayerId, category, showLoading = true) {
  const tabContent = document.getElementById('tab-content');
  const { search } = state.filters;
  const cleanId = (publicPlayerId || '').toLowerCase();
  const baseKey = `${cleanId}:${category}:base`;
  const ssKey = `goti_col_${cleanId}_${category}`;
  const baseUrl = `/api/public/players/${encodeURIComponent(publicPlayerId)}/collection?category=${encodeURIComponent(category)}&sort=rarity`;

  state.tabCacheTs = state.tabCacheTs || {};
  let baseData = state.tabCache[baseKey];
  if (!baseData) {
    try {
      const rawSs = sessionStorage.getItem(ssKey);
      if (rawSs) {
        const parsed = JSON.parse(rawSs);
        if (parsed && parsed.data && Date.now() - (parsed.ts || 0) < 30000) {
          baseData = parsed.data;
          state.tabCache[baseKey] = baseData;
          state.tabCacheTs[baseKey] = parsed.ts;
        }
      }
    } catch (_) {}
  }

  // Instant 0ms render & local filter/sort from base cache
  if (baseData) {
    const viewData = filterAndSortCollection(baseData, state.filters);
    state.collection = viewData;
    renderCollectionItems(viewData, search);

    // Silent background revalidation at most every 8 seconds (zero requests on filter clicks)
    const lastTs = state.tabCacheTs[baseKey] || 0;
    if (showLoading && Date.now() - lastTs > 8000) {
      fetch(baseUrl)
        .then((r) => (r.ok ? r.json() : null))
        .then((fresh) => {
          if (fresh && fresh.items) {
            state.tabCache[baseKey] = fresh;
            state.tabCacheTs[baseKey] = Date.now();
            try { sessionStorage.setItem(ssKey, JSON.stringify({ ts: Date.now(), data: fresh })); } catch (_) {}
            if (state.activeTab === category && state.publicPlayerId === publicPlayerId) {
              const updatedView = filterAndSortCollection(fresh, state.filters);
              state.collection = updatedView;
              renderCollectionItems(updatedView, state.filters.search);
            }
          }
        })
        .catch(() => {});
    }
    return;
  }

  if (showLoading && tabContent) {
    tabContent.innerHTML = renderCollectionSkeleton(category);
  }

  try {
    const earlyPromise = consumeEarlyTabPromise(`${publicPlayerId}:${category}`);
    const res = (earlyPromise ? await earlyPromise : null) || await fetch(baseUrl);
    const data = await res.json();
    state.tabCache[baseKey] = data;
    state.tabCacheTs[baseKey] = Date.now();
    try { sessionStorage.setItem(ssKey, JSON.stringify({ ts: Date.now(), data })); } catch (_) {}

    const viewData = filterAndSortCollection(data, state.filters);
    state.collection = viewData;
    renderCollectionItems(viewData, search);
  } catch (err) {
    if (tabContent) {
      tabContent.innerHTML = `<div class="empty-state"><h3>Failed to load items</h3><p>${err.message}</p></div>`;
    }
  }
}

async function loadAchievements(publicPlayerId, showLoading = true) {
  const tabContent = document.getElementById('tab-content');
  const cleanId = (publicPlayerId || '').toLowerCase();
  const cacheKey = `${cleanId}:achievements`;
  const ssKey = `goti_ach_${cleanId}`;
  state.tabCacheTs = state.tabCacheTs || {};

  let cached = state.tabCache[cacheKey];
  if (!cached) {
    try {
      const rawSs = sessionStorage.getItem(ssKey);
      if (rawSs) {
        const parsed = JSON.parse(rawSs);
        if (parsed && parsed.data && Date.now() - (parsed.ts || 0) < 30000) {
          cached = parsed.data;
          state.tabCache[cacheKey] = cached;
          state.tabCacheTs[cacheKey] = parsed.ts;
        }
      }
    } catch (_) {}
  }

  // Instant render from client cache (0ms)
  if (cached) {
    state.achievements = cached;
    renderAchievementsTab(cached);

    // Silent background revalidation (throttled to >8s)
    if (Date.now() - (state.tabCacheTs[cacheKey] || 0) > 8000) {
      fetch(`/api/public/players/${encodeURIComponent(publicPlayerId)}/achievements`)
        .then((r) => (r.ok ? r.json() : null))
        .then((fresh) => {
          if (fresh) {
            state.tabCache[cacheKey] = fresh;
            state.tabCacheTs[cacheKey] = Date.now();
            try { sessionStorage.setItem(ssKey, JSON.stringify({ ts: Date.now(), data: fresh })); } catch (_) {}
            if (state.activeTab === 'achievements' && state.publicPlayerId === publicPlayerId) {
              state.achievements = fresh;
              renderAchievementsTab(fresh);
            }
          }
        })
        .catch(() => {});
    }
    return;
  }

  if (showLoading && tabContent) {
    tabContent.innerHTML = renderAchievementsSkeleton();
  }

  try {
    const earlyPromise = consumeEarlyTabPromise(`${publicPlayerId}:achievements`);
    const res = (earlyPromise ? await earlyPromise : null) || await fetch(`/api/public/players/${encodeURIComponent(publicPlayerId)}/achievements`);
    const data = await res.json();
    state.tabCache[cacheKey] = data;
    state.tabCacheTs[cacheKey] = Date.now();
    try { sessionStorage.setItem(ssKey, JSON.stringify({ ts: Date.now(), data })); } catch (_) {}
    state.achievements = data;

    renderAchievementsTab(data);
  } catch (err) {
    if (tabContent) {
      tabContent.innerHTML = `<div class="empty-state"><h3>Failed to load achievements</h3><p>${err.message}</p></div>`;
    }
  }
}

/* ==========================================================================
   RENDERERS — HOME PAGE
   ========================================================================== */

function renderHomePage() {
  document.documentElement.classList.remove('route-profile');
  document.documentElement.classList.add('route-home');
  const homeView = document.getElementById('home-view');
  const profileView = document.getElementById('profile-view');
  const sse = document.getElementById('sse-indicator');
  if (sse) sse.style.display = 'none';

  if (homeView && profileView) {
    profileView.style.display = 'none';
    homeView.style.display = 'block';
    return;
  }

  const appEl = document.getElementById('app');
  if (!appEl) return;
  appEl.innerHTML = `
    <header class="site-header">
      <div class="container header-inner">
        <a href="/" class="brand-logo" onclick="event.preventDefault(); navigate('/');">
          <div class="brand-icon">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#FFF" stroke-width="2.5"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
          </div>
          <div><span class="brand-text-accent">COLLECTION</span></div>
        </a>
        <div style="display:flex;align-items:center;gap:12px;">
          <a href="/fishfight" onclick="return window.handleFishFightNav ? window.handleFishFightNav(event) : true;" style="display:inline-flex;align-items:center;gap:6px;background:linear-gradient(135deg,rgba(216,60,83,0.2),rgba(216,60,83,0.05));border:1px solid rgba(216,60,83,0.5);color:#F87171;padding:6px 14px;border-radius:20px;font-size:0.8rem;font-weight:800;text-decoration:none;transition:all 0.2s ease;">
            <span>⚔️ 3D FISH FIGHT</span>
          </a>
          <div id="header-auth-container" class="header-auth-container"></div>
        </div>
      </div>
    </header>

    <main class="container page-main">
      <div id="home-view">
        <div class="home-hero">
          <h1>EVERY CATCH. EVERY DISCOVERY.<br><span style="color: var(--accent-crimson);">ONE PUBLIC COLLECTION.</span></h1>
          <p>The read-only companion hub for Goti. Play Fishing, Mining, and Mystery Chests during YouTube livestreams, and inspect public inventories here.</p>
          
          <form id="home-search-form" class="home-search-bar" onsubmit="event.preventDefault(); window.submitHomeSearch && window.submitHomeSearch();">
            <input type="text" id="home-search-input" class="home-search-input" placeholder="Enter your YouTube username or Player ID (usr_...)..." autocomplete="off" />
            <button type="submit" id="home-search-btn" class="home-search-btn" onclick="event.preventDefault(); window.submitHomeSearch && window.submitHomeSearch();">EXPLORE</button>
          </form>
        </div>

        <div style="background: var(--bg-card); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); padding: 32px; margin: 24px 0 32px;">
          <h3 style="font-size: 1.35rem; margin-bottom: 12px; color: var(--text-main);">How Collection Works</h3>
          <p style="color: var(--text-secondary); font-size: 0.95rem; line-height: 1.6; margin-bottom: 20px;">
            Viewers participate in chat mini-games during the stream. Type <code>!fish</code>, <code>!mine</code>, or <code>!chest</code> to discover collectibles.
            To get your personal public collection link in YouTube chat, simply type:
          </p>
          <div style="background: var(--bg-deep); border: 1px solid var(--border-subtle); border-radius: var(--radius-sm); padding: 12px 18px; font-family: monospace; color: var(--accent-crimson); font-size: 1.1rem; display: inline-block;">
            !collection
          </div>
          <p style="color: var(--text-muted); font-size: 0.85rem; margin-top: 14px;">
            Note: This website is completely read-only and requires zero sign-up. Item sales are executed safely through chat commands handled by Goti.
          </p>
        </div>
      </div>
    </main>

    <footer class="site-watermark">
      <span>made with <span class="heart-icon">❤️</span> by <strong>acrone</strong></span>
    </footer>
  `;
  renderHeaderAuth();
}

/* ==========================================================================
   RENDERERS — PROFILE SHELL & STATS
   ========================================================================== */

function renderProfileShell() {
  document.documentElement.classList.remove('route-home');
  document.documentElement.classList.add('route-profile');
  const { player, stats } = state;
  const homeView = document.getElementById('home-view');
  let profileView = document.getElementById('profile-view');
  const sse = document.getElementById('sse-indicator');

  if (homeView) homeView.style.display = 'none';
  if (sse) sse.style.display = 'inline-flex';

  const avatarMarkup = player.avatarUrl
    ? `<img src="${player.avatarUrl}" class="profile-avatar" alt="${escapeHtml(player.displayName)}" onerror="this.onerror=null; this.src='/assets/items/fallback_item.svg';"/>`
    : `<div class="avatar-fallback">${escapeHtml(player.displayName.charAt(0).toUpperCase())}</div>`;

  // If profileView already exists in DOM, update properties without destroying h1
  if (profileView) {
    profileView.style.display = 'block';

    const h1 = document.getElementById('profile-hero-title');
    if (h1) h1.textContent = player.displayName;

    const avContainer = document.getElementById('profile-avatar-container');
    if (avContainer) avContainer.innerHTML = avatarMarkup;

    const roleText = document.getElementById('profile-role-text');
    if (roleText) roleText.textContent = player.titleBadge || 'Collector';

    updateStreakDom();

    const bal = document.getElementById('profile-hero-balance') || document.getElementById('hero-balance-val');
    if (bal) bal.textContent = Number(player.balance || 0).toLocaleString() + ' GOTI';

    const castleLevel = state.waterCastle ? Number(state.waterCastle.castleLevel || 0) : 0;

    const tabsNav = document.getElementById('category-tabs');
    if (tabsNav && stats?.categories) {
      tabsNav.style.display = 'flex';
      tabsNav.innerHTML = `
        <button class="tab-btn" data-tab="overview" onclick="switchTab('overview')">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline></svg>
          Overview
        </button>
        <button class="tab-btn" data-tab="water-castle" onclick="switchTab('water-castle')" onmouseenter="prefetchWaterCastle(state.publicPlayerId)" onfocus="prefetchWaterCastle(state.publicPlayerId)">
          🏰 WATER CASTLE
          <span class="tab-count" id="castle-tab-badge">Lv.${castleLevel}</span>
        </button>
        <button class="tab-btn" data-tab="fish" onclick="switchTab('fish')" onmouseenter="prefetchCategory(state.publicPlayerId, 'fish')" onfocus="prefetchCategory(state.publicPlayerId, 'fish')">
          🐟 Fish Collection
          <span class="tab-count" id="fish-tab-count">${stats.categories.fish.discovered}/${stats.categories.fish.total}</span>
        </button>
        <button class="tab-btn" data-tab="mining" onclick="switchTab('mining')" onmouseenter="prefetchCategory(state.publicPlayerId, 'mining')" onfocus="prefetchCategory(state.publicPlayerId, 'mining')">
          ⛏️ Mining Collection
          <span class="tab-count" id="mining-tab-count">${stats.categories.mining.discovered}/${stats.categories.mining.total}</span>
        </button>
        <button class="tab-btn" data-tab="chest" onclick="switchTab('chest')" onmouseenter="prefetchCategory(state.publicPlayerId, 'chest')" onfocus="prefetchCategory(state.publicPlayerId, 'chest')">
          📦 Mystery Chest Finds
          <span class="tab-count" id="chest-tab-count">${stats.categories.chest.discovered}/${stats.categories.chest.total}</span>
        </button>
        <button class="tab-btn" data-tab="achievements" onclick="switchTab('achievements')" onmouseenter="prefetchAchievements(state.publicPlayerId)" onfocus="prefetchAchievements(state.publicPlayerId)">
          🏆 Achievements
        </button>
        <button class="tab-btn" data-tab="fishfight" onclick="switchTab('fishfight')">
          ${state.currentUser ? '⚔️ Fish Fight' : '🔒 Fish Fight'}
        </button>
      `;
    }
  } else {
    // Full rebuild fallback if navigating from an error page
    const appEl = document.getElementById('app');
    const castleLevel = state.waterCastle ? Number(state.waterCastle.castleLevel || 0) : 0;
    appEl.innerHTML = `
      <header class="site-header">
        <div class="container header-inner">
          <a href="/" class="brand-logo" onclick="event.preventDefault(); navigate('/');">
            <div class="brand-icon">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#FFF" stroke-width="2.5"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
            </div>
            <div><span class="brand-text-accent">COLLECTION</span></div>
          </a>
          <div style="display:flex;align-items:center;gap:12px;">
            <a href="/fishfight" style="display:inline-flex;align-items:center;gap:6px;background:linear-gradient(135deg,rgba(216,60,83,0.2),rgba(216,60,83,0.05));border:1px solid rgba(216,60,83,0.5);color:#F87171;padding:6px 14px;border-radius:20px;font-size:0.8rem;font-weight:800;text-decoration:none;transition:all 0.2s ease;">
              <span>⚔️ 3D FISH FIGHT</span>
            </a>
            <div class="header-status-badge" id="sse-indicator">
              <span class="pulse-dot"></span> Live Sync Active
            </div>
            <div id="header-auth-container" class="header-auth-container"></div>
          </div>
        </div>
      </header>
      <main class="container page-main">
        <div id="profile-view">
          <section class="profile-hero">
            <div class="profile-identity">
              <div class="profile-avatar-wrap" id="profile-avatar-container">${avatarMarkup}</div>
              <div class="profile-meta">
                <h1 id="profile-hero-title">${escapeHtml(player.displayName)}</h1>
                <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-top:6px;">
                  <div class="profile-role-badge" style="margin-top:0;">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z"/></svg>
                    <span id="profile-role-text">${player.titleBadge || 'Collector'}</span>
                  </div>
                  <div class="profile-streak-badge" id="profile-streak-badge">
                    🔥 <span id="profile-hero-streak">${Number(player.attendanceStreak || 0)}</span> Stream Streak
                  </div>
                </div>
              </div>
            </div>
            <div class="profile-actions">
              <div class="profile-balance-widget">
                <span class="balance-badge-label">GOTI BALANCE</span>
                <span class="balance-badge-val" id="profile-hero-balance">${Number(player.balance || 0).toLocaleString()} GOTI</span>
              </div>
              <button class="btn-action" onclick="copyProfileLink()">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>
                <span id="copy-btn-text">Share Profile</span>
              </button>
            </div>
          </section>
          <section class="stats-grid" id="stats-grid-container"></section>
          <nav class="tabs-nav" id="category-tabs">
            <button class="tab-btn" data-tab="overview" onclick="switchTab('overview')">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline></svg>
              Overview
            </button>
            <button class="tab-btn" data-tab="water-castle" onclick="switchTab('water-castle')" onmouseenter="prefetchWaterCastle(state.publicPlayerId)" onfocus="prefetchWaterCastle(state.publicPlayerId)">
              🏰 WATER CASTLE
              <span class="tab-count" id="castle-tab-badge">Lv.${castleLevel}</span>
            </button>
            <button class="tab-btn" data-tab="fish" onclick="switchTab('fish')" onmouseenter="prefetchCategory(state.publicPlayerId, 'fish')" onfocus="prefetchCategory(state.publicPlayerId, 'fish')">
              🐟 Fish Collection
              <span class="tab-count" id="fish-tab-count">${stats.categories.fish.discovered}/${stats.categories.fish.total}</span>
            </button>
            <button class="tab-btn" data-tab="mining" onclick="switchTab('mining')" onmouseenter="prefetchCategory(state.publicPlayerId, 'mining')" onfocus="prefetchCategory(state.publicPlayerId, 'mining')">
              ⛏️ Mining Collection
              <span class="tab-count" id="mining-tab-count">${stats.categories.mining.discovered}/${stats.categories.mining.total}</span>
            </button>
            <button class="tab-btn" data-tab="chest" onclick="switchTab('chest')" onmouseenter="prefetchCategory(state.publicPlayerId, 'chest')" onfocus="prefetchCategory(state.publicPlayerId, 'chest')">
              📦 Mystery Chest Finds
              <span class="tab-count" id="chest-tab-count">${stats.categories.chest.discovered}/${stats.categories.chest.total}</span>
            </button>
            <button class="tab-btn" data-tab="achievements" onclick="switchTab('achievements')" onmouseenter="prefetchAchievements(state.publicPlayerId)" onfocus="prefetchAchievements(state.publicPlayerId)">
              🏆 Achievements
            </button>
            <button class="tab-btn" data-tab="fishfight" onclick="switchTab('fishfight')">
              ${state.currentUser ? '⚔️ Fish Fight' : '🔒 Fish Fight'}
            </button>
          </nav>
          <section id="tab-content"></section>
        </div>
      </main>
      <div class="modal-overlay" id="item-modal" onclick="closeModalOnBackdrop(event)">
        <div class="modal-box" id="modal-box"></div>
      </div>
    `;
    renderHeaderAuth();
  }

  updateStatsDom();
  updateSseIndicator();
}

function updateStreakDom() {
  const badge = document.getElementById('profile-streak-badge');
  const val = document.getElementById('profile-hero-streak');
  const streak = Number(state.player?.attendanceStreak || 0);
  if (val) val.textContent = streak;
  if (badge) badge.style.display = 'inline-flex';
}

function updateStatsDom() {
  const container = document.getElementById('stats-grid-container');
  if (!container || !state.stats) return;

  const { totalQuantity, uniqueItemTypes, categories } = state.stats;
  const wc = state.waterCastle;
  const wcLevel = wc ? Number(wc.castleLevel || 0) : 0;
  const wcPct = wc ? Number(wc.progressPercentage || 0) : 0;
  const wcSub = wc
    ? (wc.isMaxLevel ? 'Max Level Reached' : `${wc.currentUpgradeContribution.toLocaleString()} / ${wc.requiredGoti.toLocaleString()} GOTI`)
    : 'View Castle';
  const streak = Number(state.player?.attendanceStreak || 0);
  const longestStreak = Number(state.player?.longestAttendanceStreak || 0);

  container.innerHTML = `
    <!-- Public GOTI Balance -->
    <div class="stat-card balance-stat-card">
      <div class="stat-header">
        <span class="stat-label">GOTI BALANCE</span>
        <span class="stat-icon">🪙</span>
      </div>
      <div class="stat-value" id="stats-balance-val">${Number(state.player?.balance || 0).toLocaleString()}</div>
      <div class="stat-subtext">
        <span>🔥 Streak: ${streak} (Best: ${longestStreak})</span>
      </div>
    </div>

    <!-- Water Castle Card -->
    <div class="stat-card castle-stat-card" style="cursor: pointer;" onclick="switchTab('water-castle')" onmouseenter="prefetchWaterCastle(state.publicPlayerId)">
      <div class="stat-header">
        <span class="stat-label">WATER CASTLE</span>
        <span class="stat-icon">🏰</span>
      </div>
      <div class="stat-value">Level ${wcLevel}</div>
      <div class="stat-progress-bar">
        <div class="stat-progress-fill aqua" style="width: ${wcPct}%;"></div>
      </div>
      <div class="stat-subtext">
        <span>${wcSub}</span>
        <span style="color: #38BDF8;">Upgrade &rarr;</span>
      </div>
    </div>

    <!-- Fish Collection -->
    <div class="stat-card" style="cursor: pointer;" onclick="switchTab('fish')" onmouseenter="prefetchCategory(state.publicPlayerId, 'fish')">
      <div class="stat-header">
        <span class="stat-label">Fish Catalogue</span>
        <span class="stat-icon">🎣</span>
      </div>
      <div class="stat-value">${categories.fish.discovered} <span style="font-size: 1rem; color: var(--text-muted); font-weight: normal;">/ ${categories.fish.total}</span></div>
      <div class="stat-progress-bar">
        <div class="stat-progress-fill blue" style="width: ${categories.fish.completionPercentage}%;"></div>
      </div>
      <div class="stat-subtext">
        <span>${categories.fish.completionPercentage}% complete</span>
        <span style="color: #60A5FA;">View Fish &rarr;</span>
      </div>
    </div>

    <!-- Mining Collection -->
    <div class="stat-card" style="cursor: pointer;" onclick="switchTab('mining')" onmouseenter="prefetchCategory(state.publicPlayerId, 'mining')">
      <div class="stat-header">
        <span class="stat-label">Mining Minerals</span>
        <span class="stat-icon">💎</span>
      </div>
      <div class="stat-value">${categories.mining.discovered} <span style="font-size: 1rem; color: var(--text-muted); font-weight: normal;">/ ${categories.mining.total}</span></div>
      <div class="stat-progress-bar">
        <div class="stat-progress-fill emerald" style="width: ${categories.mining.completionPercentage}%;"></div>
      </div>
      <div class="stat-subtext">
        <span>${categories.mining.completionPercentage}% complete</span>
        <span style="color: #34D399;">View Mining &rarr;</span>
      </div>
    </div>
  `;

  // Update tab counters
  const castleBadge = document.getElementById('castle-tab-badge');
  if (castleBadge) castleBadge.textContent = `Lv.${wcLevel}`;
  const fishCount = document.getElementById('fish-tab-count');
  if (fishCount) fishCount.textContent = `${categories.fish.discovered}/${categories.fish.total}`;
  const miningCount = document.getElementById('mining-tab-count');
  if (miningCount) miningCount.textContent = `${categories.mining.discovered}/${categories.mining.total}`;
  const chestCount = document.getElementById('chest-tab-count');
  if (chestCount) chestCount.textContent = `${categories.chest.discovered}/${categories.chest.total}`;
}

function updateActiveTabButton() {
  const buttons = document.querySelectorAll('.tab-btn');
  buttons.forEach(btn => {
    if (btn.getAttribute('data-tab') === state.activeTab) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
  });
}

window.switchTab = function(tabName) {
  state.activeTab = tabName;
  const path = tabName === 'overview' ? `/u/${state.publicPlayerId}` : `/u/${state.publicPlayerId}/${tabName}`;
  window.history.pushState({}, '', path);
  updateActiveTabButton();
  loadCurrentTab();
};

/* ==========================================================================
   RENDERERS — OVERVIEW TAB
   ========================================================================== */

function renderOverviewTab() {
  const tabContent = document.getElementById('tab-content');
  if (!tabContent) return;

  const { stats, recentActivity } = state;

  const recentListMarkup = (recentActivity && recentActivity.length > 0)
    ? recentActivity.map(act => {
        const isFound = act.eventType === 'found';
        const deltaStr = isFound ? `+${act.quantityDelta}` : `${act.quantityDelta}`;
        const timeAgo = formatTimeAgo(act.occurredAt);

        return `
          <div style="display: flex; align-items: center; justify-content: space-between; padding: 12px 14px; background: var(--bg-card); border: 1px solid var(--border-subtle); border-radius: var(--radius-sm);">
            <div style="display: flex; align-items: center; gap: 12px;">
              <img src="${act.item.imageUrl}" loading="lazy" decoding="async" style="width: 40px; height: 40px; border-radius: 6px; border: 1px solid ${act.item.rarity.color};" onerror="this.src='/assets/items/fallback_item.svg'"/>
              <div>
                <div style="font-weight: 700; font-size: 0.95rem; color: #F4F4F6;">${escapeHtml(act.item.name)}</div>
                <div style="font-size: 0.75rem; color: ${act.item.rarity.color}; text-transform: uppercase;">${act.item.rarity.name} · ${act.source}</div>
              </div>
            </div>
            <div style="text-align: right;">
              <span style="font-weight: 700; color: ${isFound ? '#10B981' : '#EF4444'}; font-size: 0.95rem;">${deltaStr}</span>
              <div style="font-size: 0.7rem; color: var(--text-muted);">${timeAgo}</div>
            </div>
          </div>
        `;
      }).join('')
    : `<div style="color: var(--text-muted); font-size: 0.9rem; padding: 20px 0;">No recent collection activity yet.</div>`;

  tabContent.innerHTML = `
    <div style="display: grid; grid-template-columns: 1fr; gap: 24px;">
      <!-- Overall Progress Summary -->
      <div style="background: var(--bg-card); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); padding: 24px;">
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px;">
          <h3 style="font-size: 1.3rem;">Master Collection Progress</h3>
          <span style="font-family: var(--font-heading); font-size: 1.5rem; font-weight: 700; color: var(--accent-crimson);">${stats.overallCompletionPercentage}%</span>
        </div>
        <p style="color: var(--text-secondary); font-size: 0.85rem; margin-bottom: 16px;">
          Calculated across all ${stats.categories.fish.total + stats.categories.mining.total + stats.categories.chest.total} active game collectibles. Selling your final copy of an item will dynamically update progress.
        </p>
        <div class="stat-progress-bar" style="height: 10px;">
          <div class="stat-progress-fill crimson" style="width: ${stats.overallCompletionPercentage}%;"></div>
        </div>
      </div>

      <!-- Recent Collection Activity Feed -->
      <div style="background: var(--bg-elevated); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); padding: 24px;">
        <h3 style="font-size: 1.25rem; margin-bottom: 16px; display: flex; align-items: center; gap: 8px;">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
          Recent Activity
        </h3>
        <div style="display: flex; flex-direction: column; gap: 10px;">
          ${recentListMarkup}
        </div>
      </div>
    </div>
  `;
}

/* ==========================================================================
   RENDERERS — COLLECTION ITEMS GRID & TOOLBAR
   ========================================================================== */

function renderCollectionItems(collectionData, searchQuery = '') {
  const tabContent = document.getElementById('tab-content');
  if (!tabContent) return;

  const { category, summary, items } = collectionData;

  // Filter in client for instant search
  let displayItems = items;
  if (searchQuery) {
    const q = searchQuery.toLowerCase();
    displayItems = displayItems.filter(i => i.name.toLowerCase().includes(q) || i.description.toLowerCase().includes(q));
  }

  const itemsGridMarkup = displayItems.length > 0
    ? displayItems.map(item => {
        const isDiscovered = item.isDiscovered;
        const cardClass = isDiscovered ? 'item-card discovered' : 'item-card undiscovered';
        const qtyMarkup = isDiscovered
          ? `<span class="qty-badge">×${item.quantity}</span>`
          : `<span class="qty-badge" style="opacity:0.6;">Locked</span>`;

        return `
          <div class="${cardClass}" style="--rarity-color: ${item.rarityColor};" onclick="openItemModal('${item.id}')">
            <div class="item-art-wrap">
              <img src="${item.imageUrl}" class="item-art-img" alt="${item.name}" loading="lazy" decoding="async" onerror="this.src='/assets/items/fallback_item.svg';"/>
              ${qtyMarkup}
              ${!isDiscovered ? '<div class="lock-overlay"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg></div>' : ''}
            </div>
            <div class="item-info">
              <div class="item-header">
                <span class="item-name" title="${escapeHtml(item.name)}">${escapeHtml(item.name)}</span>
              </div>
              <div style="display: flex; align-items: center; justify-content: space-between; margin-top: 2px;">
                <span class="rarity-pill" style="color: ${item.rarityColor}; border-color: ${item.rarityColor};">${item.rarityName}</span>
                <span style="font-size: 0.75rem; color: var(--text-muted);">${item.category}</span>
              </div>
              <p class="item-desc">${isDiscovered ? escapeHtml(item.description) : 'Undiscovered item. Play chat games to discover this collectible.'}</p>
            </div>
          </div>
        `;
      }).join('')
    : `<div class="empty-state" style="grid-column: 1 / -1;">
        <h3>No Collectibles Found</h3>
        <p>No items match your active search or filters. Try resetting the filters above.</p>
       </div>`;

  // If toolbar and search input already exist, update only grid to preserve user input focus
  const existingGrid = document.getElementById('items-grid-container');
  const countDisplay = document.getElementById('items-count-display');
  if (existingGrid && document.getElementById('item-search-input')) {
    existingGrid.innerHTML = itemsGridMarkup;
    if (countDisplay) countDisplay.textContent = displayItems.length;

    // Synchronize active rarity pill buttons
    const pills = document.querySelectorAll('#rarity-filter-group .filter-pill');
    pills.forEach((p) => {
      const pRarity = p.getAttribute('data-rarity') || p.textContent.toLowerCase().trim();
      if (pRarity === state.filters.rarity) {
        p.classList.add('active');
      } else {
        p.classList.remove('active');
      }
    });

    // Synchronize completion percentage
    const compEl = document.getElementById('category-completion-display');
    if (compEl && summary) {
      compEl.textContent = `${summary.completionPercentage}% Complete`;
    }

    // Synchronize dropdown selectors
    const statusSelect = document.getElementById('filter-status-select');
    if (statusSelect && statusSelect.value !== state.filters.status) {
      statusSelect.value = state.filters.status;
    }
    const sortSelect = document.getElementById('filter-sort-select');
    if (sortSelect && sortSelect.value !== state.filters.sort) {
      sortSelect.value = state.filters.sort;
    }

    return;
  }

  tabContent.innerHTML = `
    <!-- Toolbar Controls -->
    <div class="toolbar-wrap">
      <div class="search-box">
        <span class="search-icon">🔍</span>
        <input type="text" id="item-search-input" placeholder="Search by item name..." value="${escapeHtml(state.filters.search)}" oninput="handleSearchInput(this.value)" />
      </div>

      <!-- Rarity Filters -->
      <div class="filter-group" id="rarity-filter-group">
        <button type="button" class="filter-pill ${state.filters.rarity === 'all' ? 'active' : ''}" data-rarity="all" onclick="setRarityFilter('all')">All</button>
        <button type="button" class="filter-pill ${state.filters.rarity === 'common' ? 'active' : ''}" data-rarity="common" onclick="setRarityFilter('common')">Common</button>
        <button type="button" class="filter-pill ${state.filters.rarity === 'uncommon' ? 'active' : ''}" data-rarity="uncommon" onclick="setRarityFilter('uncommon')">Uncommon</button>
        <button type="button" class="filter-pill ${state.filters.rarity === 'rare' ? 'active' : ''}" data-rarity="rare" onclick="setRarityFilter('rare')">Rare</button>
        <button type="button" class="filter-pill ${state.filters.rarity === 'epic' ? 'active' : ''}" data-rarity="epic" onclick="setRarityFilter('epic')">Epic</button>
        <button type="button" class="filter-pill ${state.filters.rarity === 'legendary' ? 'active' : ''}" data-rarity="legendary" onclick="setRarityFilter('legendary')">Legendary</button>
        <button type="button" class="filter-pill ${state.filters.rarity === 'mythic' ? 'active' : ''}" data-rarity="mythic" onclick="setRarityFilter('mythic')">Mythic</button>
      </div>

      <!-- Discovery & Sorting -->
      <div style="display: flex; gap: 8px;">
        <select class="sort-select" id="filter-status-select" onchange="setStatusFilter(this.value)">
          <option value="all" ${state.filters.status === 'all' ? 'selected' : ''}>All Discovery</option>
          <option value="discovered" ${state.filters.status === 'discovered' ? 'selected' : ''}>Discovered Only</option>
          <option value="undiscovered" ${state.filters.status === 'undiscovered' ? 'selected' : ''}>Undiscovered Only</option>
        </select>

        <select class="sort-select" id="filter-sort-select" onchange="setSortOrder(this.value)">
          <option value="rarity" ${state.filters.sort === 'rarity' ? 'selected' : ''}>Sort by Rarity</option>
          <option value="quantity" ${state.filters.sort === 'quantity' ? 'selected' : ''}>Sort by Quantity</option>
          <option value="name" ${state.filters.sort === 'name' ? 'selected' : ''}>Sort by Name</option>
        </select>
      </div>
    </div>

    <!-- Category Progress Strip -->
    <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 16px; padding: 0 4px;">
      <span style="font-size: 0.9rem; color: var(--text-secondary);">
        Showing <strong style="color: var(--text-main);" id="items-count-display">${displayItems.length}</strong> items (${summary.discovered} discovered / ${summary.total} total in catalogue)
      </span>
      <span style="font-size: 0.85rem; font-weight: 700; color: var(--accent-crimson);" id="category-completion-display">${summary.completionPercentage}% Complete</span>
    </div>

    <!-- Cards Grid -->
    <div class="items-grid" id="items-grid-container">
      ${itemsGridMarkup}
    </div>
  `;
}

window.handleSearchInput = function(val) {
  state.filters.search = val;
  if (state.collection) {
    renderCollectionItems(state.collection, val);
  }
};

window.setRarityFilter = function(rarity) {
  // If user clicks the currently active filter, toggle back to 'all'
  if (state.filters.rarity === rarity && rarity !== 'all') {
    state.filters.rarity = 'all';
  } else {
    state.filters.rarity = rarity;
  }

  // Instant 0ms visual toggle on buttons
  const pills = document.querySelectorAll('#rarity-filter-group .filter-pill');
  pills.forEach((p) => {
    const pRarity = p.getAttribute('data-rarity') || p.textContent.toLowerCase().trim();
    if (pRarity === state.filters.rarity) {
      p.classList.add('active');
    } else {
      p.classList.remove('active');
    }
  });

  loadCollectionCategory(state.publicPlayerId, state.activeTab, false);
};

window.setStatusFilter = function(status) {
  state.filters.status = status;
  loadCollectionCategory(state.publicPlayerId, state.activeTab, false);
};

window.setSortOrder = function(sort) {
  state.filters.sort = sort;
  loadCollectionCategory(state.publicPlayerId, state.activeTab, false);
};

/* ==========================================================================
   RENDERERS — ACHIEVEMENTS TAB
   ========================================================================== */

function renderAchievementsTab(data) {
  const tabContent = document.getElementById('tab-content');
  if (!tabContent) return;

  const { unlockedCount, totalCount, achievements } = data;

  const cardsMarkup = achievements.map(ach => {
    const isUnlocked = ach.isUnlocked;
    const cardClass = isUnlocked ? 'achievement-card unlocked' : 'achievement-card locked';
    const dateStr = isUnlocked && ach.unlockedAt ? `Unlocked ${formatDate(ach.unlockedAt)}` : 'Locked';

    return `
      <div class="${cardClass}">
        <div class="achievement-badge-wrap">
          <img src="${ach.badgeIcon}" alt="${ach.name}" loading="lazy" decoding="async" onerror="this.src='/assets/badges/fallback_badge.svg';"/>
        </div>
        <div class="achievement-details">
          <h4>${escapeHtml(ach.name)}</h4>
          <p>${escapeHtml(ach.description)}</p>
          <div class="achievement-status-tag ${isUnlocked ? 'unlocked' : 'locked'}">
            ${isUnlocked ? '✓ ' + dateStr : '🔒 Incomplete'}
          </div>
        </div>
      </div>
    `;
  }).join('');

  tabContent.innerHTML = `
    <div style="background: var(--bg-card); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); padding: 20px; margin-bottom: 24px; display: flex; align-items: center; justify-content: space-between;">
      <div>
        <h3 style="font-size: 1.25rem;">Earned Badges & Titles</h3>
        <p style="color: var(--text-secondary); font-size: 0.85rem; margin-top: 4px;">
          Badges reflect your current active inventory. If you sell items and drop below a milestone, badges can be revoked automatically by the bot.
        </p>
      </div>
      <div style="text-align: right;">
        <span style="font-family: var(--font-heading); font-size: 1.75rem; font-weight: 700; color: var(--accent-crimson);">${unlockedCount} / ${totalCount}</span>
        <div style="font-size: 0.75rem; color: var(--text-muted);">Unlocked</div>
      </div>
    </div>

    <div class="achievements-grid">
      ${cardsMarkup}
    </div>
  `;
}

/* ==========================================================================
   RENDERERS — WATER CASTLE SECTION & SKELETON LOADER
   ========================================================================== */

function renderWaterCastleSkeleton() {
  return `
    <section class="wc-section" id="water-castle-section" aria-label="Loading Water Castle" aria-busy="true">
      <div class="wc-hero-card">
        <div class="wc-visual-stage" style="border-color: rgba(56, 189, 248, 0.25);">
          <div class="wc-skeleton-stage">
            <div class="pulse-dot" style="background:#38BDF8;width:14px;height:14px;"></div>
          </div>
        </div>

        <div>
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;margin-bottom:12px;">
            <div class="wc-skeleton" style="width:190px;height:26px;border-radius:9999px;"></div>
            <div class="wc-skeleton" style="width:170px;height:26px;border-radius:var(--radius-sm);"></div>
          </div>
          <div class="wc-skeleton" style="width:55%;height:32px;margin-bottom:10px;"></div>
          <div class="wc-skeleton" style="width:85%;height:18px;margin-bottom:20px;"></div>

          <div class="wc-metrics-grid">
            <div class="wc-metric-box" style="padding:14px;">
              <div class="wc-skeleton" style="width:50%;height:12px;margin-bottom:8px;"></div>
              <div class="wc-skeleton" style="width:75%;height:22px;"></div>
            </div>
            <div class="wc-metric-box" style="padding:14px;">
              <div class="wc-skeleton" style="width:50%;height:12px;margin-bottom:8px;"></div>
              <div class="wc-skeleton" style="width:75%;height:22px;"></div>
            </div>
            <div class="wc-metric-box" style="padding:14px;">
              <div class="wc-skeleton" style="width:50%;height:12px;margin-bottom:8px;"></div>
              <div class="wc-skeleton" style="width:75%;height:22px;"></div>
            </div>
            <div class="wc-metric-box" style="padding:14px;">
              <div class="wc-skeleton" style="width:50%;height:12px;margin-bottom:8px;"></div>
              <div class="wc-skeleton" style="width:75%;height:22px;"></div>
            </div>
          </div>

          <div class="wc-progress-header" style="margin-top:16px;">
            <div class="wc-skeleton" style="width:180px;height:14px;"></div>
            <div class="wc-skeleton" style="width:55px;height:20px;"></div>
          </div>
          <div class="wc-progress-track">
            <div class="wc-skeleton" style="width:100%;height:100%;border-radius:9999px;"></div>
          </div>

          <div class="wc-chat-guide-panel" style="margin-top:18px;padding:16px;">
            <div class="wc-skeleton" style="width:35%;height:18px;margin-bottom:12px;"></div>
            <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(180px, 1fr));gap:10px;">
              <div class="wc-skeleton" style="height:62px;"></div>
              <div class="wc-skeleton" style="height:62px;"></div>
              <div class="wc-skeleton" style="height:62px;"></div>
            </div>
          </div>
        </div>
      </div>

      <div class="wc-two-col">
        <div class="wc-panel">
          <div class="wc-skeleton" style="width:45%;height:22px;margin-bottom:16px;"></div>
          <div style="display:flex;flex-direction:column;gap:8px;">
            <div class="wc-skeleton" style="height:48px;"></div>
            <div class="wc-skeleton" style="height:48px;"></div>
            <div class="wc-skeleton" style="height:48px;"></div>
          </div>
        </div>
        <div class="wc-panel">
          <div class="wc-skeleton" style="width:45%;height:22px;margin-bottom:16px;"></div>
          <div style="display:flex;flex-direction:column;gap:8px;">
            <div class="wc-skeleton" style="height:48px;"></div>
            <div class="wc-skeleton" style="height:48px;"></div>
            <div class="wc-skeleton" style="height:48px;"></div>
          </div>
        </div>
      </div>

      <div class="wc-panel">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px;">
          <div class="wc-skeleton" style="width:40%;height:22px;"></div>
          <div class="wc-skeleton" style="width:25%;height:14px;"></div>
        </div>
        <div class="wc-roadmap-grid">
          ${Array.from({ length: 8 }).map(() => `
            <div class="wc-tier-card" style="padding:12px;">
              <div class="wc-skeleton-tier-thumb"></div>
              <div class="wc-skeleton" style="width:55%;height:16px;margin-top:8px;"></div>
              <div class="wc-skeleton" style="width:85%;height:12px;margin-top:4px;"></div>
              <div class="wc-skeleton" style="width:45%;height:12px;margin-top:4px;"></div>
            </div>
          `).join('')}
        </div>
      </div>
    </section>
  `;
}

function prefetchWaterCastle(publicPlayerId) {
  if (!publicPlayerId) return;
  const cacheKey = `${publicPlayerId}:water-castle`;
  if (state.tabCache[cacheKey]) return;
  fetchWaterCastleData(publicPlayerId, cacheKey, false);
}

async function loadWaterCastleSection(publicPlayerId, showLoading = true) {
  const tabContent = document.getElementById('tab-content');
  if (!tabContent || !publicPlayerId) return;

  const cacheKey = `${publicPlayerId}:water-castle`;

  // 1. Instant 0ms Render from in-memory cache
  if (state.tabCache[cacheKey]) {
    renderWaterCastleSection(state.tabCache[cacheKey]);
    // Silent background revalidation without wiping the screen
    fetchWaterCastleData(publicPlayerId, cacheKey, false);
    return;
  }

  // 2. If waterCastle object is already available with levels, render instantly
  if (state.waterCastle && state.waterCastle.levels && state.waterCastle.levels.length > 0) {
    renderWaterCastleSection(state.waterCastle);
    fetchWaterCastleData(publicPlayerId, cacheKey, false);
    return;
  }

  // 3. First load: Render high-fidelity skeleton immediately with 0ms delay
  if (showLoading) {
    tabContent.innerHTML = renderWaterCastleSkeleton();
  }

  await fetchWaterCastleData(publicPlayerId, cacheKey, true);
}

async function fetchWaterCastleData(publicPlayerId, cacheKey, updateDomOnSuccess = true) {
  try {
    const earlyWc = consumeEarlyTabPromise(`${publicPlayerId}:water-castle`);
    const [wcRes, econRes, txRes] = await Promise.all([
      earlyWc || fetch(`/api/public/players/${encodeURIComponent(publicPlayerId)}/water-castle`),
      state.economyInfo ? Promise.resolve(null) : fetch('/api/public/economy'),
      fetch(`/api/public/players/${encodeURIComponent(publicPlayerId)}/transactions?limit=12`)
    ]);

    if (!wcRes.ok) {
      throw new Error('Could not load Water Castle data.');
    }

    const wcData = await wcRes.json();
    if (wcData.player) {
      state.player = { ...(state.player || {}), ...wcData.player };
    }
    state.waterCastle = wcData.waterCastle;
    state.tabCache[cacheKey] = wcData.waterCastle;

    if (econRes && econRes.ok) {
      state.economyInfo = await econRes.json();
    }
    if (txRes && txRes.ok) {
      const txJson = await txRes.json();
      state.transactions = txJson.transactions || [];
    }

    updateStatsDom();
    updateStreakDom();
    const heroBal = document.getElementById('profile-hero-balance');
    if (heroBal && state.player) {
      heroBal.textContent = Number(state.player.balance || 0).toLocaleString() + ' GOTI';
    }

    // Preload hero castle image into browser memory so there is no pop-in flash
    if (wcData.waterCastle?.castleImage) {
      const img = new Image();
      img.src = wcData.waterCastle.castleImage;
    }

    if (updateDomOnSuccess && state.activeTab === 'water-castle') {
      renderWaterCastleSection(state.waterCastle);
    }
  } catch (err) {
    if (updateDomOnSuccess && state.activeTab === 'water-castle') {
      const tabContent = document.getElementById('tab-content');
      if (tabContent) {
        tabContent.innerHTML = `<div class="empty-state"><h3>Water Castle Unavailable</h3><p>${escapeHtml(err.message)}</p></div>`;
      }
    }
  }
}

function renderWaterCastleSection(wc) {
  const tabContent = document.getElementById('tab-content');
  if (!tabContent || !wc) return;

  const balance = Number(wc.balance ?? state.player?.balance ?? 0);
  const level = Number(wc.castleLevel || 0);
  const maxLevel = Number(wc.maxLevel || 50);
  const required = Number(wc.requiredGoti || 0);
  const contributed = Number(wc.currentUpgradeContribution || 0);
  const remaining = Number(wc.remainingGoti || 0);
  const progressPct = Number(wc.progressPercentage || 0);
  const fallbackImg = wc.fallbackImage || '/assets/castles/fallback_castle.svg';
  const streak = Number(state.player?.attendanceStreak || 0);
  const longestStreak = Number(state.player?.longestAttendanceStreak || 0);

  const flashClass = state.castleUpgradedFlash ? 'upgraded-flash' : '';
  state.castleUpgradedFlash = false;

  const maxFillable = Math.min(balance, remaining);
  const q25 = Math.max(1, Math.min(maxFillable, Math.floor(remaining * 0.25)));
  const q50 = Math.max(1, Math.min(maxFillable, Math.floor(remaining * 0.5)));

  const contribHistory = (wc.recentContributions && wc.recentContributions.length > 0)
    ? wc.recentContributions.map((c) => `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;background:var(--bg-deep);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);">
          <div>
            <div style="font-weight:700;font-size:0.9rem;color:${c.upgraded ? '#38BDF8' : 'var(--text-main)'};">
              ${c.upgraded ? `🏰 Upgraded Lv.${c.levelBefore} → Lv.${c.levelAfter}` : `💧 Contributed toward Lv.${c.levelBefore + 1}`}
            </div>
            <div style="font-size:0.75rem;color:var(--text-muted);">${c.source.toUpperCase()} · ${formatTimeAgo(c.createdAt)}</div>
          </div>
          <div style="font-family:var(--font-heading);font-weight:700;color:#FCA5A5;">-${Number(c.amount).toLocaleString()} GOTI</div>
        </div>
      `).join('')
    : '<div style="color:var(--text-muted);font-size:0.88rem;padding:12px 0;">No contributions yet. Enter an amount above to begin upgrading your Water Castle!</div>';

  const txMarkup = (state.transactions && state.transactions.length > 0)
    ? state.transactions.map((t) => {
        const pos = t.amountDelta > 0;
        return `
          <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;background:var(--bg-deep);border:1px solid var(--border-subtle);border-radius:var(--radius-sm);">
            <div>
              <div style="font-weight:600;font-size:0.88rem;color:var(--text-main);">${escapeHtml(t.detail || t.txType)}</div>
              <div style="font-size:0.74rem;color:var(--text-muted);">${escapeHtml(t.txType)} · ${escapeHtml(t.source)} · ${formatTimeAgo(t.createdAt)}</div>
            </div>
            <div style="font-family:var(--font-heading);font-weight:700;color:${pos ? '#34D399' : '#FCA5A5'};">${pos ? '+' : ''}${Number(t.amountDelta).toLocaleString()} GOTI</div>
          </div>
        `;
      }).join('')
    : '<div style="color:var(--text-muted);font-size:0.88rem;padding:12px 0;">No GOTI ledger entries recorded yet.</div>';

  const levelsRoadmap = (wc.levels || []).map((lvl) => {
    const isCurrent = lvl.level === level;
    const isDone = lvl.level < level;
    return `
      <div class="wc-tier-card ${isCurrent ? 'current' : isDone ? 'completed' : ''}">
        <div class="wc-tier-img-box">
          <img src="${escapeHtml(lvl.castleImage)}" alt="Water Castle Level ${lvl.level}" loading="lazy" decoding="async" width="150" height="200" onerror="this.onerror=null;this.src='${escapeHtml(fallbackImg)}';"/>
        </div>
        <div style="font-family:var(--font-heading);font-weight:700;font-size:0.95rem;margin-top:6px;color:${isCurrent ? '#7DD3FC' : 'var(--text-main)'};">
          Level ${lvl.level}
        </div>
        <div style="font-size:0.75rem;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escapeHtml(lvl.title)}">${escapeHtml(lvl.title)}</div>
        <div style="font-size:0.74rem;margin-top:4px;color:${isDone ? '#34D399' : 'var(--text-muted)'};">
          ${isDone ? '✓ Completed' : (lvl.level >= maxLevel ? 'Max Tier' : `Next: ${Number(lvl.requiredGoti).toLocaleString()} GOTI`)}
        </div>
      </div>
    `;
  }).join('');

  tabContent.innerHTML = `
    <section class="wc-section" id="water-castle-section" aria-label="Water Castle">
      <div class="wc-hero-card">
        <div class="wc-visual-stage ${flashClass}" id="wc-visual-stage">
          <img id="wc-castle-image" src="${escapeHtml(wc.castleImage)}" alt="Water Castle Level ${level}" class="wc-castle-img"
               fetchpriority="high" decoding="async" width="300" height="400"
               onerror="this.onerror=null;this.src='${escapeHtml(fallbackImg)}';"/>
        </div>

        <div>
          <div style="display:flex;flex-wrap:wrap;align-items:center;gap:10px;">
            <span class="wc-level-pill" id="wc-level-heading">WATER CASTLE — LEVEL ${level}</span>
            <span class="profile-streak-badge">🔥 Attendance Streak: ${streak} (Best: ${longestStreak})</span>
          </div>
          <h2 class="wc-title" id="wc-castle-title">${escapeHtml(wc.title)}</h2>
          <p class="wc-subtitle">${escapeHtml(wc.description || 'Contribute GOTI to reinforce and evolve your personal Water Castle.')}</p>

          <div class="wc-metrics-grid">
            <div class="wc-metric-box">
              <span class="wc-metric-label">Your GOTI Balance</span>
              <span class="wc-metric-val" id="wc-player-balance" style="color:#FBBF24;">${balance.toLocaleString()} GOTI</span>
            </div>
            <div class="wc-metric-box">
              <span class="wc-metric-label">Contributed</span>
              <span class="wc-metric-val" id="wc-contributed-val" style="color:#38BDF8;">${contributed.toLocaleString()} GOTI</span>
            </div>
            <div class="wc-metric-box">
              <span class="wc-metric-label">Required (Next Lv)</span>
              <span class="wc-metric-val" id="wc-required-val">${wc.isMaxLevel ? 'MAX' : required.toLocaleString() + ' GOTI'}</span>
            </div>
            <div class="wc-metric-box">
              <span class="wc-metric-label">Remaining</span>
              <span class="wc-metric-val" id="wc-remaining-val" style="color:#FFA5B2;">${wc.isMaxLevel ? '0 GOTI' : remaining.toLocaleString() + ' GOTI'}</span>
            </div>
          </div>

          <div class="wc-progress-header">
            <span style="color:var(--text-secondary);">Upgrade Progress ${wc.isMaxLevel ? '(Maximum Level)' : `to Level ${level + 1}`}</span>
            <strong id="wc-progress-pct" style="font-family:var(--font-heading);font-size:1.2rem;color:#38BDF8;">${progressPct.toFixed(2)}%</strong>
          </div>
          <div class="wc-progress-track" role="progressbar" aria-valuenow="${progressPct}" aria-valuemin="0" aria-valuemax="100">
            <div class="wc-progress-fill" id="wc-progress-bar" style="width:${progressPct}%;"></div>
          </div>

          ${wc.isMaxLevel ? `
            <div class="wc-chat-guide-panel">
              <strong style="color:#34D399;font-size:1.05rem;">🏆 Maximum Water Castle Level Achieved!</strong>
              <p style="color:var(--text-secondary);font-size:0.88rem;margin:6px 0 0;">
                Total GOTI invested: <strong>${Number(wc.totalGotiSpent || 0).toLocaleString()} GOTI</strong>. Stay tuned for future castle tiers!
              </p>
            </div>
          ` : `
            <div class="wc-chat-guide-panel">
              <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;">
                <div style="font-size:1.4rem;line-height:1;">💬</div>
                <h4 style="margin:0;font-size:1.05rem;color:var(--text-main);font-family:var(--font-heading);letter-spacing:0.5px;">UPGRADE VIA STREAM CHAT</h4>
              </div>
              <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(180px, 1fr));gap:10px;">
                <div style="background:var(--bg-deep);padding:10px 14px;border-radius:var(--radius-sm);border:1px solid var(--border-subtle);">
                  <div style="font-size:0.74rem;color:var(--text-muted);margin-bottom:4px;text-transform:uppercase;letter-spacing:0.5px;">Check Castle Level</div>
                  <code style="color:var(--accent-crimson);font-size:0.95rem;font-weight:700;">!castle</code>
                  <div style="font-size:0.72rem;color:var(--text-secondary);margin-top:2px;">Check level &amp; progress</div>
                </div>
                <div style="background:var(--bg-deep);padding:10px 14px;border-radius:var(--radius-sm);border:1px solid var(--border-subtle);">
                  <div style="font-size:0.74rem;color:var(--text-muted);margin-bottom:4px;text-transform:uppercase;letter-spacing:0.5px;">Upgrade / Donate Amount</div>
                  <code style="color:var(--accent-crimson);font-size:0.95rem;font-weight:700;">!castle &lt;amount&gt;</code>
                  <div style="font-size:0.72rem;color:var(--text-secondary);margin-top:2px;">e.g. <code>!castle 5000</code> or <code>!castle 5k</code></div>
                </div>
                <div style="background:var(--bg-deep);padding:10px 14px;border-radius:var(--radius-sm);border:1px solid var(--border-subtle);">
                  <div style="font-size:0.74rem;color:var(--text-muted);margin-bottom:4px;text-transform:uppercase;letter-spacing:0.5px;">Donate All GOTI</div>
                  <code style="color:var(--accent-crimson);font-size:0.95rem;font-weight:700;">!castleall</code>
                  <div style="font-size:0.72rem;color:var(--text-secondary);margin-top:2px;">Contribute full remaining/balance</div>
                </div>
              </div>
            </div>
          `}
        </div>
      </div>

      <div class="wc-two-col">
        <div class="wc-panel">
          <h3 style="font-size:1.2rem;margin-bottom:12px;">🏰 Castle Contribution History</h3>
          <div style="display:flex;flex-direction:column;gap:8px;max-height:320px;overflow-y:auto;">
            ${contribHistory}
          </div>
        </div>
        <div class="wc-panel">
          <h3 style="font-size:1.2rem;margin-bottom:12px;">📜 GOTI Transaction Ledger</h3>
          <div style="display:flex;flex-direction:column;gap:8px;max-height:320px;overflow-y:auto;">
            ${txMarkup}
          </div>
        </div>
      </div>

      <div class="wc-panel">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
          <h3 style="font-size:1.25rem;">Water Castle Progression Tiers (Levels 0 – ${maxLevel})</h3>
          <span style="font-size:0.82rem;color:var(--text-secondary);">Each level unlocks a new visual castle design</span>
        </div>
        <div class="wc-roadmap-grid">
          ${levelsRoadmap}
        </div>
      </div>
    </section>
  `;
}

/* ==========================================================================
   MODAL DIALOG (ITEM DETAIL)
   ========================================================================== */

window.openItemModal = function(itemId) {
  if (!state.collection || !state.collection.items) return;
  const item = state.collection.items.find(i => i.id === itemId);
  if (!item) return;

  const modal = document.getElementById('item-modal');
  const box = document.getElementById('modal-box');
  if (!modal || !box) return;

  const firstFound = item.firstFoundAt ? formatDate(item.firstFoundAt) : 'Never';
  const lastFound = item.lastFoundAt ? formatDate(item.lastFoundAt) : 'Never';

  box.innerHTML = `
    <button class="modal-close-btn" onclick="closeModal()">✕</button>
    <div style="text-align: center; margin-bottom: 16px;">
      <div style="width: 120px; height: 120px; margin: 0 auto 12px; border-radius: 12px; border: 2px solid ${item.rarityColor}; overflow: hidden; background: #0E0F14; box-shadow: 0 0 20px ${item.rarityColor}40;">
        <img src="${item.imageUrl}" style="width: 100%; height: 100%; object-fit: contain;" onerror="this.src='/assets/items/fallback_item.svg';"/>
      </div>
      <h2 style="font-size: 1.5rem; margin-bottom: 4px;">${escapeHtml(item.name)}</h2>
      <div style="display: inline-block; padding: 2px 10px; border-radius: 4px; font-size: 0.75rem; font-weight: 700; text-transform: uppercase; color: ${item.rarityColor}; border: 1px solid ${item.rarityColor};">
        ${item.rarityName} Tier
      </div>
    </div>

    <p style="color: var(--text-secondary); font-size: 0.9rem; line-height: 1.5; text-align: center; margin-bottom: 20px;">
      ${item.isDiscovered ? escapeHtml(item.description) : 'You have not discovered this item yet. Play chat games to find it!'}
    </p>

    <div style="background: var(--bg-deep); border: 1px solid var(--border-subtle); border-radius: var(--radius-sm); padding: 14px; font-size: 0.85rem; display: flex; flex-direction: column; gap: 8px;">
      <div style="display: flex; justify-content: space-between;">
        <span style="color: var(--text-muted);">Current Quantity Owned:</span>
        <strong style="color: #F4F4F6;">×${item.quantity}</strong>
      </div>
      <div style="display: flex; justify-content: space-between;">
        <span style="color: var(--text-muted);">Game Category:</span>
        <span style="color: #F4F4F6; text-transform: capitalize;">${item.category}</span>
      </div>
      <div style="display: flex; justify-content: space-between;">
        <span style="color: var(--text-muted);">Discovery Status:</span>
        <span style="color: ${item.isDiscovered ? '#10B981' : '#777782'}; font-weight: 600;">${item.isDiscovered ? 'Discovered' : 'Locked'}</span>
      </div>
      ${item.isDiscovered ? `
      <div style="display: flex; justify-content: space-between;">
        <span style="color: var(--text-muted);">First Discovered:</span>
        <span style="color: #F4F4F6;">${firstFound}</span>
      </div>
      <div style="display: flex; justify-content: space-between;">
        <span style="color: var(--text-muted);">Last Discovered:</span>
        <span style="color: #F4F4F6;">${lastFound}</span>
      </div>
      ` : ''}
    </div>
  `;

  modal.classList.add('open');
};

window.closeModal = function() {
  const modal = document.getElementById('item-modal');
  if (modal) modal.classList.remove('open');
};

window.closeModalOnBackdrop = function(e) {
  if (e.target.id === 'item-modal') {
    closeModal();
  }
};

/* ==========================================================================
   HELPERS & UTILITIES
   ========================================================================== */

window.copyProfileLink = function() {
  const url = window.location.origin + `/u/${state.publicPlayerId}`;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url).then(() => {
      const btnText = document.getElementById('copy-btn-text');
      if (btnText) {
        btnText.textContent = 'Copied Link!';
        setTimeout(() => { btnText.textContent = 'Share Profile'; }, 2000);
      }
      showToast('Profile Link Copied', 'Public collection link copied to clipboard.', '#D83C53');
    }).catch(() => {
      showToast('Profile Link', url, '#D83C53');
    });
  } else {
    showToast('Profile Link', url, '#D83C53');
  }
};

function renderCollectionSkeleton(category = 'Collection') {
  const cardSkeletons = Array.from({ length: 12 }).map(() => `
    <div class="item-card" style="pointer-events: none; cursor: default; border-color: var(--border-subtle);">
      <div class="item-art-wrap" style="position: relative; overflow: hidden;">
        <div class="skeleton-shimmer" style="width: 100%; height: 100%; border-radius: 0;"></div>
      </div>
      <div class="item-info">
        <div class="skeleton-shimmer" style="width: 65%; height: 18px; margin-bottom: 6px;"></div>
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <div class="skeleton-shimmer" style="width: 70px; height: 18px; border-radius: 9999px;"></div>
          <div class="skeleton-shimmer" style="width: 40px; height: 14px;"></div>
        </div>
        <div class="skeleton-shimmer" style="width: 90%; height: 12px; margin-top: 8px;"></div>
        <div class="skeleton-shimmer" style="width: 60%; height: 12px; margin-top: 4px;"></div>
      </div>
    </div>
  `).join('');

  return `
    <div class="collection-view-wrap" aria-label="Loading ${escapeHtml(category)} items" aria-busy="true">
      <!-- Toolbar Skeleton Placeholder -->
      <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 20px; padding: 12px 16px; background: var(--bg-card); border: 1px solid var(--border-subtle); border-radius: var(--radius-md);">
        <div class="skeleton-shimmer" style="width: 220px; height: 38px;"></div>
        <div style="display: flex; gap: 8px; flex-wrap: wrap;">
          <div class="skeleton-shimmer" style="width: 100px; height: 38px;"></div>
          <div class="skeleton-shimmer" style="width: 100px; height: 38px;"></div>
          <div class="skeleton-shimmer" style="width: 100px; height: 38px;"></div>
        </div>
      </div>

      <!-- Items Grid Skeleton Matching .items-grid -->
      <div class="items-grid">
        ${cardSkeletons}
      </div>
    </div>
  `;
}

function renderAchievementsSkeleton() {
  const cardSkeletons = Array.from({ length: 8 }).map(() => `
    <div class="achievement-card" style="pointer-events: none; border-color: var(--border-subtle);">
      <div class="skeleton-shimmer" style="width: 54px; height: 54px; border-radius: 50%; flex-shrink: 0;"></div>
      <div style="flex: 1;">
        <div class="skeleton-shimmer" style="width: 60%; height: 18px; margin-bottom: 8px;"></div>
        <div class="skeleton-shimmer" style="width: 90%; height: 12px; margin-bottom: 4px;"></div>
        <div class="skeleton-shimmer" style="width: 75%; height: 12px; margin-bottom: 10px;"></div>
        <div class="skeleton-shimmer" style="width: 80px; height: 20px; border-radius: 4px;"></div>
      </div>
    </div>
  `).join('');

  return `
    <div aria-label="Loading achievements" aria-busy="true">
      <div style="background: var(--bg-card); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); padding: 20px; margin-bottom: 24px; display: flex; align-items: center; justify-content: space-between;">
        <div>
          <div class="skeleton-shimmer" style="width: 200px; height: 24px; margin-bottom: 8px;"></div>
          <div class="skeleton-shimmer" style="width: 320px; height: 14px;"></div>
        </div>
        <div style="text-align: right;">
          <div class="skeleton-shimmer" style="width: 60px; height: 32px; margin-left: auto; margin-bottom: 4px;"></div>
          <div class="skeleton-shimmer" style="width: 50px; height: 12px; margin-left: auto;"></div>
        </div>
      </div>

      <div class="achievements-grid">
        ${cardSkeletons}
      </div>
    </div>
  `;
}

function renderOverviewSkeleton() {
  const activityRows = Array.from({ length: 4 }).map(() => `
    <div style="display: flex; align-items: center; justify-content: space-between; padding: 12px 14px; background: var(--bg-card); border: 1px solid var(--border-subtle); border-radius: var(--radius-sm);">
      <div style="display: flex; align-items: center; gap: 12px;">
        <div class="skeleton-shimmer" style="width: 40px; height: 40px; border-radius: 6px;"></div>
        <div>
          <div class="skeleton-shimmer" style="width: 120px; height: 16px; margin-bottom: 6px;"></div>
          <div class="skeleton-shimmer" style="width: 80px; height: 12px;"></div>
        </div>
      </div>
      <div style="text-align: right;">
        <div class="skeleton-shimmer" style="width: 32px; height: 16px; margin-left: auto; margin-bottom: 4px;"></div>
        <div class="skeleton-shimmer" style="width: 48px; height: 12px; margin-left: auto;"></div>
      </div>
    </div>
  `).join('');

  return `
    <div style="display: grid; grid-template-columns: 1fr; gap: 24px;" aria-label="Loading overview" aria-busy="true">
      <!-- Progress Summary Skeleton -->
      <div style="background: var(--bg-card); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); padding: 24px;">
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px;">
          <div class="skeleton-shimmer" style="width: 220px; height: 24px;"></div>
          <div class="skeleton-shimmer" style="width: 50px; height: 28px;"></div>
        </div>
        <div class="skeleton-shimmer" style="width: 80%; height: 14px; margin-bottom: 16px;"></div>
        <div class="stat-progress-bar" style="height: 10px; background: var(--bg-deep); border-radius: 9999px; overflow: hidden;">
          <div class="skeleton-shimmer" style="width: 100%; height: 100%; border-radius: 9999px;"></div>
        </div>
      </div>

      <!-- Activity Feed Skeleton -->
      <div style="background: var(--bg-elevated); border: 1px solid var(--border-subtle); border-radius: var(--radius-lg); padding: 24px;">
        <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 16px;">
          <div class="skeleton-shimmer" style="width: 160px; height: 22px;"></div>
        </div>
        <div style="display: flex; flex-direction: column; gap: 10px;">
          ${activityRows}
        </div>
      </div>
    </div>
  `;
}

function prefetchCategory(publicPlayerId, category) {
  if (!publicPlayerId || !category) return;
  const cleanId = publicPlayerId.toLowerCase();
  const baseKey = `${cleanId}:${category}:base`;
  if (state.tabCache[baseKey]) return;

  const url = `/api/public/players/${encodeURIComponent(publicPlayerId)}/collection?category=${encodeURIComponent(category)}&sort=rarity`;
  fetch(url)
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (data && data.items) {
        state.tabCache[baseKey] = data;
        state.tabCacheTs = state.tabCacheTs || {};
        state.tabCacheTs[baseKey] = Date.now();
        try { sessionStorage.setItem(`goti_col_${cleanId}_${category}`, JSON.stringify({ ts: Date.now(), data })); } catch (_) {}
      }
    })
    .catch(() => {});
}

function prefetchAchievements(publicPlayerId) {
  if (!publicPlayerId) return;
  const cleanId = publicPlayerId.toLowerCase();
  const cacheKey = `${cleanId}:achievements`;
  if (state.tabCache[cacheKey]) return;

  fetch(`/api/public/players/${encodeURIComponent(publicPlayerId)}/achievements`)
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (data) {
        state.tabCache[cacheKey] = data;
        state.tabCacheTs = state.tabCacheTs || {};
        state.tabCacheTs[cacheKey] = Date.now();
        try { sessionStorage.setItem(`goti_ach_${cleanId}`, JSON.stringify({ ts: Date.now(), data })); } catch (_) {}
      }
    })
    .catch(() => {});
}

function renderLoadingState(message = 'Loading data...') {
  return `
    <div class="universal-loader-card" role="status" aria-live="polite">
      <div class="loader-spinner-wrap">
        <div class="loader-dual-ring"></div>
        <div class="loader-ring-inner"></div>
        <div class="loader-pulse-core"></div>
      </div>
      <div class="loader-text">${escapeHtml(message)}</div>
      <div class="loader-subtext">Fetching live data from streamer bot...</div>
    </div>
  `;
}

function renderProfileNotFound(attemptedId) {
  const appEl = document.getElementById('app');
  const targetLabel = attemptedId ? `<div class="not-found-target">Player: <span class="target-id-badge">${escapeHtml(attemptedId)}</span></div>` : '';

  appEl.innerHTML = `
    <header class="site-header">
      <div class="container header-inner">
        <a href="/" class="brand-logo" onclick="event.preventDefault(); navigate('/');">
          <div class="brand-icon">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#FFF" stroke-width="2.5"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
          </div>
          <div><span class="brand-text-accent">COLLECTION</span></div>
        </a>
        <div style="display:flex;align-items:center;gap:12px;">
          <a href="/fishfight" onclick="return window.handleFishFightNav ? window.handleFishFightNav(event) : true;" style="display:inline-flex;align-items:center;gap:6px;background:linear-gradient(135deg,rgba(216,60,83,0.2),rgba(216,60,83,0.05));border:1px solid rgba(216,60,83,0.5);color:#F87171;padding:6px 14px;border-radius:20px;font-size:0.8rem;font-weight:800;text-decoration:none;transition:all 0.2s ease;">
            <span>⚔️ 3D FISH FIGHT</span>
          </a>
          <div id="header-auth-container" class="header-auth-container"></div>
        </div>
      </div>
    </header>

    <main class="not-found-wrapper">
      <div class="not-found-card">
        <!-- Missing profile illustration with gaming esports motif -->
        <div class="not-found-icon-wrap">
          <svg width="84" height="84" viewBox="0 0 84 84" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="42" cy="42" r="40" stroke="#D83C53" stroke-width="2" stroke-dasharray="5 5" stroke-opacity="0.6"/>
            <circle cx="42" cy="42" r="33" fill="rgba(216, 60, 83, 0.08)"/>
            <circle cx="42" cy="31" r="11" stroke="#D83C53" stroke-width="2.5" fill="none"/>
            <path d="M24 59C24 49.5 32 45 42 45C52 45 60 49.5 60 59" stroke="#D83C53" stroke-width="2.5" stroke-linecap="round"/>
            <circle cx="58" cy="26" r="9" fill="#D83C53"/>
            <path d="M56.5 24C56.5 23.2 57.2 22.5 58 22.5C58.8 22.5 59.5 23.2 59.5 24C59.5 25 58 25.8 58 26.6M58 28.5V29" stroke="#FFF" stroke-width="1.8" stroke-linecap="round"/>
          </svg>
        </div>

        <div>
          <span class="not-found-pill">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>
            UNREGISTERED PLAYER
          </span>
        </div>

        <h1 class="not-found-title">PROFILE NOT FOUND</h1>
        ${targetLabel}
        <h2 class="not-found-subheading">This collection profile doesn't exist yet.</h2>

        <p class="not-found-desc">
          Looks like this player hasn't registered their collection profile yet.<br>
          Want to see their collection? Ask them to join the stream and type the following command in the stream chat:
        </p>

        <!-- Command Box -->
        <div class="command-box">
          <div class="command-box-label">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
            YouTube Stream Chat Command
          </div>
          <div class="command-box-content">
            <span class="command-code">!collection</span>
            <button type="button" class="btn-copy-command" onclick="copyChatCommand(this)" title="Copy command to clipboard">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
              <span>COPY</span>
            </button>
          </div>
          <div class="command-box-hint">
            The command will help them get their public collection profile link.
          </div>
        </div>

        <!-- Future Note Callout -->
        <div class="not-found-future-note">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 14 14"/></svg>
          <span>Once their profile is available, you'll be able to explore their collection, rare items, achievements and progress.</span>
        </div>

        <!-- Action Buttons -->
        <div class="not-found-actions">
          <button type="button" class="btn-primary-action" onclick="navigate('/')">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
            Back to Collection
          </button>
          <button type="button" class="btn-secondary-action" onclick="retryLoadProfile('${escapeHtml(attemptedId)}')">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
            Try Again
          </button>
        </div>
      </div>
    </main>
  `;
}

function renderServerError(attemptedId, message) {
  const appEl = document.getElementById('app');
  const targetLabel = attemptedId ? `<div class="not-found-target">Target: <span class="target-id-badge">${escapeHtml(attemptedId)}</span></div>` : '';

  appEl.innerHTML = `
    <header class="site-header">
      <div class="container header-inner">
        <a href="/" class="brand-logo" onclick="event.preventDefault(); navigate('/');">
          <div class="brand-icon">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#FFF" stroke-width="2.5"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
          </div>
          <div><span class="brand-text-accent">COLLECTION</span></div>
        </a>
        <div style="display:flex;align-items:center;gap:12px;">
          <a href="/fishfight" onclick="return window.handleFishFightNav ? window.handleFishFightNav(event) : true;" style="display:inline-flex;align-items:center;gap:6px;background:linear-gradient(135deg,rgba(216,60,83,0.2),rgba(216,60,83,0.05));border:1px solid rgba(216,60,83,0.5);color:#F87171;padding:6px 14px;border-radius:20px;font-size:0.8rem;font-weight:800;text-decoration:none;transition:all 0.2s ease;">
            <span>⚔️ 3D FISH FIGHT</span>
          </a>
          <div id="header-auth-container" class="header-auth-container"></div>
        </div>
      </div>
    </header>

    <main class="not-found-wrapper">
      <div class="not-found-card server-error">
        <div class="not-found-icon-wrap">
          <svg width="84" height="84" viewBox="0 0 84 84" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="42" cy="42" r="40" stroke="#F59E0B" stroke-width="2" stroke-dasharray="5 5" stroke-opacity="0.6"/>
            <circle cx="42" cy="42" r="33" fill="rgba(245, 158, 11, 0.08)"/>
            <path d="M42 26V46M42 54V56" stroke="#F59E0B" stroke-width="3" stroke-linecap="round"/>
          </svg>
        </div>

        <div>
          <span class="not-found-pill pill-warning">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
            DATABASE TEMPORARILY UNAVAILABLE
          </span>
        </div>

        <h1 class="not-found-title">SERVER ERROR</h1>
        ${targetLabel}
        <h2 class="not-found-subheading">Unable to fetch collection data at this time</h2>

        <p class="not-found-desc">
          ${escapeHtml(message || 'The collection database is temporarily unavailable. Your items are safe, please try again in a few moments.')}
        </p>

        <div class="not-found-actions">
          <button type="button" class="btn-primary-action" onclick="retryLoadProfile('${escapeHtml(attemptedId)}')">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
            Retry Connection
          </button>
          <button type="button" class="btn-secondary-action" onclick="navigate('/')">
            Back to Collection
          </button>
        </div>
      </div>
    </main>
  `;
}

function renderNetworkError(attemptedId, message) {
  const appEl = document.getElementById('app');
  const targetLabel = attemptedId ? `<div class="not-found-target">Target: <span class="target-id-badge">${escapeHtml(attemptedId)}</span></div>` : '';

  appEl.innerHTML = `
    <header class="site-header">
      <div class="container header-inner">
        <a href="/" class="brand-logo" onclick="event.preventDefault(); navigate('/');">
          <div class="brand-icon">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#FFF" stroke-width="2.5"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
          </div>
          <div><span class="brand-text-accent">COLLECTION</span></div>
        </a>
        <div style="display:flex;align-items:center;gap:12px;">
          <a href="/fishfight" onclick="return window.handleFishFightNav ? window.handleFishFightNav(event) : true;" style="display:inline-flex;align-items:center;gap:6px;background:linear-gradient(135deg,rgba(216,60,83,0.2),rgba(216,60,83,0.05));border:1px solid rgba(216,60,83,0.5);color:#F87171;padding:6px 14px;border-radius:20px;font-size:0.8rem;font-weight:800;text-decoration:none;transition:all 0.2s ease;">
            <span>⚔️ 3D FISH FIGHT</span>
          </a>
          <div id="header-auth-container" class="header-auth-container"></div>
        </div>
      </div>
    </header>

    <main class="not-found-wrapper">
      <div class="not-found-card network-error">
        <div class="not-found-icon-wrap">
          <svg width="84" height="84" viewBox="0 0 84 84" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="42" cy="42" r="40" stroke="#EF4444" stroke-width="2" stroke-dasharray="5 5" stroke-opacity="0.6"/>
            <circle cx="42" cy="42" r="33" fill="rgba(239, 68, 68, 0.08)"/>
            <line x1="28" y1="28" x2="56" y2="56" stroke="#EF4444" stroke-width="2.5" stroke-linecap="round"/>
            <path d="M34 42C34 37.5 37.5 34 42 34C44.5 34 46.8 35.1 48.3 36.8" stroke="#EF4444" stroke-width="2" stroke-linecap="round"/>
            <circle cx="42" cy="52" r="2.5" fill="#EF4444"/>
          </svg>
        </div>

        <div>
          <span class="not-found-pill pill-danger">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><circle cx="12" cy="12" r="10"/><line x1="4.93" y1="4.93" x2="19.07" y2="19.07"/></svg>
            CONNECTION FAILED
          </span>
        </div>

        <h1 class="not-found-title">OFFLINE</h1>
        ${targetLabel}
        <h2 class="not-found-subheading">Unable to connect to collection server</h2>

        <p class="not-found-desc">
          ${escapeHtml(message || 'Please check your internet connection or verify your network access.')}
        </p>

        <div class="not-found-actions">
          <button type="button" class="btn-primary-action" onclick="retryLoadProfile('${escapeHtml(attemptedId)}')">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
            Try Again
          </button>
          <button type="button" class="btn-secondary-action" onclick="navigate('/')">
            Back to Collection
          </button>
        </div>
      </div>
    </main>
  `;
}

function renderNotFound(msg) {
  renderProfileNotFound(msg);
}

window.copyChatCommand = function(btnEl) {
  const text = '!collection';
  const onSuccess = () => {
    if (btnEl) {
      btnEl.classList.add('copied');
      const span = btnEl.querySelector('span');
      if (span) span.textContent = 'COPIED!';
      setTimeout(() => {
        btnEl.classList.remove('copied');
        if (span) span.textContent = 'COPY';
      }, 2000);
    }
    showToast('Command Copied', 'Paste !collection in YouTube stream chat to register your profile link.', '#10B981');
  };

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(onSuccess).catch(() => {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); onSuccess(); } catch (e) {}
      document.body.removeChild(ta);
    });
  } else {
    onSuccess();
  }
};

window.retryLoadProfile = function(identifier) {
  if (!identifier) {
    navigate('/', true);
    return;
  }
  loadPlayerProfile(identifier, true);
};

window.prefetchWaterCastle = prefetchWaterCastle;
window.prefetchCategory = prefetchCategory;
window.prefetchAchievements = prefetchAchievements;
window.renderCollectionSkeleton = renderCollectionSkeleton;
window.renderAchievementsSkeleton = renderAchievementsSkeleton;
window.renderOverviewSkeleton = renderOverviewSkeleton;

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatTimeAgo(timestamp) {
  if (!timestamp) return '';
  const diff = Date.now() - timestamp;
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function formatDate(timestamp) {
  if (!timestamp) return '';
  const d = new Date(timestamp);
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

// Launch application once all components, routes, and listeners are fully initialized
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', startApp);
} else {
  startApp();
}
