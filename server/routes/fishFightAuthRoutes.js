import { FishFightAuthService } from '../services/fishFightAuthService.js';
import { queryOne, execute } from '../db/index.js';
import { publicRateLimiter } from '../middleware/rateLimiter.js';

/**
 * Resolves the authenticated GOTI player from either an HTTP Authorization header,
 * an x-fishfight-session header, or an HTTP-Only secure 'goti_session' cookie.
 */
export async function getAuthenticatedUser(req) {
  const authHeader = req.headers?.authorization || req.headers?.['x-fishfight-session'] || '';
  let token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : authHeader.trim();
  if (!token && req.cookies?.goti_session) {
    token = req.cookies.goti_session;
  }

  if (!token) return null;

  const payload = FishFightAuthService.verifySessionToken(token);
  if (!payload) return null;

  // Ensure Google link is still active in database
  const link = await queryOne(
    "SELECT * FROM fish_fight_google_links WHERE player_id = ? AND google_sub = ? AND status = 'active'",
    [payload.playerId, payload.sub]
  );

  if (!link) return null;

  return {
    ...payload,
    link
  };
}

/**
 * Middleware: Requires a valid GOTI / Fish Fight session token.
 * Attaches req.fishFightUser = req.gotiUser = { playerId, publicPlayerId, googleSub, displayName }
 */
export async function requireFishFightAuth(req, res, next) {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    const authHeader = req.headers?.authorization || req.headers?.['x-fishfight-session'] || '';
    let token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : authHeader.trim();
    if (!token && req.cookies?.goti_session) token = req.cookies.goti_session;

    if (!token) {
      return res.status(401).json({
        error: 'AUTH_REQUIRED',
        message: 'Authentication session required. Please log in with Google.'
      });
    }

    const payload = FishFightAuthService.verifySessionToken(token);
    if (!payload) {
      return res.status(401).json({
        error: 'INVALID_SESSION',
        message: 'Session has expired or is invalid. Please log in again.'
      });
    }

    return res.status(403).json({
      error: 'LINK_INACTIVE',
      message: 'Player Google link is inactive or has been disconnected'
    });
  }

  req.fishFightUser = user;
  req.gotiUser = user;
  next();
}

export const requireGotiAuth = requireFishFightAuth;

export function registerFishFightAuthRoutes(router) {
  // =========================================================================
  // 1. Get Google OAuth Authorization URL (Main Site & Fish Fight)
  // =========================================================================
  const handleAuthUrl = async (req, res) => {
    try {
      const redirectUri = req.query.redirect_uri || undefined;
      const returnUrl = req.query.return_url || req.query.returnUrl || '/';
      const url = FishFightAuthService.getAuthorizationUrl(redirectUri, { returnUrl });
      return res.status(200).json({
        url,
        scope: 'openid email profile https://www.googleapis.com/auth/youtube.readonly'
      });
    } catch (err) {
      return res.status(500).json({ error: 'AUTH_URL_ERROR', message: err.message });
    }
  };

  router.get('/api/v1/auth/google/url', publicRateLimiter, handleAuthUrl);
  router.get('/api/v1/fishfight/auth/google/url', publicRateLimiter, handleAuthUrl);

  // =========================================================================
  // 2. Shared OAuth Callback Logic (Browser GET redirect & API POST JSON)
  // =========================================================================
  const executeOAuthCallback = async (req, res, isBrowserRedirect = true) => {
    let code, state, redirectUri;
    if (isBrowserRedirect) {
      code = req.query?.code;
      state = req.query?.state;
      const errorParam = req.query?.error;
      const errorDesc = req.query?.error_description;
      if (errorParam) {
        let returnUrl = '/';
        try {
          if (state) {
            const parsed = FishFightAuthService.verifyOAuthState(state);
            returnUrl = parsed.returnUrl || '/';
          }
        } catch (_) {}
        const sep = returnUrl.includes('?') ? '&' : '?';
        res.writeHead(302, {
          Location: `${returnUrl}${sep}auth_error=${encodeURIComponent(errorParam)}&message=${encodeURIComponent(errorDesc || errorParam)}`
        });
        res.end();
        return;
      }
    } else {
      ({ code, state, redirectUri } = req.body || {});
    }

    let returnUrl = '/';
    let statePayload = null;
    try {
      if (state) {
        statePayload = FishFightAuthService.verifyOAuthState(state);
        returnUrl = statePayload?.returnUrl || '/';
      }
    } catch (e) {
      if (isBrowserRedirect) {
        res.writeHead(302, { Location: `/?auth_error=INVALID_STATE&message=${encodeURIComponent(e.message)}` });
        res.end();
        return;
      }
      return res.status(400).json({ error: 'INVALID_STATE', message: e.message });
    }

    if (!code) {
      if (isBrowserRedirect) {
        const sep = returnUrl.includes('?') ? '&' : '?';
        res.writeHead(302, { Location: `${returnUrl}${sep}auth_error=MISSING_CODE&message=Authorization code required` });
        res.end();
        return;
      }
      return res.status(400).json({ error: 'MISSING_CODE', message: 'Authorization code is required' });
    }

    try {
      // 1. Exchange code for Google tokens
      const tokenResponse = await FishFightAuthService.exchangeCodeForTokens(code, redirectUri);
      const accessToken = tokenResponse.access_token;

      // 2. Fetch Google profile (sub, email, name, picture)
      const googleProfile = await FishFightAuthService.fetchGoogleUserInfo(accessToken);
      const googleSub = googleProfile.sub;
      const email = googleProfile.email;

      // 3. Fetch YouTube channels owned by this account
      const channels = await FishFightAuthService.fetchUserYouTubeChannels(accessToken);
      if (!channels || channels.length === 0) {
        const msg = 'This Google account does not own any YouTube channels. A YouTube channel is required to access your GOTI account.';
        if (isBrowserRedirect) {
          const sep = returnUrl.includes('?') ? '&' : '?';
          res.writeHead(302, { Location: `${returnUrl}${sep}auth_error=NO_YOUTUBE_CHANNEL&message=${encodeURIComponent(msg)}` });
          res.end();
          return;
        }
        return res.status(403).json({ error: 'NO_YOUTUBE_CHANNEL', message: msg });
      }

      // 4. Match against existing GOTI players by exact youtube_channel_id
      let matchedPlayer = null;
      let matchedChannelId = null;
      for (const ch of channels) {
        const found = await queryOne('SELECT * FROM players WHERE youtube_channel_id = ?', [ch.channelId]);
        if (found) {
          matchedPlayer = found;
          matchedChannelId = ch.channelId;
          break;
        }
      }

      if (!matchedPlayer) {
        const channelList = channels.map(c => c.channelId).join(', ');
        const msg = `No matching GOTI player account was found for your YouTube channel (${channelList}). Please chat in the YouTube live stream first to create your account!`;
        if (isBrowserRedirect) {
          const sep = returnUrl.includes('?') ? '&' : '?';
          res.writeHead(302, { Location: `${returnUrl}${sep}auth_error=CHANNEL_NOT_REGISTERED&message=${encodeURIComponent(msg)}` });
          res.end();
          return;
        }
        return res.status(403).json({ error: 'CHANNEL_NOT_REGISTERED', message: msg });
      }

      // 5. Authoritative 1-to-1 account linking & encrypted token storage
      await FishFightAuthService.linkAndVerifyAccount({
        googleSub,
        channelId: matchedChannelId,
        email,
        tokens: tokenResponse
      });

      // 6. Generate signed GOTI session token & set HttpOnly cookie
      const sessionToken = FishFightAuthService.createSessionToken(matchedPlayer, googleSub);
      if (res.setCookie) {
        res.setCookie('goti_session', sessionToken, {
          maxAge: 7 * 24 * 3600,
          httpOnly: true,
          sameSite: 'Lax',
          path: '/'
        });
      }

      if (isBrowserRedirect) {
        res.writeHead(302, { Location: returnUrl });
        res.end();
        return;
      }

      return res.status(200).json({
        success: true,
        sessionToken,
        player: {
          publicPlayerId: matchedPlayer.public_player_id,
          displayName: matchedPlayer.display_name,
          avatarUrl: matchedPlayer.avatar_url
        }
      });
    } catch (err) {
      const statusMap = {
        CHANNEL_NOT_REGISTERED: 403,
        GOOGLE_ACCOUNT_ALREADY_LINKED: 409,
        PLAYER_ALREADY_LINKED: 409,
        OAUTH_TOKEN_EXCHANGE_FAILED: 400
      };
      const statusCode = statusMap[err.code] || 400;

      if (isBrowserRedirect) {
        const sep = returnUrl.includes('?') ? '&' : '?';
        res.writeHead(302, {
          Location: `${returnUrl}${sep}auth_error=${encodeURIComponent(err.code || 'AUTH_CALLBACK_FAILED')}&message=${encodeURIComponent(err.message)}`
        });
        res.end();
        return;
      }

      return res.status(statusCode).json({
        error: err.code || 'AUTH_CALLBACK_FAILED',
        message: err.message
      });
    }
  };

  // Browser redirect callbacks
  router.get('/auth/callback', publicRateLimiter, (req, res) => executeOAuthCallback(req, res, true));
  router.get('/fishfight/auth/callback', publicRateLimiter, (req, res) => executeOAuthCallback(req, res, true));
  router.get('/api/v1/auth/google/callback', publicRateLimiter, (req, res) => executeOAuthCallback(req, res, true));

  // Programmatic API callbacks
  router.post('/api/v1/auth/google/callback', publicRateLimiter, (req, res) => executeOAuthCallback(req, res, false));
  router.post('/api/v1/fishfight/auth/google/callback', publicRateLimiter, (req, res) => executeOAuthCallback(req, res, false));

  // =========================================================================
  // 3. Current Authenticated Session Profile (/api/v1/auth/me)
  // =========================================================================
  const handleAuthMe = async (req, res) => {
    try {
      const user = await getAuthenticatedUser(req);
      if (!user) {
        return res.status(200).json({
          authenticated: false,
          player: null
        });
      }

      const player = await queryOne('SELECT * FROM players WHERE id = ?', [user.playerId]);
      if (!player) {
        return res.status(200).json({ authenticated: false, player: null });
      }

      const link = await queryOne('SELECT * FROM fish_fight_google_links WHERE player_id = ?', [user.playerId]);
      const castle = await queryOne('SELECT castle_level, current_upgrade_contribution FROM water_castles WHERE user_id = ?', [user.playerId]);
      const stats = await queryOne('SELECT total_matches, wins, losses FROM fish_fight_profiles WHERE player_id = ?', [user.playerId]) || {};
      const wins = Number(stats.wins || 0);
      const losses = Number(stats.losses || 0);
      const total = Number(stats.total_matches || (wins + losses));
      const winRatePercent = total > 0 ? Math.round((wins / total) * 1000) / 10 : 0;
      const fishRow = await queryOne("SELECT COALESCE(SUM(quantity), 0) as total FROM player_inventory WHERE player_id = ? AND item_id LIKE 'fish_%' AND quantity > 0", [user.playerId]);

      return res.status(200).json({
        authenticated: true,
        publicPlayerId: player.public_player_id,
        displayName: player.display_name,
        avatarUrl: player.avatar_url,
        balance: player.balance,
        castleLevel: castle?.castle_level || 0,
        verifiedAt: link ? link.verified_at : null,
        status: link ? link.status : 'inactive',
        totalFish: Number(fishRow?.total || 0),
        fishFightStats: {
          wins,
          losses,
          winRatePercent
        }
      });
    } catch (err) {
      return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
    }
  };

  router.get('/api/v1/auth/me', publicRateLimiter, handleAuthMe);
  router.get('/api/v1/fishfight/auth/me', publicRateLimiter, requireFishFightAuth, async (req, res) => {
    const user = req.fishFightUser;
    const player = await queryOne('SELECT * FROM players WHERE id = ?', [user.playerId]);
    const link = await queryOne('SELECT * FROM fish_fight_google_links WHERE player_id = ?', [user.playerId]);
    return res.status(200).json({
      authenticated: true,
      publicPlayerId: player.public_player_id,
      displayName: player.display_name,
      avatarUrl: player.avatar_url,
      verifiedAt: link ? link.verified_at : null,
      status: link ? link.status : 'inactive'
    });
  });

  // =========================================================================
  // 4. Logout / Disconnect Account
  // =========================================================================
  const handleLogout = async (req, res) => {
    try {
      if (res.clearCookie) {
        res.clearCookie('goti_session', { path: '/' });
      }
      return res.status(200).json({
        success: true,
        message: 'Logged out successfully'
      });
    } catch (err) {
      return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
    }
  };

  router.post('/api/v1/auth/logout', publicRateLimiter, handleLogout);
  router.post('/api/v1/fishfight/auth/disconnect', publicRateLimiter, requireFishFightAuth, async (req, res) => {
    try {
      await FishFightAuthService.disconnectAccount(req.fishFightUser.playerId);
      if (res.clearCookie) {
        res.clearCookie('goti_session', { path: '/' });
      }
      return res.status(200).json({
        success: true,
        message: 'Google account disconnected successfully'
      });
    } catch (err) {
      return res.status(500).json({ error: 'SERVER_ERROR', message: err.message });
    }
  });

  // =========================================================================
  // 5. Development Test Login Helper
  // =========================================================================
  const handleDevLogin = async (req, res) => {
    try {
      const { username } = req.params;
      const player = await queryOne(
        'SELECT * FROM players WHERE display_name = ? OR public_player_id = ?',
        [username, username]
      );
      if (!player) {
        return res.status(404).json({ error: 'PLAYER_NOT_FOUND', message: `Player "${username}" not found` });
      }

      let link = await queryOne("SELECT * FROM fish_fight_google_links WHERE player_id = ? AND status = 'active'", [player.id]);
      const sub = link?.google_sub || `dev_sub_${player.id}`;
      if (!link) {
        await execute(
          `INSERT OR REPLACE INTO fish_fight_google_links (id, player_id, google_sub, channel_id, email, verified_at, status, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, 'active', ?)`,
          [`ffg_dev_${player.id}`, player.id, sub, player.youtube_channel_id || `UC_DEV_${player.id}`, 'dev@example.com', Date.now(), Date.now()]
        );
      }
      const sessionToken = FishFightAuthService.createSessionToken(player, sub);

      if (res.setCookie) {
        res.setCookie('goti_session', sessionToken, {
          maxAge: 7 * 24 * 3600,
          httpOnly: true,
          sameSite: 'Lax',
          path: '/'
        });
      }

      const returnUrl = req.query.return_url || req.query.returnUrl || '/';
      if (req.query.redirect === 'true' || req.query.redirect === '1') {
        return res.redirect(returnUrl);
      }

      return res.status(200).json({
        success: true,
        sessionToken,
        loginUrl: `${returnUrl}?session=${encodeURIComponent(sessionToken)}`,
        player: {
          publicPlayerId: player.public_player_id,
          displayName: player.display_name,
          avatarUrl: player.avatar_url
        }
      });
    } catch (err) {
      return res.status(500).json({ error: 'DEV_LOGIN_ERROR', message: err.message });
    }
  };

  router.get('/api/v1/auth/dev-login/:username', publicRateLimiter, handleDevLogin);
  router.get('/api/v1/fishfight/auth/dev-login/:username', publicRateLimiter, handleDevLogin);
}
